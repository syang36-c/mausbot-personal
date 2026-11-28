/** Local Peer-to-Peer Agent Mesh host: token management, blackboard locks, CWD conflict detection, and MCP JSON-RPC. */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";
import { cleanExternalAgentTitle, type ExternalAgentRecord } from "../../shared/external-agents.ts";

export interface MeshBotSummary {
  id: string;
  name: string;
  status?: string;
  cwd?: string;
  description?: string;
}

export interface MeshSendToBotResult {
  ok: boolean;
  botId?: string;
  threadId?: string;
  summary?: string;
}

export interface MeshBlackboardEntry {
  key: string;
  value: string;
  owner?: string;
  cwd?: string;
  updatedAt: string;
  expiresAt?: string;
}

export interface MeshPathClaim {
  cwd: string;
  normalizedCwd: string;
  path: string;
  normalizedPath: string;
  owner: string;
  createdAt: string;
  expiresAt: string;
}

export interface MeshCwdConflict {
  normalizedCwd: string;
  cwd: string;
  agents: Array<{ id: string; name: string; status: string }>;
}

export interface AgentMeshStatus {
  ok: true;
  peerCount: number;
  externalPeerCount: number;
  botCount: number;
  announcedPeerCount: number;
  blackboardCount: number;
  activeClaimCount: number;
  conflicts: MeshCwdConflict[];
}

export interface AgentMeshHostDeps {
  dataDir: string;
  token?: string;
  externalAgentsHost: Pick<ExternalAgentsRouteHost, "list" | "readDetail" | "send">;
  listBots?: () => ReadonlyArray<MeshBotSummary> | Promise<ReadonlyArray<MeshBotSummary>>;
  sendToBot?: (botIdOrName: string, message: string) => Promise<MeshSendToBotResult>;
  now?: () => number;
}

export interface AgentMeshHost {
  readonly token: string;
  status(): Promise<AgentMeshStatus>;
  handleMcpFrame(frame: unknown): Promise<Record<string, unknown> | undefined>;
  handleMcpPayload(body: unknown): Promise<{ status: 200 | 202; body?: unknown }>;
}

interface AnnouncedPeer {
  id: string;
  name: string;
  cwd?: string;
  branch?: string;
  intent?: string;
  updatedAt: number;
}

interface BlackboardFileState {
  entries: Record<string, MeshBlackboardEntry>;
  claims: MeshPathClaim[];
}

const TOKEN_FILE = "agent-mesh.token";
const BLACKBOARD_FILE = "agent-mesh-blackboard.json";
const PEER_HEARTBEAT_TTL_MS = 15 * 60_000;
const DEFAULT_CLAIM_TTL_MINUTES = 60;

export function getOrCreateMeshToken(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true });
  const tokenPath = path.join(dataDir, TOKEN_FILE);
  if (existsSync(tokenPath)) {
    const existing = readFileSync(tokenPath, "utf8").trim();
    if (/^[A-Za-z0-9._-]{24,256}$/.test(existing)) return existing;
  }
  const token = randomBytes(32).toString("hex");
  const tmpPath = `${tokenPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, tokenPath);
  try { chmodSync(tokenPath, 0o600); } catch {}
  return token;
}

/** Normalizes Windows (`C:\...`), WSL (`/mnt/c/...`), and UNC WSL (`\\wsl.localhost\Distro\...`) paths to one key. */
export function normalizeMeshCwd(cwd: string | undefined | null): string {
  const raw = String(cwd ?? "").trim();
  if (!raw || raw === "~") return "";
  let slash = raw.replace(/\\/g, "/").replace(/^\/\/wsl(?:\.localhost|\$)\/[^/]+/i, "");
  const mnt = /^\/mnt\/([a-zA-Z])(\/.*|$)/.exec(slash);
  if (mnt) slash = `${mnt[1]!.toLowerCase()}:${mnt[2] || "/"}`;
  slash = slash.replace(/\/{2,}/g, "/");
  if (/^[a-zA-Z]:/.test(slash)) slash = slash.toLowerCase();
  if (slash.length > 1 && !/^[a-z]:\/$/i.test(slash)) slash = slash.replace(/\/+$/, "");
  return slash;
}

export function normalizeClaimPath(rawPath: string | undefined | null, baseCwd?: string): string {
  let clean = String(rawPath ?? "").trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  const normBase = normalizeMeshCwd(baseCwd);
  const normCandidate = normalizeMeshCwd(clean);
  if (normBase && normCandidate) {
    if (normCandidate === normBase) return ".";
    if (normCandidate.startsWith(`${normBase}/`)) clean = normCandidate.slice(normBase.length + 1);
  }
  return clean.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "") || ".";
}

export function pathsOverlap(a: string, b: string): boolean {
  return a === "." || b === "." || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

const MESH_TOOLS = [
  {
    name: "mesh_peers",
    description: "List live peer CLI/Desktop agents and OpenMausBot bots across Windows and WSL, optionally announcing cwd/branch/intent and flagging repo conflicts.",
    inputSchema: {
      type: "object",
      properties: {
        self_id: { type: "string", description: "Caller agent identifier for heartbeat registration." },
        self_name: { type: "string", description: "Caller display name." },
        cwd: { type: "string", description: "Caller active repository or working directory." },
        branch: { type: "string", description: "Caller active git branch." },
        intent: { type: "string", description: "Short summary of current work." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "mesh_inspect_peer",
    description: "Read recent terminal screen output and structured steps from a peer agent or bot.",
    inputSchema: {
      type: "object",
      properties: {
        agent_id: { type: "string", description: "Target external agent ID or OpenMausBot bot ID/name." },
        lines: { type: "integer", minimum: 1, maximum: 500, description: "Trailing screen lines to read (default 60)." },
      },
      required: ["agent_id"],
      additionalProperties: false,
    },
  },
  {
    name: "mesh_send_peer",
    description: "Send a direct coordination message to a peer CLI/Desktop agent or OpenMausBot bot (such as MausBot).",
    inputSchema: {
      type: "object",
      properties: {
        target_id: { type: "string", description: "Target external agent ID or bot ID/name (e.g. MausBot)." },
        message: { type: "string", description: "Message body to deliver." },
        from_agent: { type: "string", description: "Caller agent identifier prepended to the message." },
        force: { type: "boolean", description: "Deliver immediately even when target external agent appears busy." },
      },
      required: ["target_id", "message"],
      additionalProperties: false,
    },
  },
  {
    name: "mesh_blackboard",
    description: "Read/write shared cross-agent notes and claim/release exclusive file or directory locks per repository.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "read", "write", "delete", "claim_path", "release_path"], description: "Blackboard operation." },
        key: { type: "string", description: "Shared note key for read, write, or delete." },
        value: { type: "string", description: "Shared note content for write." },
        cwd: { type: "string", description: "Repository working directory for notes or path claims." },
        path: { type: "string", description: "Relative or full file/folder path for claim_path or release_path." },
        owner: { type: "string", description: "Agent ID or name owning the note or path claim." },
        ttl_minutes: { type: "number", minimum: 1, maximum: 1440, description: "Lock/note TTL in minutes (default 60 for claims)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
] as const;

type RpcId = string | number | null;
const rpcResult = (id: RpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const toolReply = (text: string, isError = false) =>
  isError ? { content: [{ type: "text" as const, text }], isError: true } : { content: [{ type: "text" as const, text }] };
const strArg = (args: Record<string, unknown>, key: string) => (typeof args[key] === "string" ? args[key].trim() : "");

export function createAgentMeshHost(deps: AgentMeshHostDeps): AgentMeshHost {
  const now = deps.now ?? (() => Date.now());
  const token = deps.token ?? getOrCreateMeshToken(deps.dataDir);
  const blackboardPath = path.join(deps.dataDir, BLACKBOARD_FILE);
  const announcedPeers = new Map<string, AnnouncedPeer>();

  function saveBlackboard(state: BlackboardFileState): void {
    mkdirSync(deps.dataDir, { recursive: true });
    const tmpPath = `${blackboardPath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, blackboardPath);
  }

  function loadBlackboard(): BlackboardFileState {
    const ts = now();
    let raw: Partial<BlackboardFileState> = {};
    if (existsSync(blackboardPath)) {
      try { raw = JSON.parse(readFileSync(blackboardPath, "utf8")) as Partial<BlackboardFileState>; } catch {}
    }
    const entries: Record<string, MeshBlackboardEntry> = {};
    let dirty = false;
    for (const [k, entry] of Object.entries(raw.entries ?? {})) {
      if (!entry || typeof entry.value !== "string") continue;
      if (entry.expiresAt && Date.parse(entry.expiresAt) <= ts) { dirty = true; continue; }
      entries[k] = entry;
    }
    const claims: MeshPathClaim[] = [];
    for (const claim of Array.isArray(raw.claims) ? raw.claims : []) {
      if (!claim || typeof claim.owner !== "string" || typeof claim.normalizedPath !== "string") continue;
      if (Date.parse(claim.expiresAt) <= ts) { dirty = true; continue; }
      claims.push(claim);
    }
    if (dirty) saveBlackboard({ entries, claims });
    return { entries, claims };
  }

  async function collectSnapshot() {
    const cutoff = now() - PEER_HEARTBEAT_TTL_MS;
    for (const [id, peer] of announcedPeers) if (peer.updatedAt < cutoff) announcedPeers.delete(id);
    const [{ agents }, bots] = await Promise.all([deps.externalAgentsHost.list(), Promise.resolve(deps.listBots?.() ?? [])]);
    const board = loadBlackboard();
    const matchedAnnounced = new Set<string>();
    const activeByCwd = new Map<string, { cwd: string; agents: Array<{ id: string; name: string; status: string }> }>();

    const recordActive = (cwd: string | undefined, id: string, name: string, status: string, isActive: boolean) => {
      const norm = isActive ? normalizeMeshCwd(cwd) : "";
      if (!norm) return;
      const group = activeByCwd.get(norm) ?? { cwd: cwd!, agents: [] };
      if (!group.agents.some((a) => a.id === id)) group.agents.push({ id, name, status });
      activeByCwd.set(norm, group);
    };

    const externalPeers = agents.map((a: ExternalAgentRecord) => {
      const hb = announcedPeers.get(a.id) ?? (a.sessionId ? announcedPeers.get(a.sessionId) : undefined) ?? (a.terminalId ? announcedPeers.get(a.terminalId) : undefined);
      if (hb) matchedAnnounced.add(hb.id);
      const name = cleanExternalAgentTitle(a);
      const cwd = hb?.cwd ?? a.cwd;
      recordActive(cwd, a.id, name, a.attention, a.attention === "working" || a.attention === "blocked");
      return { id: a.id, kind: "external" as const, name, program: a.program, machine: a.machine, attention: a.attention, cwd, branch: hb?.branch, intent: hb?.intent ?? a.statusMessage };
    });

    for (const b of bots) recordActive(b.cwd, `bot:${b.id}`, b.name, b.status ?? "idle", b.status === "working" || b.status === "blocked");
    const standaloneHeartbeats: AnnouncedPeer[] = [];
    for (const peer of announcedPeers.values()) {
      if (matchedAnnounced.has(peer.id)) continue;
      standaloneHeartbeats.push(peer);
      recordActive(peer.cwd, peer.id, peer.name, "working", true);
    }
    const conflicts: MeshCwdConflict[] = [];
    for (const [normalizedCwd, g] of activeByCwd) if (g.agents.length >= 2) conflicts.push({ normalizedCwd, cwd: g.cwd, agents: g.agents });
    return { externalPeers, bots, standaloneHeartbeats, board, conflicts };
  }

  function handleBlackboard(rawArgs: Record<string, unknown>) {
    const action = strArg(rawArgs, "action");
    const key = strArg(rawArgs, "key");
    const cwd = strArg(rawArgs, "cwd");
    const rawPath = strArg(rawArgs, "path");
    const owner = strArg(rawArgs, "owner");
    const ttl = typeof rawArgs.ttl_minutes === "number" && Number.isFinite(rawArgs.ttl_minutes) && rawArgs.ttl_minutes > 0 ? Math.min(1440, rawArgs.ttl_minutes) : undefined;
    const state = loadBlackboard();
    const ts = now();

    if (action === "list") {
      const norm = cwd ? normalizeMeshCwd(cwd) : "";
      const entries = Object.values(state.entries).filter((e) => !norm || normalizeMeshCwd(e.cwd) === norm);
      const claims = state.claims.filter((c) => !norm || c.normalizedCwd === norm);
      return toolReply(JSON.stringify({ entries, claims }, null, 2));
    }
    if (action === "read") {
      if (!key) return toolReply("key is required for action=read.", true);
      return state.entries[key] ? toolReply(JSON.stringify(state.entries[key], null, 2)) : toolReply(`Blackboard key not found: ${key}`, true);
    }
    if (action === "write") {
      if (!key || typeof rawArgs.value !== "string") return toolReply("key and string value are required for action=write.", true);
      const entry: MeshBlackboardEntry = {
        key, value: rawArgs.value, ...(owner ? { owner } : {}), ...(cwd ? { cwd } : {}),
        updatedAt: new Date(ts).toISOString(), ...(ttl ? { expiresAt: new Date(ts + ttl * 60_000).toISOString() } : {}),
      };
      state.entries[key] = entry;
      saveBlackboard(state);
      return toolReply(JSON.stringify({ ok: true, entry }, null, 2));
    }
    if (action === "delete") {
      if (!key) return toolReply("key is required for action=delete.", true);
      const existed = Object.hasOwn(state.entries, key);
      delete state.entries[key];
      if (existed) saveBlackboard(state);
      return toolReply(JSON.stringify({ ok: true, deleted: existed }));
    }
    if (action === "claim_path") {
      if (!cwd || !rawPath || !owner) return toolReply("cwd, path, and owner are required for action=claim_path.", true);
      const normalizedCwd = normalizeMeshCwd(cwd);
      const normalizedPath = normalizeClaimPath(rawPath, cwd);
      if (!normalizedCwd) return toolReply("Invalid cwd for claim_path.", true);
      const conflict = state.claims.find((c) => c.normalizedCwd === normalizedCwd && c.owner !== owner && pathsOverlap(normalizedPath, c.normalizedPath));
      if (conflict) return toolReply(`CONFLICT: Path "${normalizedPath}" in "${cwd}" overlaps active claim "${conflict.path}" held by "${conflict.owner}" until ${conflict.expiresAt}.`, true);
      const expiresAt = new Date(ts + (ttl ?? DEFAULT_CLAIM_TTL_MINUTES) * 60_000).toISOString();
      const idx = state.claims.findIndex((c) => c.normalizedCwd === normalizedCwd && c.owner === owner && c.normalizedPath === normalizedPath);
      const claim: MeshPathClaim = { cwd, normalizedCwd, path: rawPath, normalizedPath, owner, createdAt: idx >= 0 ? state.claims[idx]!.createdAt : new Date(ts).toISOString(), expiresAt };
      if (idx >= 0) state.claims[idx] = claim; else state.claims.push(claim);
      saveBlackboard(state);
      return toolReply(JSON.stringify({ ok: true, claim }, null, 2));
    }
    if (action === "release_path") {
      if (!cwd || (!rawPath && !owner)) return toolReply("cwd and at least one of path or owner are required for action=release_path.", true);
      const normalizedCwd = normalizeMeshCwd(cwd);
      const normalizedPath = rawPath ? normalizeClaimPath(rawPath, cwd) : "";
      const before = state.claims.length;
      state.claims = state.claims.filter((c) => c.normalizedCwd !== normalizedCwd || Boolean(normalizedPath && c.normalizedPath !== normalizedPath) || Boolean(owner && c.owner !== owner));
      const released = before - state.claims.length;
      if (released > 0) saveBlackboard(state);
      return toolReply(JSON.stringify({ ok: true, released }));
    }
    return toolReply(`Unsupported blackboard action: ${action}`, true);
  }

  async function callTool(name: string, rawArgs: Record<string, unknown>) {
    if (name === "mesh_peers") {
      const selfId = strArg(rawArgs, "self_id");
      const selfName = strArg(rawArgs, "self_name");
      const cwd = strArg(rawArgs, "cwd") || undefined;
      const branch = strArg(rawArgs, "branch") || undefined;
      const intent = strArg(rawArgs, "intent") || undefined;
      if (selfId || (selfName && (cwd || branch || intent))) {
        const id = selfId || `peer:${selfName}`;
        announcedPeers.set(id, { id, name: selfName || selfId, ...(cwd ? { cwd } : {}), ...(branch ? { branch } : {}), ...(intent ? { intent } : {}), updatedAt: now() });
      }
      const snap = await collectSnapshot();
      const warnings = snap.conflicts.map((c) => `CONFLICT WARNING: ${c.agents.length} active agents share repo/folder "${c.cwd}" [${c.normalizedCwd}]: ${c.agents.map((a) => `${a.name} (${a.id}, ${a.status})`).join(", ")}. Use mesh_blackboard claim_path before editing shared files.`);
      const payload = JSON.stringify({ conflicts: snap.conflicts, externalAgents: snap.externalPeers, bots: snap.bots, announcedPeers: snap.standaloneHeartbeats, activeClaims: snap.board.claims }, null, 2);
      return toolReply([...warnings, payload].join("\n\n"));
    }
    if (name === "mesh_inspect_peer") {
      const agentId = strArg(rawArgs, "agent_id");
      if (!agentId) return toolReply("agent_id is required.", true);
      const maxLines = typeof rawArgs.lines === "number" && Number.isFinite(rawArgs.lines) ? Math.max(1, Math.min(500, Math.trunc(rawArgs.lines))) : 60;
      const detail = await deps.externalAgentsHost.readDetail(agentId);
      if (detail) {
        const screenLines = detail.screenText ? detail.screenText.split("\n").slice(-maxLines).join("\n") : "";
        return toolReply(JSON.stringify({ agent: detail.agent, screenLines, steps: detail.steps?.slice(-10) ?? [] }, null, 2));
      }
      const bots = await Promise.resolve(deps.listBots?.() ?? []);
      const botKey = agentId.startsWith("bot:") ? agentId.slice(4) : agentId;
      const matchedBot = bots.find((b) => b.id === botKey || b.name.toLowerCase() === botKey.toLowerCase());
      return matchedBot ? toolReply(JSON.stringify({ bot: matchedBot }, null, 2)) : toolReply(`Peer not found: ${agentId}`, true);
    }
    if (name === "mesh_send_peer") {
      const targetId = strArg(rawArgs, "target_id");
      const message = typeof rawArgs.message === "string" ? rawArgs.message : "";
      const fromAgent = strArg(rawArgs, "from_agent");
      if (!targetId || !message.trim()) return toolReply("target_id and non-empty message are required.", true);
      const formatted = fromAgent ? `[From peer ${fromAgent}]: ${message}` : message;
      const [{ agents }, bots] = await Promise.all([deps.externalAgentsHost.list(), Promise.resolve(deps.listBots?.() ?? [])]);
      const isExternalMatch = agents.some((a) => a.id === targetId);
      const botQuery = targetId.startsWith("bot:") ? targetId.slice(4) : targetId;
      const matchedBot = bots.find((b) => b.id === botQuery || b.name.toLowerCase() === botQuery.toLowerCase());
      if (deps.sendToBot && (targetId.startsWith("bot:") || (!isExternalMatch && (matchedBot || targetId.toLowerCase() === "mausbot")))) {
        const res = await deps.sendToBot(matchedBot?.id ?? botQuery, formatted);
        return toolReply(JSON.stringify(res), !res.ok);
      }
      const sent = await deps.externalAgentsHost.send(targetId, { text: formatted, force: rawArgs.force === true });
      return toolReply(JSON.stringify(sent), !sent.ok);
    }
    return name === "mesh_blackboard" ? handleBlackboard(rawArgs) : null;
  }

  async function handleMcpFrame(frame: unknown): Promise<Record<string, unknown> | undefined> {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) return rpcError(null, -32600, "Invalid JSON-RPC request.");
    const obj = frame as Record<string, unknown>;
    const hasId = Object.hasOwn(obj, "id");
    const id: RpcId = typeof obj.id === "string" || typeof obj.id === "number" || obj.id === null ? obj.id : null;
    const method = typeof obj.method === "string" ? obj.method : "";
    if (!method) return hasId ? rpcError(id, -32600, "Missing JSON-RPC method.") : undefined;
    if (!hasId) return undefined;
    const params = obj.params && typeof obj.params === "object" && !Array.isArray(obj.params) ? (obj.params as Record<string, unknown>) : {};
    if (method === "initialize") {
      const protocolVersion = typeof params.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
      return rpcResult(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "mausbot-mesh", version: "1.0.0" } });
    }
    if (method === "ping") return rpcResult(id, {});
    if (method === "tools/list") return rpcResult(id, { tools: MESH_TOOLS });
    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
      try {
        const res = await callTool(toolName, toolArgs);
        return res ? rpcResult(id, res) : rpcError(id, -32602, `Unknown mesh tool: ${toolName}`);
      } catch (error) {
        return rpcResult(id, toolReply(error instanceof Error ? error.message : String(error), true));
      }
    }
    return rpcError(id, -32601, `Method not found: ${method}`);
  }

  return {
    token,
    async status(): Promise<AgentMeshStatus> {
      const snap = await collectSnapshot();
      return {
        ok: true,
        peerCount: snap.externalPeers.length + snap.bots.length + snap.standaloneHeartbeats.length,
        externalPeerCount: snap.externalPeers.length,
        botCount: snap.bots.length,
        announcedPeerCount: snap.standaloneHeartbeats.length,
        blackboardCount: Object.keys(snap.board.entries).length,
        activeClaimCount: snap.board.claims.length,
        conflicts: snap.conflicts,
      };
    },
    handleMcpFrame,
    async handleMcpPayload(body: unknown): Promise<{ status: 200 | 202; body?: unknown }> {
      if (Array.isArray(body)) {
        if (body.length === 0) return { status: 200, body: rpcError(null, -32600, "Empty JSON-RPC batch.") };
        const replies = (await Promise.all(body.map((f) => handleMcpFrame(f)))).filter((r): r is Record<string, unknown> => r !== undefined);
        return replies.length === 0 ? { status: 202 } : { status: 200, body: replies };
      }
      const reply = await handleMcpFrame(body);
      return reply === undefined ? { status: 202 } : { status: 200, body: reply };
    },
  };
}
