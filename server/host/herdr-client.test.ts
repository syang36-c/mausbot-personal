import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import * as daemon from "./herdr-daemon.ts";
import { describe, expect, it, vi } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { createClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import { CLAUDE_SETTINGS } from "./claude-compaction.ts";
import { collectHerdrLeafPanes } from "../../shared/herdr-workspace-types.ts";
import { createHerdrWorkspaceHost } from "./herdr-workspace.ts";
import { createExternalAgentsHost } from "./external-agents-host.ts";

import {
  buildSpawnArgv,
  classifyHerdrProgram,
  createHerdrClient,
  deriveHerdrAttention,
  discoverHerdrEndpoint,
  ensureHerdrDaemon,
  hasWorkingHelper,
  HerdrEventReducer,
  HerdrRpcError,
  resizeHerdrTerminal,
  type HerdrEndpoint,
  type HerdrMachineView,
  type HerdrTerminal,
  type HerdrTransport,
} from "./herdr-client.ts";

class FakeHerdrCore {
  holdSendMs = 0;
  readonly connections: FakePipe[] = [];
  readonly calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  terminals: HerdrTerminal[] = [];
  templates: string[] = [];
  machines: HerdrMachineView[] = [
    {
      name: "wsl",
      target: "wsl.exe -d Ubuntu-24.04 -e sh -c",
      via: true,
      id: "wsl-core-id",
      host: "desktop-rfjc65b",
      version: "0.1.22",
      state: "connected",
    },
  ];
  remoteFiles = new Map<string, string>();
  /** The home folder each machine's shell prints; one without an entry cannot be asked. */
  homes: Record<string, string> = {};
  afterSnapshot?: () => void;
  seq = 10;
  failConnectCount = 0;
  failMethod?: string;
  failKind = "timeout";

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
      if (conn.subscribed && !conn.closed) conn.deliver(text);
    }
  }

  dropSubscribers(): void {
    for (const conn of this.connections) {
      if (conn.subscribed && !conn.closed) conn.triggerClose(new Error("eof"));
    }
  }

  private handleClientLine(line: string, pipe: FakePipe): void {
    const req = JSON.parse(line) as { id: number; method: string; params: Record<string, unknown> };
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

    if (req.method === this.failMethod) return fail(this.failKind, this.failKind === "timeout" ? "timed out" : this.failKind);
    switch (req.method) {
      case "hello":
        reply({
          generation: 1,
          version: "0.1.22",
          core: { id: "win-core-id", name: "desktop-rfjc65b" },
          framed: false,
          methods: [
            "hello", "machine.list", "machine.add", "machine.connect", "machine.rm",
            "templates.list", "events.subscribe", "terminal.list", "terminal.get",
            "terminal.read", "terminal.send", "terminal.keys", "terminal.interrupt",
            "terminal.label", "terminal.keep", "terminal.kill", "terminal.rm",
            "terminal.run", "file.read",
          ],
          features: ["events", "status"],
        });
        return;
      case "machine.list":
        reply({ machines: structuredClone(this.machines) });
        return;
      case "machine.add": {
        const added: HerdrMachineView = {
          name: String(req.params.name ?? "ssh-box"),
          target: String(req.params.via ?? req.params.target ?? "ssh-box"),
          via: Boolean(req.params.via),
          temporary: Boolean(req.params.temporary),
          id: "remote-id",
          host: "remote-host",
          version: "0.1.22",
          state: "connected",
        };
        this.machines.push(added);
        reply(structuredClone(added));
        return;
      }
      case "machine.connect": {
        const found = this.machines.find((m) => m.name === req.params.machine);
        if (!found) { fail("machine_unknown", "unknown machine"); return; }
        found.state = "connected";
        reply(structuredClone(found));
        return;
      }
      case "machine.rm": {
        const idx = this.machines.findIndex((m) => m.name === req.params.machine);
        if (idx < 0) { fail("machine_unknown", "unknown machine"); return; }
        const [removed] = this.machines.splice(idx, 1);
        reply({ removed: removed!.name });
        return;
      }
      case "machine.exec": {
        const home = this.homes[String(req.params.on)];
        if (home === undefined || "timeout_s" in req.params) { fail("unavailable", "unavailable"); return; }
        reply({ code: 0, stdout: Buffer.from(home).toString("base64"), stderr: "" });
        return;
      }
      case "doc.get":
        reply({ value: null, version: 0 });
        return;
      case "templates.list":
        reply({
          templates: this.templates.map((name) => ({ name, description: `${name} role`, command: name })),
        });
        return;
      case "events.subscribe":
        pipe.subscribed = true;
        reply({ seq: this.seq, terminals: structuredClone(this.terminals) });
        this.afterSnapshot?.();
        return;
      case "terminal.list": {
        const includeAll = Boolean(req.params.all);
        const visible = includeAll ? this.terminals : this.terminals.filter((t) => t.state === "live");
        reply({ terminals: structuredClone(visible), hidden_finished: 0, machines: structuredClone(this.machines) });
        return;
      }
      case "terminal.get": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) { fail("not_found", `no terminal ${String(req.params.terminal)}`); return; }
        reply(structuredClone(found));
        return;
      }
      case "terminal.read":
        reply({ text: `screen:${String(req.params.terminal)}:lines=${String(req.params.lines)}`, complete: true, how: "screen", why: null });
        return;
      case "terminal.send": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) { fail("not_found", "not_found"); return; }
        if (found.status?.state === "blocked" && !req.params.force) {
          fail("blocked", "terminal is blocked", "resolve permission prompt first");
          return;
        }
        setTimeout(() => reply({ turn: (found.turn ?? 0) + 1, started: true, status: "working" }), this.holdSendMs);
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
        if (!found) { fail("not_found", "not_found"); return; }
        const nextLabels = { ...found.labels };
        for (const [k, v] of Object.entries((req.params.labels as Record<string, string> | undefined) ?? {})) {
          if (v === "") delete nextLabels[k];
          else nextLabels[k] = v;
        }
        found.labels = nextLabels;
        reply(structuredClone(found));
        return;
      }
      case "terminal.keep": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) { fail("not_found", "not_found"); return; }
        found.keep = Boolean(req.params.keep);
        reply(structuredClone(found));
        return;
      }
      case "terminal.kill": {
        const found = this.terminals.find((t) => t.address === req.params.terminal);
        if (!found) { fail("not_found", "not_found"); return; }
        found.state = "finished";
        found.reason = "killed";
        reply(structuredClone(found));
        return;
      }
      case "terminal.rm": {
        const idx = this.terminals.findIndex((t) => t.address === req.params.terminal);
        if (idx < 0) { fail("not_found", "not_found"); return; }
        if (this.terminals[idx]!.state === "live") { fail("live", "terminal is still live"); return; }
        const [removed] = this.terminals.splice(idx, 1);
        reply({ removed: removed!.address });
        return;
      }
      case "file.read": {
        const key = `${String(req.params.on ?? "")}:${String(req.params.path)}`;
        const content = this.remoteFiles.get(key);
        if (content === undefined) { fail("not_found", "file not found"); return; }
        reply({ text: content, first: 1, last: 3, lines: 3 });
        return;
      }
      case "terminal.run": {
        if (typeof req.params.name === "string") {
          const n = req.params.name;
          if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(n) || /^t[0-9a-z]+$/.test(n)) {
            fail("invalid_params", `bad name "${n}": use 1-32 of a-z 0-9 - _ . starting with a letter or digit, not shaped like an id (t7)`);
            return;
          }
          if (this.terminals.some((t) => t.state === "live" && t.name === n)) {
            fail("name_taken", `name "${n}" is already in use`);
            return;
          }
        }
        const on = typeof req.params.on === "string" ? req.params.on : null;
        const seqNum = 99 + this.terminals.length;
        const address = on ? `${on}/t${seqNum}` : `t${seqNum}`;
        const created: HerdrTerminal = {
          address,
          argv: (req.params.argv as string[]) ?? [],
          cwd: (req.params.cwd as string) ?? "/home/yangshuo/project/OpenMausBot",
          cols: 120,
          rows: 36,
          state: "live",
          keep: Boolean(req.params.keep),
          labels: (req.params.labels as Record<string, string>) ?? {},
          name: (req.params.name as string | null) ?? null,
          turn: 0,
          reported: true,
          ...((req.params.argv as string[] | undefined)?.[0]?.startsWith("coordinator-")
            ? { template: (req.params.argv as string[])[0], argv: ["sh", "-c", "bash -lic 'exec claude'"] } : { status: { app: "codex", state: "working" } }),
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
    if (!this.closed) queueMicrotask(() => this.onWrite(line, this));
  }
  onLine(listener: (line: string) => void): void { this.lineCallbacks.push(listener); }
  onClose(listener: (error?: Error) => void): void { this.closeCallbacks.push(listener); }
  close(): void { this.closed = true; }
  deliver(line: string): void {
    if (!this.closed) for (const cb of this.lineCallbacks) cb(line);
  }
  triggerClose(error?: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const cb of this.closeCallbacks) cb(error);
  }
}

describe("discoverHerdrEndpoint & herdr-daemon", () => {
  it("prioritizes bundled resources/herdr-core/hc.exe on Windows and OpenMausBot bundle in WSL", () => {
    const bundled = "C:\\Program Files\\OpenMausBot\\resources\\herdr-core\\hc.exe";
    const standalone = "C:\\Users\\admin\\AppData\\Local\\Programs\\herdr-core\\hc.exe";
    expect(
      discoverHerdrEndpoint({
        platform: "win32",
        resourcesPath: "C:\\Program Files\\OpenMausBot\\resources",
        env: { LOCALAPPDATA: "C:\\Users\\admin\\AppData\\Local" },
        exists: (p) => p === bundled || p === standalone,
      }),
    ).toEqual({ kind: "command", command: bundled, args: ["connect"], hostKind: "win32-bridge" });

    const wslBundled = "/mnt/c/Users/admin/AppData/Local/Programs/openmausbot/resources/herdr-core/hc.exe";
    expect(
      discoverHerdrEndpoint({
        platform: "linux",
        env: { HOME: "/home/yangshuo", WSL_DISTRO_NAME: "Ubuntu-24.04" },
        exists: (p) => p === "/proc/sys/fs/binfmt_misc/WSLInterop" || p === "/mnt/c/Users" || p === wslBundled,
        readDir: () => ["admin"],
      }),
    ).toEqual({ kind: "command", command: wslBundled, args: ["connect"], hostKind: "win32-bridge" });
  });

  it("auto-starts herdr-core and registers missing wsl machine in ensureHerdrDaemon", async () => {
    const invoked: string[] = [];
    let daemonUp = false;
    const res = await ensureHerdrDaemon({
      platform: "win32",
      hcBinary: "C:\\app\\resources\\herdr-core\\hc.exe",
      runCommand: async (file, args) => {
        invoked.push(`${file} ${args.join(" ")}`);
        if (args[0] === "server" && args[1] === "status") {
          return daemonUp
            ? { code: 0, stdout: JSON.stringify({ pid: 4321, version: "0.1.22" }), stderr: "" }
            : { code: 1, stdout: "", stderr: "not running" };
        }
        if (args[0] === "server" && args[1] === "start") {
          daemonUp = true;
          return { code: 0, stdout: "{}", stderr: "" };
        }
        if (args[0] === "machine" && args[1] === "ls") {
          return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" };
        }
        if (file === "wsl.exe" && args[0] === "-l") {
          return { code: 0, stdout: "Ubuntu-24.04\r\n", stderr: "" };
        }
        if (file === "wsl.exe" && args[0] === "-d") {
          return { code: 0, stdout: "/home/yangshuo/.local/bin/hc\n", stderr: "" };
        }
        if (args[0] === "machine" && args[1] === "add") {
          return { code: 0, stdout: JSON.stringify({ name: "wsl" }), stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    });

    expect(res).toEqual({
      ok: true,
      hcBinary: "C:\\app\\resources\\herdr-core\\hc.exe",
      started: true,
      pid: 4321,
      version: "0.1.22",
      wslState: "connected",
    });
    expect(invoked.some((c) => c.includes("machine add --name wsl --via wsl.exe -d Ubuntu-24.04 --cd ~ -e sh -c"))).toBe(true);
  });

  it("speaks herdr-core binary framed protocol in resizeHerdrTerminal", async () => {
    const serverOut = new PassThrough();
    const clientSent: Buffer[] = [];
    let framed = false;

    const handleWrite = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      clientSent.push(buf);
      if (!framed) {
        const req = JSON.parse(buf.toString("utf8")) as { id: number; params: { framed?: boolean } };
        expect(req.params.framed).toBe(true);
        framed = true;
        serverOut.write(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { framed: true } })}\n`);
        return;
      }
      if (buf.readUInt32LE(0) === 0 && buf.readUInt8(4) === 0) {
        const len = buf.readUInt32LE(5);
        const attach = JSON.parse(buf.subarray(9, 9 + len).toString("utf8")) as {
          id: number;
          method: string;
          params: { terminal: string; cols: number; rows: number };
        };
        if (attach.method === "terminal.attach") {
          expect(attach.params).toMatchObject({ terminal: "wsl/t36", cols: 118, rows: 36 });
          const replyPayload = Buffer.from(
            JSON.stringify({ jsonrpc: "2.0", id: attach.id, result: { channel: 7, terminal: { cols: 118, rows: 36 } } }),
            "utf8",
          );
          const hdr = Buffer.alloc(9);
          hdr.writeUInt32LE(0, 0);
          hdr.writeUInt8(0, 4);
          hdr.writeUInt32LE(replyPayload.length, 5);
          serverOut.write(Buffer.concat([hdr, replyPayload]));
        }
      }
    };

    const applied = await resizeHerdrTerminal("hc.exe", "wsl/t36", 118, 36, {
      settleMs: 5,
      openRawStream: () => ({
        readable: serverOut,
        write: (chunk, cb) => { handleWrite(chunk); cb?.(); },
        close: () => { serverOut.end(); },
      }),
    });

    expect(applied).toEqual({ cols: 118, rows: 36 });
    const allSent = Buffer.concat(clientSent);
    // Verify FOCUS (ch=7, kind=4, len=1, [1]) and RESIZE (ch=7, kind=3, len=4, [118 u16le, 36 u16le]) were written.
    const expectedResize = Buffer.alloc(13);
    expectedResize.writeUInt32LE(7, 0);
    expectedResize.writeUInt8(3, 4);
    expectedResize.writeUInt32LE(4, 5);
    expectedResize.writeUInt16LE(118, 9);
    expectedResize.writeUInt16LE(36, 11);
    expect(allSent.includes(expectedResize)).toBe(true);
  });
});

describe("classifyHerdrProgram, deriveHerdrAttention, buildSpawnArgv & HerdrEventReducer", () => {
  it.each([
    ["claude", ["claude", "--model", "m", "--effort", "high"]],
    ["codex", ["codex", "--no-daemon", "--model", "m", "-c", 'model_reasoning_effort="high"']],
    ["agy", ["agy", "--model", "m", "--effort", "high"]],
  ])("starts %s on the model and thinking level picked", (program, argv) => {
    expect(buildSpawnArgv({ program, model: "m", effort: "high" })).toEqual(argv);
  });

  it("resolves program names, attention state, spawn argv, and reducer events", () => {
    expect(classifyHerdrProgram("claude-code", ["/bin/bash"])).toBe("claude");
    expect(classifyHerdrProgram(null, ["pwsh.exe", "-NoExit", "-Command", "& 'codex' '--no-daemon'"])).toBe("codex");
    expect(deriveHerdrAttention({ address: "wsl/t2m", state: "live", turn: 3, labels: { "herdr.seen": "2" }, status: { app: "claude-code", state: "idle" } }).attention).toBe("done");
    expect(buildSpawnArgv({ program: "codex", task: "Fix bug" })).toEqual(["codex", "--no-daemon", "Fix bug"]);
    expect(buildSpawnArgv({ program: "agy", task: "Audit routes" })).toEqual(["agy", "-i", "Audit routes"]);
    const wslClaude = buildSpawnArgv({ program: "claude" }, { loginShell: true });
    expect(wslClaude).toEqual(["bash", "-lic", 'exec "$@"', "omb", "claude", "--settings", CLAUDE_SETTINGS]);
    expect(buildSpawnArgv({ program: "claude --settings own.json" }, { loginShell: true }).slice(4)).toEqual(["claude", "--settings", "own.json"]);
    expect(buildSpawnArgv({ program: "claude" })).toEqual(["claude"]);
    expect(classifyHerdrProgram(null, wslClaude)).toBe("claude");
    expect(buildSpawnArgv({ program: "shell" }, { loginShell: true })).toEqual([]);
    expect(buildSpawnArgv({ program: "claude", template: "reviewer" }, { loginShell: true })).toEqual(["reviewer"]);

    const reducer = new HerdrEventReducer();
    reducer.reset({ seq: 5, terminals: [{ address: "t1", state: "live", cols: 80, rows: 24, keep: true, labels: {} }] });
    reducer.applyNotification({ method: "event", params: { seq: 6, type: "size", terminal: "t1", data: { cols: 132, rows: 42 } } });
    expect(reducer.getTerminal("t1")).toMatchObject({ cols: 132, rows: 42 });
  });
});

function bridge(fake: FakeHerdrCore, openTransport = fake.connect) {
  return createHerdrClient({
    endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" },
    openTransport,
  });
}

it("starts a terminal in the home folder its own machine names", async () => {
  const fake = new FakeHerdrCore();
  fake.homes = { wsl: "/home/ann", box: "/root" };
  const client = bridge(fake);
  await client.start();
  const startedIn = async (request: { cwd?: string; on?: string }) => {
    await client.spawn({ program: "shell", ...request });
    return fake.calls.findLast(({ method }) => method === "terminal.run")!.params.cwd;
  };
  expect(await startedIn({})).toBe("/home/ann");
  expect(await startedIn({ cwd: "~/repo" })).toBe("/home/ann/repo");
  expect(await startedIn({ cwd: "~", on: "box" })).toBe("/root");
  // herdr starts a terminal in the machine's home when it is given no folder.
  expect(await startedIn({ on: "silent" })).toBeUndefined();
  const runs = () => fake.calls.filter(({ method }) => method === "terminal.run").length, before = runs();
  await expect(client.spawn({ program: "shell", cwd: "~/repo", on: "silent" })).rejects.toThrow("silent");
  expect(runs()).toBe(before);
  await client.close();
});

it("waits for a message the core holds back while a person types, as it is still delivered", async () => {
  const fake = new FakeHerdrCore();
  fake.terminals = [{ address: "wsl/t1", state: "live" }];
  fake.holdSendMs = 80;
  const client = createHerdrClient({ endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }, openTransport: fake.connect, callTimeoutMs: 40 });
  await client.start();
  expect(await client.send("herdr:wsl:t1", { text: "yes", force: true })).toMatchObject({ ok: true });
  await client.close();
});

it.each(["missed", "reconnect"])("tells every listener the whole list after a resync: %s", async (how) => {
  const fake = new FakeHerdrCore();
  fake.terminals = [{ address: "wsl/t1", state: "live" }, { address: "wsl/t2", state: "live" }];
  const herdr = createHerdrClient({ endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" }, openTransport: fake.connect, reconnectInitialMs: 1 });
  const dataDir = mkdtempSync(join(tmpdir(), "herdr-resync-"));
  const host = createExternalAgentsHost({
    herdr, dataDir, pollMs: 0,
    agy: { close: async () => {}, listAgents: async () => ({ connected: true, agents: [], projects: [] }) } as never,
    sessions: { correlateTerminal: async () => null, listAgents: async () => [] } as never,
  });
  try {
    await host.start();
    await host.list();
    const lists: string[][] = [];
    host.subscribe(({ agents }) => { if (agents) lists.push(agents.map(({ id }) => id)); });
    fake.terminals = [{ address: "wsl/t2", state: "live" }];
    if (how === "missed") fake.pushNotification({ method: "missed", params: { seq: 20, terminals: fake.terminals } });
    else fake.dropSubscribers();
    await vi.waitFor(() => expect(lists.at(-1)).toEqual(["herdr:wsl:t2"]));
  } finally {
    await host.close();
    await removeTempDir(dataDir);
  }
});

it("counts a terminal as at work while one it started is, at any depth, but not for a plain shell left open", () => {
  const terminal = (address: string, state?: string, parent?: string) => ({ address, state: "live", parent, ...(state ? { status: { state } } : {}) }) as unknown as HerdrTerminal;
  const lead = terminal("t1", "done"), middle = terminal("t2", "done", "t1");
  expect(hasWorkingHelper(lead, [lead, middle, terminal("t3", "working", "t2")])).toBe(true);
  expect(hasWorkingHelper(lead, [lead, middle, terminal("t3", undefined, "t1"), terminal("t4", "working")])).toBe(false);
  expect(hasWorkingHelper(terminal("t5", "done", "t5"), [terminal("t5", "done", "t5")])).toBe(false);
});

it("says a Claude at work is compacting when its own hooks have said so, and not once it has stopped", async () => {
  const fake = new FakeHerdrCore(), labels = { "herdr.compacting": "manual" };
  fake.terminals = [
    { address: "wsl/t1", state: "live", labels, status: { app: "claude-code", state: "working" } }, { address: "wsl/t2", state: "live", labels, status: { app: "claude-code", state: "idle" } },
    { address: "wsl/t3", state: "live", labels: {}, status: { app: "claude-code", state: "working", msg: "compacting" } },
  ];
  const client = bridge(fake);
  try {
    await client.start();
    expect(client.getAgents().map(({ attention, compacting }) => [attention, compacting])).toEqual([["working", "manual"], ["idle", undefined], ["working", undefined]]);
  } finally {
    await client.close();
  }
});

it("tells a terminal at work from one that waits for what it started", async () => {
  const fake = new FakeHerdrCore();
  fake.terminals = [
    { address: "wsl/t1", state: "live", status: { state: "done" } }, { address: "wsl/t2", state: "live", parent: "wsl/t1", status: { state: "working" } },
  ];
  const client = bridge(fake);
  try {
    await client.start();
    expect(client.getAgents().map(({ attention, helping }) => [attention, helping])).toEqual([["working", true], ["working", undefined]]);
  } finally {
    await client.close();
  }
});

describe("createHerdrClient", () => {
  it("broadcasts layout changes without a terminal update", async () => {
    const fake = new FakeHerdrCore();
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-doc-"));
    const onBroadcast = vi.fn();
    const host = createExternalAgentsHost({ herdr: bridge(fake), dataDir, onBroadcast, pollMs: 0 });
    try {
      await host.start();
      fake.pushNotification({ method: "event", params: { seq: 11, type: "doc" } });
      expect(onBroadcast).toHaveBeenCalledWith(expect.objectContaining({ docsChanged: true }));
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("tells phones of a terminal the person opened once it has waited a minute, and names who started the others", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [
      { address: "wsl/t2", state: "live", title: "Fix the build", status: { state: "working" } },
      { address: "wsl/t3", state: "live", title: "Review", parent: "wsl/t2", status: { state: "blocked" } },
    ];
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-waits-"));
    const onWait = vi.fn();
    const host = createExternalAgentsHost({ herdr: bridge(fake), dataDir, onWait, pollMs: 0 });
    const status = (seq: number, state: string) => fake.pushNotification({ method: "event", params: { seq, type: "status", terminal: "wsl/t2", data: { status: { state } } } });
    try {
      await host.start();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      status(101, "blocked");
      vi.advanceTimersByTime(59_000);
      expect(onWait).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(onWait.mock.calls).toEqual([[{ kind: "terminal.waits", id: expect.any(String), agentId: "herdr:wsl:t2", title: "Fix the build" }]]);
      expect(host.endedWaits()).toEqual([]);
      status(102, "working");
      const { id } = onWait.mock.calls[0]![0];
      expect(onWait).toHaveBeenLastCalledWith({ kind: "notifications.read", threadId: "herdr:wsl:t2", ids: [id] });
      expect(host.endedWaits()).toEqual([id]);
    } finally {
      vi.useRealTimers();
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("names the terminal that started another one by its id, and tells whether it ends with that one", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "wsl/t2", state: "live" }, { address: "wsl/t3", state: "live", parent: "wsl/t2", die_with_parent: true }, { address: "wsl/t4", state: "live", parent: "wsl/t2", die_with_parent: false }];
    const client = bridge(fake);
    await client.start();
    expect(client.getAgents().map((agent) => [agent.id, agent.parent, agent.endsWithParent])).toEqual([
      ["herdr:wsl:t2", undefined, undefined], ["herdr:wsl:t3", "herdr:wsl:t2", true], ["herdr:wsl:t4", "herdr:wsl:t2", undefined],
    ]);
    await client.close();
  });

  it("knows a coordinator's worker by who started it or by the lead on its label, whoever leads now, and none that the person opened", async () => {
    const fake = new FakeHerdrCore();
    const at = (id: string, more: Partial<HerdrTerminal> = {}): HerdrTerminal => ({ address: `wsl/${id}`, state: "live", ...more });
    fake.terminals = [
      at("t1", { labels: { "herdr.role": "coordinator", "herdr.space": "sp" } }), at("flow", { labels: { "herdr.lead": "t1", "herdr.item": "W2" } }), at("direct", { parent: "wsl/t1" }), at("helper", { parent: "wsl/direct" }),
      at("t0", { state: "finished", labels: { "herdr.role": "former" } }), at("inherited", { parent: "wsl/t0", labels: { "herdr.lead": "wsl/t1" } }), at("left", { parent: "wsl/t0" }), at("orphan", { labels: { "herdr.lead": "t8" } }),
      at("next", { parent: "wsl/t1", labels: { "herdr.role": "appointee", "herdr.replaces": "wsl/t1" } }), at("heir", { parent: "wsl/t0", labels: { "herdr.role": "coordinator", "herdr.lead": "wsl/t0" } }),
      at("mine", { title: "评审：W2" }), at("mine2", { parent: "wsl/mine" }),
    ];
    const client = bridge(fake);
    await client.start();
    expect(client.getAgent("wsl/flow")!.parent).toBe("herdr:wsl:t1");
    expect(client.workersOf("wsl/t1").map(({ id }) => id)).toEqual(["flow", "direct", "inherited", "next"].map((id) => `herdr:wsl:${id}`));
    expect(client.getAgents().filter(({ dispatched }) => dispatched).map(({ id }) => id)).toEqual(["flow", "direct", "helper", "inherited", "left", "orphan", "next"].map((id) => `herdr:wsl:${id}`));
    await client.close();
  });

  it("uses the discovered WSL name for the PTY and for space documents", async () => {
    const fake = new FakeHerdrCore();
    fake.machines[0]!.name = "ubuntu";
    const herdr = bridge(fake);
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-name-"));
    const host = createExternalAgentsHost({ herdr, dataDir, pollMs: 0 });
    const writes: Record<string, unknown>[] = [];
    const workspace = createHerdrWorkspaceHost({
      herdrClient: herdr,
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.set") writes.push(params);
        return { version: 1, code: 1 } as T;
      },
    });
    try {
      await host.start();
      const space = await workspace.createSpace({ machine: "wsl", cwd: "/repo" });
      expect.soft(writes[0]?.on).toBe("ubuntu");
      expect.soft(JSON.stringify(writes[0]?.value)).toContain('"terminal":"t99"');
      expect.soft(space.tabs[0]?.root).toMatchObject({ terminalId: "ubuntu/t99", agentId: "herdr:wsl:t99" });
      expect(await host.ptyAddress!("herdr:wsl:t99")).toBe("ubuntu/t99");
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("names a terminal on a remote machine by an id with no slash, which still resolves to its address", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "lab/t42", state: "live", status: { state: "working" } }];
    const client = bridge(fake);
    await client.start();
    const detail = await client.getDetail("lab/t42");
    expect(detail?.agent.id).toBe("herdr:win32:lab:t42");
    expect(detail?.agent.terminalId).toBe("lab/t42");
    expect(await client.getDetail("herdr:win32:lab:t42")).toMatchObject({ agent: { id: "herdr:win32:lab:t42" } });
  });

  it("presses the phone's raw terminal keys by name, and leaves named ones as they are", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "t1", state: "live", status: { state: "blocked" } }];
    const client = bridge(fake);
    await client.start();
    await client.sendKeys("t1", ["\u001b", "\t", "\u0003", "\u001b[A", "\u001b[B", "\r", "1", "Enter"]);
    expect(fake.calls.find((call) => call.method === "terminal.keys")!.params.keys).toEqual(["esc", "tab", "ctrl+c", "up", "down", "enter", "1", "Enter"]);
    await client.close();
  });

  it("keeps the known task when a screen read times out and distinguishes a failed lookup", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "t1", state: "live", status: { state: "working" } }];
    const client = bridge(fake);
    await client.start();
    fake.failMethod = "terminal.read";
    expect.soft(await client.getDetail("t1")).toMatchObject({ agent: { attention: "working" } });
    fake.failMethod = "terminal.get";
    await expect(client.getDetail("t2")).rejects.toThrow("timed out");
    fake.failMethod = undefined;
    expect(await client.getDetail("t2")).toBeNull();
    await client.close();
  });

  it("disables lost tasks and never resolves their bindings to a restarted shell", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "wsl/t2", state: "live", status: { app: "codex", state: "working" } }];
    const herdr = bridge(fake);
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-lost-"));
    const sessions = createClaudeCodexSessionsAdapter({ wslHomeDir: dataDir, winHomeDir: dataDir });
    const host = createExternalAgentsHost({ herdr, sessions, dataDir, pollMs: 0 });
    const binding = { targetKind: "herdr", machine: "wsl", agentId: "herdr:wsl:t2", terminalId: "wsl/t2", program: "codex" } as const;
    try {
      await host.start();
      expect(await host.resolveAgent(binding)).toMatchObject({ program: "codex" });
      expect.soft(await host.resolveAgent({ ...binding, sessionId: "previous" })).toMatchObject({ id: binding.agentId });
      expect.soft(await host.resolveAgent({ ...binding, program: "shell" })).toMatchObject({ program: "codex" });
      fake.pushNotification({ method: "event", params: { seq: 11, type: "lost", terminal: "wsl/t2" } });
      expect.soft(herdr.getAgent(binding.agentId)).toMatchObject({ attention: "error", canSend: false, canKeys: false });
      await expect.soft(herdr.send(binding.agentId, "secret")).rejects.toThrow();
      fake.pushNotification({ method: "event", params: { seq: 12, type: "restarted", terminal: "wsl/t2", data: { address: "wsl/t2", state: "live", argv: ["bash"] } } });
      expect(await host.resolveAgent(binding)).toBeNull();
      expect(herdr.getAgent(binding.agentId)).toMatchObject({ program: "shell", canSend: true });
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("waits for machine discovery before closing during startup", async () => {
    const fake = new FakeHerdrCore();
    fake.machines[0]!.name = "ubuntu";
    fake.terminals = ["t1", "ubuntu/t1"].map(address => ({ address, state: "live" }));
    const herdr = bridge(fake);
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-start-"));
    const host = createExternalAgentsHost({ herdr, dataDir, pollMs: 0 });
    try {
      await Promise.all([host.start(), host.closeAgent("herdr:wsl:t1")]);
      expect(fake.terminals.map(t => t.address)).toEqual(["t1"]);
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("checks the daemon once for requests made together, and closes all pipes", async () => {
    const fake = new FakeHerdrCore();
    const ensure = vi.spyOn(daemon, "ensureHerdrDaemon").mockResolvedValue({ ok: true, started: false });
    const client = createHerdrClient({
      endpoint: { kind: "command", command: "fake", args: [], hostKind: "win32-bridge" },
      autoEnsureDaemon: true, openTransport: fake.connect,
    });
    try {
      await client.start();
      await Promise.all([client.listMachines(), client.listMachines()]);
      expect(ensure).toHaveBeenCalledTimes(2);
      await client.listMachines();
      expect(fake.connections).toHaveLength(3);
    } finally {
      ensure.mockRestore();
      await client.stop();
    }
    expect(fake.connections.every(c => c.closed)).toBe(true);
  });

  it("disposes failed and stopped command handshakes", async () => {
    const fake = new FakeHerdrCore();
    const failed = new FakePipe((line, pipe) => pipe.deliver(JSON.stringify({ id: JSON.parse(line).id, error: { message: "failed" } })));
    const client = bridge(fake, () => failed);
    await expect(client.listMachines()).rejects.toThrow("failed");
    expect.soft(failed.closed).toBe(true);
    const pending = bridge(fake);
    const result = pending.listMachines();
    await pending.stop();
    await expect(result).rejects.toThrow();
    expect(fake.connections.every(c => c.closed)).toBe(true);
  });

  it("applies a deletion delivered alongside the subscription snapshot", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "t1", state: "live" }];
    fake.afterSnapshot = () => fake.pushNotification({ method: "event", params: { seq: 11, type: "removed", terminal: "t1" } });
    const client = bridge(fake);
    await client.start();
    expect(await client.listAgents()).toEqual([]);
    await client.close();
  });

  it("takes the terminals a coordinator's flow opened out of the split they were put in, for good, and gives the rest their room", async () => {
    const fake = new FakeHerdrCore();
    const inSpace = (id: string, labels: Record<string, string> = {}, more: Partial<HerdrTerminal> = {}): HerdrTerminal => ({ address: `wsl/${id}`, state: "live", labels: { "herdr.space": "sp", ...labels }, ...more });
    fake.terminals = [
      inSpace("lead", { "herdr.role": "coordinator" }), inSpace("write", { "herdr.item": "W2", "herdr.lead": "lead" }), inSpace("review", { "herdr.item": "W2", "herdr.lead": "lead", "herdr.for": "write" }),
      inSpace("ended", { "herdr.item": "W1", "herdr.lead": "lead" }, { state: "finished" }), inSpace("mine"),
    ];
    const pane = (terminal: string, more = {}) => ({ id: `pane-${terminal}`, type: "block", size: { weight: 0.5 }, content: { terminal }, ...more });
    const row = (id: string, ...children: object[]) => ({ id, type: "row", size: { weight: 0.5 }, children });
    let version = 1, value: unknown = { spaces: [{ id: "sp", name: "A", tabs: [
      { id: "tab", name: "", root: row("s1", pane("lead"), row("s2", pane("write"), row("s3", pane("review", { minimized: true }), pane("mine")))) }, { id: "old", name: "", root: pane("ended") },
    ] }] };
    const herdr = bridge(fake), writes = vi.fn();
    const workspace = createHerdrWorkspaceHost({
      herdrClient: herdr,
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return (params.on === "wsl" ? { value: structuredClone(value), version } : { value: null, version: 0 }) as T;
        if (method !== "doc.set") return { code: 1 } as T;
        writes();
        value = params.value;
        return { version: ++version } as T;
      },
    });
    const shown = async () => {
      const [space] = (await workspace.listSpaces()).spaces;
      return { space: space!, tabs: space!.tabs.map(({ id, root }) => [id, collectHerdrLeafPanes(root).map(({ terminalId }) => terminalId)]) };
    };
    await herdr.start();
    const { space, tabs } = await shown();
    expect(tabs).toEqual([["wsl/tab", ["wsl/lead", "wsl/mine"]]]);
    expect(space.tabs[0]!.root).toMatchObject({ kind: "split", id: "wsl/s1", direction: "row", ratio: 0.5, first: { id: "wsl/pane-lead" }, second: { kind: "leaf", id: "wsl/pane-mine" } });
    expect(JSON.stringify(value)).not.toMatch(/write|review|ended/);
    await shown();
    expect(writes).toHaveBeenCalledTimes(1);

    const late = { kind: "leaf" as const, id: "wsl/late", terminalId: "wsl/review", agentId: "herdr:wsl:review" };
    const saved = await workspace.updateSpace(space.id, { version, tabs: [...space.tabs, { id: "wsl/new", title: "", root: late }] });
    expect(saved.tabs).toEqual(space.tabs);
    expect((await shown()).tabs).toEqual(tabs);
    expect(fake.calls.map(({ method }) => method).filter((method) => /\.(kill|rm|keys|interrupt)$/.test(method))).toEqual([]);
    await herdr.close();
  });

  it("clears panes removed during startup or already gone when closed before listing spaces", async () => {
    const fake = new FakeHerdrCore();
    fake.machines = [];
    fake.terminals = [{ address: "t1", state: "live" }];
    fake.afterSnapshot = () => fake.pushNotification({ method: "event", params: { seq: 11, type: "removed", terminal: "t1" } });
    const herdr = bridge(fake);
    const tabs = ["t1", "t2"].map(terminal => ({ id: terminal, root: { type: "block", content: { terminal } } }));
    let value: unknown = { spaces: [{ id: "a", tabs }] };
    const workspace = createHerdrWorkspaceHost({
      herdrClient: herdr,
      rpcCall: async <T>(method: string, params: Record<string, unknown>) => {
        if (method === "doc.get") return { value, version: 1 } as T;
        if (method !== "doc.set") throw new Error(method);
        await new Promise(resolve => setImmediate(resolve));
        value = params.value;
        return { version: 2 } as T;
      },
    });
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-removed-"));
    const host = createExternalAgentsHost({ herdr, workspace, dataDir, pollMs: 0 });
    try {
      expect.soft((await host.listSpaces()).spaces[0]?.tabs.map(t => t.id)).toEqual(["t2"]);
      await host.closeAgent("herdr:win32:t2");
      expect((await host.listSpaces()).spaces[0]?.tabs).toEqual([]);
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("reports a finished terminal removed by another client while pruning", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "t3", state: "finished" }];
    const client = bridge(fake);
    await client.start();
    const listener = vi.fn();
    client.subscribe(listener);
    fake.failMethod = "terminal.rm";
    fake.failKind = "not_found";
    await client.pruneFinished();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ removedId: "herdr:win32:t3" }));
    await client.close();
  });

  it("never redirects a missing Windows terminal to its WSL namesake", async () => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "wsl/t1", state: "live" }];
    const client = bridge(fake);
    await client.start();
    expect.soft(await client.getDetail("herdr:win32:t1")).toBeNull();
    await client.closeAgent("t1");
    expect(fake.terminals.map(t => t.address)).toEqual(["wsl/t1"]);
    await client.close();
  });
  it.each(["claude-code", "codex"])("marks a completed %s turn seen and broadcasts idle without reading the attached terminal", async (app) => {
    const fake = new FakeHerdrCore();
    fake.terminals = [{ address: "wsl/t2", state: "live", turn: 3, status: { app, state: "done" } }];
    const herdr = createHerdrClient({
      endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" },
      openTransport: fake.connect,
    });
    const dataDir = mkdtempSync(join(tmpdir(), "herdr-seen-"));
    const sessions = createClaudeCodexSessionsAdapter({ wslHomeDir: dataDir, winHomeDir: dataDir });
    const host = createExternalAgentsHost({ herdr, sessions, dataDir, pollMs: 0 });
    const id = "herdr:wsl:t2";
    try {
      await host.start();
      expect(herdr.getAgent(id)?.unreadDone).toBe(true);
      const updates: unknown[] = [];
      host.subscribe(({ agent }) => updates.push(agent));
      await host.markSeen(id, { seenTurn: 3 });
      expect(fake.terminals[0]?.labels?.["herdr.seen"]).toBe("3");
      await expect.poll(() => updates).toContainEqual(expect.objectContaining({ id, attention: "idle", unreadDone: false }));
      expect(fake.calls.map((call) => call.method)).not.toContain("terminal.read");
    } finally {
      await host.close();
      await removeTempDir(dataDir);
    }
  });

  it("supports fleet watching, cols/rows/keep projection, close, prune, resize, label, templates, and machines", async () => {
    const fake = new FakeHerdrCore();
    fake.templates = ["claude-worker", "reviewer"];
    fake.remoteFiles.set("wsl:.config/herdr-core/templates/codex-worker.md", "---\ncommand: codex --no-daemon\n---\n");
    fake.terminals = [
      {
        address: "t1",
        argv: ["powershell.exe"],
        cwd: "C:\\Users\\admin",
        cols: 120,
        rows: 34,
        keep: true,
        state: "live",
        turn: 0,
        reported: false,
        labels: { "herdr.space": "sp-win", "herdr.tab": "tb-win", "herdr.role": "coordinator", where: "~ / ~" },
      },
      { address: "wsl/t2w", argv: ["/home/yangshuo/.local/bin/hc", "wait", "docs", "--timeout", "1800"], state: "live", turn: 0, labels: {} },
      { address: "wsl/t2x", argv: ["/bin/bash"], foreground: { pid: 5, name: "hc", argv: ["hc", "wait", "docs"], cwd: "/" }, state: "live", turn: 0, labels: {} },
      {
        address: "wsl/t2j",
        argv: ["/bin/bash"],
        cwd: "/home/yangshuo/project/OpenMontage",
        cols: 56,
        rows: 30,
        keep: true,
        foreground: { pid: 4983, name: "agy", argv: ["agy"], cwd: "/home/yangshuo/project/OpenMontage" },
        state: "live",
        turn: 1,
        reported: true,
        status: { app: "antigravity", state: "working", msg: "Tdd Todo 沙盒" },
        labels: { "herdr.seen": "1", "herdr.space": "sp62a", "herdr.tab": "tb060" },
      },
      {
        address: "wsl/t2t",
        argv: ["/bin/bash"],
        cwd: "/home/yangshuo/project/StoraGent",
        state: "live",
        keep: true,
        turn: 2,
        reported: true,
        status: { app: "claude-code", state: "blocked", kind: "permission", msg: "Allow bash command?" },
        labels: { "herdr.seen": "1" },
      },
      {
        address: "wsl/t0dead",
        argv: ["/bin/bash"],
        cwd: "/tmp",
        state: "finished",
        reason: "exited",
        labels: {},
      },
    ];

    const resizedCalls: Array<{ terminal: string; cols: number; rows: number }> = [];
    const client = createHerdrClient({
      endpoint: { kind: "command", command: "hc.exe", args: ["connect"], hostKind: "win32-bridge" },
      openTransport: fake.connect,
      resizeTerminal: async (terminal, cols, rows) => {
        resizedCalls.push({ terminal, cols, rows });
        return { cols, rows };
      },
      reconnectInitialMs: 20,
      reconnectMaxMs: 50,
    });

    await client.start();
    expect(client.isConnected()).toBe(true);
    expect(client.getAgents()).toHaveLength(4);
    expect(client.getAgents().map((agent) => agent.terminalId)).not.toContain("wsl/t2w");
    expect(client.getAgent("herdr:win32:t1")).toMatchObject({ coordinator: true });

    const agy = client.getAgent("herdr:wsl:t2j");
    expect(agy).toMatchObject({
      id: "herdr:wsl:t2j",
      cols: 56,
      rows: 30,
      keep: true,
      terminalId: "wsl/t2j",
    });

    // Resize updates cached cols/rows and resolves herdr:wsl:* address to wsl/t2j
    const resized = await client.resizeAgent("herdr:wsl:t2j", 118, 38);
    expect(resized).toEqual({ ok: true, cols: 118, rows: 38 });
    expect(resizedCalls).toEqual([{ terminal: "wsl/t2j", cols: 118, rows: 38 }]);
    expect(client.getAgent("herdr:wsl:t2j")).toMatchObject({ cols: 118, rows: 38 });

    // Label updates custom title, space, and keep toggle
    const relabeled = await client.labelAgent("herdr:wsl:t2j", {
      title: "Montage Primary",
      space: "Core Backend",
      keep: false,
    });
    expect(relabeled).toMatchObject({
      title: "Montage Primary",
      named: true,
      space: "wsl/Core Backend",
      keep: false,
    });

    // Blocked guard + force send
    await expect(client.send("herdr:wsl:t2t", "continue")).rejects.toBeInstanceOf(HerdrRpcError);
    expect((await client.send("herdr:wsl:t2t", { text: "yes", force: true })).ok).toBe(true);

    // Close live kept terminal: keep:false -> kill -> rm
    const closeRes = await client.closeAgent("herdr:wsl:t2t");
    expect(closeRes).toEqual({ ok: true, removed: "wsl/t2t" });
    expect(client.getAgent("herdr:wsl:t2t")).toBeNull();

    // Prune removes only finished terminals (wsl/t0dead), preserving live ones
    const pruned = await client.pruneFinished();
    expect(pruned).toEqual({ ok: true, removed: ["wsl/t0dead"] });
    expect(client.getAgents()).toHaveLength(3);

    // Templates and machine management
    const templates = await client.listTemplates();
    expect(templates.map((t) => t.name)).toEqual(["claude-worker", "reviewer"]);

    const addedMachine = await client.manageMachine({ action: "add", name: "gpu-box", target: "ubuntu@10.0.0.8" });
    expect(addedMachine.ok).toBe(true);
    expect(addedMachine.machines.map((m) => m.name)).toEqual(["wsl", "gpu-box"]);

    const removedMachine = await client.manageMachine({ action: "rm", name: "gpu-box" });
    expect(removedMachine.removed).toBe("gpu-box");
    expect((await client.listMachines()).map((m) => m.name)).toEqual(["wsl"]);

    // Spawn respects explicit keep: false and valid core name
    const spawned = await client.spawn({
      machine: "wsl",
      program: "codex",
      name: "worker-1",
      task: "Write unit tests",
      keep: false,
    });
    expect(spawned.agent?.keep).toBe(false);
    expect(spawned.agent?.title).toBe("worker-1");
    expect(spawned.agent?.named).toBe(true);

    // Spawn with Chinese/non-slug folder name ("分子计算") omits invalid params.name and preserves herdr.title
    const cnSpawn = await client.spawn({
      machine: "wsl",
      program: "claude",
      name: "分子计算",
      space: "分子计算",
    });
    const lastRunCall = [...fake.calls].reverse().find((c) => c.method === "terminal.run");
    expect(lastRunCall?.params.name).toBeUndefined();
    expect(lastRunCall?.params.labels).toMatchObject({
      "herdr.title": "分子计算",
      "herdr.space": "分子计算",
    });
    expect(cnSpawn.agent).toMatchObject({
      title: "分子计算",
      space: "wsl/分子计算",
    });

    const led = await client.spawn({ machine: "wsl", program: "claude", template: "coordinator-claude", model: "claude-opus-5-6", effort: "high" });
    const ledRun = [...fake.calls].reverse().find((c) => c.method === "terminal.run")!;
    expect(ledRun.params.argv).toEqual(["coordinator-claude"]);
    expect(ledRun.params.env).toMatchObject({ OMB_MODEL: "claude-opus-5-6", OMB_EFFORT: "high" });
    expect(led.agent).toMatchObject({ coordinator: true, chosenModel: { model: "claude-opus-5-6", effort: "high", turn: 0 } });
    // The login shell its template starts through is not taken for a plain one.
    expect(led.agent).toMatchObject({ program: "claude", starting: true });

    await client.stop();
    expect(client.isConnected()).toBe(false);
  });

  it("pruneFinished preserves finished coordinator and former terminals", async () => {
    const removed: string[] = [];
    const terminals = [
      { address: "wsl/t-dead", state: "finished", labels: { "herdr.space": "sp1" } },
      { address: "wsl/t-coord", state: "finished", labels: { "herdr.space": "sp1", "herdr.role": "coordinator" } },
      { address: "wsl/t-former", state: "finished", labels: { "herdr.space": "sp1", "herdr.role": "former" } },
    ];
    const client = createHerdrClient({
      endpoint: { kind: "command", command: "fake", args: [], hostKind: "win32-bridge" },
      autoEnsureDaemon: false,
      openTransport: () => {
        let onLine = (_line: string) => {};
        return {
          writeLine: (line) => {
            const { id, method, params } = JSON.parse(line);
            const result = method === "hello" ? { generation: 1, version: "0.1.22", core: { id: "c", name: "c" }, framed: false, methods: [], features: [] }
              : method === "terminal.list" ? { terminals }
                : method === "terminal.rm" ? (removed.push(String(params.terminal)), { removed: params.terminal })
                  : {};
            queueMicrotask(() => onLine(JSON.stringify({ jsonrpc: "2.0", id, result })));
          },
          onLine: (fn) => { onLine = fn; },
          onClose: () => {},
          close: () => {},
        };
      },
    });
    const res = await client.pruneFinished();
    expect(res).toEqual({ ok: true, removed: ["wsl/t-dead"] });
    expect(removed).toEqual(["wsl/t-dead"]);
    await client.stop();
  });
});
