import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";
import * as bridge from "../host/herdr-pty-bridge.ts";
import { createUpgrades } from "./upgrades.ts";
import { mkdirSync, mkdtempSync, readFileSync, truncateSync, appendFileSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { dispatchRoutes } from "./table.ts";
import { createExternalAgentsRoutes, selectScreenSteps, type ExternalAgentsRouteHost } from "./external-agents.ts";
import type { ExternalAgentRecord, ExternalAgentUpdatedEvent } from "../../shared/external-agents.ts";

const servers: Server[] = [];
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length) {
    await removeTempDir(tempDirs.pop()!);
  }
});

const sampleAgent: ExternalAgentRecord = {
  id: "herdr:wsl/t2",
  source: "herdr",
  machine: "wsl",
  program: "claude",
  title: "Claude Worker",
  attention: "working",
  terminalId: "wsl/t2",
  turn: 5,
  updatedAt: "2026-11-27T06:00:00.000Z",
  canSend: true,
  canKeys: true,
  canInterrupt: true,
};

async function startFixture(authOverride?: RequestAuth, threadMachine?: (threadId: string) => Promise<{ machine: string; cwd?: string } | null>) {
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const host: ExternalAgentsRouteHost = {
    list: vi.fn(async () => ({ agents: [sampleAgent], herdrConnected: true, agyConnected: true })),
    readDetail: vi.fn(async (id: string) =>
      id === sampleAgent.id ? { agent: sampleAgent, screenText: "Running vitest...", steps: [] } : null,
    ),
    send: vi.fn(async (_id, req) => ({ ok: true, started: true, status: req.text })),
    sendKeys: vi.fn(async () => ({ ok: true, turn: 5 })),
    interrupt: vi.fn(async () => ({ ok: true, outcome: "sent" })),
    markSeen: vi.fn(async () => ({ ok: true })),
    adopt: vi.fn(async (_id, req) => ({ ok: true, botId: req.botId ?? "bot-1", threadId: "thread-99" })),
    spawn: vi.fn(async (req) => ({ ok: true, terminalId: "wsl/t9", firstMessageSent: Boolean(req.task) })),
    revealInExplorer: vi.fn(async (opts) => ({ ok: true, revealedPath: opts.path ?? opts.cwd })),
    resolveFile: vi.fn(async () => ({ ok: true, found: false, isDir: false, machine: "wsl", cwd: "", path: "", absolutePath: "", title: "" })),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  const upgrades = createUpgrades();
  const routes = [createExternalAgentsRoutes(host, upgrades, { threadMachine })];
  const handle: Parameters<typeof upgrades.attach>[1] = async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth: RequestAuth = authOverride ?? ({ kind: "loopback", scopes: ["admin", "client"] } as RequestAuth);
    const handled = await dispatchRoutes(routes, {
      req,
      res,
      url,
      path: url.pathname,
      method: req.method ?? "GET",
      auth,
      json,
      readBody,
    });
    if (!handled) json(res, 404, { error: "not found" });
  };
  const server = createServer(handle);
  upgrades.attach(server, handle);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, host };
}

describe("external-agents routes", () => {
  it("accepts the full PTY grid on resize and rejects invalid dimensions", async () => {
    const { base, host } = await startFixture();
    host.resizeAgent = vi.fn(async (_id, size) => ({ ok: true, ...size }));
    const resize = (cols: number, rows: number) => fetch(base + "/api/external-agents/t1/resize", {
      method: "POST", body: JSON.stringify({ cols, rows }),
    });
    expect(await (await resize(20, 8)).json()).toEqual({ ok: true, cols: 20, rows: 8 });
    expect(await (await resize(500, 300)).json()).toEqual({ ok: true, cols: 500, rows: 300 });
    for (const [cols, rows] of [[19, 8], [20, 7], [501, 300], [500, 301], [40, 10.5]]) {
      expect((await resize(cols, rows)).status).toBe(400);
    }
    expect(host.resizeAgent).toHaveBeenCalledTimes(2);
  });

  it("preserves the PTY grid on WebSocket attach", async () => {
    const { base, host } = await startFixture();
    host.ptyAddress = async () => "wsl/t1";
    const attach = vi.spyOn(bridge, "attachHerdrPtyWebSocket").mockImplementation(async ws => {
      ws.close();
      return { close: vi.fn() };
    });
    try {
      const ws = new WebSocket(base.replace("http:", "ws:") + "/api/external-agents/t1/pty-stream?cols=20&rows=300");
      await once(ws, "close");
      expect(attach).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cols: 20, rows: 300 }));
    } finally {
      attach.mockRestore();
    }
  });

  it("streams a workspace video through its last byte and rejects ranges past EOF", async () => {
    const cwd = makeTempDir("video-"), path = join(cwd, "capture.mp4");
    writeFileSync(path, "");
    truncateSync(path, 31 * 1024 * 1024);
    appendFileSync(path, "tail");
    const { base, host } = await startFixture();
    const { createHerdrWorkspaceHost } = await import("../host/herdr-workspace.ts");
    host.readRawFile = createHerdrWorkspaceHost({ herdrClient: { endpoint: vi.fn(), listAgents: vi.fn(), listMachines: vi.fn(), spawn: vi.fn(), labelAgent: vi.fn(), announceClosing: vi.fn(), closeAgent: vi.fn(), wslMachineName: "wsl" }, rpcCall: vi.fn() }).readRawFile;
    const url = base + "/api/external-agents/fs/raw?" + new URLSearchParams({ cwd, path });
    const tail = await fetch(url, { headers: { Range: "bytes=-4" } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get("content-range")).toBe("bytes 32505856-32505859/32505860");
    expect(await tail.text()).toBe("tail");
    expect((await fetch(url, { headers: { Range: "bytes=32505860-" } })).status).toBe(416);
    const full = await fetch(url);
    expect(full.headers.get("content-length")).toBe("32505860");
    await full.body?.cancel();
  });

  it("fills a ~/ reference's machine and cwd from the thread's engine, and keeps what the request gave", async () => {
    const threadMachine = vi.fn(async (id: string) => (id === "t1" ? { machine: "wsl", cwd: "/home/u/bot" } : null));
    const { base, host } = await startFixture(undefined, threadMachine);
    const post = (body: unknown) => fetch(`${base}/api/external-agents/fs/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    expect((await post({ rawRef: "~/p/a.md", threadId: "t1" })).status).toBe(200);
    expect(host.resolveFile).toHaveBeenLastCalledWith({ rawRef: "~/p/a.md", machine: "wsl", cwd: "/home/u/bot" });
    await post({ rawRef: "~/p/a.md", threadId: "t1", cwd: "C:\\kb" });
    expect(host.resolveFile).toHaveBeenLastCalledWith({ rawRef: "~/p/a.md", machine: "wsl", cwd: "C:\\kb" });
    await post({ rawRef: "~/p/a.md", threadId: "t1", machine: "win32" });
    expect(host.resolveFile).toHaveBeenLastCalledWith({ rawRef: "~/p/a.md", machine: "win32" });
    await post({ rawRef: "~/p/a.md", threadId: "t2" });
    expect(host.resolveFile).toHaveBeenLastCalledWith({ rawRef: "~/p/a.md" });
    expect((await post({ rawRef: "~/p/a.md", threadId: "x".repeat(201) })).status).toBe(400);
  });

  it("serves list, URL-encoded screen detail, send, keys, interrupt, seen, adopt, and spawn", async () => {
    const { base, host } = await startFixture();

    const listRes = await fetch(`${base}/api/external-agents`);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({
      agents: [sampleAgent],
      herdrConnected: true,
      agyConnected: true,
    });

    const encodedId = encodeURIComponent("herdr:wsl/t2");
    const screenRes = await fetch(`${base}/api/external-agents/${encodedId}/screen`);
    expect(screenRes.status).toBe(200);
    expect(await screenRes.json()).toMatchObject({ screenText: "Running vitest..." });

    const missingRes = await fetch(`${base}/api/external-agents/unknown-id/screen`);
    expect(missingRes.status).toBe(404);

    const sendRes = await fetch(`${base}/api/external-agents/${encodedId}/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Continue phase 2", force: true }),
    });
    expect(sendRes.status).toBe(200);
    expect(host.send).toHaveBeenCalledWith("herdr:wsl/t2", { text: "Continue phase 2", force: true });

    const keysRes = await fetch(`${base}/api/external-agents/${encodedId}/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keys: ["Enter"] }),
    });
    expect(keysRes.status).toBe(200);
    expect(host.sendKeys).toHaveBeenCalledWith("herdr:wsl/t2", { keys: ["Enter"] });

    const longPastePath = "C:\\Users\\admin\\AppData\\Local\\Temp\\openmausbot-clipboard\\paste-1796090000000-a1b2c3d4.png ";
    const longKeysRes = await fetch(`${base}/api/external-agents/${encodedId}/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keys: [longPastePath] }),
    });
    expect(longKeysRes.status).toBe(200);
    expect(host.sendKeys).toHaveBeenCalledWith("herdr:wsl/t2", { keys: [longPastePath] });

    const interruptRes = await fetch(`${base}/api/external-agents/${encodedId}/interrupt`, { method: "POST" });
    expect(interruptRes.status).toBe(200);
    expect(host.interrupt).toHaveBeenCalledWith("herdr:wsl/t2");

    const adoptRes = await fetch(`${base}/api/external-agents/${encodedId}/adopt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "chief", title: "WSL Claude" }),
    });
    expect(adoptRes.status).toBe(200);
    expect(await adoptRes.json()).toEqual({ ok: true, botId: "chief", threadId: "thread-99" });

    const spawnRes = await fetch(`${base}/api/external-agents/spawn`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ machine: "wsl", program: "codex", task: "Audit repo", space: "OpenMausBot" }),
    });
    expect(spawnRes.status).toBe(200);
    expect(await spawnRes.json()).toEqual({ ok: true, terminalId: "wsl/t9", firstMessageSent: true });
  });

  function postAction(base: string, action: string, body?: unknown) {
    return fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("rejects a negative send receipt without echoing the command", async () => {
    const { base, host } = await startFixture();
    const text = "private draft";
    vi.mocked(host.send).mockResolvedValueOnce({ ok: false, status: `Command failed: codex exec resume session "${text}"` });

    const res = await postAction(base, "send", { text });
    expect(host.send).toHaveBeenCalledOnce();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "The external agent did not accept the message." });
  });

  it("rejects unsupported keys and a failed interrupt", async () => {
    const { base, host } = await startFixture();
    vi.mocked(host.sendKeys).mockResolvedValueOnce({ ok: false, status: "unsupported" });
    vi.mocked(host.interrupt).mockResolvedValueOnce({ ok: false, outcome: "stop_failed" });

    const keys = await postAction(base, "keys", { keys: ["Enter"] });
    const interrupt = await postAction(base, "interrupt");
    expect(host.sendKeys).toHaveBeenCalledOnce();
    expect(host.interrupt).toHaveBeenCalledOnce();
    expect([keys.status, interrupt.status]).toEqual([409, 409]);
    expect(await keys.json()).toEqual({ error: "The external agent did not accept the keystrokes." });
    expect(await interrupt.json()).toEqual({ error: "The external agent did not accept the stop request." });
  });

  it("accepts a queued send without a started flag", async () => {
    const { base, host } = await startFixture();
    const receipt = { ok: true, turn: 6, started: null, status: "queued" };
    vi.mocked(host.send).mockResolvedValueOnce(receipt);

    const res = await postAction(base, "send", { text: "Continue" });
    expect(host.send).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(receipt);
  });

  it("sends a transcript pane its last 200 steps, each with its own index", async () => {
    const { base, host } = await startFixture();
    const steps = Array.from({ length: 2_000 }, (_, index) => ({ index, role: "assistant" as const, summary: `step ${index}` }));
    vi.mocked(host.readDetail).mockResolvedValueOnce({ agent: sampleAgent, screenText: "", steps });
    const body = await (await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen`)).json() as { steps: Array<{ index: number }> };
    expect(body.steps.map((step) => step.index)).toEqual(steps.slice(-200).map((step) => step.index));
  });

  it("asks for what is at hand only when a conversation is being opened", async () => {
    const { base, host } = await startFixture();
    vi.mocked(host.readDetail).mockResolvedValue({ agent: sampleAgent, steps: [], recentOnly: true });
    const url = `${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen`;
    expect(await (await fetch(`${url}?quick=1`)).json()).toMatchObject({ recentOnly: true });
    await fetch(url);
    expect(vi.mocked(host.readDetail).mock.calls).toEqual([[sampleAgent.id, undefined, true], [sampleAgent.id, undefined, false]]);
  });

  it("sends the steps from the caller's last step on, or the last 200 when that step is gone", async () => {
    const { base, host } = await startFixture();
    const steps = Array.from({ length: 300 }, (_, index) => ({ index, role: "assistant" as const, summary: `step ${index}` }));
    const screen = async (after: string) => {
      vi.mocked(host.readDetail).mockResolvedValueOnce({ agent: sampleAgent, screenText: "", steps });
      const res = await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen?after=${after}`);
      return ((await res.json()) as { steps: Array<{ index: number }> }).steps.map((step) => step.index);
    };
    expect(await screen("297")).toEqual([297, 298, 299]);
    expect(await screen("5000")).toEqual(steps.slice(-200).map((step) => step.index));
  });

  it("sends the 200 steps before the caller's first one, and a subagent's own steps", async () => {
    const { base, host } = await startFixture();
    const steps = Array.from({ length: 300 }, (_, index) => ({ index, role: "assistant" as const, summary: `step ${index}` }));
    vi.mocked(host.readDetail).mockResolvedValue({ agent: sampleAgent, screenText: "", steps });
    const screen = async (query: string) => {
      const res = await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen?${query}`);
      return ((await res.json()) as { steps: Array<{ index: number }> }).steps.map((step) => step.index);
    };
    expect(await screen("before=250")).toEqual(steps.slice(50, 250).map((step) => step.index));
    expect(await screen("before=3&limit=2")).toEqual([1, 2]);
    expect(await screen("before=0")).toEqual([]);
    await screen("subagent=a1&before=5");
    expect(host.readDetail).toHaveBeenLastCalledWith(sampleAgent.id, "a1", false);
  });

  it("returns a terminal's commands, and 404 for what takes none", async () => {
    const { base, host } = await startFixture();
    const commands = [{ text: "/model", about: "换模型", group: "builtin" as const, tap: "send" as const }];
    host.readCommands = vi.fn(async (id: string) => (id === sampleAgent.id ? { commands } : null));
    const get = (id: string) => fetch(`${base}/api/external-agents/${encodeURIComponent(id)}/commands`);
    expect(await (await get(sampleAgent.id)).json()).toEqual({ commands });
    expect((await get("agy-desktop:win32:c1")).status).toBe(404);
  });

  it("returns an image's bytes by ref, and 404 when the host has none", async () => {
    const { base, host } = await startFixture();
    host.readImage = vi.fn(async (_id: string, ref: string) => ref === "12-0" ? { bytes: Buffer.from([1, 2]), mimeType: "image/png" } : undefined);
    const get = (query: string) => fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/image?${query}`);
    const ok = await get("ref=12-0&subagent=a1");
    expect([ok.status, ok.headers.get("content-type"), ok.headers.get("x-content-type-options")]).toEqual([200, "image/png", "nosniff"]);
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(Buffer.from([1, 2]));
    expect(host.readImage).toHaveBeenLastCalledWith(sampleAgent.id, "12-0", "a1");
    expect((await get("ref=9-9")).status).toBe(404);
    expect((await get("")).status).toBe(404);
  });

  it("preserves recent user/assistant conversation messages on initial /screen when >200 trailing tool steps follow", async () => {
    const { base, host } = await startFixture();
    const steps = [
      { index: 0, role: "user" as const, summary: "Start task", content: "Start task" },
      { index: 1, role: "assistant" as const, summary: "Working plan", content: "Here is the plan." },
      ...Array.from({ length: 250 }, (_, i) => ({
        index: i + 2,
        role: (i % 2 === 0 ? "assistant" : "tool") as "assistant" | "tool",
        summary: i % 2 === 0 ? "Tool call: read_file" : "Partial read",
        ...(i % 2 === 0 ? { toolName: "read_file" } : { content: "line content" }),
      })),
    ];

    vi.mocked(host.readDetail).mockResolvedValueOnce({ agent: sampleAgent, screenText: "", steps });
    const initialBody = await (await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen`)).json() as {
      steps: Array<{ index: number }>;
    };
    expect(initialBody.steps.map((s) => s.index).slice(0, 2)).toEqual([0, 1]);
    expect(initialBody.steps).toHaveLength(202);

    vi.mocked(host.readDetail).mockResolvedValueOnce({ agent: sampleAgent, screenText: "", steps });
    const incrementalBody = await (await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen?after=250`)).json() as {
      steps: Array<{ index: number }>;
    };
    expect(incrementalBody.steps.map((s) => s.index)).toEqual([250, 251]);
  });

  it("keeps only the newest limit steps, topping up to 12 conversation steps", () => {
    const talk = Array.from({ length: 300 }, (_, index) => ({ index, role: "user" as const, summary: `s${index}`, content: `s${index}` }));
    const cut = selectScreenSteps(talk, null, 40);
    expect(cut).toHaveLength(40);
    expect(cut[0]!.index).toBe(260);

    const mixed = talk.map((step) => step.index < 20 ? step : { index: step.index, role: "tool" as const, summary: "t" });
    const topped = selectScreenSteps(mixed, null, 40);
    expect(topped).toHaveLength(52);
    expect(topped[0]!.index).toBe(8);
    expect(topped.filter((step) => step.role === "user")).toHaveLength(12);
    expect(topped.slice(-40).map((step) => step.index)).toEqual(mixed.slice(-40).map((step) => step.index));
  });

  it("keeps the person's last question, its answer and every message since, however many steps the automatic turns took", () => {
    const say = (role: "user" | "assistant", content: string) => ({ role, summary: content, content });
    const turn = (n: number) => [say("user", `<hc from="t${n} job">report ${n}</hc>`), ...Array.from({ length: 60 }, () => ({ role: "tool" as const, summary: "t" })), say("assistant", `took ${n}`)];
    const steps = [say("user", "an old question"), say("assistant", "an old answer"), say("user", "how far?"), say("assistant", "two left"), ...Array.from({ length: 12 }, (_, n) => turn(n)).flat()]
      .map((step, index) => ({ index, ...step }));
    const talk = selectScreenSteps(steps, null).slice(0, -200).map((step) => step.summary);
    expect(talk.slice(0, 4)).toEqual(["how far?", "two left", `<hc from="t0 job">report 0</hc>`, "took 0"]);
    expect(selectScreenSteps(steps, null).filter((step) => step.role === "user")).toHaveLength(13);
    expect(selectScreenSteps(steps, null, 40)).toHaveLength(51);
  });

  it("reads limit on /screen: a positive whole number up to 200, anything else means 200", async () => {
    const { base, host } = await startFixture();
    const steps = Array.from({ length: 300 }, (_, index) => ({ index, role: "user" as const, summary: `s${index}`, content: `s${index}` }));
    const count = async (limit: string) => {
      vi.mocked(host.readDetail).mockResolvedValueOnce({ agent: sampleAgent, screenText: "", steps });
      const res = await fetch(`${base}/api/external-agents/${encodeURIComponent(sampleAgent.id)}/screen?limit=${limit}`);
      return ((await res.json()) as { steps: unknown[] }).steps.length;
    };
    expect(await count("40")).toBe(40);
    expect(await count("abc")).toBe(200);
    expect(await count("0")).toBe(200);
    expect(await count("500")).toBe(200);
  });

  it("refuses service-trust loopback or non-admin callers with 403", async () => {
    const { base } = await startFixture({
      kind: "loopback",
      trust: "service",
      scopes: ["client"],
    } as unknown as RequestAuth);

    const res = await fetch(`${base}/api/external-agents`);
    expect(res.status).toBe(403);
  });
});

import {
  adoptAgentIntoStore,
  collectAdoptedBindings,
  createExternalAgentsHost,
  type ExternalAgentStorePort,
} from "../host/external-agents-host.ts";
import { parseTargetBinding } from "../drivers/attached-agent.ts";
import { HerdrRpcError, type HerdrClient } from "../host/herdr-client.ts";
import type { AgyDesktopAdapter } from "../host/adapters/agy-desktop.ts";
import type { ClaudeCodexSessionsAdapter } from "../host/adapters/claude-codex-sessions.ts";

describe("createExternalAgentsHost integration", () => {
  it("reports only the current Claude compaction spinner as working on screen reads", async () => {
    const idle = { ...sampleAgent, attention: "idle" as const };
    const spinner = "✶ Compacting conversation… (36s · ↓ 1.8k tokens)";
    const prompt = "\n──────────\n❯ Press up to edit queued messages\n──────────\nesc to interrupt";
    const screen = "❯ /compact\n❯ monitor\n  ⎿ Queued\n\n" + spinner + prompt;
    const getDetail = vi.fn();
    const host = createExternalAgentsHost({
      dataDir: makeTempDir("omb-compact-screen-"), pollMs: 0,
      herdr: { start: async () => {}, close: async () => {}, subscribe: () => () => {}, getDetail } as unknown as HerdrClient,
      agy: { close: async () => {} } as AgyDesktopAdapter,
      sessions: { correlateTerminal: async () => null } as unknown as ClaudeCodexSessionsAdapter,
    });
    const fixture = await startFixture();
    fixture.host.readDetail = host.readDetail;
    const read = async (screenText: string, agent: ExternalAgentRecord = idle) => {
      getDetail.mockResolvedValueOnce({ agent, screenText });
      const response = await fetch(fixture.base + "/api/external-agents/" + encodeURIComponent(agent.id) + "/screen?after=3");
      return ((await response.json()) as { agent: ExternalAgentRecord }).agent;
    };
    try {
      expect(await read(screen)).toMatchObject({ attention: "working", statusMessage: "compacting", canInterrupt: true });
      expect(await read(screen, sampleAgent)).toMatchObject({ attention: "working", statusMessage: "compacting" });
      expect(await read(screen + "\n● All done" + prompt)).toEqual(idle);
      expect(await read(screen + "\n● All done")).toEqual(idle);
      expect(await read(spinner)).toMatchObject({ attention: "working", statusMessage: "compacting" });
      expect(await read("❯ " + spinner + prompt)).toEqual(idle);
      expect(await read("✶ Compacting conv" + prompt)).toEqual(idle);
      expect(await read(screen, { ...idle, program: "codex" })).toMatchObject({ attention: "idle" });
      expect(await read(screen, { ...idle, attention: "blocked" })).toMatchObject({ attention: "blocked" });
    } finally {
      await host.close();
    }
  });

  it("merges Herdr, Desktop AGY, and standalone sessions while correlating steps and deduplicating PIDs", async () => {
    const herdrPane: ExternalAgentRecord = {
      id: "herdr:wsl:t2j",
      source: "herdr",
      machine: "wsl",
      program: "claude",
      title: "WSL Claude Pane",
      attention: "working",
      pid: 4242,
      cwd: "/home/yangshuo/project/OpenMausBot",
      terminalId: "wsl/t2j",
      turn: 4,
      updatedAt: "2026-11-27T06:10:00.000Z",
      canSend: true,
      canKeys: true,
      canInterrupt: true,
    };

    const agyConv: ExternalAgentRecord = {
      id: "agy-desktop:conv-1",
      source: "agy-desktop",
      machine: "win32",
      program: "antigravity",
      title: "Desktop AGY Task",
      attention: "idle",
      sessionId: "conv-1",
      updatedAt: "2026-11-27T06:09:00.000Z",
      canSend: true,
      canKeys: false,
      canInterrupt: true,
    };

    const herdr = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      isConnected: () => true,
      endpoint: () => null,
      getAgents: () => [herdrPane],
      listAgents: vi.fn(async () => [herdrPane]),
      getAgent: (id: string) => (id === "wsl/t2j" || id === herdrPane.id ? herdrPane : null),
      getDetail: vi.fn(async () => ({ agent: herdrPane, screenText: "$ claude\nThinking..." })),
      readScreen: vi.fn(),
      send: vi.fn(async (_id: string, opts: unknown) => {
        const force = typeof opts === "object" && opts !== null && (opts as { force?: boolean }).force;
        if (!force) throw new HerdrRpcError("Terminal is waiting on confirmation", { code: -32001, kind: "blocked" });
        return { ok: true, started: true };
      }),
      sendKeys: vi.fn(async () => ({ ok: true })),
      interrupt: vi.fn(async () => ({ ok: true })),
      markSeen: vi.fn(async () => {}),
      spawn: vi.fn(async () => ({ ok: true, terminalId: "wsl/t8", firstMessageSent: true })),
      subscribe: () => () => {},
    } as unknown as HerdrClient;

    const agy = {
      discoverHub: vi.fn(async () => null),
      listAgents: vi.fn(async () => ({ connected: true, agents: [agyConv], projects: [] })),
      getConversation: vi.fn(async () => agyConv),
      getDetail: vi.fn(async () => ({
        agent: agyConv,
        steps: [{ index: 0, role: "assistant" as const, summary: "Done in AGY" }],
      })),
      readSteps: vi.fn(),
      correlateWslCliSession: vi.fn(async () => null),
      createConversation: vi.fn(async () => ({ ok: true, sessionId: "conv-new", agent: agyConv })),
      sendMessage: vi.fn(async () => ({ ok: true, started: true })),
      interrupt: vi.fn(async () => ({ ok: true })),
      close: vi.fn(async () => {}),
    } as unknown as AgyDesktopAdapter;

    let receivedExcludePids: ReadonlySet<number> | undefined;
    const sessions = {
      listAgents: vi.fn(async (opts?: { excludePids?: ReadonlySet<number> }) => {
        receivedExcludePids = opts?.excludePids;
        return [];
      }),
      listClaudeAgents: vi.fn(async (opts?: { excludePids?: ReadonlySet<number> }) => {
        receivedExcludePids = opts?.excludePids;
        return [];
      }),
      listCodexAgents: vi.fn(async () => []),
      getDetail: vi.fn(),
      readClaudeSteps: vi.fn(),
      readCodexSteps: vi.fn(),
      correlateTerminal: vi.fn(async () => ({
        program: "claude" as const,
        sessionId: "claude-sess-77",
        costUsd: 0.25,
        tokensUsed: 9800,
        steps: [{ index: 0, role: "assistant" as const, summary: "Correlated JSONL step" }],
      })),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
    } as unknown as ClaudeCodexSessionsAdapter;

    const tasks: Array<{
      threadId: string;
      title?: string;
      modelSelection?: { instanceId: string; model: string };
      resumeCursors: Record<string, unknown>;
    }> = [];

    const fakeStore: ExternalAgentStorePort = {
      bots: [{ id: "chief", chiefOfStaff: true, tasks }],
      bot: (id) => (id === "chief" ? { id: "chief" } : null),
      createTask: (_botId, title) => {
        const created = { threadId: `thread-${tasks.length + 1}`, title, resumeCursors: {} };
        tasks.push(created);
        return created;
      },
      patchTask: (_botId, threadId, patch) => {
        const found = tasks.find((t) => t.threadId === threadId);
        if (found) Object.assign(found, patch);
        return found;
      },
    };

    const host = createExternalAgentsHost({
      herdr,
      agy,
      sessions,
      pollMs: 0,
      initialProviders: { agyDesktop: true, claudeDesktop: true, codexDesktop: true },
      adoptedBindings: () => collectAdoptedBindings(fakeStore, "attached-agent", parseTargetBinding),
      adoptIntoStore: (agent, binding, req) =>
        adoptAgentIntoStore(fakeStore, { instanceId: "attached-agent", modelId: "attached" }, agent, binding, req),
    });

    const listed = await host.list();
    expect(listed.herdrConnected).toBe(true);
    expect(herdr.listAgents).toHaveBeenCalledWith({ includeFinished: false, includeShells: true });
    expect(listed.agyConnected).toBe(true);
    expect(listed.agents).toHaveLength(2);
    expect(listed.agents[0]).toMatchObject({
      id: "herdr:wsl:t2j",
      sessionId: "claude-sess-77",
      costUsd: 0.25,
      tokensUsed: 9800,
    });
    expect(receivedExcludePids?.has(4242)).toBe(true);

    const detail = await host.readDetail("herdr:wsl:t2j");
    expect(detail?.screenText).toContain("Thinking...");
    expect(detail?.steps?.[0]?.summary).toBe("Correlated JSONL step");

    await expect(host.send("herdr:wsl:t2j", { text: "hello" })).rejects.toMatchObject({ status: 409 });
    await expect(host.send("herdr:wsl:t2j", { text: "hello", force: true })).resolves.toMatchObject({ ok: true });

    const firstAdopt = await host.adopt("herdr:wsl:t2j", { botId: "chief" });
    expect(firstAdopt).toEqual({ ok: true, botId: "chief", threadId: "thread-1" });
    const secondAdopt = await host.adopt("herdr:wsl:t2j", { botId: "chief" });
    expect(secondAdopt).toEqual(firstAdopt);
    expect(tasks).toHaveLength(1);

    const spawnedAgy = await host.spawn({ machine: "win32", program: "agy", task: "Inspect UI", projectId: "proj-7" });
    expect(spawnedAgy.sessionId).toBe("conv-new");
    expect(agy.createConversation).toHaveBeenCalledOnce();
    expect(agy.createConversation).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Inspect UI", projectId: "proj-7" }));

    await host.close();
  });

  it("allows fs/reveal on local desktop and local loopback owner browsers, while rejecting proxied/remote/companion/service callers with 403", async () => {
    const local = await startFixture({ kind: "loopback", scopes: ["admin", "client"] } as RequestAuth);
    const okRes = await fetch(`${local.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot", path: "README.md" }),
    });
    expect(okRes.status).toBe(200);
    expect(local.host.revealInExplorer).toHaveBeenCalledWith({
      machine: "wsl",
      cwd: "/home/yangshuo/project/OpenMausBot",
      path: "README.md",
    });
    await fetch(`${local.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot", path: "film.mp4", open: true }),
    });
    expect(local.host.revealInExplorer).toHaveBeenLastCalledWith({
      machine: "wsl",
      cwd: "/home/yangshuo/project/OpenMausBot",
      path: "film.mp4",
      open: true,
    });

    const ownerSession = {
      kind: "session",
      via: "cookie",
      scopes: ["admin", "client"],
      session: {
        id: "sess-browser-1",
        tokenHash: "abc",
        scopes: ["admin", "client"],
        label: "Local Chromium",
        createdAt: 1,
        lastSeenAt: 1,
        expiresAt: 9999999999999,
      },
    } as unknown as RequestAuth;
    const sessionSrv = await startFixture(ownerSession);

    // Local loopback browser (127.0.0.1, no proxy headers) -> 200 OK
    const loopbackBrowserRes = await fetch(`${sessionSrv.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot", path: "URS.md" }),
    });
    expect(loopbackBrowserRes.status).toBe(200);
    expect(sessionSrv.host.revealInExplorer).toHaveBeenCalledTimes(1);

    // Cloudflare tunnel / reverse-proxied request -> 403 Forbidden
    const proxiedRes = await fetch(`${sessionSrv.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.42",
        "cf-visitor": "{\"scheme\":\"https\"}",
      },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot" }),
    });
    expect(proxiedRes.status).toBe(403);
    expect(await proxiedRes.json()).toEqual({
      error: "Opening a host file manager is only available on the local desktop.",
    });

    // Paired phone forwarded through companion sidecar -> 403 Forbidden
    const companionRes = await fetch(`${sessionSrv.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-openmausbot-companion": "1",
      },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot" }),
    });
    expect(companionRes.status).toBe(403);
    expect(sessionSrv.host.revealInExplorer).toHaveBeenCalledTimes(1);
  });

  it("enforces Desktop provider manual opt-in (AGY on, Codex/Claude off by default except adopted) and stages paste-image files", async () => {
    const dataDir = makeTempDir("omb-ext-providers-");
    const clipDir = makeTempDir("omb-ext-clip-");
    const stalePath = join(clipDir, "paste-1000-deadbeef.png");
    writeFileSync(stalePath, Buffer.from("old"));
    const twoDaysAgo = (Date.now() - 48 * 3600 * 1000) / 1000;
    utimesSync(stalePath, twoDaysAgo, twoDaysAgo);

    const codexGeneral: ExternalAgentRecord = {
      id: "codex-standalone:wsl:sess-general",
      source: "codex-standalone",
      machine: "wsl",
      program: "codex",
      title: "Unopted Codex Thread",
      attention: "idle",
      sessionId: "sess-general",
      updatedAt: "2026-11-30T08:00:00Z",
      canSend: true,
      canKeys: false,
      canInterrupt: false,
    };
    const codexAdopted: ExternalAgentRecord = {
      id: "codex-standalone:wsl:sess-adopted",
      source: "codex-standalone",
      machine: "wsl",
      program: "codex",
      title: "Adopted Codex Thread",
      attention: "idle",
      sessionId: "sess-adopted",
      updatedAt: "2026-11-30T08:05:00Z",
      canSend: true,
      canKeys: false,
      canInterrupt: false,
    };

    const herdr = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      isConnected: () => true,
      endpoint: () => null,
      getAgents: () => [],
      listAgents: vi.fn(async () => []),
      getAgent: () => null,
      getDetail: vi.fn(async () => null),
      readScreen: vi.fn(),
      send: vi.fn(),
      sendKeys: vi.fn(),
      interrupt: vi.fn(),
      markSeen: vi.fn(),
      spawn: vi.fn(),
      subscribe: () => () => {},
    } as unknown as HerdrClient;

    let activePollOverlap = 0;
    let maxPollOverlap = 0;
    const agy = {
      discoverHub: vi.fn(async () => null),
      listAgents: vi.fn(async () => {
        activePollOverlap++;
        maxPollOverlap = Math.max(maxPollOverlap, activePollOverlap);
        await new Promise((r) => setTimeout(r, 40));
        activePollOverlap--;
        return { connected: true, agents: [], projects: [] };
      }),
      getConversation: vi.fn(async () => null),
      getDetail: vi.fn(async () => null),
      readSteps: vi.fn(),
      correlateWslCliSession: vi.fn(async () => null),
      createConversation: vi.fn(),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
      invalidateCache: vi.fn(),
      close: vi.fn(async () => {}),
    } as unknown as AgyDesktopAdapter;

    const sessions = {
      listAgents: vi.fn(async () => [codexGeneral, codexAdopted]),
      listClaudeAgents: vi.fn(async () => []),
      listCodexAgents: vi.fn(async () => [codexGeneral, codexAdopted]),
      getDetail: vi.fn(async (id: string) => (id === codexAdopted.id ? { agent: codexAdopted } : null)),
      readClaudeSteps: vi.fn(),
      readCodexSteps: vi.fn(),
      correlateTerminal: vi.fn(async () => null),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
    } as unknown as ClaudeCodexSessionsAdapter;

    const host = createExternalAgentsHost({
      herdr,
      agy,
      sessions,
      dataDir,
      clipboardTempDir: clipDir,
      pollMs: 15,
      adoptedBindings: () => [
        {
          botId: "chief",
          threadId: "t-1",
          binding: { targetKind: "codex-standalone", machine: "wsl", agentId: codexAdopted.id, sessionId: "sess-adopted" },
        },
      ],
    });

    const routes = [createExternalAgentsRoutes(host)];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { error: "not found" });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Default providers: AGY enabled, Codex & Claude disabled
      const provRes = await fetch(`${base}/api/external-agents/providers`);
      expect(provRes.status).toBe(200);
      expect(await provRes.json()).toEqual({
        providers: { agyDesktop: true, codexDesktop: false, claudeDesktop: false },
      });

      // Default list skips listCodexAgents/listClaudeAgents, returning ONLY the adopted standalone binding!
      const listDefault = await (await fetch(`${base}/api/external-agents`)).json() as { agents: ExternalAgentRecord[] };
      expect(sessions.listCodexAgents).not.toHaveBeenCalled();
      expect(sessions.listClaudeAgents).not.toHaveBeenCalled();
      expect(listDefault.agents.map((a) => a.id)).toEqual([codexAdopted.id]);

      // Wait 90ms while pollMs=15 < 40ms RPC latency: post-completion single-flight must NEVER overlap!
      await new Promise((r) => setTimeout(r, 90));
      expect(maxPollOverlap).toBe(1);

      // Opt in to Codex Desktop via POST /api/external-agents/providers
      const optInRes = await fetch(`${base}/api/external-agents/providers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ codexDesktop: true }),
      });
      expect(optInRes.status).toBe(200);
      expect(await optInRes.json()).toEqual({
        ok: true,
        providers: { agyDesktop: true, codexDesktop: true, claudeDesktop: false },
      });
      expect(JSON.parse(readFileSync(join(dataDir, "external-providers.json"), "utf8"))).toEqual({
        agyDesktop: true,
        codexDesktop: true,
        claudeDesktop: false,
      });

      const listOptedIn = await (await fetch(`${base}/api/external-agents`)).json() as { agents: ExternalAgentRecord[] };
      expect(sessions.listCodexAgents).toHaveBeenCalled();
      expect(listOptedIn.agents.map((a) => a.id)).toEqual([codexGeneral.id, codexAdopted.id]);

      // Paste image for WSL Herdr terminal + reject cross-origin + reject traversal
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const pasteRes = await fetch(`${base}/api/external-agents/${encodeURIComponent("herdr:wsl/t2")}/paste-image`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mimeType: "image/png", dataBase64: pngBytes.toString("base64"), fileName: "shot.png" }),
      });
      expect(pasteRes.status).toBe(200);
      const pasted = (await pasteRes.json()) as { ok: boolean; path: string; shellText: string };
      expect(pasted.ok).toBe(true);
      expect(pasted.path).toMatch(/paste-\d+-[0-9a-f]{8}\.png$/);
      expect(pasted.shellText.endsWith(" ")).toBe(true);

      const evilRes = await fetch(`${base}/api/external-agents/${encodeURIComponent("herdr:wsl/t2")}/paste-image`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example" },
        body: JSON.stringify({ mimeType: "image/png", dataBase64: pngBytes.toString("base64") }),
      });
      expect(evilRes.status).toBe(403);

      const travRes = await fetch(`${base}/api/external-agents/${encodeURIComponent("herdr:wsl/t2")}/paste-image`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mimeType: "image/png", dataBase64: pngBytes.toString("base64"), fileName: "../bad.png" }),
      });
      expect(travRes.status).toBe(400);
    } finally {
      await host.close();
    }
  });

  it("persists AGY unread-done seen state across POST /seen and resolves/previews/reveals files across directories", async () => {
    const dataDir = makeTempDir("omb-ext-seen-");
    const projectDir = makeTempDir("omb-proj-root-");
    const outsideDir = makeTempDir("omb-outside-root-");
    mkdirSync(join(projectDir, "stages"), { recursive: true });
    const stageFile = join(projectDir, "stages", "narrative-rules.md");
    const outsideFile = join(outsideDir, "EXPLORER_GAPS_REPORT.md");
    writeFileSync(stageFile, "# Narrative Rules\nLine 2\n", "utf8");
    writeFileSync(outsideFile, "# Outside Report\nVerified\n", "utf8");

    const recentIso = new Date().toISOString();
    const recentTurn = Math.floor(Date.parse(recentIso) / 1000);
    const agyRecentDone: ExternalAgentRecord = {
      id: "agy-desktop:conv-recent-done",
      source: "agy-desktop",
      machine: "win32",
      program: "agy",
      title: "Swarm Workflow For Mec",
      attention: "idle",
      turn: recentTurn,
      sessionId: "conv-recent-done",
      updatedAt: recentIso,
      canSend: true,
      canKeys: false,
      canInterrupt: false,
    };
    const agyOldHistorical: ExternalAgentRecord = {
      id: "agy-desktop:conv-old-hist",
      source: "agy-desktop",
      machine: "win32",
      program: "agy",
      title: "Old Historical Thread",
      attention: "idle",
      turn: 1700000000,
      sessionId: "conv-old-hist",
      updatedAt: "2026-11-20T00:00:00.000Z",
      canSend: true,
      canKeys: false,
      canInterrupt: false,
    };

    const herdr = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      isConnected: () => true,
      endpoint: () => null,
      getAgents: () => [],
      listAgents: vi.fn(async () => []),
      getAgent: () => null,
      getDetail: vi.fn(async () => null),
      readScreen: vi.fn(),
      send: vi.fn(),
      sendKeys: vi.fn(),
      interrupt: vi.fn(),
      markSeen: vi.fn(),
      spawn: vi.fn(),
      subscribe: () => () => {},
    } as unknown as HerdrClient;

    const agy = {
      discoverHub: vi.fn(async () => null),
      listAgents: vi.fn(async () => ({ connected: true, agents: [agyRecentDone, agyOldHistorical], projects: [] })),
      getConversation: vi.fn(async (id: string) => (id.includes("conv-recent-done") ? agyRecentDone : agyOldHistorical)),
      getDetail: vi.fn(async (id: string) => (id.includes("conv-recent-done") ? { agent: agyRecentDone, steps: [] } : null)),
      readSteps: vi.fn(),
      correlateWslCliSession: vi.fn(async () => null),
      createConversation: vi.fn(),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
      invalidateCache: vi.fn(),
      close: vi.fn(async () => {}),
    } as unknown as AgyDesktopAdapter;

    const sessions = {
      listAgents: vi.fn(async () => []),
      listClaudeAgents: vi.fn(async () => []),
      listCodexAgents: vi.fn(async () => []),
      getDetail: vi.fn(async () => null),
      readClaudeSteps: vi.fn(),
      readCodexSteps: vi.fn(),
      correlateTerminal: vi.fn(async () => null),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
    } as unknown as ClaudeCodexSessionsAdapter;

    const spawnedExplorerCalls: Array<{ cmd: string; args: readonly string[]; opts: unknown }> = [];
    const { createHerdrWorkspaceHost } = await import("../host/herdr-workspace.ts");
    const workspace = createHerdrWorkspaceHost({
      herdrClient: herdr, rpcCall: vi.fn(),
      spawnExplorerImpl: ((cmd: string, args: readonly string[], opts: unknown) => {
        spawnedExplorerCalls.push({ cmd, args, opts });
        return { unref: () => {} };
      }) as unknown as typeof import("node:child_process").spawn,
    });

    const events: ExternalAgentUpdatedEvent[] = [];
    const host = createExternalAgentsHost({
      herdr,
      workspace,
      agy,
      sessions,
      dataDir,
      pollMs: 0,
      onBroadcast: (ev) => events.push(ev),
    });

    const routes = [createExternalAgentsRoutes(host)];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { error: "not found" });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // 1. Recent (<12h) AGY completion starts as attention="done" + unreadDone=true, while >12h historical is seeded as idle!
      const initial = (await (await fetch(`${base}/api/external-agents`)).json()) as { agents: ExternalAgentRecord[] };
      const recent = initial.agents.find((a) => a.id === agyRecentDone.id);
      const old = initial.agents.find((a) => a.id === agyOldHistorical.id);
      expect(recent).toMatchObject({ attention: "done", unreadDone: true, turn: recentTurn });
      expect(old).toMatchObject({ attention: "idle", unreadDone: false });

      // 2. POST /seen clears unreadDone -> false & attention -> "idle", persists seen-external-agents.json, and broadcasts update!
      const seenRes = await fetch(`${base}/api/external-agents/${encodeURIComponent(agyRecentDone.id)}/seen`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seenTurn: recentTurn }),
      });
      expect(seenRes.status).toBe(200);
      expect(events.some((e) => e.agent?.id === agyRecentDone.id && e.agent.attention === "idle" && e.agent.unreadDone === false)).toBe(true);

      const afterSeen = (await (await fetch(`${base}/api/external-agents`)).json()) as { agents: ExternalAgentRecord[] };
      expect(afterSeen.agents.find((a) => a.id === agyRecentDone.id)).toMatchObject({ attention: "idle", unreadDone: false });

      // 3. POST /fs/resolve finds bare filename inside nested subfolder + parses #L2-L5
      const resolveBare = await fetch(`${base}/api/external-agents/fs/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rawRef: "narrative-rules.md#L2-L5", cwd: projectDir }),
      });
      expect(resolveBare.status).toBe(200);
      const resolvedBareJson = await resolveBare.json();
      expect(resolvedBareJson).toMatchObject({
        ok: true,
        found: true,
        isDir: false,
        path: "stages/narrative-rules.md",
        title: "narrative-rules.md",
        line: 2,
        endLine: 5,
      });

      // 3b. POST /fs/resolve skips dist-server/ and prioritizes src/ & server/ ahead of 3,200+ sibling files in dist-server/ + docs/
      const distServerDir = join(projectDir, "dist-server");
      const docsBulkDir = join(projectDir, "docs");
      const srcCompDir = join(projectDir, "src", "components");
      const serverAdaptersDir = join(projectDir, "server", "host", "adapters");
      mkdirSync(distServerDir, { recursive: true });
      mkdirSync(docsBulkDir, { recursive: true });
      mkdirSync(srcCompDir, { recursive: true });
      mkdirSync(serverAdaptersDir, { recursive: true });
      for (let i = 0; i < 2_100; i++) writeFileSync(join(distServerDir, `chunk-${i}.js`), "", "utf8");
      for (let i = 0; i < 1_200; i++) writeFileSync(join(docsBulkDir, `note-${i}.md`), "", "utf8");
      writeFileSync(join(srcCompDir, "ChatMarkdown.tsx"), "export const ok = 1;\n", "utf8");
      writeFileSync(join(serverAdaptersDir, "agy-transcript.ts"), "export const ok = 2;\n", "utf8");

      const resolveChatMd = await (await fetch(`${base}/api/external-agents/fs/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rawRef: "ChatMarkdown.tsx", cwd: projectDir }),
      })).json();
      expect(resolveChatMd).toMatchObject({
        ok: true,
        found: true,
        isDir: false,
        path: "src/components/ChatMarkdown.tsx",
        title: "ChatMarkdown.tsx",
      });

      const resolveAgyTranscript = await (await fetch(`${base}/api/external-agents/fs/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rawRef: "agy-transcript.ts:42", cwd: projectDir }),
      })).json();
      expect(resolveAgyTranscript).toMatchObject({
        ok: true,
        found: true,
        isDir: false,
        path: "server/host/adapters/agy-transcript.ts",
        title: "agy-transcript.ts",
        line: 42,
      });

      // 3c. a note's link up to a neighbouring folder finds its file; a missing one is not found, not refused
      writeFileSync(join(docsBulkDir, "raw.md"), "raw", "utf8");
      const resolveUp = async (rawRef: string) => (await fetch(`${base}/api/external-agents/fs/resolve`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rawRef, cwd: srcCompDir }),
      })).json();
      expect(await resolveUp("../../docs/raw.md")).toMatchObject({ found: true, title: "raw.md", absolutePath: join(docsBulkDir, "raw.md") });
      expect(await resolveUp("../../docs/gone.md")).toMatchObject({ ok: true, found: false });

      // 4. GET /fs/file previews arbitrary valid file OUTSIDE cwd without throwing traversal error!
      const outsidePreviewRes = await fetch(
        `${base}/api/external-agents/fs/file?cwd=${encodeURIComponent(projectDir)}&path=${encodeURIComponent(outsideFile)}`,
      );
      expect(outsidePreviewRes.status).toBe(200);
      const outsidePreview = (await outsidePreviewRes.json()) as { content: string };
      expect(outsidePreview.content).toContain("# Outside Report");

      // 5. POST /fs/reveal on Windows passes /select,"<path>" with windowsVerbatimArguments: true
      const revealRes = await fetch(`${base}/api/external-agents/fs/reveal`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: projectDir, path: outsideFile }),
      });
      expect(revealRes.status).toBe(200);
      if (process.platform === "win32") {
        expect(spawnedExplorerCalls).toHaveLength(1);
        expect(spawnedExplorerCalls[0]?.cmd).toBe("explorer.exe");
        expect(spawnedExplorerCalls[0]?.args[0]).toMatch(/^\/select,".+EXPLORER_GAPS_REPORT\.md"$/);
        expect((spawnedExplorerCalls[0]?.opts as { windowsVerbatimArguments?: boolean })?.windowsVerbatimArguments).toBe(true);
      }
    } finally {
      await host.close();
    }
  });

  it("forwards pid, title, and statusMessage to agy.correlateWslCliSession on list() and readDetail()", async () => {
    const agyPane: ExternalAgentRecord = {
      id: "herdr:wsl:t2bp",
      source: "herdr",
      machine: "wsl",
      program: "antigravity",
      title: "Antigravity CLI · Android App Redesign Plan",
      statusMessage: "Android App Redesign Plan",
      attention: "working",
      pid: 2530054,
      cwd: "/home/yangshuo/project/OpenMausBot",
      terminalId: "wsl/t2bp",
      turn: 24,
      updatedAt: "2026-12-18T10:18:11.000Z",
      canSend: true,
      canKeys: true,
      canInterrupt: true,
    };

    const herdr = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      isConnected: () => true,
      endpoint: () => null,
      getAgents: () => [agyPane],
      listAgents: vi.fn(async () => [agyPane]),
      getAgent: () => agyPane,
      getDetail: vi.fn(async () => ({ agent: agyPane, screenText: "$ agy" })),
      subscribe: () => () => {},
    } as unknown as HerdrClient;

    const correlateWslCliSession = vi.fn(async () => ({
      sessionId: "8884c38a-2e70-4ece-8022-2a79c52d0066",
      steps: [{ index: 0, role: "assistant" as const, summary: "Matched exact session", content: "Matched exact session" }],
      tokensUsed: 420,
    }));
    const agy = {
      discoverHub: vi.fn(async () => null),
      listAgents: vi.fn(async () => ({ connected: true, agents: [], projects: [] })),
      correlateWslCliSession,
      close: vi.fn(async () => {}),
    } as unknown as AgyDesktopAdapter;

    const sessions = {
      listAgents: vi.fn(async () => []),
      listClaudeAgents: vi.fn(async () => []),
      listCodexAgents: vi.fn(async () => []),
      correlateTerminal: vi.fn(async () => null),
    } as unknown as ClaudeCodexSessionsAdapter;

    const host = createExternalAgentsHost({
      herdr,
      agy,
      sessions,
      pollMs: 0,
      initialProviders: { agyDesktop: false, claudeDesktop: false, codexDesktop: false },
    });

    await host.list();
    expect(correlateWslCliSession).toHaveBeenCalledWith({
      sessionId: undefined,
      pid: 2530054,
      cwd: "/home/yangshuo/project/OpenMausBot",
      title: "Antigravity CLI · Android App Redesign Plan",
      statusMessage: "Android App Redesign Plan",
    });

    const detail = await host.readDetail("herdr:wsl:t2bp");
    expect(detail?.agent.sessionId).toBe("8884c38a-2e70-4ece-8022-2a79c52d0066");
    expect(correlateWslCliSession).toHaveBeenLastCalledWith({
      sessionId: "8884c38a-2e70-4ece-8022-2a79c52d0066",
      pid: 2530054,
      cwd: "/home/yangshuo/project/OpenMausBot",
      title: "Antigravity CLI · Android App Redesign Plan",
      statusMessage: "Android App Redesign Plan",
    });

    await host.close();
  });

  it("decodes base64 stdout and sends timeout (not timeout_s) via machine.exec on win32", async () => {
    const dataDir = makeTempDir("omb-win32-host-");
    const agyDir = makeTempDir("omb-win32-agy-");
    const wslCliDir = makeTempDir("omb-win32-cli-");
    const sessionId = "win-cli-sess-99";
    const logDir = join(wslCliDir, "brain", sessionId, ".system_generated", "logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(
      join(logDir, "transcript.jsonl"),
      [
        JSON.stringify({ step_index: 0, source: "USER", type: "USER_INPUT", content: "<USER_REQUEST>\nCheck screen\n</USER_REQUEST>" }),
        JSON.stringify({ step_index: 1, source: "ASSISTANT_RESPONSE", content: "Correlated via machine.exec" }),
      ].join("\n") + "\n",
      "utf8",
    );

    const agyPane: ExternalAgentRecord = {
      id: "herdr:wsl:t2bp",
      source: "herdr",
      machine: "wsl",
      program: "antigravity",
      title: "Antigravity CLI · Screen Mode",
      attention: "working",
      pid: 2530054,
      cwd: "/home/yangshuo/project/OpenMausBot",
      terminalId: "wsl/t2bp",
      turn: 12,
      updatedAt: "2026-12-18T10:30:00.000Z",
      canSend: true,
      canKeys: true,
      canInterrupt: true,
    };

    const rpcCalls: Array<{ method: string; params: Record<string, unknown>; timeoutMs?: number }> = [];
    const herdr = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      isConnected: () => true,
      wslMachineName: "wsl",
      endpoint: () => null,
      getAgents: () => [agyPane],
      listAgents: vi.fn(async () => [agyPane]),
      getAgent: () => agyPane,
      getDetail: vi.fn(async () => ({ agent: agyPane, screenText: "$ agy" })),
      rpcCall: vi.fn(async (method: string, params: Record<string, unknown>, timeoutMs?: number) => {
        rpcCalls.push({ method, params, timeoutMs });
        return {
          code: 0,
          stdout: Buffer.from(`FOUND:/home/yangshuo/.gemini/antigravity-cli/presence/${sessionId}.lock\n`, "utf8").toString("base64"),
        };
      }),
      subscribe: () => () => {},
    } as unknown as HerdrClient;

    const sessions = {
      listAgents: vi.fn(async () => []),
      listClaudeAgents: vi.fn(async () => []),
      listCodexAgents: vi.fn(async () => []),
      correlateTerminal: vi.fn(async () => null),
    } as unknown as ClaudeCodexSessionsAdapter;

    const host = createExternalAgentsHost({
      platform: "win32",
      dataDir,
      herdr,
      sessions,
      agyDeps: { agyDataDir: agyDir, wslCliDataDir: wslCliDir },
      pollMs: 0,
      initialProviders: { agyDesktop: false, claudeDesktop: false, codexDesktop: false },
    });

    try {
      const detail = await host.readDetail("herdr:wsl:t2bp");
      expect(rpcCalls).toHaveLength(1);
      expect(rpcCalls[0]?.method).toBe("machine.exec");
      expect(rpcCalls[0]?.timeoutMs).toBe(4_000);
      expect(rpcCalls[0]?.params).toMatchObject({ on: "wsl", timeout: 3 });
      expect(rpcCalls[0]?.params).not.toHaveProperty("timeout_s");
      expect(Array.isArray(rpcCalls[0]?.params?.argv)).toBe(true);
      expect(detail?.agent.sessionId).toBe(sessionId);
      expect(detail?.steps).toHaveLength(2);
      expect(detail?.steps?.[1]?.content).toBe("Correlated via machine.exec");
    } finally {
      await host.close();
    }
  });
});
