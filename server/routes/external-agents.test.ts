import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { dispatchRoutes } from "./table.ts";
import { createExternalAgentsRoutes, type ExternalAgentsRouteHost } from "./external-agents.ts";
import type { ExternalAgentRecord, ExternalAgentUpdatedEvent } from "../../shared/external-agents.ts";

const servers: Server[] = [];

afterEach(async () => {
  while (servers.length) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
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

async function startFixture(authOverride?: RequestAuth) {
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
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  const routes = [createExternalAgentsRoutes(host)];
  const server = createServer(async (req, res) => {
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
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, host };
}

describe("external-agents routes", () => {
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
      listAgents: vi.fn(async () => ({ connected: true, agents: [agyConv] })),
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
      listClaudeAgents: vi.fn(),
      listCodexAgents: vi.fn(),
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

    const spawnedAgy = await host.spawn({ machine: "win32", program: "agy", task: "Inspect UI" });
    expect(spawnedAgy.sessionId).toBe("conv-new");
    expect(agy.createConversation).toHaveBeenCalledOnce();

    await host.close();
  });

  it("allows fs/reveal only on local loopback and rejects remote admin sessions with 403", async () => {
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

    const remoteAdminSession = {
      kind: "session",
      via: "cookie",
      scopes: ["admin", "client"],
      session: {
        id: "sess-remote-1",
        tokenHash: "abc",
        scopes: ["admin", "client"],
        label: "Remote Laptop",
        createdAt: 1,
        lastSeenAt: 1,
        expiresAt: 9999999999999,
      },
    } as unknown as RequestAuth;
    const remote = await startFixture(remoteAdminSession);
    const forbiddenRes = await fetch(`${remote.base}/api/external-agents/fs/reveal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ machine: "wsl", cwd: "/home/yangshuo/project/OpenMausBot" }),
    });
    expect(forbiddenRes.status).toBe(403);
    expect(await forbiddenRes.json()).toEqual({
      error: "Opening a host file manager is only available on the local desktop.",
    });
    expect(remote.host.revealInExplorer).not.toHaveBeenCalled();
  });
});
