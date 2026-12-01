// Adapter for Windows Desktop Antigravity (`Antigravity.exe` / `language_server.exe` Connect HTTP+JSON API +
// `brain/<id>/.system_generated/logs/transcript.jsonl`) and WSL Antigravity CLI (`~/.gemini/antigravity-cli`) trajectories.
import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile, stat as statAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { promisify } from "node:util";
import { Agent, fetch as undiciFetch } from "undici";
import type {
  ExternalAgentAttention,
  ExternalAgentDetail,
  ExternalAgentInterruptResult,
  ExternalAgentRecord,
  ExternalAgentSendResult,
  ExternalAgentSpawnResult,
  ExternalAgentStep,
  ExternalAgentToolCall,
} from "../../../shared/external-agents.ts";
import { windowsToWslPath } from "../../harness/wsl-launch.ts";

const execFileAsync = promisify(execFileCb);

export const AGY_AGENT_ID_PREFIX = "agy-desktop:";

const SYSTEM_WINDOWS_USERS = new Set(["All Users", "Default", "Default User", "Public"]);
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AgyHubDaemonInfo {
  pid: number; httpPort: number; httpsPort?: number; lsVersion?: string; csrfToken: string; filePath: string; mtimeMs: number;
}
export interface AgyProjectMeta { id: string; name: string; cwd?: string; }
export interface AgyConversationWire {
  id: string;
  metadata?: { createTime?: string; projectId?: string; environmentId?: string; parentConversationId?: string; rootConversationId?: string; tags?: string[] };
  annotations?: { title?: string; tags?: string[]; archived?: boolean; pinned?: boolean; starred?: boolean; conversationGroupId?: string };
  state?: { summary?: string; runState?: string; updateTime?: string };
}
export interface AgyCreateConversationInput {
  title?: string; prompt?: string; model?: string; projectId?: string; environmentId?: string; tags?: string[];
}
export interface AgyCliCorrelationMatch {
  sessionId: string; steps: ExternalAgentStep[]; tokensUsed?: number; updatedAt?: string;
}
export interface AgyDesktopAdapterDeps {
  platform?: NodeJS.Platform; agyDataDir?: string; projectsDir?: string; wslCliDataDir?: string; languageServerExe?: string;
  host?: string; probeTimeoutMs?: number; requestTimeoutMs?: number; maxHubCandidates?: number; fetchImpl?: typeof fetch;
  execFileImpl?: (file: string, args: readonly string[], options: { timeout?: number; env?: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>;
}

export interface AgyDesktopAdapter {
  discoverHub(forceRefresh?: boolean): Promise<AgyHubDaemonInfo | null>;
  listAgents(options?: { pageSize?: number; includeArchived?: boolean }): Promise<{ connected: boolean; agents: ExternalAgentRecord[] }>;
  getConversation(idOrConvId: string): Promise<ExternalAgentRecord | null>;
  getDetail(idOrConvId: string): Promise<ExternalAgentDetail | null>;
  readSteps(idOrConvId: string, source?: "desktop" | "wsl-cli"): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number }>;
  correlateWslCliSession(hint?: { sessionId?: string; cwd?: string }): Promise<AgyCliCorrelationMatch | null>;
  createConversation(input: AgyCreateConversationInput): Promise<ExternalAgentSpawnResult>;
  sendMessage(idOrConvId: string, text: string, options?: { title?: string }): Promise<ExternalAgentSendResult>;
  interrupt(idOrConvId: string): Promise<ExternalAgentInterruptResult>;
  invalidateCache?(): void;
  close(): Promise<void>;
}

export function stripAgyPrefix(idOrConvId: string): string {
  return idOrConvId.startsWith(AGY_AGENT_ID_PREFIX)
    ? idOrConvId.slice(AGY_AGENT_ID_PREFIX.length)
    : idOrConvId;
}

/** Strips harness XML wrappers (`<USER_REQUEST>`, `<CONTEXT_SUMMARY>`, `<SYSTEM_MESSAGE>`, `<system-reminder>`, etc.). */
export function cleanHarnessStepText(text: string | undefined, _role?: ExternalAgentStep["role"]): string {
  if (!text) return "";
  let out = text;

  const closedUserReq = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(out);
  if (closedUserReq) {
    out = closedUserReq[1]!;
  } else {
    const openUserReq = /<USER_REQUEST>\s*([\s\S]*)$/i.exec(out);
    if (openUserReq) {
      out = openUserReq[1]!
        .replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, "")
        .replace(/<USER_SETTINGS_CHANGE>[\s\S]*$/i, "");
    }
  }

  out = out
    .replace(/The following is a <(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>[\s\S]*?<(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>[\s\S]*?(?:<\/(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>|$)/gi, "")
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?(?:<\/CONTEXT_SUMMARY>|$)/gi, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?(?:<\/ADDITIONAL_METADATA>|$)/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?(?:<\/USER_SETTINGS_CHANGE>|$)/gi, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?(?:<\/SYSTEM_MESSAGE>|$)/gi, "")
    .replace(/<EPHEMERAL_MESSAGE>[\s\S]*?(?:<\/EPHEMERAL_MESSAGE>|$)/gi, "")
    .replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gi, "")
    .replace(/<local-command-stdout>[\s\S]*?(?:<\/local-command-stdout>|$)/gi, "")
    .replace(/<\/?(?:USER_REQUEST|USER_SETTINGS_CHANGE)>/gi, "")
    .replace(/(?:^|\r?\n)(?:Created|Completed)\s+At:\s*\d{4}-\d{2}-\d{2}T[^\r\n]*/gi, "");

  return out.trim();
}

export function decodeFileUriToPath(uri: string | undefined): string | undefined {
  if (!uri || !uri.startsWith("file://")) return undefined;
  try {
    const parsed = new URL(uri);
    let pathname = decodeURIComponent(parsed.pathname);
    if (/^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1).replace(/\//g, "\\");
    }
    return pathname || undefined;
  } catch {
    return undefined;
  }
}

function detectWindowsUserRootOnWsl(): string | undefined {
  const usersDir = "/mnt/c/Users";
  try {
    if (!existsSync(usersDir)) return undefined;
    for (const entry of readdirSync(usersDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SYSTEM_WINDOWS_USERS.has(entry.name) || /^(?:CodexSandbox|TEMP|UMFD-|WDAGUtilityAccount)/i.test(entry.name)) continue;
      const candidate = posix.join(usersDir, entry.name);
      if (existsSync(posix.join(candidate, ".gemini", "antigravity"))) {
        return candidate;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function resolveDefaultAgyPaths(platform: NodeJS.Platform = process.platform): {
  agyDataDir: string;
  projectsDir: string;
  wslCliDataDir: string;
  languageServerExe: string;
} {
  if (platform === "win32") {
    const home = homedir();
    const localAppData = process.env.LOCALAPPDATA || win32.join(home, "AppData", "Local");
    const wslDistro = process.env.OMB_WSL_DISTRO || "Ubuntu-24.04";
    let wslCliDataDir = "";
    try {
      const wslHomes = `\\\\wsl.localhost\\${wslDistro}\\home`;
      if (existsSync(wslHomes)) {
        for (const entry of readdirSync(wslHomes, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const cliCandidate = win32.join(wslHomes, entry.name, ".gemini", "antigravity-cli");
          if (existsSync(cliCandidate)) {
            wslCliDataDir = cliCandidate;
            break;
          }
        }
      }
    } catch {
      wslCliDataDir = "";
    }
    return {
      agyDataDir: win32.join(home, ".gemini", "antigravity"),
      projectsDir: win32.join(home, ".gemini", "config", "projects"),
      wslCliDataDir,
      languageServerExe: win32.join(localAppData, "Programs", "antigravity", "resources", "bin", "language_server.exe"),
    };
  }

  const winUser = detectWindowsUserRootOnWsl() ?? "/mnt/c/Users/admin";
  return {
    agyDataDir: posix.join(winUser, ".gemini", "antigravity"),
    projectsDir: posix.join(winUser, ".gemini", "config", "projects"),
    wslCliDataDir: join(homedir(), ".gemini", "antigravity-cli"),
    languageServerExe: posix.join(winUser, "AppData", "Local", "Programs", "antigravity", "resources", "bin", "language_server.exe"),
  };
}

function mapRunStateToAttention(runState: string | undefined): ExternalAgentAttention {
  return runState === "RUN_STATE_RUNNING" || runState === "RUN_STATE_CANCELLING" ? "working" : "idle";
}

export function toAgyAgentRecord(
  conv: AgyConversationWire,
  extra?: { tokensUsed?: number; projectMeta?: AgyProjectMeta | null; overrideRunState?: string; overrideUpdateTime?: string; activeSubagentSummary?: string },
): ExternalAgentRecord {
  const runState = extra?.overrideRunState ?? conv.state?.runState;
  const rawProjectId = conv.metadata?.projectId;
  const projectName = extra?.projectMeta?.name?.trim()
    || (rawProjectId && rawProjectId !== "outside-of-project" && !UUID_LIKE_RE.test(rawProjectId) ? rawProjectId : undefined);
  const cleanedSummary = cleanHarnessStepText(conv.state?.summary, "user");
  const title = conv.annotations?.title?.trim() || cleanedSummary || `AGY ${conv.id.slice(0, 8)}`;
  const effectiveUpdateTime = extra?.overrideUpdateTime || conv.state?.updateTime || conv.metadata?.createTime || new Date().toISOString();
  return {
    id: `${AGY_AGENT_ID_PREFIX}${conv.id}`, source: "agy-desktop", machine: "win32", program: "agy", title,
    attention: mapRunStateToAttention(runState),
    statusMessage: runState === "RUN_STATE_CANCELLING" ? "Cancelling turn" : extra?.activeSubagentSummary || cleanedSummary || undefined,
    cwd: extra?.projectMeta?.cwd, workspace: projectName, space: projectName, sessionId: conv.id,
    tokensUsed: extra?.tokensUsed, updatedAt: effectiveUpdateTime, canSend: true, canKeys: false,
    canInterrupt: runState === "RUN_STATE_RUNNING",
  };
}

function summarizeStepText(text: string | undefined, fallback: string): string {
  const firstLine = (text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  if (!firstLine) return fallback;
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}...` : firstLine;
}

interface RawTranscriptLine {
  step_index?: number; source?: string; type?: string; created_at?: string; content?: string; thinking?: string;
  input_tokens?: number; output_tokens?: number; tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }>;
}

function oneLine(value: unknown, maxLen = 90): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function pathLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return undefined;
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  const base = parts.at(-1);
  if (!base) return undefined;
  if (/^(?:index|route|page|layout)\.[a-z0-9]+$/i.test(base) && parts.length >= 2) {
    return `${parts.at(-2)}/${base}`;
  }
  return base;
}

export function unwrapAgyArgValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || /^(?:true|false|-?\d+(?:\.\d+)?|\{[\s\S]*\}|\[[\s\S]*\])$/.test(trimmed)) {
    try { return JSON.parse(trimmed); } catch { /* keep raw string */ }
  }
  return value;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

export function summarizeAgyToolCallDetail(name: string, rawArgs?: Record<string, unknown>): string | undefined {
  if (!rawArgs) return undefined;
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) args[k] = unwrapAgyArgValue(v);
  const lower = name.toLowerCase();
  if (lower === "read_file" || lower === "view_file" || lower === "view_file_outline") {
    const file = pathLabel(args.Path ?? args.AbsolutePath ?? args.FilePath ?? args.TargetFile);
    if (!file) return undefined;
    const s = asFiniteNumber(args.StartLine ?? args.startLine);
    const e = asFiniteNumber(args.EndLine ?? args.endLine);
    if (s !== undefined && e !== undefined) return `${file} (L${s}-${e})`;
    if (s !== undefined) return `${file} (L${s}+)`;
    if (e !== undefined) return `${file} (L1-${e})`;
    return file;
  }
  if (lower === "write_file" || lower === "edit_file" || lower === "multi_edit" || lower === "replace_file_content" || lower === "multi_replace_file_content") {
    return pathLabel(args.Path ?? args.TargetFile ?? args.FilePath ?? args.AbsolutePath);
  }
  if (lower === "run_command") {
    const summary = oneLine(args.toolSummary ?? args.Description, 60);
    const cmd = oneLine(args.CommandLine ?? args.command, 90);
    return summary && cmd ? `${summary}: ${cmd}` : cmd ?? summary;
  }
  if (lower === "search_web" || lower === "search_marketplace") {
    const listQ = Array.isArray(args.queries) ? args.queries.filter((q): q is string => typeof q === "string").join(", ") : undefined;
    const q = oneLine(args.query ?? args.Query ?? listQ, 90);
    const dom = oneLine(args.domain, 40);
    return q && dom ? `${q} (${dom})` : q;
  }
  if (lower === "grep_search" || lower === "find_by_name" || lower === "code_search") {
    const q = oneLine(args.Query ?? args.Pattern ?? args.query ?? args.pattern, 70);
    const sp = pathLabel(args.SearchPath ?? args.SearchDirectory ?? args.Directory ?? args.Path);
    return q && sp ? `${q} in ${sp}` : q ?? sp;
  }
  if (lower === "invoke_subagent") {
    return oneLine(args.Role ?? args.TypeName ?? args.SubagentName ?? args.Name ?? args.Prompt, 80);
  }
  if (lower === "swarm") {
    const action = oneLine(args.action, 24);
    const target = oneLine(args.name ?? args.title, 40);
    return action ? (target ? `${action} ${target}` : action) : target;
  }
  if (lower === "post_message") return oneLine(args.text, 72);
  if (lower === "read_board") {
    const since = asFiniteNumber(args.since);
    if (since !== undefined) return `since #${since}`;
    return args.status === true || args.status === "true" ? "status" : "latest";
  }
  if (lower === "swarm_wait") {
    const since = asFiniteNumber(args.since);
    return since !== undefined ? `since #${since}` : "idle";
  }
  return (
    pathLabel(args.Path ?? args.path ?? args.TargetFile) ??
    oneLine(args.query ?? args.Query ?? args.url ?? args.Url ?? args.Action ?? args.action ?? args.name ?? args.Name ?? args.TaskId, 80)
  );
}

export function parseAgyTranscriptJsonl(raw: string): { steps: ExternalAgentStep[]; tokensUsed?: number } {
  const steps: ExternalAgentStep[] = [];
  let totalTokens = 0;
  let hasTokens = false;

  const lines = raw.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!.trim();
    if (!line) continue;
    let entry: RawTranscriptLine;
    try {
      entry = JSON.parse(line) as RawTranscriptLine;
    } catch {
      continue;
    }

    if (typeof entry.input_tokens === "number" || typeof entry.output_tokens === "number") {
      totalTokens += (entry.input_tokens ?? 0) + (entry.output_tokens ?? 0);
      hasTokens = true;
    }

    const stepIndex = typeof entry.step_index === "number" ? entry.step_index : idx;
    const toolCalls: ExternalAgentToolCall[] = [];
    for (const call of entry.tool_calls ?? []) {
      if (typeof call.name !== "string" || !call.name) continue;
      const detail = summarizeAgyToolCallDetail(call.name, call.args);
      toolCalls.push(detail ? { name: call.name, detail } : { name: call.name });
    }
    const toolNames = toolCalls.map((call) => call.name);
    const toolName = toolNames.length ? toolNames.join(", ") : undefined;

    const src = typeof entry.source === "string" ? entry.source : "";
    const typ = typeof entry.type === "string" ? entry.type : "";
    let role: ExternalAgentStep["role"] = "assistant";
    if (src === "USER" || src.startsWith("USER_") || typ === "USER_INPUT") role = "user";
    else if (src.startsWith("SYSTEM") || typ === "SYSTEM_MESSAGE" || typ === "EPHEMERAL_MESSAGE") role = "system";
    else if (src.startsWith("TOOL") || typ === "TOOL_RESPONSE" || typ === "TOOL_RESULT" || (typ === "GENERIC" && !entry.thinking && !toolName)) role = "tool";

    const cleanedContent = cleanHarnessStepText(entry.content, role);
    const content = cleanedContent.length > 0 ? cleanedContent : undefined;
    const thinking = typeof entry.thinking === "string" && entry.thinking.trim().length > 0 ? entry.thinking : undefined;
    if (!content && !thinking && !toolName) continue;
    if (role === "system" && !content) continue;
    if (role === "tool" && content === "OK" && !toolName) continue;

    const fallbackSummary = toolName
      ? `Tool: ${toolName}`
      : `${role} step #${stepIndex}`;
    const summary = toolName && !content
      ? `Tool call: ${toolName}`
      : summarizeStepText(content ?? thinking, fallbackSummary);

    steps.push({
      index: stepIndex,
      role,
      summary,
      content,
      thinking,
      toolName,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      timestamp: typeof entry.created_at === "string" ? entry.created_at : undefined,
    });
  }

  return { steps, ...(hasTokens ? { tokensUsed: totalTokens } : {}) };
}

export function createAgyDesktopAdapter(deps: AgyDesktopAdapterDeps = {}): AgyDesktopAdapter {
  const platform = deps.platform ?? process.platform;
  const defaults = resolveDefaultAgyPaths(platform);
  const agyDataDir = deps.agyDataDir ?? defaults.agyDataDir;
  const projectsDir = deps.projectsDir ?? (deps.agyDataDir ? join(dirname(deps.agyDataDir), "config", "projects") : defaults.projectsDir);
  const wslCliDataDir = deps.wslCliDataDir ?? defaults.wslCliDataDir;
  const rawLsExe = deps.languageServerExe ?? defaults.languageServerExe;
  const languageServerExe = platform === "win32" ? rawLsExe : windowsToWslPath(rawLsExe);
  const host = deps.host ?? "127.0.0.1";
  const probeTimeoutMs = deps.probeTimeoutMs ?? 2_500;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 5_000;
  const maxHubCandidates = deps.maxHubCandidates ?? 10;

  // Hard-cap concurrent sockets (max 2) and bypass system HTTP_PROXY (:7897) so polling can never storm language_server.exe.
  const directDispatcher = new Agent({
    connect: { timeout: requestTimeoutMs },
    connections: 2,
    pipelining: 1,
    keepAliveTimeout: 10_000,
  });
  let cachedHub: AgyHubDaemonInfo | null = null;
  let cachedHubVerifiedAt = 0;
  const transcriptCache = new Map<string, { size: number; mtimeMs: number; steps: ExternalAgentStep[]; tokensUsed?: number }>();
  const projectMetaCache = new Map<string, { mtimeMs: number; meta: AgyProjectMeta | null }>();
  const swarmMembersCache = new Map<string, { mtimeMs: number; ids: string[] }>();
  const descendantActivityCache = new Map<string, {
    checkedAt: number;
    maxMtimeMs: number;
    result: { runningIds: string[]; latestUpdateTime?: string; activeSummary?: string };
  }>();
  const listCache = new Map<string, { expiresAt: number; value: { connected: boolean; agents: ExternalAgentRecord[] } }>();
  const inFlightList = new Map<string, Promise<{ connected: boolean; agents: ExternalAgentRecord[] }>>();
  const convCache = new Map<string, { expiresAt: number; value: ExternalAgentRecord | null }>();
  const inFlightConv = new Map<string, Promise<ExternalAgentRecord | null>>();

  const LIST_CACHE_TTL_MS = 3_000;
  const CONV_CACHE_TTL_MS = 2_500;
  const HUB_REPROBE_TTL_MS = 15_000;
  const COLD_SUBAGENT_WINDOW_MS = 180_000;
  const IDLE_DESCENDANT_TTL_MS = 60_000;
  const RUNNING_DESCENDANT_TTL_MS = 6_000;
  const MAX_WARM_DESCENDANT_RPCS_PER_LIST = 2;

  function invalidateCache(): void {
    listCache.clear();
    convCache.clear();
    descendantActivityCache.clear();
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
    if (!projectId || projectId === "outside-of-project" || !/^[a-zA-Z0-9_-]+$/.test(projectId) || !projectsDir) {
      return null;
    }
    const filePath = join(projectsDir, `${projectId}.json`);
    try {
      const stat = await statAsync(filePath);
      const cached = projectMetaCache.get(projectId);
      if (cached && cached.mtimeMs === stat.mtimeMs) return cached.meta;

      const parsed = JSON.parse(await readFile(filePath, "utf8")) as {
        name?: unknown;
        title?: unknown;
        rootPath?: unknown;
        sidecar?: unknown;
        projectResources?: { resources?: Array<{ folderUri?: unknown }> };
      };
      if (parsed.sidecar) {
        projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta: null });
        return null;
      }
      const rawName = typeof parsed.name === "string" && parsed.name.trim()
        ? parsed.name.trim()
        : typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : "";
      if (!rawName) {
        projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta: null });
        return null;
      }
      const firstUri = parsed.projectResources?.resources?.[0]?.folderUri;
      const cwd = typeof parsed.rootPath === "string" && parsed.rootPath.trim()
        ? parsed.rootPath.trim()
        : decodeFileUriToPath(typeof firstUri === "string" ? firstUri : undefined);
      const meta: AgyProjectMeta = { id: projectId, name: rawName, ...(cwd ? { cwd } : {}) };
      projectMetaCache.set(projectId, { mtimeMs: stat.mtimeMs, meta });
      return meta;
    } catch {
      return null;
    }
  }

  async function connectPost<T>(hub: AgyHubDaemonInfo, servicePath: string, body: Record<string, unknown>, timeoutMs = requestTimeoutMs): Promise<T> {
    const endpoint = `http://${host}:${hub.httpPort}/${servicePath}`;
    const headers = { "content-type": "application/json", "connect-protocol-version": "1", "x-antigravity-csrf-token": hub.csrfToken };
    const init = { method: "POST", headers, body: JSON.stringify(body), redirect: "error" as const, signal: AbortSignal.timeout(timeoutMs) };
    const response = deps.fetchImpl ? await deps.fetchImpl(endpoint, init) : await undiciFetch(endpoint, { ...init, dispatcher: directDispatcher });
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
      if (await probeHub(cachedHub)) {
        cachedHubVerifiedAt = Date.now();
        return cachedHub;
      }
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
    try {
      return await fn(first);
    } catch {
      const refreshed = await discoverHub(true);
      if (!refreshed) throw new Error("Antigravity Desktop language_server is not reachable");
      return await fn(refreshed);
    }
  }

  async function readTranscriptFromRoot(
    rootDir: string,
    convId: string,
  ): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number }> {
    if (!rootDir) return { steps: [] };
    const cleanId = stripAgyPrefix(convId);
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanId)) return { steps: [] };
    const transcriptPath = join(rootDir, "brain", cleanId, ".system_generated", "logs", "transcript.jsonl");
    try {
      const stat = await statAsync(transcriptPath);
      const cached = transcriptCache.get(transcriptPath);
      if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
        return { steps: cached.steps, tokensUsed: cached.tokensUsed };
      }
      const parsed = parseAgyTranscriptJsonl(await readFile(transcriptPath, "utf8"));
      transcriptCache.set(transcriptPath, {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        steps: parsed.steps,
        tokensUsed: parsed.tokensUsed,
      });
      return parsed;
    } catch {
      return { steps: [] };
    }
  }

  async function readSteps(
    idOrConvId: string,
    source: "desktop" | "wsl-cli" = "desktop",
  ): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number }> {
    return await readTranscriptFromRoot(source === "wsl-cli" ? wslCliDataDir : agyDataDir, idOrConvId);
  }

  async function correlateWslCliSession(
    hint?: { sessionId?: string; cwd?: string },
  ): Promise<AgyCliCorrelationMatch | null> {
    if (!wslCliDataDir) return null;
    if (hint?.sessionId) {
      const exact = await readTranscriptFromRoot(wslCliDataDir, hint.sessionId);
      if (exact.steps.length > 0) {
        return { sessionId: stripAgyPrefix(hint.sessionId), ...exact };
      }
    }

    const brainDir = join(wslCliDataDir, "brain");
    try {
      const dirents = await readdir(brainDir, { withFileTypes: true });
      const stats = await Promise.all(dirents.map(async (dirent) => {
        if (!dirent.isDirectory()) return null;
        const transcriptPath = join(brainDir, dirent.name, ".system_generated", "logs", "transcript.jsonl");
        try {
          const stat = await statAsync(transcriptPath);
          return { id: dirent.name, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      }));
      const entries = stats
        .filter((item): item is { id: string; mtimeMs: number } => item !== null)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const candidate of entries.slice(0, 12)) {
        const parsed = await readTranscriptFromRoot(wslCliDataDir, candidate.id);
        if (parsed.steps.length === 0) continue;
        if (hint?.cwd) {
          const mentionsCwd = parsed.steps.some((step) =>
            step.content?.includes(hint.cwd!) || step.thinking?.includes(hint.cwd!));
          if (!mentionsCwd) continue;
        }
        return {
          sessionId: candidate.id,
          steps: parsed.steps,
          tokensUsed: parsed.tokensUsed,
          updatedAt: new Date(candidate.mtimeMs).toISOString(),
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  function safeMtimeMs(targetPath: string): number {
    try {
      return statSync(targetPath).mtimeMs;
    } catch {
      return 0;
    }
  }

  function readSwarmMemberConvIds(membersPath: string, mtimeMs: number): string[] {
    const cached = swarmMembersCache.get(membersPath);
    if (cached && cached.mtimeMs === mtimeMs) return cached.ids;
    const ids: string[] = [];
    try {
      const parsed = JSON.parse(readFileSync(membersPath, "utf8")) as { members?: unknown };
      const entries = Array.isArray(parsed.members)
        ? parsed.members
        : parsed.members && typeof parsed.members === "object"
          ? Object.values(parsed.members as Record<string, unknown>)
          : [];
      for (const item of entries) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const cid = rec.conversation_id ?? rec.conversationId ?? rec.id;
        if (typeof cid === "string" && /^[a-zA-Z0-9_-]+$/.test(cid)) ids.push(cid);
      }
    } catch {
      // ignore malformed members.json
    }
    swarmMembersCache.set(membersPath, { mtimeMs, ids });
    return ids;
  }

  function subagentTreeFingerprint(convId: string): { exists: boolean; maxMtimeMs: number } {
    if (!agyDataDir || !/^[a-zA-Z0-9_-]+$/.test(convId)) return { exists: false, maxMtimeMs: 0 };
    const sysDir = join(agyDataDir, "brain", convId, ".system_generated");
    const subagentsDir = join(sysDir, "subagents");
    const swarmDir = join(sysDir, "swarm");
    const subMtime = safeMtimeMs(subagentsDir);
    const swarmMtime = safeMtimeMs(swarmDir);
    if (subMtime <= 0 && swarmMtime <= 0) return { exists: false, maxMtimeMs: 0 };

    let maxMtimeMs = Math.max(subMtime, swarmMtime, safeMtimeMs(join(sysDir, "logs", "transcript.jsonl")));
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
      maxMtimeMs = Math.max(maxMtimeMs, membersMtime, safeMtimeMs(join(swarmDir, "board.jsonl")));
      if (membersMtime > 0) {
        for (const memberConvId of readSwarmMemberConvIds(membersPath, membersMtime)) {
          if (memberConvId === convId) continue;
          maxMtimeMs = Math.max(maxMtimeMs, safeMtimeMs(join(agyDataDir, "brain", memberConvId, ".system_generated", "logs", "transcript.jsonl")));
        }
      }
    }
    return { exists: true, maxMtimeMs };
  }

  async function readSubagentRoleLabel(parentConvId: string, childConvId: string): Promise<string | undefined> {
    if (!agyDataDir) return undefined;
    try {
      const raw = await readFile(join(agyDataDir, "brain", parentConvId, ".system_generated", "subagents", `${childConvId}.json`), "utf8");
      const parsed = JSON.parse(raw) as { subagentDescriptor?: { role?: unknown; typeName?: unknown } };
      if (typeof parsed.subagentDescriptor?.role === "string" && parsed.subagentDescriptor.role.trim()) {
        return parsed.subagentDescriptor.role.trim();
      }
      if (typeof parsed.subagentDescriptor?.typeName === "string" && parsed.subagentDescriptor.typeName.trim()) {
        return parsed.subagentDescriptor.typeName.trim();
      }
    } catch {
      // ignore missing subagent descriptor
    }
    return undefined;
  }

  function fastPathDescendantActivity(
    convId: string,
    fp: { exists: boolean; maxMtimeMs: number },
    now: number,
  ): { hit: true; result: { runningIds: string[]; latestUpdateTime?: string; activeSummary?: string } } | { hit: false } {
    if (!fp.exists) return { hit: true, result: { runningIds: [] } };
    const cached = descendantActivityCache.get(convId);
    if (cached) {
      if (cached.result.runningIds.length > 0 && now - cached.checkedAt < RUNNING_DESCENDANT_TTL_MS) {
        return { hit: true, result: cached.result };
      }
      if (cached.result.runningIds.length === 0 && fp.maxMtimeMs === cached.maxMtimeMs && now - cached.checkedAt < IDLE_DESCENDANT_TTL_MS) {
        return { hit: true, result: cached.result };
      }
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
  ): Promise<{ runningIds: string[]; latestUpdateTime?: string; activeSummary?: string }> {
    const now = Date.now();
    const fp = subagentTreeFingerprint(convId);
    const fast = fastPathDescendantActivity(convId, fp, now);
    if (fast.hit) return fast.result;
    if (!allowRpc) {
      return descendantActivityCache.get(convId)?.result ?? { runningIds: [] };
    }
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
        if (upd && (!latestUpdateTime || upd > latestUpdateTime)) {
          latestUpdateTime = upd;
        }
        const rs = child.state?.runState;
        if (rs === "RUN_STATE_RUNNING" || rs === "RUN_STATE_CANCELLING") {
          runningIds.push(child.id);
          if (!firstDirectRole) {
            firstDirectRole = await readSubagentRoleLabel(convId, child.id);
          }
        } else if (depth < 1) {
          const childFp = subagentTreeFingerprint(child.id);
          if (childFp.exists && Date.now() - childFp.maxMtimeMs <= COLD_SUBAGENT_WINDOW_MS) {
            const nested = await resolveDescendantActivity(hub, child.id, depth + 1, true);
            if (nested.latestUpdateTime && (!latestUpdateTime || nested.latestUpdateTime > latestUpdateTime)) {
              latestUpdateTime = nested.latestUpdateTime;
            }
            if (nested.runningIds.length > 0) {
              runningIds.push(...nested.runningIds);
              if (!firstDirectRole && nested.activeSummary) {
                firstDirectRole = nested.activeSummary;
              }
            }
          }
        }
      }

      const activeSummary = runningIds.length > 0
        ? firstDirectRole
          ? runningIds.length > 1
            ? `${firstDirectRole} (+${runningIds.length - 1})`
            : firstDirectRole
          : `${runningIds.length} 个子智能体运行中`
        : undefined;

      const result = { runningIds, latestUpdateTime, activeSummary };
      descendantActivityCache.set(convId, { checkedAt: Date.now(), maxMtimeMs: fp.maxMtimeMs, result });
      return result;
    } catch {
      return { runningIds: [] };
    }
  }

  async function hydrateConversationRecord(
    hub: AgyHubDaemonInfo,
    conv: AgyConversationWire,
    tokensUsed?: number,
    allowDescendantRpc = true,
  ): Promise<ExternalAgentRecord> {
    const projectMeta = await resolveProjectMeta(conv.metadata?.projectId);
    const ownRunning = conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
    const descendants = ownRunning ? { runningIds: [] as string[] } : await resolveDescendantActivity(hub, conv.id, 0, allowDescendantRpc);
    const hasRunningDescendants = descendants.runningIds.length > 0;
    const ownUpd = conv.state?.updateTime;
    const effectiveUpdateTime =
      descendants.latestUpdateTime && (!ownUpd || descendants.latestUpdateTime > ownUpd)
        ? descendants.latestUpdateTime
        : ownUpd;
    return toAgyAgentRecord(conv, {
      tokensUsed,
      projectMeta,
      ...(hasRunningDescendants ? { overrideRunState: "RUN_STATE_RUNNING", activeSubagentSummary: descendants.activeSummary } : {}),
      ...(effectiveUpdateTime ? { overrideUpdateTime: effectiveUpdateTime } : {}),
    });
  }

  async function listAgents(
    options: { pageSize?: number; includeArchived?: boolean } = {},
  ): Promise<{ connected: boolean; agents: ExternalAgentRecord[] }> {
    const cacheKey = `${options.pageSize ?? 30}:${options.includeArchived ? 1 : 0}`;
    const now = Date.now();
    const hit = listCache.get(cacheKey);
    if (hit && now < hit.expiresAt) return hit.value;
    const pending = inFlightList.get(cacheKey);
    if (pending) return pending;

    const task = (async (): Promise<{ connected: boolean; agents: ExternalAgentRecord[] }> => {
      try {
        return await withLiveHub(async (hub) => {
          const data = await connectPost<{ conversations?: AgyConversationWire[] }>(
            hub,
            "product.v1.ConversationService/ListConversations",
            { pageSize: options.pageSize ?? 30, includeArchived: options.includeArchived ?? false },
          );
          const conversations = data.conversations ?? [];
          // Pick at most 2 warm roots needing descendant RPCs, ordered by freshest disk activity, and run serially.
          const checkNow = Date.now();
          const warmCandidates: Array<{ id: string; mtimeMs: number }> = [];
          for (const conv of conversations) {
            const ownRunning = conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
            if (ownRunning) continue;
            const fp = subagentTreeFingerprint(conv.id);
            if (!fastPathDescendantActivity(conv.id, fp, checkNow).hit) {
              warmCandidates.push({ id: conv.id, mtimeMs: fp.maxMtimeMs });
            }
          }
          warmCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
          const allowedRpcIds = new Set(warmCandidates.slice(0, MAX_WARM_DESCENDANT_RPCS_PER_LIST).map((c) => c.id));
          for (const id of allowedRpcIds) {
            await resolveDescendantActivity(hub, id, 0, true);
          }

          const agents: ExternalAgentRecord[] = [];
          for (const conv of conversations) {
            const cachedPath = join(agyDataDir, "brain", conv.id, ".system_generated", "logs", "transcript.jsonl");
            const cached = transcriptCache.get(cachedPath);
            agents.push(await hydrateConversationRecord(hub, conv, cached?.tokensUsed, false));
          }
          const value = { connected: true, agents };
          listCache.set(cacheKey, { expiresAt: Date.now() + LIST_CACHE_TTL_MS, value });
          return value;
        });
      } catch {
        cachedHub = null;
        cachedHubVerifiedAt = 0;
        return { connected: false, agents: [] };
      }
    })();

    inFlightList.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightList.delete(cacheKey);
    }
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
          return await hydrateConversationRecord(hub, conv, tokensUsed, true);
        });
        convCache.set(conversationId, { expiresAt: Date.now() + CONV_CACHE_TTL_MS, value });
        return value;
      } catch {
        return null;
      }
    })();

    inFlightConv.set(conversationId, task);
    try {
      return await task;
    } finally {
      inFlightConv.delete(conversationId);
    }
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
    await directDispatcher.close().catch(() => {});
  }

  return { discoverHub, listAgents, getConversation, getDetail, readSteps, correlateWslCliSession, createConversation, sendMessage, interrupt, invalidateCache, close };
}
