import { describe, expect, it } from "vitest";

import {
  buildSpawnArgv,
  classifyHerdrProgram,
  createHerdrClient,
  deriveHerdrAttention,
  discoverHerdrEndpoint,
  HerdrEventReducer,
  HerdrRpcError,
  type HerdrEndpoint,
  type HerdrTerminal,
  type HerdrTransport,
} from "./herdr-client.ts";

class FakeHerdrCore {
  readonly connections: FakePipe[] = [];
  readonly calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  terminals: HerdrTerminal[] = [];
  templates: string[] = [];
  remoteFiles = new Map<string, string>();
  seq = 10;
  failConnectCount = 0;

  connect = (_endpoint: HerdrEndpoint): HerdrTransport => {
    if (this.failConnectCount > 0) {
      this.failConnectCount -= 1;
      throw new Error("simulated connect failure");
    }
    const pipe = new FakePipe((line, self) => this.handleClientLine(line, self));
    this.connections.push(pipe);
    return pipe;
  };

  pushNotification(payload: Record<string, unknown>): void {
    const text = JSON.stringify({ jsonrpc: "2.0", ...payload });
    for (const conn of this.connections) {
      if (conn.subscribed && !conn.closed) {
        conn.deliver(text);
      }
    }
  }

  dropSubscribers(): void {
    for (const conn of this.connections) {
      if (conn.subscribed && !conn.closed) {
        conn.triggerClose(new Error("eof"));
      }
    }
  }

  private handleClientLine(line: string, pipe: FakePipe): void {
    const req = JSON.parse(line) as {
      id: number;
      method: string;
      params: Record<string, unknown>;
    };
    this.calls.push({ method: req.method, params: req.params });

    const reply = (result: unknown) => {
      pipe.deliver(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }));
    };
    const fail = (kind: string, message: string, hint?: string) => {
      pipe.deliver(
        JSON.stringify({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message, data: { kind, ...(hint ? { hint } : {}) } },
        }),
      );
    };

    switch (req.method) {
      case "hello":
        reply({
          generation: 1,
          version: "0.1.22",
          core: { id: "win-core-id", name: "desktop-rfjc65b" },
          framed: false,
          methods: [
            "hello",
            "machine.list",
            "templates.list",
            "events.subscribe",
            "terminal.list",
            "terminal.get",
            "terminal.read",
            "terminal.send",
            "terminal.keys",
            "terminal.interrupt",
            "terminal.label",
            "terminal.run",
            "file.read",
          ],
          features: ["events", "status"],
        });
        return;
      case "machine.list":
        reply({
          machines: [
            {
              name: "wsl",
              target: "wsl.exe -d Ubuntu-24.04 -e sh -c",
              via: true,
              id: "wsl-core-id",
              host: "desktop-rfjc65b",
              version: "0.1.22",
              state: "connected",
            },
          ],
        });
        return;
      case "templates.list":
        reply({
          templates: this.templates.map((name) => ({
            name,
            description: name,
            command: name,
          })),
        });
        return;
      case "events.subscribe":
        pipe.subscribed = true;
        reply({ seq: this.seq, terminals: structuredClone(this.terminals) });
        return;
      case "terminal.list":
        reply({
          terminals: structuredClone(this.terminals),
          hidden_finished: 0,
          machines: [
            {
              name: "wsl",
              target: "wsl.exe -d Ubuntu-24.04 -e sh -c",
              via: true,
              id: "wsl-core-id",
              host: "desktop-rfjc65b",
              version: "0.1.22",
              state: "connected",
            },
          ],
        });
        return;
      case "terminal.get": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) {
          fail("not_found", `no terminal ${String(req.params.terminal)}`);
          return;
        }
        reply(structuredClone(found));
        return;
      }
      case "terminal.read":
        reply({
          text: `screen:${String(req.params.terminal)}:lines=${String(req.params.lines)}`,
          complete: true,
          how: "screen",
          why: null,
        });
        return;
      case "terminal.send": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) {
          fail("not_found", "not_found");
          return;
        }
        if (found.status?.state === "blocked" && !req.params.force) {
          fail("blocked", "terminal is blocked", "resolve permission prompt first");
          return;
        }
        reply({ turn: (found.turn ?? 0) + 1, started: true, status: "working" });
        return;
      }
      case "terminal.keys":
        reply({ turn: 2, status: "working" });
        return;
      case "terminal.interrupt":
        reply({ key: "esc", outcome: "stopped" });
        return;
      case "terminal.label": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) {
          fail("not_found", "not_found");
          return;
        }
        found.labels = {
          ...found.labels,
          ...(req.params.labels as Record<string, string> | undefined),
        };
        reply(structuredClone(found));
        return;
      }
      case "file.read": {
        const key = `${String(req.params.on ?? "")}:${String(req.params.path)}`;
        const content = this.remoteFiles.get(key);
        if (content === undefined) {
          fail("not_found", "file not found");
          return;
        }
        reply({ text: content, first: 1, last: 3, lines: 3 });
        return;
      }
      case "terminal.run": {
        const on = typeof req.params.on === "string" ? req.params.on : null;
        const address = on ? `${on}/t99` : "t99";
        const created: HerdrTerminal = {
          address,
          argv: (req.params.argv as string[]) ?? [],
          cwd: (req.params.cwd as string) ?? "/home/yangshuo/project/OpenMausBot",
          state: "live",
          keep: Boolean(req.params.keep),
          labels: (req.params.labels as Record<string, string>) ?? {},
          name: (req.params.name as string | null) ?? null,
          turn: 0,
          reported: true,
          status: { app: "codex", state: "working" },
          first_message: { sent: true, started: true, turn: 0 },
        };
        this.terminals.push(created);
        reply(structuredClone(created));
        return;
      }
      default:
        fail("method_not_found", `unknown method ${req.method}`);
    }
  }
}

class FakePipe implements HerdrTransport {
  subscribed = false;
  closed = false;
  private readonly lineCallbacks: Array<(line: string) => void> = [];
  private readonly closeCallbacks: Array<(err?: Error) => void> = [];
  private readonly onWrite: (line: string, self: FakePipe) => void;

  constructor(onWrite: (line: string, self: FakePipe) => void) {
    this.onWrite = onWrite;
  }

  writeLine(line: string): void {
    if (!this.closed) {
      queueMicrotask(() => this.onWrite(line, this));
    }
  }

  onLine(listener: (line: string) => void): void {
    this.lineCallbacks.push(listener);
  }

  onClose(listener: (error?: Error) => void): void {
    this.closeCallbacks.push(listener);
  }

  close(): void {
    this.closed = true;
  }

  deliver(line: string): void {
    if (this.closed) {
      return;
    }
    for (const cb of this.lineCallbacks) {
      cb(line);
    }
  }

  triggerClose(error?: Error): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const cb of this.closeCallbacks) {
      cb(error);
    }
  }
}

describe("discoverHerdrEndpoint", () => {
  it("prefers Windows bridged hc.exe inside WSL when WSLInterop is present", () => {
    const existing = new Set([
      "/proc/sys/fs/binfmt_misc/WSLInterop",
      "/mnt/c/Users",
      "/mnt/c/Users/admin/AppData/Local/Programs/herdr-core/hc.exe",
      "/home/yangshuo/.local/bin/hc",
    ]);
    const endpoint = discoverHerdrEndpoint({
      platform: "linux",
      env: { HOME: "/home/yangshuo", WSL_DISTRO_NAME: "Ubuntu-24.04" },
      exists: (path) => existing.has(path),
      readDir: () => ["admin", "Public"],
    });
    expect(endpoint).toEqual({
      kind: "command",
      command: "/mnt/c/Users/admin/AppData/Local/Programs/herdr-core/hc.exe",
      args: ["connect"],
      hostKind: "win32-bridge",
    });
  });

  it("falls back to ~/.local/bin/hc on WSL when Windows hc.exe is absent", () => {
    const existing = new Set(["/home/yangshuo/.local/bin/hc"]);
    const endpoint = discoverHerdrEndpoint({
      platform: "linux",
      env: { HOME: "/home/yangshuo" },
      exists: (path) => existing.has(path),
    });
    expect(endpoint).toEqual({
      kind: "command",
      command: "/home/yangshuo/.local/bin/hc",
      args: ["connect"],
      hostKind: "wsl-local",
    });
  });

  it("discovers %LOCALAPPDATA%\\Programs\\herdr-core\\hc.exe on win32", () => {
    const winHc = "C:\\Users\\admin\\AppData\\Local\\Programs\\herdr-core\\hc.exe";
    const endpoint = discoverHerdrEndpoint({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\admin\\AppData\\Local" },
      exists: (path) => path === winHc,
    });
    expect(endpoint).toEqual({
      kind: "command",
      command: winHc,
      args: ["connect"],
      hostKind: "win32-bridge",
    });
  });
});

describe("classifyHerdrProgram & deriveHerdrAttention", () => {
  it("resolves OSC 7501 app names, shell launchers, PowerShell wrappers, and interpreters", () => {
    expect(classifyHerdrProgram("claude-code", ["/bin/bash"])).toBe("claude");
    expect(classifyHerdrProgram("antigravity", ["/bin/bash"])).toBe("antigravity");
    expect(classifyHerdrProgram(null, ["agy"])).toBe("antigravity");
    expect(
      classifyHerdrProgram(null, ["pwsh.exe", "-NoExit", "-Command", "& 'codex' '--no-daemon'"]),
    ).toBe("codex");
    expect(
      classifyHerdrProgram(null, [
        "powershell.exe",
        "-NoExit",
        "-Command",
        "$global:__hc_prompt = $function:prompt",
      ]),
    ).toBe("shell");
    expect(
      classifyHerdrProgram(null, ["/bin/zsh", "-ic", '"$@"; exec "$0" -i', "/bin/zsh", "claude"]),
    ).toBe("claude");
    expect(classifyHerdrProgram(null, ["npx", "opencode"])).toBe("opencode");
  });

  it("applies Herdr's turn vs herdr.seen attention state machine", () => {
    const base: HerdrTerminal = {
      address: "wsl/t2m",
      state: "live",
      turn: 3,
      labels: { "herdr.seen": "2" },
      status: { app: "claude-code", state: "idle" },
    };
    expect(deriveHerdrAttention(base)).toEqual({
      attention: "done",
      seenTurn: 2,
      unreadDone: true,
    });
    expect(deriveHerdrAttention(base, 3)).toEqual({
      attention: "idle",
      seenTurn: 3,
      unreadDone: false,
    });
    expect(
      deriveHerdrAttention({
        ...base,
        status: { app: "claude-code", state: "blocked", kind: "permission" },
      }),
    ).toEqual({
      attention: "blocked",
      blockedKind: "permission",
      seenTurn: 2,
      unreadDone: false,
    });
  });
});

describe("buildSpawnArgv", () => {
  it("enforces codex --no-daemon, agy -i, and worker templates when available", () => {
    expect(buildSpawnArgv({ program: "codex", task: "Fix bug" })).toEqual([
      "codex",
      "--no-daemon",
      "Fix bug",
    ]);
    expect(
      buildSpawnArgv(
        { program: "codex", task: "Fix bug" },
        { availableTemplates: new Set(["codex-worker"]) },
      ),
    ).toEqual(["codex-worker", "Fix bug"]);
    expect(buildSpawnArgv({ program: "agy", task: "Audit routes" })).toEqual([
      "agy",
      "-i",
      "Audit routes",
    ]);
    expect(buildSpawnArgv({ program: "shell" })).toEqual([]);
  });
});

describe("HerdrEventReducer", () => {
  it("applies all herdr-core event types, monotonic seen turns, and missed snapshots", () => {
    const reducer = new HerdrEventReducer();
    reducer.setTopology({ id: "win-id", name: "desktop-rfjc65b" }, [
      {
        name: "wsl",
        id: "wsl-id",
        host: "desktop-rfjc65b",
        target: "wsl.exe",
        version: "0.1.22",
        state: "connected",
      },
    ]);
    reducer.reset({
      seq: 5,
      terminals: [{ address: "t1", state: "live", title: "", labels: { "herdr.seen": "1" } }],
    });

    expect(
      reducer.applyNotification({
        method: "event",
        params: { seq: 5, type: "title", terminal: "t1", data: { title: "stale" } },
      }).terminalsChanged,
    ).toBe(false);

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 6,
        type: "created",
        terminal: "wsl/t2",
        data: {
          address: "wsl/t2",
          state: "live",
          parent: "win-id/t1",
          labels: { "herdr.seen": "4" },
          turn: 4,
        },
      },
    });
    expect(reducer.getTerminal("wsl/t2")?.parent).toBe("t1");

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 7,
        type: "labels",
        terminal: "wsl/t2",
        data: { labels: { "herdr.seen": "2" } },
      },
    });
    expect(reducer.seenTurnOf("wsl/t2")).toBe(4);

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 8,
        type: "status",
        terminal: "wsl/t2",
        data: {
          status: { app: "claude-code", state: "working", msg: "1 shell still running" },
          records: { sub1: { state: "working", title: "rg pattern" } },
          reported: true,
        },
      },
    });
    expect(reducer.getTerminal("wsl/t2")?.status?.state).toBe("working");

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 9,
        type: "foreground",
        terminal: "wsl/t2",
        data: { pid: 215444, name: "claude", argv: ["claude"], cwd: "/repo" },
      },
    });
    expect(reducer.getTerminal("wsl/t2")?.foreground?.cwd).toBe("/repo");

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 10,
        type: "lost",
        terminal: "wsl/t2",
        data: { reason: "signaled", exit_code: null, signal: 9, finished_ms: null },
      },
    });
    expect(reducer.getTerminal("wsl/t2")?.state).toBe("live");
    expect(reducer.getTerminal("wsl/t2")?.foreground).toBeUndefined();

    reducer.applyNotification({
      method: "event",
      params: {
        seq: 11,
        type: "finished",
        terminal: "t1",
        data: { reason: "exited", exit_code: 0, signal: null, finished_ms: 999 },
      },
    });
    expect(reducer.getTerminal("t1")?.state).toBe("finished");

    reducer.applyNotification({
      method: "event",
      params: { seq: 12, type: "removed", terminal: "t1", data: {} },
    });
    expect(reducer.getTerminal("t1")).toBeNull();

    const missed = reducer.applyNotification({
      method: "missed",
      params: {
        seq: 30,
        terminals: [{ address: "wsl/t8", state: "live", labels: {} }],
      },
    });
    expect(missed).toEqual({ terminalsChanged: true, docsChanged: true });
    expect(reducer.allTerminals().map((t) => t.address)).toEqual(["wsl/t8"]);
  });
});

describe("createHerdrClient", () => {
  it("subscribes to unified win32 + wsl fleet, steers safely, spawns with templates/labels, and reconnects", async () => {
    const fake = new FakeHerdrCore();
    fake.remoteFiles.set("wsl:.config/herdr-core/templates/codex-worker.md", "---\ncommand: codex --no-daemon\n---\n");
    fake.terminals = [
      {
        address: "t1",
        argv: ["powershell.exe"],
        cwd: "C:\\Users\\admin",
        state: "live",
        turn: 0,
        reported: false,
        labels: { "herdr.space": "sp-win", "herdr.tab": "tb-win", where: "~ / ~" },
      },
      {
        address: "wsl/t2j",
        argv: ["/bin/bash"],
        cwd: "/home/yangshuo/project/OpenMontage",
        foreground: {
          pid: 4983,
          name: "agy",
          argv: ["agy"],
          cwd: "/home/yangshuo/project/OpenMontage",
        },
        state: "live",
        turn: 1,
        reported: true,
        status: { app: "antigravity", state: "working", msg: "Tdd Todo 沙盒" },
        title: "yangshuo@DESKTOP-RFJC65B: ~/project/OpenMontage",
        labels: { "herdr.seen": "1", "herdr.space": "sp62a", "herdr.tab": "tb060" },
      },
      {
        address: "wsl/t2t",
        argv: ["/bin/bash"],
        cwd: "/home/yangshuo/project/StoraGent",
        foreground: {
          pid: 215444,
          name: "claude",
          argv: ["claude"],
          cwd: "/home/yangshuo/project/StoraGent",
        },
        state: "live",
        turn: 2,
        reported: true,
        status: {
          app: "claude-code",
          state: "blocked",
          kind: "permission",
          msg: "Allow bash command?",
        },
        records: {
          sub1: { app: "claude-code", state: "working", title: "pytest" },
        },
        title: "Claude Code",
        labels: { "herdr.seen": "1" },
      },
    ];

    const client = createHerdrClient({
      endpoint: {
        kind: "command",
        command: "hc.exe",
        args: ["connect"],
        hostKind: "win32-bridge",
      },
      openTransport: fake.connect,
      reconnectInitialMs: 20,
      reconnectMaxMs: 50,
    });

    const updates: number[] = [];
    const unsubscribe = client.subscribe((ev) => updates.push(ev.agents.length));

    await client.start();
    expect(client.isConnected()).toBe(true);

    const all = client.getAgents();
    expect(all).toHaveLength(3);
    const agy = client.getAgent("herdr:wsl:t2j");
    expect(agy).toMatchObject({
      id: "herdr:wsl:t2j",
      machine: "wsl",
      program: "antigravity",
      title: "Tdd Todo 沙盒",
      attention: "working",
      space: "wsl/sp62a",
      tab: "wsl/tb060",
      terminalId: "wsl/t2j",
    });

    const agentsOnly = client.getAgents({ includeShells: false });
    expect(agentsOnly).toHaveLength(2);

    const detail = await client.getDetail("herdr:wsl:t2j", { lines: 80 });
    expect(detail?.screenText).toBe("screen:wsl/t2j:lines=80");

    await expect(client.send("herdr:wsl:t2t", "continue")).rejects.toBeInstanceOf(HerdrRpcError);
    await expect(client.send("herdr:wsl:t2t", "continue")).rejects.toMatchObject({
      kind: "blocked",
    });

    const forced = await client.send("herdr:wsl:t2t", { text: "yes", force: true });
    expect(forced.ok).toBe(true);

    const keysRes = await client.sendKeys("wsl/t2t", ["down", "enter"]);
    expect(keysRes.ok).toBe(true);

    const intRes = await client.interrupt("herdr:wsl:t2j");
    expect(intRes).toEqual({ ok: true, key: "esc", outcome: "stopped" });

    fake.pushNotification({
      method: "event",
      params: {
        seq: 11,
        type: "status",
        terminal: "wsl/t2j",
        data: {
          status: { app: "antigravity", state: "idle", msg: "Finished" },
          records: {},
          reported: true,
        },
      },
    });
    fake.pushNotification({
      method: "event",
      params: {
        seq: 12,
        type: "turn",
        terminal: "wsl/t2j",
        data: { turn: 2, state: "idle" },
      },
    });
    expect(client.getAgent("herdr:wsl:t2j")?.attention).toBe("done");
    expect(client.getAgent("herdr:wsl:t2j")?.unreadDone).toBe(true);

    await client.markSeen("herdr:wsl:t2j");
    expect(client.getAgent("herdr:wsl:t2j")?.attention).toBe("idle");

    const spawned = await client.spawn({
      machine: "wsl",
      program: "codex",
      task: "Write unit tests",
      cwd: "/home/yangshuo/project/OpenMausBot",
      space: "wsl/sp62a",
      tab: "wsl/tb060",
    });
    expect(spawned.ok).toBe(true);
    expect(spawned.terminalId).toBe("wsl/t99");
    const runCall = fake.calls.find((c) => c.method === "terminal.run");
    expect(runCall?.params).toMatchObject({
      argv: ["codex-worker", "Write unit tests"],
      on: "wsl",
      keep: true,
      labels: {
        "herdr.seen": "0",
        "herdr.space": "sp62a",
        "herdr.tab": "tb060",
      },
    });

    fake.seq = 25;
    fake.dropSubscribers();
    expect(client.isConnected()).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(client.isConnected()).toBe(true);
    expect(updates.length).toBeGreaterThan(2);

    unsubscribe();
    await client.stop();
    expect(client.isConnected()).toBe(false);
  });
});
