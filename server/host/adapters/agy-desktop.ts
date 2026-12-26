// Adapter for Windows Desktop Antigravity (`Antigravity.exe` / `language_server.exe` Connect HTTP+JSON API +
// `brain/<id>/.system_generated/logs/transcript.jsonl`) and WSL Antigravity CLI (`~/.gemini/antigravity-cli`) trajectories.
import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { open as openFile, readdir, readFile, readlink, realpath, stat as statAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, posix, sep, win32 } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type {
  ExternalAgentAttention,
  ExternalAgentDetail,
  ExternalAgentInterruptResult,
  ExternalAgentRecord,
  ExternalAgentSendResult,
  ExternalAgentSpawnResult,
  ExternalAgentStep,
  AgySwarmSnapshot,
} from "../../../shared/external-agents.ts";
import { windowsToWslPath } from "../../harness/wsl-launch.ts";
import {
  cleanHarnessStepText,
  decodeFileUriToPath,
  formatAgyConversationTitle,
  inspectAgyTranscriptTailText,
  parseAgyPbtxtLastViewMs,
  parseAgyTranscriptJsonl,
  summarizeAgyToolCallDetail,
  summarizeAgyToolCallInfo,
  unwrapAgyArgValue,
  type AgyTranscript,
  type AgyTranscriptTailSignals,
} from "./agy-transcript.ts";
import { readAgySwarm } from "./agy-swarm.ts";
import { appendedJsonl } from "./appended-jsonl.ts";
import { MAX_IMAGE_BYTES, readTranscriptImage, type TranscriptImageFile } from "./transcript-images.ts";
import { wslHomesRoot, wslHomeWith } from "./wsl-homes.ts";

export {
  cleanHarnessStepText,
  decodeFileUriToPath,
  formatAgyConversationTitle,
  inspectAgyTranscriptTailText,
  parseAgyPbtxtLastViewMs,
  parseAgyTranscriptJsonl,
  summarizeAgyToolCallDetail,
  summarizeAgyToolCallInfo,
  unwrapAgyArgValue,
};

const execFileAsync = promisify(execFileCb);

export const AGY_AGENT_ID_PREFIX = "agy-desktop:";

const SYSTEM_WINDOWS_USERS = new Set(["All Users", "Default", "Default User", "Public"]);
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAIL_SNIFF_BYTES = 32_768;
const TAIL_INSPECT_WINDOW_MS = 48 * 3600 * 1000;

export interface AgyHubDaemonInfo {
  pid: number; httpPort: number; httpsPort?: number; lsVersion?: string; csrfToken: string; filePath: string; mtimeMs: number;
}
export interface AgyProjectMeta { id: string; name: string; cwd?: string; }
export interface AgyConversationWire {
  id: string;
  metadata?: { createTime?: string; projectId?: string; environmentId?: string; parentConversationId?: string; rootConversationId?: string; tags?: string[] };
  annotations?: {
    title?: string; tags?: string[]; archived?: boolean; pinned?: boolean; starred?: boolean; conversationGroupId?: string;
    unread?: boolean; lastViewedTime?: string; lastReadTime?: string;
  };
  state?: {
    summary?: string; runState?: string; updateTime?: string;
    unread?: boolean; waitingForUser?: boolean; pendingApproval?: boolean; blockedKind?: string;
  };
}
export interface AgyCreateConversationInput {
  title?: string; prompt?: string; model?: string; projectId?: string; environmentId?: string; tags?: string[];
}
export type WslPidLookupResult =
  | { kind: "found"; sessionId: string }
  | { kind: "idle" }
  | { kind: "unavailable" };
export interface AgyCliCorrelationHint {
  sessionId?: string;
  pid?: number;
  cwd?: string;
  title?: string;
  statusMessage?: string;
}
export interface AgyCliCorrelationMatch {
  sessionId: string; steps: ExternalAgentStep[]; tokensUsed?: number; model?: string; updatedAt?: string;
}
export interface AgyDesktopAdapterDeps {
  platform?: NodeJS.Platform; agyDataDir?: string; projectsDir?: string; wslCliDataDir?: string; languageServerExe?: string;
  wslDistro?: string;
  host?: string; probeTimeoutMs?: number; requestTimeoutMs?: number; maxHubCandidates?: number; fetchImpl?: typeof fetch;
  resolveWslPidSessionId?: (pid: number) => Promise<WslPidLookupResult>;
  execWslCommand?: (argv: readonly string[]) => Promise<string | null>;
  execFileImpl?: (file: string, args: readonly string[], options: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>;
}

export interface AgyListResult { connected: boolean; agents: ExternalAgentRecord[]; projects: AgyProjectMeta[] }

export interface AgyDesktopAdapter {
  discoverHub(forceRefresh?: boolean): Promise<AgyHubDaemonInfo | null>;
  listAgents(options?: { pageSize?: number; includeArchived?: boolean }): Promise<AgyListResult>;
  readSwarm(idOrConvId: string): Promise<AgySwarmSnapshot | null>;
  getConversation(idOrConvId: string): Promise<ExternalAgentRecord | null>;
  getDetail(idOrConvId: string): Promise<ExternalAgentDetail | null>;
  readSteps(idOrConvId: string, source?: "desktop" | "wsl-cli"): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number }>;
  /** The image a ref of this conversation's own steps names. */
  readImage(idOrConvId: string, ref: string, source?: "desktop" | "wsl-cli"): Promise<TranscriptImageFile | undefined>;
  correlateWslCliSession(hint?: AgyCliCorrelationHint): Promise<AgyCliCorrelationMatch | null>;
  createConversation(input: AgyCreateConversationInput): Promise<ExternalAgentSpawnResult>;
  sendMessage(idOrConvId: string, text: string, options?: { title?: string }): Promise<ExternalAgentSendResult>;
  interrupt(idOrConvId: string): Promise<ExternalAgentInterruptResult>;
  invalidateCache?(): void;
  close(): Promise<void>;
}

export function stripAgyPrefix(idOrConvId: string): string {
  return idOrConvId.startsWith(AGY_AGENT_ID_PREFIX) ? idOrConvId.slice(AGY_AGENT_ID_PREFIX.length) : idOrConvId;
}

/** Format a SQLite path as an immutable read-only URI, preserving 4-slash UNC authority (`file:////server/...`). */
export function toSqliteImmutableUri(dbPath: string): string {
  const normalized = dbPath.replace(/\\/g, "/");
  const encoded = encodeURI(normalized).replace(/\?/g, "%3F").replace(/#/g, "%23");
  const prefix = normalized.startsWith("/") ? "file://" : "file:///";
  return `${prefix}${encoded}?immutable=1`;
}

function detectWindowsUserRootOnWsl(): string | undefined {
  const usersDir = "/mnt/c/Users";
  try {
    if (!existsSync(usersDir)) return undefined;
    for (const entry of readdirSync(usersDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SYSTEM_WINDOWS_USERS.has(entry.name) || /^(?:CodexSandbox|TEMP|UMFD-|WDAGUtilityAccount)/i.test(entry.name)) continue;
      const candidate = posix.join(usersDir, entry.name);
      if (existsSync(posix.join(candidate, ".gemini", "antigravity"))) return candidate;
    }
  } catch { return undefined; }
  return undefined;
}

export function resolveDefaultAgyPaths(platform: NodeJS.Platform = process.platform): {
  agyDataDir: string; projectsDir: string; languageServerExe: string;
} {
  if (platform === "win32") {
    const home = homedir();
    const localAppData = process.env.LOCALAPPDATA || win32.join(home, "AppData", "Local");
    return {
      agyDataDir: win32.join(home, ".gemini", "antigravity"),
      projectsDir: win32.join(home, ".gemini", "config", "projects"),
      languageServerExe: win32.join(localAppData, "Programs", "antigravity", "resources", "bin", "language_server.exe"),
    };
  }
  const winUser = detectWindowsUserRootOnWsl() ?? "/mnt/c/Users/admin";
  return {
    agyDataDir: posix.join(winUser, ".gemini", "antigravity"),
    projectsDir: posix.join(winUser, ".gemini", "config", "projects"),
    languageServerExe: posix.join(winUser, "AppData", "Local", "Programs", "antigravity", "resources", "bin", "language_server.exe"),
  };
}

/**
 * Best-effort mirror of Antigravity 2.37's own sidebar: it lists only root conversations (a subagent or a
 * tool-started run has another rootConversationId), and observed on its sidebar it leaves out root runs that
 * never got a title. A running untitled run is kept so a just-started conversation shows before its title lands.
 */
export function isAgySidebarConversationCandidate(conv: AgyConversationWire): boolean {
  const parent = conv.metadata?.parentConversationId?.trim();
  if (parent && parent !== conv.id) return false;
  const root = conv.metadata?.rootConversationId?.trim();
  if (root && root !== conv.id) return false;
  if (conv.annotations?.title?.trim()) return true;
  return conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
}

function mapRunStateToAttention(runState: string | undefined): ExternalAgentAttention {
  if (runState === "RUN_STATE_RUNNING" || runState === "RUN_STATE_CANCELLING") return "working";
  if (runState === "RUN_STATE_WAITING_FOR_USER" || runState === "RUN_STATE_BLOCKED") return "blocked";
  return "idle";
}

export function toAgyAgentRecord(
  conv: AgyConversationWire,
  extra?: {
    tokensUsed?: number;
    projectMeta?: AgyProjectMeta | null;
    overrideRunState?: string;
    overrideUpdateTime?: string;
    activeSubagentSummary?: string;
    tailSignals?: AgyTranscriptTailSignals | null;
    lastUserViewMs?: number;
    hasSwarm?: boolean;
  },
): ExternalAgentRecord {
  const runState = extra?.overrideRunState ?? conv.state?.runState;
  const rawProjectId = conv.metadata?.projectId;
  const projectName = extra?.projectMeta?.name?.trim()
    || (rawProjectId && rawProjectId !== "outside-of-project" && !UUID_LIKE_RE.test(rawProjectId) ? rawProjectId : undefined);
  const cleanedSummary = formatAgyConversationTitle(conv.state?.summary, 140);
  const title = formatAgyConversationTitle(conv.annotations?.title, 96)
    || formatAgyConversationTitle(conv.state?.summary, 96)
    || `AGY ${conv.id.slice(0, 8)}`;
  const effectiveUpdateTime = extra?.overrideUpdateTime || conv.state?.updateTime || conv.metadata?.createTime || new Date().toISOString();
  const effectiveUpdateMs = Date.parse(effectiveUpdateTime) || 0;

  let attention = mapRunStateToAttention(runState);
  let blockedKind: string | undefined;
  let statusOverride: string | undefined;
  let unreadDone: boolean | undefined;

  const wireWaiting = conv.state?.waitingForUser === true || conv.state?.pendingApproval === true;
  if (attention !== "working") {
    if (wireWaiting || attention === "blocked") {
      attention = "blocked";
      blockedKind = conv.state?.blockedKind || "approval";
      statusOverride = "等待确认或输入";
    } else if (extra?.tailSignals?.blocked) {
      attention = "blocked";
      blockedKind = extra.tailSignals.blocked.kind;
      statusOverride = extra.tailSignals.blocked.message;
    } else {
      const wireViewedStr = conv.annotations?.lastViewedTime ?? conv.annotations?.lastReadTime;
      const wireViewedMs = wireViewedStr ? Date.parse(wireViewedStr) : NaN;
      const viewMs = extra?.lastUserViewMs ?? (Number.isFinite(wireViewedMs) ? wireViewedMs : undefined);
      const wireUnread = conv.state?.unread === true || conv.annotations?.unread === true;
      const nativeUnread = wireUnread || (viewMs !== undefined && effectiveUpdateMs > viewMs + 1_500);
      if (nativeUnread && (extra?.tailSignals?.hasModelResponse !== false)) {
        attention = "done";
        unreadDone = true;
      }
    }
  }

  const maxMs = Math.max(effectiveUpdateMs, extra?.tailSignals?.mtimeMs ?? 0);
  const turn = maxMs > 0 ? Math.max(1, Math.floor(maxMs / 1000)) : (extra?.tailSignals?.stepCount || undefined);

  return {
    id: `${AGY_AGENT_ID_PREFIX}${conv.id}`,
    source: "agy-desktop",
    machine: "win32",
    program: "agy",
    title,
    attention,
    ...(blockedKind ? { blockedKind } : {}),
    statusMessage: runState === "RUN_STATE_CANCELLING"
      ? "Cancelling turn"
      : statusOverride || extra?.activeSubagentSummary || cleanedSummary || undefined,
    cwd: extra?.projectMeta?.cwd,
    workspace: projectName,
    space: projectName,
    ...(extra?.projectMeta ? { projectId: extra.projectMeta.id } : {}),
    ...(extra?.hasSwarm ? { hasSwarm: true } : {}),
    sessionId: conv.id,
    ...(turn !== undefined ? { turn } : {}),
    ...(unreadDone !== undefined ? { unreadDone } : {}),
    tokensUsed: extra?.tokensUsed,
    updatedAt: effectiveUpdateTime,
    canSend: true,
    canKeys: false,
    canInterrupt: runState === "RUN_STATE_RUNNING",
  };
}

interface SubagentTreeFingerprint { exists: boolean; maxMtimeMs: number; hasSwarm: boolean }

/** Security: a transcript may name any path; only a file that resolves inside the conversation's own folder is read. */
async function readConversationFile(folder: string, uri: string): Promise<Buffer | undefined> {
  const path = (decodeFileUriToPath(uri) ?? uri).replace(/\\/g, "/");
  const own = `/brain/${basename(folder)}/`;
  const at = path.indexOf(own);
  if (at < 0) return undefined;
  const [root, file] = await Promise.all([realpath(folder), realpath(join(folder, path.slice(at + own.length)))]);
  if (!file.startsWith(root + sep) || (await statAsync(file)).size > MAX_IMAGE_BYTES) return undefined;
  return readFile(file);
}

export function createAgyDesktopAdapter(deps: AgyDesktopAdapterDeps = {}): AgyDesktopAdapter {
  const platform = deps.platform ?? process.platform;
  const defaults = resolveDefaultAgyPaths(platform);
  const agyDataDir = deps.agyDataDir ?? defaults.agyDataDir;
  const projectsDir = deps.projectsDir ?? (deps.agyDataDir ? join(dirname(deps.agyDataDir), "config", "projects") : defaults.projectsDir);
  const fixedCliDir = deps.wslCliDataDir ?? (platform === "win32" ? undefined : join(homedir(), ".gemini", "antigravity-cli"));
  let foundCliDir: Promise<string> | undefined;
  const wslCliDataDir = (): Promise<string> => fixedCliDir !== undefined ? Promise.resolve(fixedCliDir)
    : (foundCliDir ??= wslHomeWith(wslHomesRoot(process.env.OMB_WSL_DISTRO || "Ubuntu-24.04"), [win32.join(".gemini", "antigravity-cli")])
      .then((home) => home && win32.join(home, ".gemini", "antigravity-cli")));
  const rawLsExe = deps.languageServerExe ?? defaults.languageServerExe;
  const languageServerExe = platform === "win32" ? rawLsExe : windowsToWslPath(rawLsExe);
  const wslDistro = deps.wslDistro ?? process.env.WSL_DISTRO_NAME ?? process.env.OMB_WSL_DISTRO ?? "Ubuntu-24.04";
  const host = deps.host ?? "127.0.0.1";
  const probeTimeoutMs = deps.probeTimeoutMs ?? 2_500;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 5_000;
  const maxHubCandidates = deps.maxHubCandidates ?? 10;

  let directTransport: ReturnType<typeof openDirectTransport> | undefined;
  async function openDirectTransport() {
    const { Agent, fetch } = await import("undici");
    // Poll language_server.exe directly with at most two concurrent sockets.
    const dispatcher = new Agent({ connect: { timeout: requestTimeoutMs }, connections: 2, pipelining: 1, keepAliveTimeout: 10_000 });
    return { dispatcher, fetch };
  }
  const fetchHub = deps.fetchImpl ?? (async (url: string, init: import("undici").RequestInit) => {
    const { dispatcher, fetch } = await (directTransport ??= openDirectTransport());
    return fetch(url, { ...init, dispatcher });
  });
  let cachedHub: AgyHubDaemonInfo | null = null;
  let cachedHubVerifiedAt = 0;
  const transcripts = appendedJsonl(parseAgyTranscriptJsonl);
  const tailSignalsCache = new Map<string, { size: number; mtimeMs: number; signals: AgyTranscriptTailSignals }>();
  const annotationViewCache = new Map<string, { mtimeMs: number; lastViewMs?: number }>();
  const projectMetaCache = new Map<string, { mtimeMs: number; meta: AgyProjectMeta | null }>();
  const swarmMembersCache = new Map<string, { mtimeMs: number; ids: string[] }>();
  const descendantActivityCache = new Map<string, {
    checkedAt: number;
    maxMtimeMs: number;
    result: { runningIds: string[]; latestUpdateTime?: string; activeSummary?: string };
  }>();
  const listCache = new Map<string, { expiresAt: number; value: AgyListResult }>();
  const inFlightList = new Map<string, Promise<AgyListResult>>();
  const convCache = new Map<string, { expiresAt: number; value: ExternalAgentRecord | null }>();
  const inFlightConv = new Map<string, Promise<ExternalAgentRecord | null>>();
  const pidSessionCache = new Map<number, { at: number; result: WslPidLookupResult }>();

  const LIST_PAGE_SIZE = 200;
  const LIST_CACHE_TTL_MS = 3_000;
  const CONV_CACHE_TTL_MS = 2_500;
  const PID_SESSION_CACHE_TTL_MS = 5_000;
  const HUB_REPROBE_TTL_MS = 15_000;
  const COLD_SUBAGENT_WINDOW_MS = 180_000;
  const IDLE_DESCENDANT_TTL_MS = 60_000;
  const RUNNING_DESCENDANT_TTL_MS = 6_000;
  const MAX_WARM_DESCENDANT_RPCS_PER_LIST = 2;
  const PRESENCE_LOCK_RE = /[/\\]presence[/\\]([a-zA-Z0-9_-]+)\.lock$/;

  function invalidateCache(): void {
    listCache.clear();
    convCache.clear();
    descendantActivityCache.clear();
    pidSessionCache.clear();
  }

  const runExecFile = deps.execFileImpl ?? (async (file, args, options) => {
    const { stdout, stderr } = await execFileAsync(file, [...args], {
      timeout: options.timeout ?? requestTimeoutMs,
      env: options.env,
      windowsHide: true,
    });
    return { stdout: String(stdout), stderr: String(stderr) };
  });

  async function resolveProjectMeta(projectId: string | undefined): Promise<AgyProjectMeta | null> {
    if (!projectId || projectId === "outside-of-project" || !/^[a-zA-Z0-9_-]+$/.test(projectId) || !projectsDir) return null;
    const filePath = join(projectsDir, `${projectId}.json`);
    try {
      const stat = await statAsync(filePath);
      const cached = projectMetaCache.get(projectId);
      if (cached && cached.mtimeMs === stat.mtimeMs) return cached.meta;
      const parsed = JSON.parse(await readFile(filePath, "utf8")) as {
        name?: unknown; title?: unknown; rootPath?: unknown; sidecar?: unknown;
        projectResources?: { resources?: Array<{ folderUri?: unknown }> };
      };
      if (parsed.sidecar) { projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta: null }); return null; }
      const rawName = typeof parsed.name === "string" && parsed.name.trim()
        ? parsed.name.trim()
        : typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "";
      if (!rawName) { projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta: null }); return null; }
      const firstUri = parsed.projectResources?.resources?.[0]?.folderUri;
      const cwd = typeof parsed.rootPath === "string" && parsed.rootPath.trim()
        ? parsed.rootPath.trim()
        : decodeFileUriToPath(typeof firstUri === "string" ? firstUri : undefined);
      const meta: AgyProjectMeta = { id: projectId, name: rawName, ...(cwd ? { cwd } : {}) };
      projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta });
      return meta;
    } catch { return null; }
  }

  async function readAnnotationLastViewMs(convId: string): Promise<number | undefined> {
    if (!agyDataDir || !/^[a-zA-Z0-9_-]+$/.test(convId)) return undefined;
    const pbPath = join(agyDataDir, "annotations", `${convId}.pbtxt`);
    try {
      const st = await statAsync(pbPath);
      const cached = annotationViewCache.get(convId);
      if (cached && cached.mtimeMs === st.mtimeMs) return cached.lastViewMs;
      const lastViewMs = parseAgyPbtxtLastViewMs(await readFile(pbPath, "utf8"));
      annotationViewCache.set(convId, { mtimeMs: st.mtimeMs, lastViewMs });
      return lastViewMs;
    } catch { return undefined; }
  }

  async function readTranscriptTailSignals(convId: string): Promise<AgyTranscriptTailSignals | null> {
    if (!agyDataDir || !/^[a-zA-Z0-9_-]+$/.test(convId)) return null;
    const transcriptPath = join(agyDataDir, "brain", convId, ".system_generated", "logs", "transcript.jsonl");
    try {
      const st = await statAsync(transcriptPath);
      const cached = tailSignalsCache.get(transcriptPath);
      if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) return cached.signals;
      let rawTail: string;
      if (st.size <= TAIL_SNIFF_BYTES) {
        rawTail = await readFile(transcriptPath, "utf8");
      } else {
        const fh = await openFile(transcriptPath, "r");
        try {
          const buf = Buffer.allocUnsafe(TAIL_SNIFF_BYTES);
          const { bytesRead } = await fh.read(buf, 0, TAIL_SNIFF_BYTES, st.size - TAIL_SNIFF_BYTES);
          const text = buf.subarray(0, bytesRead).toString("utf8");
          const firstNl = text.indexOf("\n");
          rawTail = firstNl >= 0 ? text.slice(firstNl + 1) : text;
        } finally {
          await fh.close().catch(() => {});
        }
      }
      const signals = inspectAgyTranscriptTailText(rawTail, st.mtimeMs);
      tailSignalsCache.set(transcriptPath, { size: st.size, mtimeMs: st.mtimeMs, signals });
      return signals;
    } catch { return null; }
  }

  async function connectPost<T>(hub: AgyHubDaemonInfo, servicePath: string, body: Record<string, unknown>, timeoutMs = requestTimeoutMs): Promise<T> {
    const endpoint = `http://${host}:${hub.httpPort}/${servicePath}`;
    const headers = { "content-type": "application/json", "connect-protocol-version": "1", "x-antigravity-csrf-token": hub.csrfToken };
    const init = { method: "POST", headers, body: JSON.stringify(body), redirect: "error" as const, signal: AbortSignal.timeout(timeoutMs) };
    const response = await fetchHub(endpoint, init);
    if (!response.ok) throw new Error(`AGY ${servicePath} returned HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  async function readHubCandidates(): Promise<AgyHubDaemonInfo[]> {
    const daemonDir = join(agyDataDir, "daemon");
    try {
      const names = (await readdir(daemonDir)).filter((name) => /^hub_\d+\.json$/.test(name));
      const candidates = await Promise.all(names.map(async (name): Promise<AgyHubDaemonInfo | null> => {
        const filePath = join(daemonDir, name);
        try {
          const [stat, raw] = await Promise.all([statAsync(filePath), readFile(filePath, "utf8")]);
          const parsed = JSON.parse(raw) as Partial<AgyHubDaemonInfo>;
          if (typeof parsed.httpPort !== "number" || typeof parsed.csrfToken !== "string" || !parsed.csrfToken) return null;
          return {
            pid: typeof parsed.pid === "number" ? parsed.pid : 0, httpPort: parsed.httpPort,
            httpsPort: typeof parsed.httpsPort === "number" ? parsed.httpsPort : undefined,
            lsVersion: typeof parsed.lsVersion === "string" ? parsed.lsVersion : undefined,
            csrfToken: parsed.csrfToken, filePath, mtimeMs: stat.mtimeMs,
          };
        } catch { return null; }
      }));
      return candidates.filter((item): item is AgyHubDaemonInfo => item !== null).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, maxHubCandidates);
    } catch { return []; }
  }

  async function probeHub(hub: AgyHubDaemonInfo): Promise<boolean> {
    try {
      await connectPost(hub, "product.v1.ConversationService/ListConversations", { pageSize: 1 }, probeTimeoutMs);
      return true;
    } catch { return false; }
  }

  async function discoverHub(forceRefresh = false): Promise<AgyHubDaemonInfo | null> {
    const now = Date.now();
    if (!forceRefresh && cachedHub) {
      if (now - cachedHubVerifiedAt < HUB_REPROBE_TTL_MS) return cachedHub;
      if (await probeHub(cachedHub)) { cachedHubVerifiedAt = Date.now(); return cachedHub; }
    }
    cachedHub = null;
    cachedHubVerifiedAt = 0;
    for (const candidate of await readHubCandidates()) {
      if (await probeHub(candidate)) {
        cachedHub = candidate;
        cachedHubVerifiedAt = Date.now();
        return candidate;
      }
    }
    return null;
  }

  async function withLiveHub<T>(fn: (hub: AgyHubDaemonInfo) => Promise<T>): Promise<T> {
    const first = await discoverHub(false);
    if (!first) throw new Error("Antigravity Desktop language_server is not reachable");
    try { return await fn(first); } catch {
      const refreshed = await discoverHub(true);
      if (!refreshed) throw new Error("Antigravity Desktop language_server is not reachable");
      return await fn(refreshed);
    }
  }

  async function readTranscriptFromRoot(rootDir: string, convId: string): Promise<AgyTranscript> {
    if (!rootDir) return { steps: [] };
    const cleanId = stripAgyPrefix(convId);
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanId)) return { steps: [] };
    const transcriptPath = join(rootDir, "brain", cleanId, ".system_generated", "logs", "transcript.jsonl");
    try {
      const { steps, tokensUsed, model } = await transcripts.read(transcriptPath);
      return { steps, ...(tokensUsed !== undefined ? { tokensUsed } : {}), ...(model ? { model } : {}) };
    } catch { return { steps: [] }; }
  }

  async function readImage(idOrConvId: string, ref: string, source: "desktop" | "wsl-cli" = "desktop"): Promise<TranscriptImageFile | undefined> {
    const root = source === "wsl-cli" ? await wslCliDataDir() : agyDataDir;
    const { steps } = await readTranscriptFromRoot(root, idOrConvId);
    if (!steps.some((step) => step.images?.includes(ref))) return undefined;
    const folder = join(root, "brain", stripAgyPrefix(idOrConvId));
    return readTranscriptImage(join(folder, ".system_generated", "logs", "transcript.jsonl"), ref, (uri) => readConversationFile(folder, uri));
  }

  async function readSteps(idOrConvId: string, source: "desktop" | "wsl-cli" = "desktop"): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number }> {
    return await readTranscriptFromRoot(source === "wsl-cli" ? await wslCliDataDir() : agyDataDir, idOrConvId);
  }

  function normalizeWorkspacePath(raw: string | undefined): string {
    if (!raw) return "";
    let p = raw.trim();
    if (p.startsWith("file://")) {
      p = decodeFileUriToPath(p) ?? p.slice("file://".length);
    }
    p = windowsToWslPath(p).replace(/\\/g, "/");
    if (p.length > 1) p = p.replace(/\/+$/, "");
    return p.toLowerCase();
  }

  function cleanCliTitleCandidate(raw: string | undefined): string | null {
    if (!raw) return null;
    const stripped = raw.trim().replace(/^(?:Antigravity(?:\s+CLI)?|Claude\s+Code|Codex)\s*·\s*/i, "").trim();
    if (!stripped) return null;
    if (/^[^@\s]+@[^:\s]+:\s*\S+/.test(stripped)) return null;
    if (/^(?:~|\/|[A-Za-z]:[\\/]|\\\\)/.test(stripped)) return null;
    if (/^(?:antigravity|agy|claude|codex|shell|bash|zsh)\s*\([^)]+\)$/i.test(stripped)) return null;
    return stripped;
  }

  async function resolvePidSession(pid: number): Promise<WslPidLookupResult> {
    const cached = pidSessionCache.get(pid);
    if (cached && Date.now() - cached.at < PID_SESSION_CACHE_TTL_MS) return cached.result;
    const cacheAndReturn = (result: WslPidLookupResult): WslPidLookupResult => {
      pidSessionCache.set(pid, { at: Date.now(), result });
      return result;
    };

    if (deps.resolveWslPidSessionId) {
      try {
        return cacheAndReturn(await deps.resolveWslPidSessionId(pid));
      } catch {
        return cacheAndReturn({ kind: "unavailable" });
      }
    }

    if (platform !== "win32") {
      try {
        const fdNames = await readdir(`/proc/${pid}/fd`);
        for (const name of fdNames) {
          try {
            const target = await readlink(`/proc/${pid}/fd/${name}`);
            const match = PRESENCE_LOCK_RE.exec(target);
            if (match) return cacheAndReturn({ kind: "found", sessionId: match[1]! });
          } catch { /* ignore fd closing mid-scan */ }
        }
        return cacheAndReturn({ kind: "idle" });
      } catch {
        return cacheAndReturn({ kind: "unavailable" });
      }
    }

    const probeScript = 'pid="$1"; [ -d "/proc/$pid/fd" ] || { printf "UNAVAILABLE\\n"; exit 0; }; for f in /proc/"$pid"/fd/*; do t=$(readlink "$f" 2>/dev/null || true); case "$t" in */presence/*.lock) printf "FOUND:%s\\n" "$t"; exit 0;; esac; done; printf "IDLE\\n"';
    const argv = ["sh", "-c", probeScript, "sh", String(pid)];
    let rawOut: string | null = null;
    if (deps.execWslCommand) {
      rawOut = await deps.execWslCommand(argv).catch(() => null);
    }
    if (rawOut === null) {
      try {
        const { stdout } = await runExecFile("wsl.exe", ["-d", wslDistro, "-e", ...argv], { timeout: 2_500 });
        rawOut = stdout;
      } catch {
        rawOut = null;
      }
    }
    const line = (rawOut ?? "").trim();
    if (line.startsWith("FOUND:")) {
      const match = PRESENCE_LOCK_RE.exec(line.slice("FOUND:".length).trim());
      if (match) return cacheAndReturn({ kind: "found", sessionId: match[1]! });
    }
    if (line === "IDLE") return cacheAndReturn({ kind: "idle" });
    return cacheAndReturn({ kind: "unavailable" });
  }

  type SummaryRow = { conversation_id?: unknown; title?: unknown; workspace_uris?: unknown };

  function querySummaries(target: string): SummaryRow[] {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(target, { readOnly: true });
      return db.prepare(`
        SELECT conversation_id, title, workspace_uris, last_modified_time
        FROM conversation_summaries
        WHERE nesting_depth = 0
          AND (parent_conversation_id IS NULL OR parent_conversation_id = '')
        ORDER BY last_modified_time DESC
        LIMIT 100
      `).all() as SummaryRow[];
    } finally {
      try { db?.close(); } catch { /* ignore */ }
    }
  }

  function findRootCliSessionInSummariesDb(cliDir: string, hint: AgyCliCorrelationHint): string | null {
    const dbPath = join(cliDir, "conversation_summaries.db");
    if (!existsSync(dbPath)) return null;
    const candidates = [hint.statusMessage, hint.title]
      .map(cleanCliTitleCandidate)
      .filter((t): t is string => t !== null)
      .map((t) => t.toLowerCase());
    if (candidates.length === 0) return null;
    const wantWorkspace = hint.cwd ? normalizeWorkspacePath(hint.cwd) : "";

    let rows: SummaryRow[];
    try {
      rows = querySummaries(dbPath);
    } catch {
      try {
        rows = querySummaries(toSqliteImmutableUri(dbPath));
      } catch {
        return null;
      }
    }

    for (const row of rows) {
      const cid = typeof row.conversation_id === "string" ? row.conversation_id.trim() : "";
      const rowTitle = typeof row.title === "string" ? row.title.trim().toLowerCase() : "";
      if (!cid || !rowTitle || !candidates.includes(rowTitle)) continue;
      if (wantWorkspace) {
        let uris: string[] = [];
        if (typeof row.workspace_uris === "string" && row.workspace_uris.trim()) {
          try {
            const parsed = JSON.parse(row.workspace_uris) as unknown;
            if (Array.isArray(parsed)) uris = parsed.filter((u): u is string => typeof u === "string");
          } catch { /* ignore malformed workspace_uris */ }
        }
        if (!uris.some((uri) => normalizeWorkspacePath(uri) === wantWorkspace)) continue;
      }
      return cid;
    }
    return null;
  }

  async function correlateWslCliSession(hint?: AgyCliCorrelationHint): Promise<AgyCliCorrelationMatch | null> {
    const cliDir = await wslCliDataDir();
    if (!cliDir) return null;
    if (hint?.sessionId) {
      const exact = await readTranscriptFromRoot(cliDir, hint.sessionId);
      if (exact.steps.length > 0) return { sessionId: stripAgyPrefix(hint.sessionId), ...exact };
    }
    if (typeof hint?.pid === "number" && hint.pid > 0) {
      const lookup = await resolvePidSession(hint.pid);
      if (lookup.kind === "found") {
        const parsed = await readTranscriptFromRoot(cliDir, lookup.sessionId);
        return parsed.steps.length > 0 ? { sessionId: lookup.sessionId, ...parsed } : null;
      }
      if (lookup.kind === "idle") {
        return null;
      }
    }
    const matchedId = findRootCliSessionInSummariesDb(cliDir, hint ?? {});
    if (matchedId) {
      const parsed = await readTranscriptFromRoot(cliDir, matchedId);
      if (parsed.steps.length > 0) return { sessionId: matchedId, ...parsed };
    }
    return null;
  }

  function safeMtimeMs(targetPath: string): number {
    try { return statSync(targetPath).mtimeMs; } catch { return 0; }
  }

  function readSwarmMemberConvIds(membersPath: string, mtimeMs: number): string[] {
    const cached = swarmMembersCache.get(membersPath);
    if (cached && cached.mtimeMs === mtimeMs) return cached.ids;
    const ids: string[] = [];
    try {
      const parsed = JSON.parse(readFileSync(membersPath, "utf8")) as { members?: unknown };
      const entries = Array.isArray(parsed.members)
        ? parsed.members
        : parsed.members && typeof parsed.members === "object" ? Object.values(parsed.members as Record<string, unknown>) : [];
      for (const item of entries) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const cid = rec.conversation_id ?? rec.conversationId ?? rec.id;
        if (typeof cid === "string" && /^[a-zA-Z0-9_-]+$/.test(cid)) ids.push(cid);
      }
    } catch { /* ignore */ }
    swarmMembersCache.set(membersPath, { mtimeMs, ids });
    return ids;
  }

  function subagentTreeFingerprint(convId: string): SubagentTreeFingerprint {
    if (!agyDataDir || !/^[a-zA-Z0-9_-]+$/.test(convId)) return { exists: false, maxMtimeMs: 0, hasSwarm: false };
    const sysDir = join(agyDataDir, "brain", convId, ".system_generated");
    const subagentsDir = join(sysDir, "subagents");
    const swarmDir = join(sysDir, "swarm");
    const subMtime = safeMtimeMs(subagentsDir);
    const swarmMtime = safeMtimeMs(swarmDir);
    if (subMtime <= 0 && swarmMtime <= 0) return { exists: false, maxMtimeMs: 0, hasSwarm: false };

    let maxMtimeMs = Math.max(subMtime, swarmMtime, safeMtimeMs(join(sysDir, "logs", "transcript.jsonl")));
    let hasSwarm = false;
    if (subMtime > 0) {
      try {
        for (const name of readdirSync(subagentsDir)) {
          if (!name.endsWith(".json")) continue;
          maxMtimeMs = Math.max(maxMtimeMs, safeMtimeMs(join(subagentsDir, name)));
          const childId = name.slice(0, -5);
          if (/^[a-zA-Z0-9_-]+$/.test(childId)) {
            maxMtimeMs = Math.max(maxMtimeMs, safeMtimeMs(join(agyDataDir, "brain", childId, ".system_generated", "logs", "transcript.jsonl")));
          }
        }
      } catch { /* ignore */ }
    }
    if (swarmMtime > 0) {
      const membersPath = join(swarmDir, "members.json");
      const membersMtime = safeMtimeMs(membersPath);
      hasSwarm = membersMtime > 0;
      maxMtimeMs = Math.max(maxMtimeMs, membersMtime, safeMtimeMs(join(swarmDir, "board.jsonl")));
      if (membersMtime > 0) {
        for (const memberConvId of readSwarmMemberConvIds(membersPath, membersMtime)) {
          if (memberConvId === convId) continue;
          maxMtimeMs = Math.max(maxMtimeMs, safeMtimeMs(join(agyDataDir, "brain", memberConvId, ".system_generated", "logs", "transcript.jsonl")));
        }
      }
    }
    return { exists: true, maxMtimeMs, hasSwarm };
  }

  async function readSubagentRoleLabel(parentConvId: string, childConvId: string): Promise<string | undefined> {
    if (!agyDataDir) return undefined;
    try {
      const raw = await readFile(join(agyDataDir, "brain", parentConvId, ".system_generated", "subagents", `${childConvId}.json`), "utf8");
      const parsed = JSON.parse(raw) as { subagentDescriptor?: { role?: unknown; typeName?: unknown } };
      if (typeof parsed.subagentDescriptor?.role === "string" && parsed.subagentDescriptor.role.trim()) return parsed.subagentDescriptor.role.trim();
      if (typeof parsed.subagentDescriptor?.typeName === "string" && parsed.subagentDescriptor.typeName.trim()) return parsed.subagentDescriptor.typeName.trim();
    } catch { /* ignore */ }
    return undefined;
  }

  function fastPathDescendantActivity(
    convId: string,
    fp: SubagentTreeFingerprint,
    now: number,
  ): { hit: true; result: { runningIds: string[]; latestUpdateTime?: string; activeSummary?: string } } | { hit: false } {
    if (!fp.exists) return { hit: true, result: { runningIds: [] } };
    const cached = descendantActivityCache.get(convId);
    if (cached) {
      if (cached.result.runningIds.length > 0 && now - cached.checkedAt < RUNNING_DESCENDANT_TTL_MS) return { hit: true, result: cached.result };
      if (cached.result.runningIds.length === 0 && fp.maxMtimeMs === cached.maxMtimeMs && now - cached.checkedAt < IDLE_DESCENDANT_TTL_MS) return { hit: true, result: cached.result };
    }
    const wasRunning = Boolean(cached && cached.result.runningIds.length > 0);
    if (!wasRunning && (fp.maxMtimeMs <= 0 || now - fp.maxMtimeMs > COLD_SUBAGENT_WINDOW_MS)) {
      const idle = { runningIds: [] as string[] };
      descendantActivityCache.set(convId, { checkedAt: now, maxMtimeMs: fp.maxMtimeMs, result: idle });
      return { hit: true, result: idle };
    }
    return { hit: false };
  }

  async function resolveDescendantActivity(
    hub: AgyHubDaemonInfo,
    convId: string,
    depth = 0,
    allowRpc = true,
    fp = subagentTreeFingerprint(convId),
  ): Promise<{ runningIds: string[]; latestUpdateTime?: string; activeSummary?: string }> {
    const now = Date.now();
    const fast = fastPathDescendantActivity(convId, fp, now);
    if (fast.hit) return fast.result;
    if (!allowRpc) return descendantActivityCache.get(convId)?.result ?? { runningIds: [] };
    try {
      const data = await connectPost<{ conversations?: AgyConversationWire[] }>(
        hub,
        "product.v1.ConversationService/ListConversations",
        { parentConversationId: convId, pageSize: 60 },
      );
      const children = data.conversations ?? [];
      const runningIds: string[] = [];
      let latestUpdateTime: string | undefined;
      let firstDirectRole: string | undefined;

      for (const child of children) {
        const upd = child.state?.updateTime;
        if (upd && (!latestUpdateTime || upd > latestUpdateTime)) latestUpdateTime = upd;
        const rs = child.state?.runState;
        if (rs === "RUN_STATE_RUNNING" || rs === "RUN_STATE_CANCELLING") {
          runningIds.push(child.id);
          if (!firstDirectRole) firstDirectRole = await readSubagentRoleLabel(convId, child.id);
        } else if (depth < 1) {
          const childFp = subagentTreeFingerprint(child.id);
          if (childFp.exists && Date.now() - childFp.maxMtimeMs <= COLD_SUBAGENT_WINDOW_MS) {
            const nested = await resolveDescendantActivity(hub, child.id, depth + 1, true);
            if (nested.latestUpdateTime && (!latestUpdateTime || nested.latestUpdateTime > latestUpdateTime)) latestUpdateTime = nested.latestUpdateTime;
            if (nested.runningIds.length > 0) {
              runningIds.push(...nested.runningIds);
              if (!firstDirectRole && nested.activeSummary) firstDirectRole = nested.activeSummary;
            }
          }
        }
      }

      const activeSummary = runningIds.length > 0
        ? firstDirectRole ? (runningIds.length > 1 ? `${firstDirectRole} (+${runningIds.length - 1})` : firstDirectRole) : `${runningIds.length} 个子智能体运行中`
        : undefined;
      const result = { runningIds, latestUpdateTime, activeSummary };
      descendantActivityCache.set(convId, { checkedAt: Date.now(), maxMtimeMs: fp.maxMtimeMs, result });
      return result;
    } catch { return { runningIds: [] }; }
  }

  async function hydrateConversationRecord(
    hub: AgyHubDaemonInfo,
    conv: AgyConversationWire,
    tokensUsed?: number,
    allowDescendantRpc = true,
    forceTailInspect = false,
    fp = subagentTreeFingerprint(conv.id),
  ): Promise<ExternalAgentRecord> {
    const projectMeta = await resolveProjectMeta(conv.metadata?.projectId);
    const ownRunning = conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
    const descendants = ownRunning ? { runningIds: [] as string[] } : await resolveDescendantActivity(hub, conv.id, 0, allowDescendantRpc, fp);
    const hasRunningDescendants = descendants.runningIds.length > 0;
    const ownUpd = conv.state?.updateTime;
    const effectiveUpdateTime =
      descendants.latestUpdateTime && (!ownUpd || descendants.latestUpdateTime > ownUpd) ? descendants.latestUpdateTime : ownUpd;
    const updMs = Date.parse(effectiveUpdateTime ?? "") || 0;
    const shouldInspectTail = !ownRunning && !hasRunningDescendants && (forceTailInspect || updMs === 0 || Date.now() - updMs <= TAIL_INSPECT_WINDOW_MS);
    const [tailSignals, lastUserViewMs] = shouldInspectTail
      ? await Promise.all([readTranscriptTailSignals(conv.id), readAnnotationLastViewMs(conv.id)])
      : [null, await readAnnotationLastViewMs(conv.id)];

    return toAgyAgentRecord(conv, {
      tokensUsed,
      projectMeta,
      hasSwarm: fp.hasSwarm,
      ...(hasRunningDescendants ? { overrideRunState: "RUN_STATE_RUNNING", activeSubagentSummary: descendants.activeSummary } : {}),
      ...(effectiveUpdateTime ? { overrideUpdateTime: effectiveUpdateTime } : {}),
      tailSignals,
      ...(lastUserViewMs !== undefined ? { lastUserViewMs } : {}),
    });
  }

  async function listProjects(): Promise<AgyProjectMeta[]> {
    if (!projectsDir) return [];
    let names: string[];
    try { names = await readdir(projectsDir); } catch { return []; }
    const metas = await Promise.all(
      names.filter((name) => name.endsWith(".json")).map((name) => resolveProjectMeta(name.slice(0, -5))),
    );
    return metas.filter((meta): meta is AgyProjectMeta => meta !== null);
  }

  async function listAgents(
    options: { pageSize?: number; includeArchived?: boolean } = {},
  ): Promise<AgyListResult> {
    const cacheKey = `${options.pageSize ?? LIST_PAGE_SIZE}:${options.includeArchived ? 1 : 0}`;
    const now = Date.now();
    const hit = listCache.get(cacheKey);
    if (hit && now < hit.expiresAt) return hit.value;
    const pending = inFlightList.get(cacheKey);
    if (pending) return pending;

    const task = (async (): Promise<AgyListResult> => {
      try {
        return await withLiveHub(async (hub) => {
          const [data, projects] = await Promise.all([
            connectPost<{ conversations?: AgyConversationWire[] }>(
              hub,
              "product.v1.ConversationService/ListConversations",
              { pageSize: options.pageSize ?? LIST_PAGE_SIZE, includeArchived: options.includeArchived ?? false },
            ),
            listProjects(),
          ]);
          const conversations = (data.conversations ?? []).filter(isAgySidebarConversationCandidate);
          const checkNow = Date.now();
          const fingerprints = new Map(conversations.map((conv) => [conv.id, subagentTreeFingerprint(conv.id)]));
          const warmCandidates: Array<{ id: string; fp: SubagentTreeFingerprint }> = [];
          for (const conv of conversations) {
            const ownRunning = conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
            if (ownRunning) continue;
            const fp = fingerprints.get(conv.id)!;
            if (!fastPathDescendantActivity(conv.id, fp, checkNow).hit) warmCandidates.push({ id: conv.id, fp });
          }
          warmCandidates.sort((a, b) => b.fp.maxMtimeMs - a.fp.maxMtimeMs);
          for (const c of warmCandidates.slice(0, MAX_WARM_DESCENDANT_RPCS_PER_LIST)) {
            await resolveDescendantActivity(hub, c.id, 0, true, c.fp);
          }

          const agents: ExternalAgentRecord[] = [];
          for (const conv of conversations) {
            const cachedPath = join(agyDataDir, "brain", conv.id, ".system_generated", "logs", "transcript.jsonl");
            agents.push(await hydrateConversationRecord(hub, conv, transcripts.peek(cachedPath)?.value.tokensUsed, false, false, fingerprints.get(conv.id)));
          }
          const value = { connected: true, agents, projects };
          listCache.set(cacheKey, { expiresAt: Date.now() + LIST_CACHE_TTL_MS, value });
          return value;
        });
      } catch {
        cachedHub = null;
        cachedHubVerifiedAt = 0;
        return { connected: false, agents: [], projects: [] };
      }
    })();

    inFlightList.set(cacheKey, task);
    try { return await task; } finally { inFlightList.delete(cacheKey); }
  }

  async function getConversation(idOrConvId: string): Promise<ExternalAgentRecord | null> {
    const conversationId = stripAgyPrefix(idOrConvId);
    const now = Date.now();
    const hit = convCache.get(conversationId);
    if (hit && now < hit.expiresAt) return hit.value;
    const pending = inFlightConv.get(conversationId);
    if (pending) return pending;

    const task = (async (): Promise<ExternalAgentRecord | null> => {
      try {
        const value = await withLiveHub(async (hub) => {
          const [conv, { tokensUsed }] = await Promise.all([
            connectPost<AgyConversationWire>(hub, "product.v1.ConversationService/GetConversation", { conversationId }),
            readSteps(conversationId, "desktop"),
          ]);
          return await hydrateConversationRecord(hub, conv, tokensUsed, true, true);
        });
        convCache.set(conversationId, { expiresAt: Date.now() + CONV_CACHE_TTL_MS, value });
        return value;
      } catch { return null; }
    })();

    inFlightConv.set(conversationId, task);
    try { return await task; } finally { inFlightConv.delete(conversationId); }
  }

  async function getDetail(idOrConvId: string): Promise<ExternalAgentDetail | null> {
    const conversationId = stripAgyPrefix(idOrConvId);
    const [agent, transcript] = await Promise.all([getConversation(conversationId), readSteps(conversationId, "desktop")]);
    if (!agent) return null;
    return { agent: transcript.tokensUsed !== undefined ? { ...agent, tokensUsed: transcript.tokensUsed } : agent, steps: transcript.steps };
  }

  async function createConversation(input: AgyCreateConversationInput): Promise<ExternalAgentSpawnResult> {
    const body: Record<string, unknown> = {
      model: input.model || "flash",
      ...(input.title ? { title: input.title } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.environmentId ? { environmentId: input.environmentId } : {}),
      ...(input.tags?.length ? { tags: input.tags } : {}),
      ...(input.prompt ? { prompt: [{ text: input.prompt }] } : {}),
    };
    const response = await withLiveHub((hub) => connectPost<{ conversation?: AgyConversationWire }>(hub, "product.v1.ConversationService/CreateConversation", body));
    const conv = response.conversation;
    if (!conv?.id) return { ok: false };
    invalidateCache();
    const projectMeta = await resolveProjectMeta(conv.metadata?.projectId);
    return { ok: true, sessionId: conv.id, agent: toAgyAgentRecord(conv, { projectMeta }), firstMessageSent: Boolean(input.prompt) };
  }

  async function sendMessage(idOrConvId: string, text: string, options?: { title?: string }): Promise<ExternalAgentSendResult> {
    const conversationId = stripAgyPrefix(idOrConvId);
    if (!text.trim()) return { ok: false, status: "empty_message" };
    if (languageServerExe && (deps.execFileImpl || existsSync(languageServerExe))) {
      try {
        const args = ["agentapi", "send-message", ...(options?.title ? [`--title=${options.title}`] : []), conversationId, text];
        await runExecFile(languageServerExe, args, {
          timeout: requestTimeoutMs,
          env: { ...process.env, NO_PROXY: "127.0.0.1,localhost,::1", no_proxy: "127.0.0.1,localhost,::1" },
        });
        invalidateCache();
        return { ok: true, started: true, status: "sent_via_agentapi" };
      } catch { /* Fall through to Connect RPC fallback. */ }
    }
    try {
      await withLiveHub((hub) => connectPost<Record<string, unknown>>(hub, "exa.language_server_pb.LanguageServerService/SendUserCascadeMessage", { cascadeId: conversationId, items: [{ text }] }));
      invalidateCache();
      return { ok: true, started: true, status: "sent_via_rpc" };
    } catch (err) {
      return { ok: false, status: err instanceof Error ? err.message : "send_failed" };
    }
  }

  async function interrupt(idOrConvId: string): Promise<ExternalAgentInterruptResult> {
    const conversationId = stripAgyPrefix(idOrConvId);
    try {
      await withLiveHub(async (hub) => {
        const descendants = await resolveDescendantActivity(hub, conversationId, 0, true);
        for (const cascadeId of [conversationId, ...descendants.runningIds]) {
          await connectPost<Record<string, unknown>>(hub, "exa.language_server_pb.LanguageServerService/CancelCascadeInvocation", { cascadeId }).catch(() => {});
        }
      });
      invalidateCache();
      return { ok: true, outcome: "cancelled" };
    } catch (err) {
      return { ok: false, outcome: err instanceof Error ? err.message : "cancel_failed" };
    }
  }

  async function close(): Promise<void> {
    invalidateCache();
    if (directTransport) await (await directTransport).dispatcher.close().catch(() => {});
  }

  /** Which of these conversations are running a turn now. A swarm has a handful of live members, one lookup each. */
  async function runningAmong(conversationIds: readonly string[]): Promise<ReadonlySet<string>> {
    const hub = await discoverHub();
    if (!hub) return new Set();
    const convs = await Promise.all(conversationIds.map((conversationId) =>
      connectPost<AgyConversationWire>(hub, "product.v1.ConversationService/GetConversation", { conversationId }).catch(() => null)));
    return new Set(convs
      .filter((c) => c?.state?.runState === "RUN_STATE_RUNNING" || c?.state?.runState === "RUN_STATE_CANCELLING")
      .map((c) => c!.id));
  }

  async function readSwarm(idOrConvId: string): Promise<AgySwarmSnapshot | null> {
    const id = stripAgyPrefix(idOrConvId);
    return readAgySwarm(agyDataDir, id, runningAmong);
  }

  return { discoverHub, listAgents, readSwarm, getConversation, getDetail, readSteps, readImage, correlateWslCliSession, createConversation, sendMessage, interrupt, invalidateCache, close };
}
