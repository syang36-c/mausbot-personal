// Adapter for standalone WSL Claude Code (`claude agents --json --all` + `~/.claude/projects/<slug>/<id>.jsonl`)
// and Windows/WSL OpenAI Codex (`session_index.jsonl`, `thread-writer-locks/`, `sessions/.../rollout-*.jsonl`, `codex queue`),
// plus `correlateTerminal` to enrich Herdr PTY panes with structured JSONL transcripts and token/USD metrics.
import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { open as openFile, readdir, readFile, stat as statAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { promisify } from "node:util";
import type {
  ExternalAgentAttention,
  ExternalAgentDetail,
  ExternalAgentInterruptResult,
  ExternalAgentMachine,
  ExternalAgentRecord,
  ExternalAgentSendResult,
  ExternalAgentStep,
} from "../../../shared/external-agents.ts";
import { windowsToWslPath, wslToWindowsPath } from "../../harness/wsl-launch.ts";

const execFileAsync = promisify(execFileCb);

export const CLAUDE_STANDALONE_PREFIX = "claude-standalone:";
export const CODEX_STANDALONE_PREFIX = "codex-standalone:";

const SYSTEM_WIN_USERS = new Set(["All Users", "Default", "Default User", "Public"]);
const HEADER_SNIFF_BYTES = 8_192;
const TAIL_SNIFF_BYTES = 16_384;

export interface TerminalCorrelationInput {
  machine: ExternalAgentMachine;
  pid?: number;
  cwd?: string;
  program?: string;
}

export interface TerminalCorrelationMatch {
  program: "claude" | "codex";
  sessionId: string;
  cwd?: string;
  title?: string;
  costUsd?: number;
  tokensUsed?: number;
  steps: ExternalAgentStep[];
}

export interface ClaudeCodexExecResult {
  stdout: string;
  stderr: string;
}

export interface ClaudeCodexSessionsDeps {
  platform?: NodeJS.Platform;
  wslDistro?: string;
  wslHomeDir?: string;
  winHomeDir?: string;
  wslClaudeDir?: string;
  wslCodexDir?: string;
  winCodexDir?: string;
  wslClaudeBin?: string;
  wslCodexBin?: string;
  winCodexBin?: string;
  maxCodexThreadsPerMachine?: number;
  activeRolloutWindowMs?: number;
  commandTimeoutMs?: number;
  execFileImpl?: (
    file: string,
    args: readonly string[],
    options: { timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string },
  ) => Promise<ClaudeCodexExecResult>;
}

export interface ListStandaloneOptions {
  excludePids?: ReadonlySet<number>;
  excludeSessionIds?: ReadonlySet<string>;
  maxCodexThreadsPerMachine?: number;
}

export interface ClaudeCodexSessionsAdapter {
  listAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  listClaudeAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  listCodexAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  getDetail(idOrSessionId: string): Promise<ExternalAgentDetail | null>;
  readClaudeSteps(sessionId: string, cwd?: string): Promise<{ steps: ExternalAgentStep[]; costUsd?: number; tokensUsed?: number }>;
  readCodexSteps(threadId: string, machine?: ExternalAgentMachine): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number; cwd?: string }>;
  correlateTerminal(input: TerminalCorrelationInput): Promise<TerminalCorrelationMatch | null>;
  sendMessage(idOrSessionId: string, text: string, options?: { machine?: ExternalAgentMachine; cwd?: string }): Promise<ExternalAgentSendResult>;
  interrupt(idOrSessionId: string): Promise<ExternalAgentInterruptResult>;
}

interface RawClaudeAgentEntry {
  id?: string;
  pid?: number;
  cwd?: string;
  kind?: string;
  startedAt?: number;
  sessionId?: string;
  name?: string;
  status?: string;
  state?: string;
}

interface CodexIndexItem {
  id: string;
  thread_name?: string;
  updated_at?: string;
}

function summarizeLine(text: string | undefined, fallback: string): string {
  const first = (text ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!first) return fallback;
  return first.length > 160 ? `${first.slice(0, 157)}...` : first;
}

export function claudeProjectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9-]/g, "-");
}

export function parseCodexCliPathFromToml(configToml: string): string | undefined {
  for (const line of configToml.split(/\r?\n/)) {
    const match = /^\s*CODEX_CLI_PATH\s*=\s*(?:'([^']+)'|"([^"]+)")/.exec(line);
    if (match) return (match[1] ?? match[2] ?? "").replace(/\\\\/g, "\\").trim() || undefined;
  }
  return undefined;
}

const normalizePath = (p?: string) => (p ? windowsToWslPath(p).replace(/\/+$/, "") || "/" : undefined);

function isIgnoredWindowsUserDir(name: string): boolean {
  return SYSTEM_WIN_USERS.has(name) || /^(?:CodexSandbox|TEMP|UMFD-|WDAGUtilityAccount)/i.test(name);
}

function detectWindowsHomeOnWsl(): string {
  try {
    if (existsSync("/mnt/c/Users")) {
      let fallback = "";
      for (const entry of readdirSync("/mnt/c/Users", { withFileTypes: true })) {
        if (!entry.isDirectory() || isIgnoredWindowsUserDir(entry.name)) continue;
        const candidate = posix.join("/mnt/c/Users", entry.name);
        if (existsSync(posix.join(candidate, ".codex", "session_index.jsonl")) || existsSync(posix.join(candidate, ".gemini", "antigravity", "daemon"))) {
          return candidate;
        }
        if (!fallback && (existsSync(posix.join(candidate, ".codex")) || existsSync(posix.join(candidate, ".gemini")))) {
          fallback = candidate;
        }
      }
      if (fallback) return fallback;
    }
  } catch { /* ignore */ }
  return "/mnt/c/Users/admin";
}

function detectWslHomeOnWindows(distro: string): string {
  const root = `\\\\wsl.localhost\\${distro}\\home`;
  try {
    if (existsSync(root)) {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = win32.join(root, entry.name);
        if (existsSync(win32.join(candidate, ".claude")) || existsSync(win32.join(candidate, ".codex"))) return candidate;
      }
    }
  } catch { /* ignore */ }
  return "";
}

function findNvmBin(wslHome: string, binName: string): string | undefined {
  if (!wslHome) return undefined;
  const nvmDir = join(wslHome, ".nvm", "versions", "node");
  try {
    if (existsSync(nvmDir)) {
      const versions = readdirSync(nvmDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
      for (const ver of versions) {
        const candidate = join(nvmDir, ver, "bin", binName);
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch { /* ignore */ }
  const local = join(wslHome, ".local", "bin", binName);
  return existsSync(local) ? local : undefined;
}

function mapClaudeAttention(entry: RawClaudeAgentEntry): ExternalAgentAttention {
  const token = (entry.state ?? entry.status ?? "").toLowerCase();
  if (token === "busy" || token === "running" || token === "working") return "working";
  if (token === "blocked") return "blocked";
  if (token === "done" || token === "completed") return "done";
  if (token === "error" || token === "failed") return "error";
  return "idle";
}

function parseClaudeCostMetrics(rawSlice: string): { costUsd?: number; tokensUsed?: number } {
  let costUsd: number | undefined;
  let tokensUsed: number | undefined;
  for (const rawLine of rawSlice.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes('"cost-state"')) continue;
    try {
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (entry.type !== "cost-state") continue;
      if (typeof entry.totalCostUSD === "number") costUsd = entry.totalCostUSD;
      const usageMap = entry.modelUsage as Record<string, Record<string, unknown>> | undefined;
      if (usageMap && typeof usageMap === "object") {
        let sum = 0;
        let seen = false;
        for (const m of Object.values(usageMap)) {
          if (!m || typeof m !== "object") continue;
          sum += (typeof m.inputTokens === "number" ? m.inputTokens : 0)
            + (typeof m.outputTokens === "number" ? m.outputTokens : 0)
            + (typeof m.thinkingTokens === "number" ? m.thinkingTokens : 0);
          seen = true;
        }
        if (seen) tokensUsed = sum;
      }
    } catch { /* ignore partial boundary line */ }
  }
  return { ...(costUsd !== undefined ? { costUsd } : {}), ...(tokensUsed !== undefined ? { tokensUsed } : {}) };
}

export function parseClaudeTranscriptJsonl(raw: string): { steps: ExternalAgentStep[]; costUsd?: number; tokensUsed?: number } {
  const steps: ExternalAgentStep[] = [];
  const metrics = parseClaudeCostMetrics(raw);
  let stepIndex = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let entry: Record<string, unknown>;
    try { entry = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    const type = typeof entry.type === "string" ? entry.type : "";
    if (type !== "user" && type !== "assistant") continue;

    const timestamp = typeof entry.timestamp === "string" ? entry.timestamp : undefined;
    const rawContent = (entry.message as { content?: unknown } | undefined)?.content ?? entry.content;
    if (typeof rawContent === "string" && rawContent.trim()) {
      steps.push({ index: stepIndex++, role: type, summary: summarizeLine(rawContent, `${type} message`), content: rawContent, timestamp });
      continue;
    }
    if (!Array.isArray(rawContent)) continue;

    const texts: string[] = [];
    const thoughts: string[] = [];
    const tools: string[] = [];
    for (const block of rawContent as Array<Record<string, unknown>>) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text" && typeof block.text === "string" && block.text.trim()) texts.push(block.text);
      else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) thoughts.push(block.thinking);
      else if (block.type === "tool_use" && typeof block.name === "string") tools.push(block.name);
      else if (block.type === "tool_result") {
        const resText = typeof block.content === "string"
          ? block.content
          : Array.isArray(block.content)
            ? (block.content as Array<Record<string, unknown>>).map((i) => (typeof i?.text === "string" ? i.text : "")).filter(Boolean).join("\n")
            : "";
        if (resText.trim()) steps.push({ index: stepIndex++, role: "tool", summary: summarizeLine(resText, "Tool result"), content: resText, timestamp });
      }
    }
    const content = texts.length ? texts.join("\n") : undefined;
    const thinking = thoughts.length ? thoughts.join("\n") : undefined;
    const toolName = tools.length ? tools.join(", ") : undefined;
    if (!content && !thinking && !toolName) continue;
    steps.push({
      index: stepIndex++,
      role: type,
      summary: toolName && !content ? `Tool call: ${toolName}` : summarizeLine(content ?? thinking, `${type} step`),
      content,
      thinking,
      toolName,
      timestamp,
    });
  }
  return { steps, ...metrics };
}

export function parseCodexRolloutJsonl(raw: string): { steps: ExternalAgentStep[]; tokensUsed?: number; cwd?: string } {
  const steps: ExternalAgentStep[] = [];
  let tokensUsed: number | undefined;
  let cwd: string | undefined;
  let stepIndex = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let entry: Record<string, unknown>;
    try { entry = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    const timestamp = typeof entry.timestamp === "string" ? entry.timestamp : undefined;
    const payload = entry.payload as Record<string, unknown> | undefined;
    if (!payload || typeof payload !== "object") continue;

    if (entry.type === "session_meta") {
      if (typeof payload.cwd === "string" && payload.cwd) cwd = payload.cwd;
      continue;
    }
    if (entry.type === "event_msg" && payload.type === "token_count") {
      const total = (payload.info as { total_token_usage?: { total_tokens?: unknown } } | undefined)?.total_token_usage?.total_tokens;
      if (typeof total === "number") tokensUsed = total;
      continue;
    }
    if (entry.type !== "response_item") continue;
    const pType = typeof payload.type === "string" ? payload.type : "";
    if (pType === "message") {
      if (payload.role === "system" || payload.role === "developer") continue;
      const role: ExternalAgentStep["role"] = payload.role === "user" ? "user" : "assistant";
      const blocks = Array.isArray(payload.content) ? (payload.content as Array<Record<string, unknown>>) : [];
      const text = blocks.map((b) => (typeof b?.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
      if (text) steps.push({ index: stepIndex++, role, summary: summarizeLine(text, `${role} message`), content: text, timestamp });
    } else if (pType === "reasoning") {
      const summaries = Array.isArray(payload.summary) ? (payload.summary as Array<Record<string, unknown>>) : [];
      const thinking = summaries.map((s) => (typeof s?.text === "string" ? s.text : "")).filter(Boolean).join("\n").trim();
      if (thinking) steps.push({ index: stepIndex++, role: "assistant", summary: summarizeLine(thinking, "Reasoning"), thinking, timestamp });
    } else if (pType === "function_call" || pType === "custom_tool_call" || pType === "local_shell_call") {
      const toolName = typeof payload.name === "string" && payload.name ? payload.name : pType === "local_shell_call" ? "shell" : "tool";
      const content = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input : undefined;
      steps.push({ index: stepIndex++, role: "tool", summary: `Tool call: ${toolName}`, content, toolName, timestamp });
    }
  }
  return { steps, ...(tokensUsed !== undefined ? { tokensUsed } : {}), ...(cwd ? { cwd } : {}) };
}

export function createClaudeCodexSessionsAdapter(deps: ClaudeCodexSessionsDeps = {}): ClaudeCodexSessionsAdapter {
  const platform = deps.platform ?? process.platform;
  const wslDistro = deps.wslDistro ?? process.env.WSL_DISTRO_NAME ?? process.env.OMB_WSL_DISTRO ?? "Ubuntu-24.04";
  const wslHomeDir = deps.wslHomeDir ?? (platform === "win32" ? detectWslHomeOnWindows(wslDistro) : homedir());
  const winHomeDir = deps.winHomeDir ?? (platform === "win32" ? homedir() : detectWindowsHomeOnWsl());
  const wslClaudeDir = deps.wslClaudeDir ?? (wslHomeDir ? join(wslHomeDir, ".claude") : "");
  const wslCodexDir = deps.wslCodexDir ?? (wslHomeDir ? join(wslHomeDir, ".codex") : "");
  const winCodexDir = deps.winCodexDir ?? (winHomeDir ? join(winHomeDir, ".codex") : "");
  const defaultMaxCodex = deps.maxCodexThreadsPerMachine ?? 12;
  const activeRolloutWindowMs = deps.activeRolloutWindowMs ?? 15_000;
  const commandTimeoutMs = deps.commandTimeoutMs ?? 5_000;

  const claudeCache = new Map<string, { size: number; mtimeMs: number; steps: ExternalAgentStep[]; costUsd?: number; tokensUsed?: number }>();
  const claudeTailCache = new Map<string, { size: number; mtimeMs: number; costUsd?: number; tokensUsed?: number }>();
  const codexCache = new Map<string, { size: number; mtimeMs: number; steps: ExternalAgentStep[]; tokensUsed?: number; cwd?: string }>();
  const codexHeaderCache = new Map<string, { size: number; mtimeMs: number; cwd?: string }>();
  const rolloutPathCache = new Map<string, string>();
  const claudeMeta = new Map<string, { sessionId: string; bgId?: string; pid?: number; cwd?: string }>();

  const runExecFile = deps.execFileImpl ?? (async (file, args, options) => {
    const { stdout, stderr } = await execFileAsync(file, [...args], {
      timeout: options.timeout ?? commandTimeoutMs,
      env: options.env,
      cwd: options.cwd,
      windowsHide: true,
    });
    return { stdout: String(stdout), stderr: String(stderr) };
  });

  function buildEnv(): NodeJS.ProcessEnv {
    const nvmNode = wslHomeDir && platform !== "win32" ? findNvmBin(wslHomeDir, "node") : undefined;
    const extra = [
      nvmNode ? posix.dirname(nvmNode) : undefined,
      wslHomeDir && platform !== "win32" ? posix.join(wslHomeDir, ".local", "bin") : undefined,
      wslHomeDir && platform !== "win32" ? posix.join(wslHomeDir, ".npm-global", "bin") : undefined,
    ].filter((v): v is string => Boolean(v));
    return {
      ...process.env,
      PATH: [...extra, process.env.PATH ?? ""].filter(Boolean).join(platform === "win32" ? ";" : ":"),
      NO_PROXY: "127.0.0.1,localhost,::1",
      no_proxy: "127.0.0.1,localhost,::1",
    };
  }

  async function runWslTool(toolName: "claude" | "codex", args: readonly string[], cwd?: string): Promise<ClaudeCodexExecResult> {
    const configured = toolName === "claude" ? deps.wslClaudeBin : deps.wslCodexBin;
    if (platform !== "win32") {
      return await runExecFile(configured || findNvmBin(wslHomeDir, toolName) || toolName, args, { timeout: commandTimeoutMs, env: buildEnv(), cwd });
    }
    const wslCwd = cwd ? windowsToWslPath(cwd) : undefined;
    const quoted = args.map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(" ");
    const script = [
      `export NO_PROXY=127.0.0.1,localhost,::1 no_proxy=127.0.0.1,localhost,::1`,
      `for d in "$HOME/.nvm/versions/node"/*/bin "$HOME/.local/bin" "$HOME/.npm-global/bin"; do [ -d "$d" ] && PATH="$d:$PATH"; done`,
      wslCwd ? `cd '${wslCwd.replace(/'/g, `'\\''`)}' 2>/dev/null || true` : "",
      `exec ${configured ? `'${configured}'` : toolName} ${quoted}`,
    ].filter(Boolean).join("; ");
    return await runExecFile("wsl.exe", ["-d", wslDistro, "-e", "bash", "-c", script], { timeout: commandTimeoutMs, env: buildEnv() });
  }

  async function resolveWindowsCodexExe(): Promise<string | undefined> {
    if (deps.winCodexBin) return platform === "win32" ? deps.winCodexBin : windowsToWslPath(deps.winCodexBin);
    if (winCodexDir) {
      try {
        const fromToml = parseCodexCliPathFromToml(await readFile(join(winCodexDir, "config.toml"), "utf8"));
        if (fromToml) {
          const hostPath = platform === "win32" ? fromToml : windowsToWslPath(fromToml);
          if (existsSync(hostPath)) return hostPath;
        }
      } catch { /* ignore */ }
    }
    const pwsh = platform === "win32" ? "powershell.exe" : "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe";
    try {
      const { stdout } = await runExecFile(pwsh, [
        "-NoProfile", "-Command",
        "$p = Get-AppxPackage OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1; if ($p) { Join-Path $p.InstallLocation 'app\\resources\\codex.exe' }",
      ], { timeout: commandTimeoutMs, env: buildEnv() });
      const line = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (line) return platform === "win32" ? line : windowsToWslPath(line);
    } catch { return undefined; }
    return undefined;
  }

  async function findClaudeFile(sessionId: string, cwd?: string): Promise<string | undefined> {
    if (!wslClaudeDir || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) return undefined;
    const projects = join(wslClaudeDir, "projects");
    if (cwd) {
      const direct = join(projects, claudeProjectSlug(windowsToWslPath(cwd)), `${sessionId}.jsonl`);
      try { await statAsync(direct); return direct; } catch { /* scan projects */ }
    }
    try {
      for (const d of await readdir(projects, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        const candidate = join(projects, d.name, `${sessionId}.jsonl`);
        try { await statAsync(candidate); return candidate; } catch { /* continue */ }
      }
    } catch { return undefined; }
    return undefined;
  }

  async function readClaudeSummaryByPath(filePath: string): Promise<{ mtimeMs?: number; costUsd?: number; tokensUsed?: number }> {
    let fh;
    try {
      fh = await openFile(filePath, "r");
      const stat = await fh.stat();
      const fullHit = claudeCache.get(filePath);
      if (fullHit && fullHit.size === stat.size && fullHit.mtimeMs === stat.mtimeMs) {
        return { mtimeMs: stat.mtimeMs, costUsd: fullHit.costUsd, tokensUsed: fullHit.tokensUsed };
      }
      const tailHit = claudeTailCache.get(filePath);
      if (tailHit && tailHit.size === stat.size && tailHit.mtimeMs === stat.mtimeMs) {
        return { mtimeMs: stat.mtimeMs, costUsd: tailHit.costUsd, tokensUsed: tailHit.tokensUsed };
      }
      const len = Math.min(stat.size, TAIL_SNIFF_BYTES);
      if (len === 0) return { mtimeMs: stat.mtimeMs };
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, Math.max(0, stat.size - len));
      const metrics = parseClaudeCostMetrics(buf.subarray(0, bytesRead).toString("utf8"));
      claudeTailCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, ...metrics });
      return { mtimeMs: stat.mtimeMs, ...metrics };
    } catch {
      return {};
    } finally {
      await fh?.close().catch(() => {});
    }
  }

  async function readClaudeByPath(filePath: string): Promise<{ steps: ExternalAgentStep[]; costUsd?: number; tokensUsed?: number }> {
    try {
      const stat = await statAsync(filePath);
      const hit = claudeCache.get(filePath);
      if (hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs) return { steps: hit.steps, costUsd: hit.costUsd, tokensUsed: hit.tokensUsed };
      const parsed = parseClaudeTranscriptJsonl(await readFile(filePath, "utf8"));
      claudeCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, ...parsed });
      return parsed;
    } catch { return { steps: [] }; }
  }

  async function readClaudeSteps(sessionId: string, cwd?: string) {
    const clean = sessionId.startsWith(CLAUDE_STANDALONE_PREFIX) ? sessionId.slice(CLAUDE_STANDALONE_PREFIX.length) : sessionId;
    const meta = claudeMeta.get(clean);
    const filePath = await findClaudeFile(meta?.sessionId ?? clean, cwd ?? meta?.cwd);
    return filePath ? await readClaudeByPath(filePath) : { steps: [] };
  }

  async function queryRawClaudeAgents(): Promise<RawClaudeAgentEntry[]> {
    try {
      const { stdout } = await runWslTool("claude", ["agents", "--json", "--all"]);
      const parsed = JSON.parse(stdout.trim()) as unknown;
      if (Array.isArray(parsed)) return parsed as RawClaudeAgentEntry[];
    } catch { /* fall back to session files */ }
    if (!wslClaudeDir) return [];
    const dir = join(wslClaudeDir, "sessions");
    try {
      const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
      const entries = await Promise.all(files.map(async (f): Promise<RawClaudeAgentEntry | null> => {
        try {
          const parsed = JSON.parse(await readFile(join(dir, f), "utf8")) as RawClaudeAgentEntry;
          if (typeof parsed.pid === "number" && platform === "linux") {
            try { process.kill(parsed.pid, 0); } catch { return null; }
          }
          return { ...parsed, status: parsed.status ?? "idle" };
        } catch { return null; }
      }));
      return entries.filter((e): e is RawClaudeAgentEntry => e !== null);
    } catch { return []; }
  }

  async function listClaudeAgents(options: ListStandaloneOptions = {}): Promise<ExternalAgentRecord[]> {
    const rawList = await queryRawClaudeAgents();
    const filtered = rawList.filter((item) => {
      const sessionId = typeof item.sessionId === "string" && item.sessionId ? item.sessionId : item.id;
      if (!sessionId) return false;
      if (typeof item.pid === "number" && options.excludePids?.has(item.pid)) return false;
      return !options.excludeSessionIds?.has(sessionId);
    });

    return await Promise.all(filtered.map(async (item) => {
      const sessionId = (typeof item.sessionId === "string" && item.sessionId ? item.sessionId : item.id)!;
      const key = item.id ?? sessionId;
      claudeMeta.set(key, { sessionId, bgId: item.id, pid: item.pid, cwd: item.cwd });
      claudeMeta.set(sessionId, { sessionId, bgId: item.id, pid: item.pid, cwd: item.cwd });

      const transcriptPath = await findClaudeFile(sessionId, item.cwd);
      const summary = transcriptPath ? await readClaudeSummaryByPath(transcriptPath) : {};
      const updatedAt = summary.mtimeMs !== undefined
        ? new Date(summary.mtimeMs).toISOString()
        : typeof item.startedAt === "number"
          ? new Date(item.startedAt).toISOString()
          : new Date().toISOString();

      return {
        id: `${CLAUDE_STANDALONE_PREFIX}${key}`,
        source: "claude-standalone" as const,
        machine: "wsl" as const,
        program: "claude",
        title: item.name?.trim() || (item.cwd ? posix.basename(windowsToWslPath(item.cwd)) : `Claude ${sessionId.slice(0, 8)}`),
        attention: mapClaudeAttention(item),
        statusMessage: item.kind === "background" ? `background (${item.state ?? "idle"})` : item.status,
        cwd: item.cwd,
        workspace: item.cwd,
        pid: item.pid,
        sessionId,
        costUsd: summary.costUsd,
        tokensUsed: summary.tokensUsed,
        updatedAt,
        canSend: true,
        canKeys: false,
        canInterrupt: Boolean(item.id || item.pid),
      };
    }));
  }

  const codexRootFor = (machine: ExternalAgentMachine) => (machine === "win32" ? winCodexDir : wslCodexDir);

  async function findCodexRollout(root: string, threadId: string, updatedAtHint?: string): Promise<string | undefined> {
    if (!root || !/^[a-zA-Z0-9_-]+$/.test(threadId)) return undefined;
    const key = `${root}::${threadId}`;
    const hit = rolloutPathCache.get(key);
    if (hit) {
      try { await statAsync(hit); return hit; } catch { rolloutPathCache.delete(key); }
    }
    const sessionsDir = join(root, "sessions");
    const suffix = `-${threadId}.jsonl`;

    if (updatedAtHint) {
      const dt = new Date(updatedAtHint);
      if (!Number.isNaN(dt.getTime())) {
        for (const delta of [0, -1, 1]) {
          const d = new Date(dt.getTime() + delta * 86_400_000);
          const dayDir = join(sessionsDir, String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, "0"), String(d.getUTCDate()).padStart(2, "0"));
          try {
            const found = (await readdir(dayDir)).find((f) => f.endsWith(suffix));
            if (found) { const full = join(dayDir, found); rolloutPathCache.set(key, full); return full; }
          } catch { /* ignore */ }
        }
      }
    }
    try {
      for (const y of (await readdir(sessionsDir)).sort().reverse().slice(0, 2)) {
        for (const m of (await readdir(join(sessionsDir, y))).sort().reverse().slice(0, 3)) {
          for (const d of (await readdir(join(sessionsDir, y, m))).sort().reverse().slice(0, 10)) {
            const dayDir = join(sessionsDir, y, m, d);
            const found = (await readdir(dayDir)).find((f) => f.endsWith(suffix));
            if (found) { const full = join(dayDir, found); rolloutPathCache.set(key, full); return full; }
          }
        }
      }
    } catch { return undefined; }
    return undefined;
  }

  // Reads only the first 8 KB asynchronously to extract `session_meta.payload.cwd` without blocking on multi-MB rollouts.
  async function readCodexHeaderByPath(filePath: string): Promise<{ cwd?: string; mtimeMs?: number; tokensUsed?: number }> {
    let fh;
    try {
      fh = await openFile(filePath, "r");
      const stat = await fh.stat();
      const fullHit = codexCache.get(filePath);
      if (fullHit && fullHit.size === stat.size && fullHit.mtimeMs === stat.mtimeMs) {
        return { cwd: fullHit.cwd, mtimeMs: stat.mtimeMs, tokensUsed: fullHit.tokensUsed };
      }
      const hdrHit = codexHeaderCache.get(filePath);
      if (hdrHit && hdrHit.size === stat.size && hdrHit.mtimeMs === stat.mtimeMs) {
        return { cwd: hdrHit.cwd, mtimeMs: stat.mtimeMs };
      }
      const len = Math.min(stat.size, HEADER_SNIFF_BYTES);
      let cwd: string | undefined;
      if (len > 0) {
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await fh.read(buf, 0, len, 0);
        const firstLine = buf.subarray(0, bytesRead).toString("utf8").split(/\r?\n/)[0]?.trim();
        if (firstLine) {
          try {
            const parsed = JSON.parse(firstLine) as { type?: string; payload?: { cwd?: unknown } };
            if (parsed.type === "session_meta" && typeof parsed.payload?.cwd === "string" && parsed.payload.cwd) {
              cwd = parsed.payload.cwd;
            }
          } catch { /* header line exceeded 8 KB or malformed */ }
        }
      }
      codexHeaderCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, cwd });
      return { cwd, mtimeMs: stat.mtimeMs };
    } catch {
      return {};
    } finally {
      await fh?.close().catch(() => {});
    }
  }

  async function readCodexByPath(filePath: string): Promise<{
    steps: ExternalAgentStep[];
    tokensUsed?: number;
    cwd?: string;
    mtimeMs?: number;
  }> {
    try {
      const stat = await statAsync(filePath);
      const hit = codexCache.get(filePath);
      if (hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs) return { ...hit };
      const parsed = parseCodexRolloutJsonl(await readFile(filePath, "utf8"));
      codexCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, ...parsed });
      return { ...parsed, mtimeMs: stat.mtimeMs };
    } catch { return { steps: [] }; }
  }

  async function readActiveWriterLocks(root: string): Promise<Set<string>> {
    const active = new Set<string>();
    const dir = join(root, "thread-writer-locks");
    try {
      const names = await readdir(dir);
      const cutoff = Date.now() - 120_000;
      await Promise.all(names.map(async (name) => {
        try {
          if ((await statAsync(join(dir, name))).mtimeMs >= cutoff) active.add(name.replace(/\.lock$/i, ""));
        } catch { /* ignore */ }
      }));
    } catch { /* ignore */ }
    return active;
  }

  async function readRecentCodexIndex(root: string, limit: number): Promise<CodexIndexItem[]> {
    const indexPath = join(root, "session_index.jsonl");
    try {
      const raw = await readFile(indexPath, "utf8");
      const byId = new Map<string, CodexIndexItem>();
      for (const line of raw.trim().split(/\r?\n/).slice(-Math.max(limit * 4, 60))) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as CodexIndexItem;
          if (typeof parsed.id === "string" && parsed.id) byId.set(parsed.id, parsed);
        } catch { /* ignore */ }
      }
      return [...byId.values()].sort((a, b) => Date.parse(b.updated_at ?? "") - Date.parse(a.updated_at ?? "")).slice(0, limit);
    } catch { return []; }
  }

  async function readCodexSteps(threadId: string, machine?: ExternalAgentMachine) {
    for (const m of (machine ? [machine] : ["wsl", "win32"]) as ExternalAgentMachine[]) {
      const file = await findCodexRollout(codexRootFor(m), threadId);
      if (file) {
        const { steps, tokensUsed, cwd } = await readCodexByPath(file);
        return { steps, tokensUsed, cwd };
      }
    }
    return { steps: [] };
  }

  async function listCodexAgents(options: ListStandaloneOptions = {}): Promise<ExternalAgentRecord[]> {
    const limit = options.maxCodexThreadsPerMachine ?? defaultMaxCodex;
    const now = Date.now();
    const machineBatches = await Promise.all((["wsl", "win32"] as const).map(async (machine) => {
      const root = codexRootFor(machine);
      if (!root) return [];
      const [locks, recent] = await Promise.all([readActiveWriterLocks(root), readRecentCodexIndex(root, limit)]);
      const visible = recent.filter((item) => !options.excludeSessionIds?.has(item.id));
      return await Promise.all(visible.map(async (item): Promise<ExternalAgentRecord> => {
        const rolloutPath = await findCodexRollout(root, item.id, item.updated_at);
        const header = rolloutPath ? await readCodexHeaderByPath(rolloutPath) : undefined;
        const recentWrite = header?.mtimeMs !== undefined && now - header.mtimeMs <= activeRolloutWindowMs;
        return {
          id: `${CODEX_STANDALONE_PREFIX}${machine}:${item.id}`,
          source: "codex-standalone",
          machine,
          program: "codex",
          title: item.thread_name?.trim() || `Codex ${item.id.slice(0, 8)}`,
          attention: locks.has(item.id) || recentWrite ? "working" : "idle",
          cwd: header?.cwd,
          workspace: header?.cwd,
          sessionId: item.id,
          tokensUsed: header?.tokensUsed,
          updatedAt: item.updated_at || (header?.mtimeMs ? new Date(header.mtimeMs).toISOString() : new Date().toISOString()),
          canSend: true,
          canKeys: false,
          canInterrupt: false,
        };
      }));
    }));
    return machineBatches.flat();
  }

  async function listAgents(options: ListStandaloneOptions = {}): Promise<ExternalAgentRecord[]> {
    const [claude, codex] = await Promise.all([listClaudeAgents(options), listCodexAgents(options)]);
    return [...claude, ...codex];
  }

  function parseCompositeId(idOrSessionId: string): { kind: "claude" | "codex" | "unknown"; machine?: ExternalAgentMachine; rawId: string } {
    if (idOrSessionId.startsWith(CLAUDE_STANDALONE_PREFIX)) {
      return { kind: "claude", machine: "wsl", rawId: idOrSessionId.slice(CLAUDE_STANDALONE_PREFIX.length) };
    }
    if (idOrSessionId.startsWith(CODEX_STANDALONE_PREFIX)) {
      const rest = idOrSessionId.slice(CODEX_STANDALONE_PREFIX.length);
      const m = /^(win32|wsl):(.+)$/.exec(rest);
      return m ? { kind: "codex", machine: m[1] as ExternalAgentMachine, rawId: m[2]! } : { kind: "codex", rawId: rest };
    }
    return { kind: "unknown", rawId: idOrSessionId };
  }

  async function getDetail(idOrSessionId: string): Promise<ExternalAgentDetail | null> {
    const parsed = parseCompositeId(idOrSessionId);
    const all = await listAgents();
    const agent = all.find((i) => i.id === idOrSessionId || i.sessionId === parsed.rawId || i.id.endsWith(`:${parsed.rawId}`));
    if (parsed.kind === "claude" || agent?.source === "claude-standalone") {
      const sessionId = agent?.sessionId ?? parsed.rawId;
      const t = await readClaudeSteps(sessionId, agent?.cwd);
      if (!agent && t.steps.length === 0) return null;
      const base: ExternalAgentRecord = agent ?? {
        id: `${CLAUDE_STANDALONE_PREFIX}${sessionId}`, source: "claude-standalone", machine: "wsl", program: "claude",
        title: `Claude ${sessionId.slice(0, 8)}`, attention: "idle", sessionId, updatedAt: new Date().toISOString(),
        canSend: true, canKeys: false, canInterrupt: false,
      };
      return { agent: { ...base, ...(t.costUsd !== undefined ? { costUsd: t.costUsd } : {}), ...(t.tokensUsed !== undefined ? { tokensUsed: t.tokensUsed } : {}) }, steps: t.steps };
    }
    const machine = parsed.machine ?? agent?.machine ?? "wsl";
    const threadId = agent?.sessionId ?? parsed.rawId;
    const t = await readCodexSteps(threadId, parsed.machine ?? agent?.machine);
    if (!agent && t.steps.length === 0) return null;
    const base: ExternalAgentRecord = agent ?? {
      id: `${CODEX_STANDALONE_PREFIX}${machine}:${threadId}`, source: "codex-standalone", machine, program: "codex",
      title: `Codex ${threadId.slice(0, 8)}`, attention: "idle", cwd: t.cwd, workspace: t.cwd, sessionId: threadId,
      updatedAt: new Date().toISOString(), canSend: true, canKeys: false, canInterrupt: false,
    };
    return { agent: { ...base, ...(t.tokensUsed !== undefined ? { tokensUsed: t.tokensUsed } : {}) }, steps: t.steps };
  }

  async function correlateTerminal(input: TerminalCorrelationInput): Promise<TerminalCorrelationMatch | null> {
    const prog = (input.program ?? "").toLowerCase();
    const targetCwd = normalizePath(input.cwd);

    if ((!prog || prog.includes("claude")) && input.machine === "wsl" && wslClaudeDir) {
      if (typeof input.pid === "number") {
        const sessionFile = join(wslClaudeDir, "sessions", `${input.pid}.json`);
        try {
          const meta = JSON.parse(await readFile(sessionFile, "utf8")) as RawClaudeAgentEntry;
          if (meta.sessionId) {
            const t = await readClaudeSteps(meta.sessionId, meta.cwd ?? input.cwd);
            return { program: "claude", sessionId: meta.sessionId, cwd: meta.cwd ?? input.cwd, title: meta.name, ...t };
          }
        } catch { /* fall through */ }
      }
      if (input.cwd && prog.includes("claude")) {
        const slugDir = join(wslClaudeDir, "projects", claudeProjectSlug(windowsToWslPath(input.cwd)));
        try {
          const names = (await readdir(slugDir)).filter((n) => n.endsWith(".jsonl"));
          const stats = await Promise.all(names.map(async (n) => {
            const full = join(slugDir, n);
            return { n, full, mtime: (await statAsync(full)).mtimeMs };
          }));
          const latest = stats.sort((a, b) => b.mtime - a.mtime)[0];
          if (latest) {
            const t = await readClaudeByPath(latest.full);
            return { program: "claude", sessionId: latest.n.replace(/\.jsonl$/, ""), cwd: input.cwd, ...t };
          }
        } catch { /* ignore */ }
      }
    }

    if (prog.includes("codex")) {
      const root = codexRootFor(input.machine);
      if (root) {
        for (const item of await readRecentCodexIndex(root, 25)) {
          const rolloutPath = await findCodexRollout(root, item.id, item.updated_at);
          if (!rolloutPath) continue;
          const header = await readCodexHeaderByPath(rolloutPath);
          if (targetCwd && normalizePath(header.cwd) !== targetCwd) continue;
          const rollout = await readCodexByPath(rolloutPath);
          return { program: "codex", sessionId: item.id, cwd: rollout.cwd ?? input.cwd, title: item.thread_name, tokensUsed: rollout.tokensUsed, steps: rollout.steps };
        }
      }
    }
    return null;
  }

  async function sendMessage(
    idOrSessionId: string,
    text: string,
    options?: { machine?: ExternalAgentMachine; cwd?: string },
  ): Promise<ExternalAgentSendResult> {
    if (!text.trim()) return { ok: false, status: "empty_message" };
    const parsed = parseCompositeId(idOrSessionId);
    if (parsed.kind === "claude") {
      const meta = claudeMeta.get(parsed.rawId);
      try {
        await runWslTool("claude", ["-p", "--output-format", "json", "--resume", meta?.sessionId ?? parsed.rawId, text], options?.cwd ?? meta?.cwd);
        return { ok: true, started: true, status: "resumed" };
      } catch (err) {
        return { ok: false, status: err instanceof Error ? err.message : "claude_send_failed" };
      }
    }

    const machine = options?.machine ?? parsed.machine ?? "wsl";
    const queueArgs = [
      "queue", "--thread", parsed.rawId, "--message", text, "--resume",
      ...(options?.cwd ? ["-C", machine === "win32" ? wslToWindowsPath(options.cwd, wslDistro) : windowsToWslPath(options.cwd)] : []),
    ];
    const runCodex = async (args: readonly string[]) => {
      if (machine === "win32") {
        const exe = await resolveWindowsCodexExe();
        if (!exe) throw new Error("win_codex_not_found");
        await runExecFile(exe, args, { timeout: commandTimeoutMs, env: buildEnv() });
      } else {
        await runWslTool("codex", args, options?.cwd);
      }
    };
    try {
      await runCodex(queueArgs);
      return { ok: true, started: true, status: "queued" };
    } catch {
      try {
        await runCodex(["exec", "--json", "--skip-git-repo-check", "resume", parsed.rawId, text]);
        return { ok: true, started: true, status: "exec_resumed" };
      } catch (err) {
        return { ok: false, status: err instanceof Error ? err.message : "codex_send_failed" };
      }
    }
  }

  async function interrupt(idOrSessionId: string): Promise<ExternalAgentInterruptResult> {
    const parsed = parseCompositeId(idOrSessionId);
    if (parsed.kind !== "claude") return { ok: false, outcome: "unsupported_for_codex_standalone" };
    const meta = claudeMeta.get(parsed.rawId);
    if (meta?.bgId) {
      try {
        await runWslTool("claude", ["stop", meta.bgId]);
        return { ok: true, outcome: "stopped_background_session" };
      } catch (err) {
        return { ok: false, outcome: err instanceof Error ? err.message : "stop_failed" };
      }
    }
    if (typeof meta?.pid === "number" && platform === "linux") {
      try {
        process.kill(meta.pid, "SIGINT");
        return { ok: true, key: "SIGINT", outcome: "signaled_pid" };
      } catch (err) {
        return { ok: false, outcome: err instanceof Error ? err.message : "signal_failed" };
      }
    }
    return { ok: false, outcome: "session_not_stoppable" };
  }

  return {
    listAgents,
    listClaudeAgents,
    listCodexAgents,
    getDetail,
    readClaudeSteps,
    readCodexSteps,
    correlateTerminal,
    sendMessage,
    interrupt,
  };
}
