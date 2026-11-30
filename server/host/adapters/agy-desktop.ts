// Adapter for Windows Desktop Antigravity (`Antigravity.exe` / `language_server.exe` Connect HTTP+JSON API +
// `brain/<id>/.system_generated/logs/transcript.jsonl`) and WSL Antigravity CLI (`~/.gemini/antigravity-cli`) trajectories.
import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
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
} from "../../../shared/external-agents.ts";
import { windowsToWslPath } from "../../harness/wsl-launch.ts";

const execFileAsync = promisify(execFileCb);

export const AGY_AGENT_ID_PREFIX = "agy-desktop:";

const SYSTEM_WINDOWS_USERS = new Set(["All Users", "Default", "Default User", "Public"]);
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AgyHubDaemonInfo {
  pid: number;
  httpPort: number;
  httpsPort?: number;
  lsVersion?: string;
  csrfToken: string;
  filePath: string;
  mtimeMs: number;
}

export interface AgyProjectMeta {
  id: string;
  name: string;
  cwd?: string;
}

export interface AgyConversationWire {
  id: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
    environmentId?: string;
    parentConversationId?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  annotations?: {
    title?: string;
    tags?: string[];
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
    conversationGroupId?: string;
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

export interface AgyCreateConversationInput {
  title?: string;
  prompt?: string;
  model?: string;
  projectId?: string;
  environmentId?: string;
  tags?: string[];
}

export interface AgyCliCorrelationMatch {
  sessionId: string;
  steps: ExternalAgentStep[];
  tokensUsed?: number;
  updatedAt?: string;
}

export interface AgyDesktopAdapterDeps {
  platform?: NodeJS.Platform;
  agyDataDir?: string;
  projectsDir?: string;
  wslCliDataDir?: string;
  languageServerExe?: string;
  host?: string;
  probeTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxHubCandidates?: number;
  fetchImpl?: typeof fetch;
  execFileImpl?: (
    file: string,
    args: readonly string[],
    options: { timeout?: number; env?: NodeJS.ProcessEnv },
  ) => Promise<{ stdout: string; stderr: string }>;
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
  switch (runState) {
    case "RUN_STATE_RUNNING":
    case "RUN_STATE_CANCELLING":
      return "working";
    case "RUN_STATE_IDLE":
    default:
      return "idle";
  }
}

export function toAgyAgentRecord(
  conv: AgyConversationWire,
  extra?: {
    tokensUsed?: number;
    projectMeta?: AgyProjectMeta | null;
    overrideRunState?: string;
    overrideUpdateTime?: string;
    activeSubagentSummary?: string;
  },
): ExternalAgentRecord {
  const runState = extra?.overrideRunState ?? conv.state?.runState;
  const rawProjectId = conv.metadata?.projectId;
  const projectName = extra?.projectMeta?.name?.trim()
    || (rawProjectId && rawProjectId !== "outside-of-project" && !UUID_LIKE_RE.test(rawProjectId) ? rawProjectId : undefined);
  const cleanedSummary = cleanHarnessStepText(conv.state?.summary, "user");
  const title = conv.annotations?.title?.trim()
    || cleanedSummary
    || `AGY ${conv.id.slice(0, 8)}`;
  const effectiveUpdateTime = extra?.overrideUpdateTime || conv.state?.updateTime || conv.metadata?.createTime || new Date().toISOString();
  return {
    id: `${AGY_AGENT_ID_PREFIX}${conv.id}`,
    source: "agy-desktop",
    machine: "win32",
    program: "agy",
    title,
    attention: mapRunStateToAttention(runState),
    statusMessage: runState === "RUN_STATE_CANCELLING"
      ? "Cancelling turn"
      : extra?.activeSubagentSummary || cleanedSummary || undefined,
    cwd: extra?.projectMeta?.cwd,
    workspace: projectName,
    space: projectName,
    sessionId: conv.id,
    tokensUsed: extra?.tokensUsed,
    updatedAt: effectiveUpdateTime,
    canSend: true,
    canKeys: false,
    canInterrupt: runState === "RUN_STATE_RUNNING",
  };
}

function summarizeStepText(text: string | undefined, fallback: string): string {
  const firstLine = (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return fallback;
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}...` : firstLine;
}

interface RawTranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  created_at?: string;
  content?: string;
  thinking?: string;
  input_tokens?: number;
  output_tokens?: number;
  tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }>;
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
    const toolNames = (entry.tool_calls ?? [])
      .map((call) => call.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0);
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

  // Direct Undici Agent ensures 127.0.0.1 calls bypass system HTTP_PROXY (:7897) in WSL mirrored mode.
  const directDispatcher = new Agent({ connect: { timeout: requestTimeoutMs } });
  let cachedHub: AgyHubDaemonInfo | null = null;
  const transcriptCache = new Map<string, { size: number; mtimeMs: number; steps: ExternalAgentStep[]; tokensUsed?: number }>();
  const projectMetaCache = new Map<string, { mtimeMs: number; meta: AgyProjectMeta | null }>();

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

  async function connectPost<T>(
    hub: AgyHubDaemonInfo,
    servicePath: string,
    body: Record<string, unknown>,
    timeoutMs = requestTimeoutMs,
  ): Promise<T> {
    const endpoint = `http://${host}:${hub.httpPort}/${servicePath}`;
    const headers = {
      "content-type": "application/json",
      "connect-protocol-version": "1",
      "x-antigravity-csrf-token": hub.csrfToken,
    };
    const response = deps.fetchImpl
      ? await deps.fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        })
      : await undiciFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
          dispatcher: directDispatcher,
        });

    if (!response.ok) {
      throw new Error(`AGY ${servicePath} returned HTTP ${response.status}`);
    }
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
            pid: typeof parsed.pid === "number" ? parsed.pid : 0,
            httpPort: parsed.httpPort,
            httpsPort: typeof parsed.httpsPort === "number" ? parsed.httpsPort : undefined,
            lsVersion: typeof parsed.lsVersion === "string" ? parsed.lsVersion : undefined,
            csrfToken: parsed.csrfToken,
            filePath,
            mtimeMs: stat.mtimeMs,
          };
        } catch {
          return null;
        }
      }));
      return candidates
        .filter((item): item is AgyHubDaemonInfo => item !== null)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, maxHubCandidates);
    } catch {
      return [];
    }
  }

  async function probeHub(hub: AgyHubDaemonInfo): Promise<boolean> {
    try {
      await connectPost(hub, "product.v1.ConversationService/ListConversations", { pageSize: 1 }, probeTimeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  async function discoverHub(forceRefresh = false): Promise<AgyHubDaemonInfo | null> {
    if (!forceRefresh && cachedHub && await probeHub(cachedHub)) {
      return cachedHub;
    }
    cachedHub = null;
    for (const candidate of await readHubCandidates()) {
      if (await probeHub(candidate)) {
        cachedHub = candidate;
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

  function hasSubagentArtifacts(convId: string): boolean {
    if (!agyDataDir || !/^[a-zA-Z0-9_-]+$/.test(convId)) return false;
    const sysDir = join(agyDataDir, "brain", convId, ".system_generated");
    return existsSync(join(sysDir, "subagents")) || existsSync(join(sysDir, "swarm"));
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

  async function resolveDescendantActivity(
    hub: AgyHubDaemonInfo,
    convId: string,
    depth = 0,
  ): Promise<{ runningIds: string[]; latestUpdateTime?: string; activeSummary?: string }> {
    if (!hasSubagentArtifacts(convId)) return { runningIds: [] };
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
        } else if (depth < 1 && hasSubagentArtifacts(child.id)) {
          const nested = await resolveDescendantActivity(hub, child.id, depth + 1);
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

      const activeSummary = runningIds.length > 0
        ? firstDirectRole
          ? runningIds.length > 1
            ? `${firstDirectRole} (+${runningIds.length - 1})`
            : firstDirectRole
          : `${runningIds.length} 个子智能体运行中`
        : undefined;

      return { runningIds, latestUpdateTime, activeSummary };
    } catch {
      return { runningIds: [] };
    }
  }

  async function hydrateConversationRecord(
    hub: AgyHubDaemonInfo,
    conv: AgyConversationWire,
    tokensUsed?: number,
  ): Promise<ExternalAgentRecord> {
    const projectMeta = await resolveProjectMeta(conv.metadata?.projectId);
    const ownRunning = conv.state?.runState === "RUN_STATE_RUNNING" || conv.state?.runState === "RUN_STATE_CANCELLING";
    const descendants = ownRunning ? { runningIds: [] as string[] } : await resolveDescendantActivity(hub, conv.id);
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
    const hub = await discoverHub(false);
    if (!hub) return { connected: false, agents: [] };
    try {
      const data = await connectPost<{ conversations?: AgyConversationWire[] }>(
        hub,
        "product.v1.ConversationService/ListConversations",
        { pageSize: options.pageSize ?? 30, includeArchived: options.includeArchived ?? false },
      );
      const conversations = data.conversations ?? [];
      const agents = await Promise.all(conversations.map(async (conv) => {
        const cachedPath = join(agyDataDir, "brain", conv.id, ".system_generated", "logs", "transcript.jsonl");
        const cached = transcriptCache.get(cachedPath);
        return await hydrateConversationRecord(hub, conv, cached?.tokensUsed);
      }));
      return { connected: true, agents };
    } catch {
      cachedHub = null;
      return { connected: false, agents: [] };
    }
  }

  async function getConversation(idOrConvId: string): Promise<ExternalAgentRecord | null> {
    const conversationId = stripAgyPrefix(idOrConvId);
    try {
      return await withLiveHub(async (hub) => {
        const [conv, { tokensUsed }] = await Promise.all([
          connectPost<AgyConversationWire>(hub, "product.v1.ConversationService/GetConversation", { conversationId }),
          readSteps(conversationId, "desktop"),
        ]);
        return await hydrateConversationRecord(hub, conv, tokensUsed);
      });
    } catch {
      return null;
    }
  }

  async function getDetail(idOrConvId: string): Promise<ExternalAgentDetail | null> {
    const conversationId = stripAgyPrefix(idOrConvId);
    const [agent, transcript] = await Promise.all([
      getConversation(conversationId),
      readSteps(conversationId, "desktop"),
    ]);
    if (!agent) return null;
    return {
      agent: transcript.tokensUsed !== undefined ? { ...agent, tokensUsed: transcript.tokensUsed } : agent,
      steps: transcript.steps,
    };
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
    const response = await withLiveHub((hub) =>
      connectPost<{ conversation?: AgyConversationWire }>(
        hub,
        "product.v1.ConversationService/CreateConversation",
        body,
      ),
    );
    const conv = response.conversation;
    if (!conv?.id) return { ok: false };
    const projectMeta = await resolveProjectMeta(conv.metadata?.projectId);
    return {
      ok: true,
      sessionId: conv.id,
      agent: toAgyAgentRecord(conv, { projectMeta }),
      firstMessageSent: Boolean(input.prompt),
    };
  }

  async function sendMessage(
    idOrConvId: string,
    text: string,
    options?: { title?: string },
  ): Promise<ExternalAgentSendResult> {
    const conversationId = stripAgyPrefix(idOrConvId);
    if (!text.trim()) return { ok: false, status: "empty_message" };

    if (languageServerExe && (deps.execFileImpl || existsSync(languageServerExe))) {
      try {
        const args = [
          "agentapi",
          "send-message",
          ...(options?.title ? [`--title=${options.title}`] : []),
          conversationId,
          text,
        ];
        await runExecFile(languageServerExe, args, {
          timeout: requestTimeoutMs,
          env: {
            ...process.env,
            NO_PROXY: "127.0.0.1,localhost,::1",
            no_proxy: "127.0.0.1,localhost,::1",
          },
        });
        return { ok: true, started: true, status: "sent_via_agentapi" };
      } catch {
        // Fall through to Connect RPC fallback.
      }
    }

    try {
      await withLiveHub((hub) =>
        connectPost<Record<string, unknown>>(
          hub,
          "exa.language_server_pb.LanguageServerService/SendUserCascadeMessage",
          { cascadeId: conversationId, items: [{ text }] },
        ),
      );
      return { ok: true, started: true, status: "sent_via_rpc" };
    } catch (err) {
      return { ok: false, status: err instanceof Error ? err.message : "send_failed" };
    }
  }

  async function interrupt(idOrConvId: string): Promise<ExternalAgentInterruptResult> {
    const conversationId = stripAgyPrefix(idOrConvId);
    try {
      await withLiveHub(async (hub) => {
        const descendants = await resolveDescendantActivity(hub, conversationId);
        const targets = [conversationId, ...descendants.runningIds];
        await Promise.allSettled(
          targets.map((cascadeId) =>
            connectPost<Record<string, unknown>>(
              hub,
              "exa.language_server_pb.LanguageServerService/CancelCascadeInvocation",
              { cascadeId },
            ),
          ),
        );
      });
      return { ok: true, outcome: "cancelled" };
    } catch (err) {
      return { ok: false, outcome: err instanceof Error ? err.message : "cancel_failed" };
    }
  }

  async function close(): Promise<void> {
    await directDispatcher.close().catch(() => {});
  }

  return {
    discoverHub,
    listAgents,
    getConversation,
    getDetail,
    readSteps,
    correlateWslCliSession,
    createConversation,
    sendMessage,
    interrupt,
    close,
  };
}
