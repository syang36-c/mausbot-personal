import { mkdtempSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentMeshHost,
  getOrCreateMeshToken,
  normalizeMeshCwd,
  type AgentMeshHostDeps,
} from "./agent-mesh.ts";
import {
  AGENT_MESH_MCP_PATH,
  AGENT_MESH_STATUS_PATH,
  createAgentMeshRoutes,
} from "../routes/agent-mesh.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "mausbot-mesh-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function sampleAgent(overrides: Partial<ExternalAgentRecord>): ExternalAgentRecord {
  return {
    id: "wsl/sp1/t1",
    source: "herdr",
    machine: "wsl",
    program: "claude",
    title: "Claude Code · StoraGent",
    attention: "working",
    cwd: "/mnt/c/Users/admin/project/StoraGent",
    updatedAt: "2026-11-28T00:00:00.000Z",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    ...overrides,
  };
}

function unwrapToolCall(reply: Record<string, unknown> | undefined): { isError?: boolean; text: string } {
  expect(reply).toBeDefined();
  const result = (reply ?? {}).result as { isError?: boolean; content: Array<{ text: string }> };
  return { isError: result.isError, text: result.content[0]!.text };
}

function createHarness(overrides: Partial<AgentMeshHostDeps> = {}) {
  const dataDir = overrides.dataDir ?? makeTempDir();
  const agents: ExternalAgentRecord[] = [
    sampleAgent({ id: "wsl/sp1/t1", program: "claude", attention: "working", cwd: "/mnt/c/Users/admin/project/StoraGent" }),
    sampleAgent({ id: "win32/sp2/t2", machine: "win32", program: "codex", title: "Codex · StoraGent", attention: "blocked", cwd: "C:\\Users\\admin\\project\\StoraGent" }),
  ];
  const sendSpy = vi.fn(async (_id: string, _req: { text: string; force?: boolean }) => ({ ok: true, turn: 4, started: true }));
  const sendToBotSpy = vi.fn(async (botIdOrName: string, _message: string) => ({ ok: true, botId: botIdOrName, threadId: "thread-1", summary: "queued" }));

  let clock = 1_764_000_000_000;
  const host = createAgentMeshHost({
    dataDir,
    externalAgentsHost: {
      list: async () => ({ agents, herdrConnected: true }),
      readDetail: async (id: string) =>
        id === "wsl/sp1/t1"
          ? { agent: agents[0]!, screenText: ["line 1", "line 2", "line 3", "line 4"].join("\n"), steps: [{ index: 1, role: "assistant", summary: "Updated auth router" }] }
          : null,
      send: sendSpy,
    },
    listBots: () => [{ id: "main-bot", name: "MausBot", status: "idle" }],
    sendToBot: sendToBotSpy,
    now: () => clock,
    ...overrides,
  });

  return { dataDir, host, sendSpy, sendToBotSpy, advanceMs: (ms: number) => { clock += ms; } };
}

async function dispatchRoute(
  route: ReturnType<typeof createAgentMeshRoutes>,
  opts: { path: string; method: string; headers?: Record<string, string>; body?: unknown; isAdmin?: boolean },
) {
  let statusCode = 0;
  let resHeaders: Record<string, string> = {};
  let jsonBody: unknown;
  let ended = false;

  const req = {
    headers: Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
  } as unknown as IncomingMessage;

  const res = {
    writeHead(code: number, headers?: Record<string, string>) {
      statusCode = code;
      if (headers) resHeaders = headers;
      return this;
    },
    end() { ended = true; },
  } as unknown as ServerResponse;

  const auth: RequestAuth = opts.isAdmin
    ? { kind: "loopback", scopes: ["admin", "client"] }
    : { kind: "loopback", scopes: ["client"], trust: "service" };

  const out = await route({
    req,
    res,
    url: new URL(`http://127.0.0.1${opts.path}`),
    path: opts.path,
    method: opts.method,
    auth,
    json(_res, status, payload) {
      statusCode = status;
      jsonBody = payload;
      ended = true;
    },
    readBody: async () => opts.body,
  });

  return { out, statusCode, resHeaders, jsonBody, ended };
}

describe("agent-mesh host & MCP HTTP routes", () => {
  it("persists agent-mesh.token with 0600 permissions on POSIX and reuses it across restarts", () => {
    const dir = makeTempDir();
    const first = getOrCreateMeshToken(dir);
    const second = getOrCreateMeshToken(dir);
    expect(first).toHaveLength(64);
    expect(second).toBe(first);
    if (process.platform !== "win32") {
      expect(statSync(path.join(dir, "agent-mesh.token")).mode & 0o777).toBe(0o600);
    }
  });

  it("normalizes Windows, /mnt/c, and UNC WSL working directories identically", () => {
    expect(normalizeMeshCwd("C:\\Users\\Admin\\Project\\StoraGent\\")).toBe("c:/users/admin/project/storagent");
    expect(normalizeMeshCwd("/mnt/c/Users/Admin/Project/StoraGent")).toBe("c:/users/admin/project/storagent");
    expect(normalizeMeshCwd("\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\project\\OpenMausBot\\")).toBe("/home/yangshuo/project/OpenMausBot");
  });

  it("enforces bearer/header token auth, returns 202 for notifications, and exposes strictly flat tool schemas", async () => {
    const { host } = createHarness();
    const route = createAgentMeshRoutes(host);

    const unauth = await dispatchRoute(route, {
      path: AGENT_MESH_MCP_PATH,
      method: "POST",
      body: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(unauth.statusCode).toBe(401);

    const unauthStatus = await dispatchRoute(route, {
      path: AGENT_MESH_STATUS_PATH,
      method: "GET",
      isAdmin: false,
    });
    expect(unauthStatus.statusCode).toBe(401);

    const notif = await dispatchRoute(route, {
      path: AGENT_MESH_MCP_PATH,
      method: "POST",
      headers: { Authorization: `Bearer ${host.token}` },
      body: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(notif.statusCode).toBe(202);
    expect(notif.jsonBody).toBeUndefined();

    const init = await dispatchRoute(route, {
      path: AGENT_MESH_MCP_PATH,
      method: "POST",
      headers: { "x-mausbot-mesh-token": host.token },
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
    });
    expect(init.statusCode).toBe(200);
    expect(init.jsonBody).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-03-26", serverInfo: { name: "mausbot-mesh" } },
    });

    const listRes = await host.handleMcpFrame({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(listRes).toBeDefined();
    const tools = ((listRes ?? {}).result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
    expect(tools.map((t) => t.name)).toEqual(["mesh_peers", "mesh_inspect_peer", "mesh_send_peer", "mesh_blackboard"]);
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      const serialized = JSON.stringify(tool.inputSchema);
      expect(serialized).not.toContain("oneOf");
      expect(serialized).not.toContain("anyOf");
      expect(serialized).not.toContain("allOf");
    }

    const statusRes = await dispatchRoute(route, { path: AGENT_MESH_STATUS_PATH, method: "GET", isAdmin: true });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.jsonBody).toMatchObject({ ok: true, externalPeerCount: 2, botCount: 1 });
  });

  it("flags CONFLICT WARNING in mesh_peers when >= 2 active agents share a normalized cwd", async () => {
    const { host } = createHarness();
    const { text } = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "mesh_peers", arguments: { self_id: "wsl/sp1/t1", branch: "feat/mesh", intent: "refactoring auth middleware" } },
      }),
    );
    expect(text).toContain("CONFLICT WARNING:");
    expect(text).toContain("c:/users/admin/project/storagent");
    expect(text).toContain("refactoring auth middleware");
  });

  it("inspects peer screen lines and routes mesh_send_peer to both external agents and MausBot", async () => {
    const { host, sendSpy, sendToBotSpy } = createHarness();

    const { text: inspectText } = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "mesh_inspect_peer", arguments: { agent_id: "wsl/sp1/t1", lines: 2 } },
      }),
    );
    expect(inspectText).toContain("line 3\\nline 4");
    expect(inspectText).not.toContain("line 1");

    await host.handleMcpFrame({
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: { name: "mesh_send_peer", arguments: { target_id: "win32/sp2/t2", from_agent: "claude-wsl", message: "Hold off on touching schema.prisma", force: true } },
    });
    expect(sendSpy).toHaveBeenCalledWith("win32/sp2/t2", { text: "[From peer claude-wsl]: Hold off on touching schema.prisma", force: true });

    await host.handleMcpFrame({
      jsonrpc: "2.0",
      id: 22,
      method: "tools/call",
      params: { name: "mesh_send_peer", arguments: { target_id: "MausBot", from_agent: "codex-win", message: "Auth migration tests passed" } },
    });
    expect(sendToBotSpy).toHaveBeenCalledWith("main-bot", "[From peer codex-win]: Auth migration tests passed");
  });

  it("persists blackboard notes and enforces overlapping claim_path conflict locks + TTL expiry", async () => {
    const { dataDir, host, advanceMs } = createHarness();

    await host.handleMcpFrame({
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: { name: "mesh_blackboard", arguments: { action: "write", key: "api-contract", value: "POST /v2/login returns { sessionToken }", owner: "claude-1", cwd: "/home/yangshuo/project/StoraGent" } },
    });

    const claimOk = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: { name: "mesh_blackboard", arguments: { action: "claim_path", cwd: "/mnt/c/Users/admin/project/StoraGent", path: "src/auth", owner: "claude-1", ttl_minutes: 30 } },
      }),
    );
    expect(claimOk.isError).toBeUndefined();

    const conflictResult = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 32,
        method: "tools/call",
        params: { name: "mesh_blackboard", arguments: { action: "claim_path", cwd: "C:\\Users\\admin\\project\\StoraGent", path: "src\\auth\\session.ts", owner: "codex-2" } },
      }),
    );
    expect(conflictResult.isError).toBe(true);
    expect(conflictResult.text).toContain('held by "claude-1"');

    const reloaded = createHarness({ dataDir });
    const readNote = unwrapToolCall(
      await reloaded.host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 33,
        method: "tools/call",
        params: { name: "mesh_blackboard", arguments: { action: "read", key: "api-contract" } },
      }),
    );
    expect(readNote.text).toContain("sessionToken");

    advanceMs(31 * 60_000);
    const afterExpiry = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 34,
        method: "tools/call",
        params: { name: "mesh_blackboard", arguments: { action: "claim_path", cwd: "C:\\Users\\admin\\project\\StoraGent", path: "src/auth/session.ts", owner: "codex-2" } },
      }),
    );
    expect(afterExpiry.isError).toBeUndefined();

    const released = unwrapToolCall(
      await host.handleMcpFrame({
        jsonrpc: "2.0",
        id: 35,
        method: "tools/call",
        params: { name: "mesh_blackboard", arguments: { action: "release_path", cwd: "C:\\Users\\admin\\project\\StoraGent", path: "src/auth/session.ts", owner: "codex-2" } },
      }),
    );
    expect(released.text).toContain('"released":1');
  });
});
