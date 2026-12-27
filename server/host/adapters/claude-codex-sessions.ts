// Adapter for standalone WSL Claude Code (`claude agents --json --all` + `~/.claude/projects/<slug>/<id>.jsonl` + `~/.claude/jobs/<id>/`)
// and Windows/WSL OpenAI Codex (`session_index.jsonl`, `thread-writer-locks/`, `sessions/.../rollout-*.jsonl`, `codex queue`),
// plus `correlateTerminal` to enrich Herdr PTY panes with structured JSONL transcripts and token/USD metrics.
import { execFile as execFileCb } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { open as openFile, readdir, readFile, stat as statAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { promisify } from "node:util";
import type {
  ExternalAgentAttention, ExternalAgentDetail, ExternalAgentInterruptResult,
  ExternalAgentMachine, ExternalAgentRecord, ExternalAgentSendResult, ExternalAgentStep, ExternalAgentToolCall, ExternalSubagent,
} from "../../../shared/external-agents.ts";
import { windowsToWslPath, wslToWindowsPath } from "../../harness/wsl-launch.ts";
import { cleanHarnessStepText } from "./agy-desktop.ts";
import { newestMessage, oneLine, shortModelName } from "./agy-transcript.ts";
import { appendedJsonl, jsonlRows, type JsonlParse } from "./appended-jsonl.ts";
import { imageRefs, readTranscriptImage, type TranscriptImageFile } from "./transcript-images.ts";
import { detectWindowsHomeOnWsl, wslHomesRoot, wslHomeWith } from "./wsl-homes.ts";

const execFileAsync = promisify(execFileCb);

export const CLAUDE_STANDALONE_PREFIX = "claude-standalone:";
export const CODEX_STANDALONE_PREFIX = "codex-standalone:";

const HEADER_SNIFF_BYTES = 65_536;
const TAIL_SNIFF_BYTES = 256 * 1024;
export const QUICK_READ_BYTES = 8 * 1024 * 1024;
const PID_CACHE_TTL_MS = 4_000;
const DEFAULT_STALE_SESSION_MS = 90_000;

/** `steps`: read the whole transcript for its steps; without it only the session, cost and tokens are read, from the file's end.
 * `quick`: of a long Claude transcript not read yet, only the end.
 * `ended`: the terminal's program has exited, so nothing it started still runs. */
export interface TerminalCorrelationInput { machine: ExternalAgentMachine; pid?: number; cwd?: string; program?: string; steps?: boolean; quick?: boolean; ended?: boolean; }
export interface TerminalCorrelationMatch {
  program: "claude" | "codex"; sessionId: string; cwd?: string; title?: string;
  costUsd?: number; tokensUsed?: number; model?: string; contextLeft?: number; steps: ExternalAgentStep[]; subagents?: ExternalSubagent[];
  recentOnly?: true; stepsUnread?: true;
  /** The last thing said by either side, when the session is known to be this terminal's. */
  newest?: ExternalAgentStep;
}
export interface ClaudeCodexExecResult { stdout: string; stderr: string; }

export interface ClaudeCodexSessionsDeps {
  platform?: NodeJS.Platform; wslDistro?: string; wslHomeDir?: string; winHomeDir?: string;
  wslClaudeDir?: string; wslCodexDir?: string; winCodexDir?: string;
  wslClaudeBin?: string; wslCodexBin?: string; winCodexBin?: string;
  maxCodexThreadsPerMachine?: number; activeRolloutWindowMs?: number; staleSessionMs?: number; commandTimeoutMs?: number;
  execFileImpl?: (
    file: string, args: readonly string[], options: { timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string },
  ) => Promise<ClaudeCodexExecResult>;
}

export interface ListStandaloneOptions {
  excludePids?: ReadonlySet<number>; excludeSessionIds?: ReadonlySet<string>; maxCodexThreadsPerMachine?: number;
}
export interface ClaudeStepsResult {
  steps: ExternalAgentStep[]; costUsd?: number; tokensUsed?: number; cwd?: string; mtimeMs?: number; subagentEvents?: SubagentEvent[];
  /** The last model named, and the tokens the last answer read; none after a compaction. */
  model?: string; contextUsed?: number;
  recentOnly?: true; stepsUnread?: true;
}

export interface ClaudeCodexSessionsAdapter {
  listAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  listClaudeAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  listCodexAgents(options?: ListStandaloneOptions): Promise<ExternalAgentRecord[]>;
  getDetail(idOrSessionId: string): Promise<ExternalAgentDetail | null>;
  readClaudeSteps(sessionId: string, cwd?: string): Promise<ClaudeStepsResult>;
  readCodexSteps(threadId: string, machine?: ExternalAgentMachine): Promise<{ steps: ExternalAgentStep[]; tokensUsed?: number; cwd?: string }>;
  /** A Claude subagent's own steps, or undefined when the session has no such subagent. */
  readSubagentSteps(sessionId: string, subagentId: string, cwd?: string): Promise<ExternalAgentStep[] | undefined>;
  /** The image a ref of this session's own steps, or of its subagent's, names. */
  readImage(session: Pick<ExternalAgentRecord, "program" | "machine" | "sessionId" | "cwd">, ref: string, subagentId?: string): Promise<TranscriptImageFile | undefined>;
  correlateTerminal(input: TerminalCorrelationInput): Promise<TerminalCorrelationMatch | null>;
  sendMessage(idOrSessionId: string, text: string, options?: { machine?: ExternalAgentMachine; cwd?: string }): Promise<ExternalAgentSendResult>;
  interrupt(idOrSessionId: string): Promise<ExternalAgentInterruptResult>;
}

interface RawClaudeAgentEntry {
  id?: string; pid?: number; cwd?: string; kind?: string; startedAt?: number;
  sessionId?: string; name?: string; status?: string; state?: string;
}
interface CodexIndexItem { id: string; thread_name?: string; updated_at?: string; }

function summarizeLine(text: string | undefined, fallback: string): string {
  const first = (text ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!first) return fallback;
  return first.length > 160 ? `${first.slice(0, 157)}...` : first;
}

export const claudeProjectSlug = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9-]/g, "-");

export function parseCodexCliPathFromToml(configToml: string): string | undefined {
  for (const line of configToml.split(/\r?\n/)) {
    const match = /^\s*CODEX_CLI_PATH\s*=\s*(?:'([^']+)'|"([^"]+)")/.exec(line);
    if (match) return (match[1] ?? match[2] ?? "").replace(/\\\\/g, "\\").trim() || undefined;
  }
  return undefined;
}

export function parsePsPidComm(stdout: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(rawLine);
    if (m) map.set(Number(m[1]), m[2]!.toLowerCase());
  }
  return map;
}

const normalizePath = (p?: string) => (p ? windowsToWslPath(p).replace(/\/+$/, "") || "/" : undefined);

function findNvmBin(wslHome: string, binName: string): string | undefined {
  if (!wslHome) return undefined;
  const nvmDir = join(wslHome, ".nvm", "versions", "node");
  try {
    if (existsSync(nvmDir)) {
      for (const ver of readdirSync(nvmDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse()) {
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

function claudeLocalCommand(content: string): string {
  const name = /^<command-name>(\/[^\s<]+)<\/command-name>/.exec(content)?.[1];
  const args = /<command-args>([\s\S]*)<\/command-args>$/.exec(content)?.[1];
  return name && args !== undefined ? [name, args.trim()].filter(Boolean).join(" ") : content;
}

/** `command`, else `cmd`: a shell line, or an argument list whose last part is the script. */
function commandOf(input: Record<string, unknown>): string | undefined {
  const command = input.command ?? input.cmd;
  const line = Array.isArray(command) ? command.at(-1) : command;
  return typeof line === "string" ? line.trim().replace(/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:&&|;)\s*/, "") : undefined;
}

function toolCallOf(name: string, args: unknown): ExternalAgentToolCall {
  const input = args && typeof args === "object" ? args as Record<string, unknown> : {};
  const detail = oneLine(input.description, 160) ?? oneLine(commandOf(input), 160)
    ?? oneLine(input.pattern ?? input.query ?? input.url ?? input.skill ?? input.summary, 160);
  const filePath = input.file_path ?? input.notebook_path;
  const { offset, limit } = input;
  return {
    name,
    ...(detail ? { detail } : {}),
    ...(typeof filePath === "string" && filePath ? { filePath } : {}),
    ...(typeof offset === "number" ? { startLine: offset } : {}),
    ...(typeof limit === "number" ? { endLine: (typeof offset === "number" ? offset : 1) + limit - 1 } : {}),
  };
}

/** Codex runs its tools from a script; the shell command in it says more than the script's first line. */
export function guessCodexCommand(script: string): string {
  const literal = /\bcmd\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/.exec(script)?.[1];
  return literal ? literal.slice(1, -1).replace(/\\([\s\S])/g, (_, char: string) => (char === "n" || char === "t" ? " " : char)) : script.trim().split("\n")[0]!;
}

const NOTICE = "<task-notification>";
const noticeField = (notice: string, field: string) => new RegExp(`<${field}>([\\s\\S]*?)</${field}>`).exec(notice)?.[1]?.trim();

/** A notice that background work ended keeps its summary: its ids and file paths are for the model. */
function withoutNoticeIds(text: string): string {
  return text.startsWith(NOTICE) ? `${NOTICE}<summary>${noticeField(text, "summary") ?? ""}</summary></task-notification>` : text;
}

/** One start (`title` when first launched) or end of a background subagent. */
interface SubagentEvent { id: string; at: string; title?: string; ended?: "done" | "failed" }

function subagentEventOf(entry: Record<string, unknown>): SubagentEvent | undefined {
  const at = entry.timestamp;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return undefined;
  if (entry.type === "queue-operation") {
    if (entry.operation !== "enqueue" || typeof entry.content !== "string" || !entry.content.startsWith(NOTICE)) return undefined;
    const id = noticeField(entry.content, "task-id"), status = noticeField(entry.content, "status");
    return id && status ? { id, at, ended: status === "completed" ? "done" : "failed" } : undefined;
  }
  const result = entry.type === "user" ? entry.toolUseResult as { status?: unknown; agentId?: unknown; description?: unknown; resumedAgentId?: unknown } | undefined : undefined;
  if (typeof result?.resumedAgentId === "string") return { id: result.resumedAgentId, at };
  if (result?.status !== "async_launched" || typeof result.agentId !== "string") return undefined;
  return { id: result.agentId, at, title: typeof result.description === "string" ? result.description : "" };
}

/** The subagents started since none was last running. One that never reported its end before `aliveSince`, when its Claude process started, died with the last one. */
export function latestSubagents(events: readonly SubagentEvent[] | undefined, aliveSince = 0): ExternalSubagent[] | undefined {
  const titles = new Map((events ?? []).flatMap((event) => (event.title === undefined ? [] : [[event.id, event.title] as const])));
  if (!titles.size) return undefined;
  const batch = new Map<string, ExternalSubagent>();
  const running = new Set<string>();
  const bury = () => {
    for (const id of running) batch.set(id, { ...batch.get(id)!, state: "failed" });
    running.clear();
  };
  let buried = false;
  // The end of a short one can be written before its start.
  for (const { id, at, ended } of [...events!].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (!buried && Date.parse(at) >= aliveSince) { bury(); buried = true; }
    if (!ended) {
      if (!running.size) batch.clear();
      batch.delete(id);
      batch.set(id, { id, title: titles.get(id) || "子代理", state: "running", startedAt: at });
      running.add(id);
    } else if (running.delete(id)) {
      batch.set(id, { ...batch.get(id)!, state: ended, endedAt: at });
    }
  }
  if (!buried) bury();
  return [...batch.values()];
}

/** The tokens a Claude answer read, which is what Claude Code counts against its window. */
function contextOf(usage: Record<string, unknown> | undefined): number | undefined {
  const counts = [usage?.input_tokens, usage?.cache_read_input_tokens, usage?.cache_creation_input_tokens].filter((count) => typeof count === "number");
  return counts.length ? counts.reduce((sum, count) => sum + count, 0) : undefined;
}

const percentLeft = (used: number, window: number) => Math.min(100, Math.max(0, 100 - Math.round((100 * used) / window)));

export function parseClaudeTranscriptJsonl(raw: string, previous?: JsonlParse<ClaudeStepsResult>): ClaudeStepsResult {
  const steps: ExternalAgentStep[] = [...(previous?.value.steps ?? [])];
  const metrics = { ...(previous?.value.costUsd !== undefined ? { costUsd: previous.value.costUsd } : {}), ...(previous?.value.tokensUsed !== undefined ? { tokensUsed: previous.value.tokensUsed } : {}), ...parseClaudeCostMetrics(raw) };
  const subagentEvents: SubagentEvent[] = [...(previous?.value.subagentEvents ?? [])];
  let { cwd, model, contextUsed } = previous?.value ?? {} as Partial<ClaudeStepsResult>;

  for (const { entry, offset } of jsonlRows(raw, previous)) {
    let stepIndex = offset;
    const subagentEvent = subagentEventOf(entry);
    if (subagentEvent) subagentEvents.push(subagentEvent);
    if (!cwd && typeof entry.cwd === "string" && entry.cwd) cwd = entry.cwd;
    if (entry.subtype === "compact_boundary") contextUsed = undefined;
    const answer = entry.type === "assistant" && entry.isSidechain !== true ? entry.message as { model?: unknown; stop_reason?: unknown; usage?: Record<string, unknown> } | undefined : undefined;
    if (typeof answer?.model === "string" && answer.model !== "<synthetic>") {
      model = shortModelName(answer.model);
      contextUsed = contextOf(answer.usage);
    }
    // What the person sends while Claude works is recorded only as this attachment.
    const queued = entry.type === "attachment" ? entry.attachment as { type?: unknown; commandMode?: unknown; isMeta?: unknown; prompt?: unknown } | undefined : undefined;
    const sentWhileWorking = queued?.type === "queued_command" && queued.commandMode === "prompt" && queued.isMeta !== true;
    const type = sentWhileWorking ? "user" : entry.type;
    if (type !== "user" && type !== "assistant") continue;
    if (entry.isCompactSummary === true) continue;

    const timestamp = typeof entry.timestamp === "string" ? entry.timestamp : undefined;
    const rawContent = sentWhileWorking ? queued.prompt : (entry.message as { content?: unknown } | undefined)?.content ?? entry.content;
    if (typeof rawContent === "string") {
      // Claude Code's own rows; of these, only a prompt it had scheduled opens a turn.
      const scheduled = entry.isMeta === true && entry.promptSource === "system";
      if (entry.isMeta === true && !scheduled) continue;
      const switched = entry.rowSource === "local" ? /^<local-command-stdout>Set model to `([^`]+?)(?: \(default\))?`/.exec(rawContent)?.[1] : undefined;
      if (switched) model = shortModelName(switched);
      const text = type === "user" && entry.rowSource === "local" ? claudeLocalCommand(rawContent) : type === "user" ? withoutNoticeIds(rawContent) : rawContent;
      const cleaned = cleanHarnessStepText(text, type);
      if (cleaned) steps.push({ index: stepIndex++, role: type, summary: summarizeLine(cleaned, `${type} message`), content: cleaned, timestamp, ...(scheduled ? { origin: "program" } : {}) });
      continue;
    }
    if (!Array.isArray(rawContent) || entry.isMeta === true) continue;

    const texts: string[] = [];
    const thoughts: string[] = [];
    const toolCalls: ExternalAgentToolCall[] = [];
    const images: string[] = [];
    const imagesOf = imageRefs(offset);
    for (const block of rawContent as Array<Record<string, unknown>>) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text" && typeof block.text === "string") {
        if (type === "user" && block.text.startsWith("[Image: source:")) continue;
        const cleaned = cleanHarnessStepText(type === "user" ? withoutNoticeIds(block.text) : block.text, type);
        if (cleaned) texts.push(cleaned);
      } else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
        thoughts.push(block.thinking);
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        toolCalls.push(toolCallOf(block.name, block.input));
      } else if (block.type === "tool_result") {
        const resText = typeof block.content === "string"
          ? block.content
          : Array.isArray(block.content)
            ? (block.content as Array<Record<string, unknown>>).map((i) => (typeof i?.text === "string" ? i.text : "")).filter(Boolean).join("\n")
            : "";
        const said = cleanHarnessStepText(resText, "tool");
        const cleaned = block.is_error === true ? said.replace(/^Exit code (?=\d)/, "Command exited with code ") : said;
        steps.push({ index: stepIndex++, role: "tool", summary: summarizeLine(cleaned, ""), ...(cleaned ? { content: cleaned } : {}), ...imagesOf(block), timestamp });
      } else {
        images.push(...(imagesOf(block).images ?? []));
      }
    }
    const content = texts.length ? texts.join("\n") : undefined;
    const thinking = thoughts.length ? thoughts.join("\n") : undefined;
    const toolName = toolCalls.length ? toolCalls.map((call) => call.name).join(", ") : undefined;
    if (!content && !thinking && !toolName && !images.length) continue;
    const summary = toolName && !content ? `Tool call: ${toolName}` : summarizeLine(content ?? thinking, "");
    steps.push({
      index: stepIndex++, role: type, summary, content, thinking, toolName,
      ...(toolCalls.length ? { toolCalls } : {}), ...(images.length ? { images } : {}), timestamp, ...(content && answer?.stop_reason === "tool_use" ? { interim: true } : {}),
    });
  }
  return {
    steps, ...metrics, ...(cwd ? { cwd } : {}), ...(subagentEvents.length ? { subagentEvents } : {}),
    ...(model ? { model } : {}), ...(contextUsed !== undefined ? { contextUsed } : {}),
  };
}

export function parseClaudeJobTimeline(stateRaw: string | undefined, timelineRaw: string | undefined): ClaudeStepsResult {
  const steps: ExternalAgentStep[] = [];
  let tokensUsed: number | undefined;
  let cwd: string | undefined;
  let stepIndex = 0;

  if (stateRaw) {
    try {
      const state = JSON.parse(stateRaw) as Record<string, unknown>;
      if (typeof state.cwd === "string" && state.cwd) cwd = state.cwd;
      if (typeof state.tokens === "number") tokensUsed = state.tokens;
      const intent = typeof state.intent === "string" ? cleanHarnessStepText(state.intent, "user") : "";
      if (intent) {
        const timestamp = typeof state.createdAt === "string" ? state.createdAt : undefined;
        steps.push({ index: stepIndex++, role: "user", summary: summarizeLine(intent, "Task intent"), content: intent, timestamp });
      }
    } catch { /* ignore */ }
  }
  if (timelineRaw) {
    for (const rawLine of timelineRaw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const item = JSON.parse(line) as { at?: unknown; detail?: unknown; text?: unknown };
        const detail = typeof item.detail === "string" ? cleanHarnessStepText(item.detail, "assistant") : "";
        const text = typeof item.text === "string" ? cleanHarnessStepText(item.text, "assistant") : "";
        if (!detail && !text) continue;
        const body = text && detail && !text.startsWith(detail) ? `${detail}\n\n${text}` : (text || detail);
        const timestamp = typeof item.at === "string" ? item.at : undefined;
        steps.push({ index: stepIndex++, role: "assistant", summary: summarizeLine(detail || text, "Background step"), content: body, timestamp });
      } catch { /* ignore */ }
    }
  }
  return { steps, ...(tokensUsed !== undefined ? { tokensUsed } : {}), ...(cwd ? { cwd } : {}) };
}

function codexArguments(payload: Record<string, unknown>): unknown {
  if (typeof payload.input === "string") return { command: guessCodexCommand(payload.input) };
  if (typeof payload.arguments !== "string") return payload.action;
  try { return JSON.parse(payload.arguments); } catch { return undefined; }
}

/** Codex's own count: these tokens of every window are its instructions, and are left out on both sides. */
const CODEX_BASELINE_TOKENS = 12_000;

function codexContextLeft(info: { last_token_usage?: { total_tokens?: unknown }; model_context_window?: unknown } | undefined): number | undefined {
  const used = info?.last_token_usage?.total_tokens, window = info?.model_context_window;
  return typeof used === "number" && typeof window === "number" && window > CODEX_BASELINE_TOKENS
    ? percentLeft(Math.max(0, used - CODEX_BASELINE_TOKENS), window - CODEX_BASELINE_TOKENS) : undefined;
}

export function parseCodexRolloutJsonl(raw: string, previous?: JsonlParse<CodexRollout>): CodexRollout {
  const steps: ExternalAgentStep[] = [...(previous?.value.steps ?? [])];
  let { tokensUsed, cwd, model, contextLeft } = previous?.value ?? {} as Partial<CodexRollout>;
  let stepIndex = steps.length;

  for (const { entry, offset } of jsonlRows(raw, previous)) {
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
      if (payload.info) contextLeft = codexContextLeft(payload.info);
      continue;
    }
    const named = entry.type === "turn_context" ? payload.model
      : payload.type === "thread_settings_applied" ? (payload.thread_settings as { model?: unknown } | undefined)?.model : undefined;
    if (typeof named === "string" && named) model = shortModelName(named);
    if (entry.type !== "response_item") continue;
    const pType = typeof payload.type === "string" ? payload.type : "";
    if (pType === "message") {
      if (payload.role === "system" || payload.role === "developer") continue;
      const role: ExternalAgentStep["role"] = payload.role === "user" ? "user" : "assistant";
      const blocks = Array.isArray(payload.content) ? (payload.content as Array<Record<string, unknown>>) : [];
      const text = cleanHarnessStepText(blocks.map((b) => (typeof b?.text === "string" ? b.text : "")).filter((t) => t && !/^<\/?image\b[^>]*>$/.test(t)).join("\n"), role);
      const images = imageRefs(offset)(blocks);
      if (text || images.images) steps.push({ index: stepIndex++, role, summary: summarizeLine(text, ""), ...(text ? { content: text } : {}), ...images, timestamp, ...(payload.phase === "commentary" ? { interim: true } : {}) });
    } else if (pType === "reasoning") {
      const summaries = Array.isArray(payload.summary) ? (payload.summary as Array<Record<string, unknown>>) : [];
      const thinking = summaries.map((s) => (typeof s?.text === "string" ? s.text : "")).filter(Boolean).join("\n").trim();
      if (thinking) steps.push({ index: stepIndex++, role: "assistant", summary: summarizeLine(thinking, "Reasoning"), thinking, timestamp });
    } else if (pType === "function_call" || pType === "custom_tool_call" || pType === "local_shell_call") {
      const toolName = typeof payload.name === "string" && payload.name ? payload.name : pType === "local_shell_call" ? "shell" : "tool";
      steps.push({ index: stepIndex++, role: "assistant", summary: `Tool call: ${toolName}`, toolName, toolCalls: [toolCallOf(toolName, codexArguments(payload))], timestamp });
    } else if (pType.endsWith("_call_output")) {
      steps.push({ index: stepIndex++, role: "tool", summary: "", ...imageRefs(offset)(payload.output), timestamp });
    }
  }
  return {
    steps, ...(tokensUsed !== undefined ? { tokensUsed } : {}), ...(cwd ? { cwd } : {}),
    ...(model ? { model } : {}), ...(contextLeft !== undefined ? { contextLeft } : {}),
  };
}

interface CodexRollout { steps: ExternalAgentStep[]; tokensUsed?: number; cwd?: string; model?: string; contextLeft?: number }
interface CodexTerminalCandidate { item: CodexIndexItem; probe?: Promise<{ rolloutPath: string; cwd?: string } | undefined> }

export function createClaudeCodexSessionsAdapter(deps: ClaudeCodexSessionsDeps = {}): ClaudeCodexSessionsAdapter {
  const platform = deps.platform ?? process.platform;
  const wslDistro = deps.wslDistro ?? process.env.WSL_DISTRO_NAME ?? process.env.OMB_WSL_DISTRO ?? "Ubuntu-24.04";
  const fixedWslHome = deps.wslHomeDir ?? (platform === "win32" ? undefined : homedir());
  const wslHomeDir = fixedWslHome ?? "";
  let foundWslHome: Promise<string> | undefined;
  const wslHome = (): Promise<string> => fixedWslHome !== undefined ? Promise.resolve(fixedWslHome)
    : (foundWslHome ??= wslHomeWith(wslHomesRoot(wslDistro), [".claude", ".codex"]));
  const winHomeDir = deps.winHomeDir ?? (platform === "win32" ? homedir() : detectWindowsHomeOnWsl());
  const wslClaudeDir = async (): Promise<string> => deps.wslClaudeDir ?? ((home) => home ? join(home, ".claude") : "")(await wslHome());
  const wslCodexDir = async (): Promise<string> => deps.wslCodexDir ?? ((home) => home ? join(home, ".codex") : "")(await wslHome());
  const winCodexDir = deps.winCodexDir ?? (winHomeDir ? join(winHomeDir, ".codex") : "");
  const defaultMaxCodex = deps.maxCodexThreadsPerMachine ?? 12;
  const activeRolloutWindowMs = deps.activeRolloutWindowMs ?? 15_000;
  const staleSessionMs = deps.staleSessionMs ?? DEFAULT_STALE_SESSION_MS;
  const commandTimeoutMs = deps.commandTimeoutMs ?? 5_000;

  const claudeTranscripts = appendedJsonl(parseClaudeTranscriptJsonl);
  const claudeTailCache = new Map<string, { size: number; mtimeMs: number; costUsd?: number; tokensUsed?: number; newest?: ExternalAgentStep }>();
  const codexTailCache = new Map<string, { size: number; mtimeMs: number; tokensUsed?: number; newest?: ExternalAgentStep }>();
  const codexRollouts = appendedJsonl(parseCodexRolloutJsonl);
  const codexHeaderCache = new Map<string, { size: number; mtimeMs: number; cwd?: string; isGuardian?: boolean }>();
  const rolloutPathCache = new Map<string, string>();
  const claudeMeta = new Map<string, { sessionId: string; bgId?: string; pid?: number; cwd?: string; startedAt?: number }>();

  let cachedWslPids: { at: number; map: Map<number, string> } | null = null;
  let cachedWinCodexAlive: { at: number; alive: boolean } | null = null;

  const runExecFile = deps.execFileImpl ?? (async (file, args, options) => {
    const { stdout, stderr } = await execFileAsync(file, [...args], {
      timeout: options.timeout ?? commandTimeoutMs, env: options.env, cwd: options.cwd, windowsHide: true,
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

  async function getWslLiveProcesses(): Promise<Map<number, string>> {
    const now = Date.now();
    if (cachedWslPids && now - cachedWslPids.at < PID_CACHE_TTL_MS) return cachedWslPids.map;
    try {
      const { stdout } = platform === "win32"
        ? await runExecFile("wsl.exe", ["-d", wslDistro, "-e", "sh", "-c", "ps -eo pid=,comm="], { timeout: 2_500, env: buildEnv() })
        : await runExecFile("ps", ["-eo", "pid=,comm="], { timeout: 2_500, env: buildEnv() });
      const map = parsePsPidComm(stdout);
      cachedWslPids = { at: now, map };
      return map;
    } catch {
      const empty = new Map<number, string>();
      cachedWslPids = { at: now, map: empty };
      return empty;
    }
  }

  function isWslAgentPidAlive(pid: number | undefined, wslProcs: Map<number, string>): boolean {
    if (typeof pid !== "number" || pid <= 0) return false;
    const comm = wslProcs.get(pid);
    if (comm !== undefined) return /(?:claude|codex|node)/.test(comm);
    if (platform === "linux" && wslProcs.size === 0) {
      try { process.kill(pid, 0); return true; } catch { return false; }
    }
    return false;
  }

  async function isWindowsCodexRunning(): Promise<boolean> {
    const now = Date.now();
    if (cachedWinCodexAlive && now - cachedWinCodexAlive.at < PID_CACHE_TTL_MS) return cachedWinCodexAlive.alive;
    const tasklist = platform === "win32" ? "tasklist.exe" : "/mnt/c/WINDOWS/System32/tasklist.exe";
    try {
      const { stdout } = await runExecFile(tasklist, ["/FI", "IMAGENAME eq codex.exe", "/NH"], { timeout: 2_500, env: buildEnv() });
      const alive = /codex\.exe/i.test(stdout);
      cachedWinCodexAlive = { at: now, alive };
      return alive;
    } catch {
      cachedWinCodexAlive = { at: now, alive: false };
      return false;
    }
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
    const claudeDir = await wslClaudeDir();
    if (!claudeDir || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) return undefined;
    const projects = join(claudeDir, "projects");
    const prefix8 = sessionId.length >= 8 ? sessionId.slice(0, 8) : "";

    if (cwd) {
      const slugDir = join(projects, claudeProjectSlug(windowsToWslPath(cwd)));
      const direct = join(slugDir, `${sessionId}.jsonl`);
      try { await statAsync(direct); return direct; } catch { /* check prefix in slugDir */ }
      if (prefix8) {
        try {
          const match = (await readdir(slugDir)).find((f) => f.startsWith(prefix8) && f.endsWith(".jsonl"));
          if (match) return join(slugDir, match);
        } catch { /* scan all project subdirs */ }
      }
    }
    try {
      let best: { path: string; mtimeMs: number } | undefined;
      for (const d of await readdir(projects, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        const subDir = join(projects, d.name);
        const exact = join(subDir, `${sessionId}.jsonl`);
        try { await statAsync(exact); return exact; } catch { /* try prefix */ }
        if (!prefix8) continue;
        try {
          for (const f of await readdir(subDir)) {
            if (!f.startsWith(prefix8) || !f.endsWith(".jsonl")) continue;
            const full = join(subDir, f);
            const st = await statAsync(full);
            if (!best || st.mtimeMs > best.mtimeMs) best = { path: full, mtimeMs: st.mtimeMs };
          }
        } catch { /* continue */ }
      }
      return best?.path;
    } catch { return undefined; }
  }

  async function readClaudeJobFallback(idOrSessionId: string): Promise<ClaudeStepsResult & { updatedAtMs?: number }> {
    const claudeDir = await wslClaudeDir();
    if (!claudeDir) return { steps: [] };
    const shortId = idOrSessionId.slice(0, 8);
    if (!/^[a-zA-Z0-9_-]+$/.test(shortId)) return { steps: [] };
    const jobDir = join(claudeDir, "jobs", shortId);
    let stateRaw: string | undefined;
    let timelineRaw: string | undefined;
    let mtimeMs: number | undefined;
    let updatedAtMs: number | undefined;
    try {
      const st = await statAsync(join(jobDir, "state.json"));
      mtimeMs = st.mtimeMs;
      stateRaw = await readFile(join(jobDir, "state.json"), "utf8");
      const ts = Date.parse(String((JSON.parse(stateRaw) as { updatedAt?: unknown }).updatedAt ?? ""));
      if (!Number.isNaN(ts)) updatedAtMs = ts;
    } catch { /* ignore */ }
    try {
      const st = await statAsync(join(jobDir, "timeline.jsonl"));
      if (mtimeMs === undefined || st.mtimeMs > mtimeMs) mtimeMs = st.mtimeMs;
      timelineRaw = await readFile(join(jobDir, "timeline.jsonl"), "utf8");
    } catch { /* ignore */ }
    if (!stateRaw && !timelineRaw) return { steps: [] };
    return {
      ...parseClaudeJobTimeline(stateRaw, timelineRaw),
      ...(mtimeMs !== undefined ? { mtimeMs } : {}),
      ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
    };
  }

  async function readClaudeSummaryByPath(filePath: string): Promise<{ mtimeMs?: number; costUsd?: number; tokensUsed?: number; newest?: ExternalAgentStep }> {
    let fh;
    try {
      fh = await openFile(filePath, "r");
      const stat = await fh.stat();
      const fullHit = claudeTranscripts.peek(filePath);
      if (fullHit && fullHit.size === stat.size && fullHit.mtimeMs === stat.mtimeMs) {
        return { mtimeMs: stat.mtimeMs, costUsd: fullHit.value.costUsd, tokensUsed: fullHit.value.tokensUsed, newest: newestMessage(fullHit.value.steps) };
      }
      const tailHit = claudeTailCache.get(filePath);
      if (tailHit && tailHit.size === stat.size && tailHit.mtimeMs === stat.mtimeMs) return tailHit;
      const len = Math.min(stat.size, TAIL_SNIFF_BYTES);
      if (len === 0) return { mtimeMs: stat.mtimeMs };
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, Math.max(0, stat.size - len));
      const { costUsd, tokensUsed, steps } = parseClaudeTranscriptJsonl(buf.subarray(0, bytesRead).toString("utf8"));
      const tail = { size: stat.size, mtimeMs: stat.mtimeMs, costUsd, tokensUsed, newest: newestMessage(steps) ?? tailHit?.newest };
      claudeTailCache.set(filePath, tail);
      return tail;
    } catch { return {}; } finally { await fh?.close().catch(() => {}); }
  }

  async function readClaudeByPath(filePath: string, quick = false): Promise<ClaudeStepsResult> {
    try {
      const end = quick && await claudeTranscripts.readEnd(filePath, QUICK_READ_BYTES, { steps: [] });
      return end ? { ...end, recentOnly: true } : await claudeTranscripts.read(filePath);
    } catch (error) {
      return { steps: [], ...((error as NodeJS.ErrnoException).code === "ENOENT" ? {} : { stepsUnread: true as const }) };
    }
  }

  async function readClaudeSteps(sessionId: string, cwd?: string, quick = false): Promise<ClaudeStepsResult> {
    const clean = sessionId.startsWith(CLAUDE_STANDALONE_PREFIX) ? sessionId.slice(CLAUDE_STANDALONE_PREFIX.length) : sessionId;
    const meta = claudeMeta.get(clean);
    const targetId = meta?.sessionId ?? clean;
    const filePath = await findClaudeFile(targetId, cwd ?? meta?.cwd);
    if (filePath) {
      const primary = await readClaudeByPath(filePath, quick);
      if (primary.steps.length > 0 || primary.recentOnly || primary.stepsUnread) return primary;
    }
    return await readClaudeJobFallback(meta?.bgId ?? targetId);
  }

  async function findSubagentFile(sessionId: string, subagentId: string, cwd?: string): Promise<string | undefined> {
    if (!/^[a-zA-Z0-9]+$/.test(subagentId)) return undefined;
    const parent = await findClaudeFile(sessionId, cwd);
    const file = parent && join(parent.slice(0, -".jsonl".length), "subagents", `agent-${subagentId}.jsonl`);
    return file && existsSync(file) ? file : undefined;
  }

  async function readSubagentSteps(sessionId: string, subagentId: string, cwd?: string): Promise<ExternalAgentStep[] | undefined> {
    const file = await findSubagentFile(sessionId, subagentId, cwd);
    return file ? (await readClaudeByPath(file)).steps : undefined;
  }

  async function readImage(
    { program, machine, sessionId, cwd }: Pick<ExternalAgentRecord, "program" | "machine" | "sessionId" | "cwd">, ref: string, subagentId?: string,
  ): Promise<TranscriptImageFile | undefined> {
    if (!sessionId || (subagentId !== undefined && program !== "claude")) return undefined;
    const file = subagentId !== undefined ? await findSubagentFile(sessionId, subagentId, cwd)
      : program === "claude" ? await findClaudeFile(sessionId, cwd)
        : program === "codex" ? await findCodexRollout(await codexRootFor(machine), sessionId) : undefined;
    if (!file) return undefined;
    const { steps } = program === "claude" ? await readClaudeByPath(file) : await readCodexByPath(file);
    return steps.some((step) => step.images?.includes(ref)) ? readTranscriptImage(file, ref) : undefined;
  }

  async function queryRawClaudeAgents(): Promise<RawClaudeAgentEntry[]> {
    try {
      const { stdout } = await runWslTool("claude", ["agents", "--json", "--all"]);
      const parsed = JSON.parse(stdout.trim()) as unknown;
      if (Array.isArray(parsed)) return parsed as RawClaudeAgentEntry[];
    } catch { /* fall back to session files */ }
    const claudeDir = await wslClaudeDir();
    if (!claudeDir) return [];
    const dir = join(claudeDir, "sessions");
    try {
      const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
      const entries = await Promise.all(files.map(async (f): Promise<RawClaudeAgentEntry | null> => {
        try {
          const parsed = JSON.parse(await readFile(join(dir, f), "utf8")) as RawClaudeAgentEntry;
          return { ...parsed, status: parsed.status ?? "idle" };
        } catch { return null; }
      }));
      return entries.filter((e): e is RawClaudeAgentEntry => e !== null);
    } catch { return []; }
  }

  async function listClaudeAgents(options: ListStandaloneOptions = {}): Promise<ExternalAgentRecord[]> {
    const [rawList, wslProcs] = await Promise.all([queryRawClaudeAgents(), getWslLiveProcesses()]);
    const now = Date.now();
    const filtered = rawList.filter((item) => {
      const sessionId = typeof item.sessionId === "string" && item.sessionId ? item.sessionId : item.id;
      if (!sessionId) return false;
      if (typeof item.pid === "number" && options.excludePids?.has(item.pid)) return false;
      return !options.excludeSessionIds?.has(sessionId);
    });

    return await Promise.all(filtered.map(async (item) => {
      const sessionId = (typeof item.sessionId === "string" && item.sessionId ? item.sessionId : item.id)!;
      const key = item.id ?? sessionId;
      const meta = { sessionId, bgId: item.id, pid: item.pid, cwd: item.cwd, startedAt: item.startedAt };
      claudeMeta.set(key, meta);
      claudeMeta.set(sessionId, meta);

      const transcriptPath = await findClaudeFile(sessionId, item.cwd);
      let mtimeMs: number | undefined;
      let costUsd: number | undefined;
      let tokensUsed: number | undefined;
      let resolvedCwd = item.cwd;

      if (transcriptPath) {
        const summary = await readClaudeSummaryByPath(transcriptPath);
        mtimeMs = summary.mtimeMs;
        costUsd = summary.costUsd;
        tokensUsed = summary.tokensUsed;
      } else {
        const job = await readClaudeJobFallback(item.id ?? sessionId);
        mtimeMs = job.updatedAtMs ?? job.mtimeMs;
        tokensUsed = job.tokensUsed;
        if (!resolvedCwd && job.cwd) resolvedCwd = job.cwd;
      }

      const lastActivityMs = mtimeMs ?? (typeof item.startedAt === "number" ? item.startedAt : undefined);
      const pidAlive = isWslAgentPidAlive(item.pid, wslProcs);
      const isStaleExited = !pidAlive && (lastActivityMs === undefined || now - lastActivityMs > staleSessionMs);
      const attention: ExternalAgentAttention = isStaleExited ? "finished" : mapClaudeAttention(item);

      return {
        id: `${CLAUDE_STANDALONE_PREFIX}${key}`,
        source: "claude-standalone" as const,
        machine: "wsl" as const,
        program: "claude",
        title: item.name?.trim() || (resolvedCwd ? posix.basename(windowsToWslPath(resolvedCwd)) : `Claude ${sessionId.slice(0, 8)}`),
        attention,
        statusMessage: isStaleExited ? "exited" : item.kind === "background" ? `background (${item.state ?? "idle"})` : item.status,
        cwd: resolvedCwd,
        workspace: resolvedCwd,
        pid: pidAlive ? item.pid : undefined,
        sessionId,
        costUsd,
        tokensUsed,
        updatedAt: lastActivityMs !== undefined ? new Date(lastActivityMs).toISOString() : new Date().toISOString(),
        canSend: true,
        canKeys: false,
        canInterrupt: !isStaleExited && Boolean(item.id || pidAlive),
      };
    }));
  }

  const codexCandidates = new Map<string, { size: number; mtimeMs: number; list: Promise<CodexTerminalCandidate[]> }>();
  const codexRootFor = async (machine: ExternalAgentMachine): Promise<string> => (machine === "win32" ? winCodexDir : await wslCodexDir());

  async function findCodexRollout(root: string, threadId: string, updatedAtHint?: string): Promise<string | undefined> {
    if (!root || !/^[a-zA-Z0-9_-]+$/.test(threadId)) return undefined;
    const key = `${root}::${threadId}`;
    const hit = rolloutPathCache.get(key);
    if (hit) {
      try { await statAsync(hit); return hit; } catch {
        rolloutPathCache.delete(key);
        codexHeaderCache.delete(hit);
      }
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
          for (const d of (await readdir(join(sessionsDir, y, m))).sort().reverse().slice(0, 31)) {
            const dayDir = join(sessionsDir, y, m, d);
            const found = (await readdir(dayDir)).find((f) => f.endsWith(suffix));
            if (found) { const full = join(dayDir, found); rolloutPathCache.set(key, full); return full; }
          }
        }
      }
    } catch { return undefined; }
    return undefined;
  }

  async function readCodexHeaderByPath(filePath: string): Promise<{ cwd?: string; mtimeMs?: number; tokensUsed?: number; isGuardian?: boolean }> {
    let fh;
    try {
      const stat = await statAsync(filePath);
      const hdrHit = codexHeaderCache.get(filePath);
      if (hdrHit?.cwd && hdrHit.size === stat.size && hdrHit.mtimeMs === stat.mtimeMs) {
        return { cwd: hdrHit.cwd, mtimeMs: stat.mtimeMs, tokensUsed: codexRollouts.peek(filePath)?.value.tokensUsed, isGuardian: hdrHit.isGuardian };
      }
      const len = Math.min(stat.size, HEADER_SNIFF_BYTES);
      let cwd: string | undefined;
      let isGuardian = false;
      if (len > 0) {
        fh = await openFile(filePath, "r");
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await fh.read(buf, 0, len, 0);
        const firstLine = buf.subarray(0, bytesRead).toString("utf8").split(/\r?\n/)[0]?.trim();
        if (firstLine) {
          try {
            const parsed = JSON.parse(firstLine) as { type?: string; payload?: { cwd?: unknown; source?: { subagent?: { other?: unknown } } } };
            if (parsed.type === "session_meta") {
              if (typeof parsed.payload?.cwd === "string" && parsed.payload.cwd) cwd = parsed.payload.cwd;
              if (parsed.payload?.source?.subagent?.other === "guardian") isGuardian = true;
            }
          } catch {
            if (firstLine.includes('"session_meta"')) {
              const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(firstLine);
              if (m) { try { cwd = JSON.parse(`"${m[1]}"`) as string; } catch { /* ignore */ } }
              if (/"subagent"\s*:\s*\{\s*"other"\s*:\s*"guardian"/.test(firstLine)) isGuardian = true;
            }
          }
        }
      }
      codexHeaderCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, cwd, isGuardian });
      return { cwd, mtimeMs: stat.mtimeMs, isGuardian };
    } catch { return {}; } finally { await fh?.close().catch(() => {}); }
  }

  async function readCodexByPath(filePath: string): Promise<CodexRollout & { mtimeMs?: number }> {
    try { return await codexRollouts.read(filePath); } catch { return { steps: [] }; }
  }

  // shortcut: a tool output longer than the tail after the last token_count leaves the count out until the next one.
  async function readCodexSummaryByPath(filePath: string): Promise<{ tokensUsed?: number; newest?: ExternalAgentStep }> {
    let fh;
    try {
      fh = await openFile(filePath, "r");
      const { size, mtimeMs } = await fh.stat();
      const hit = codexTailCache.get(filePath);
      if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit;
      const len = Math.min(size, TAIL_SNIFF_BYTES);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, size - len);
      const { tokensUsed, steps } = parseCodexRolloutJsonl(buf.subarray(0, bytesRead).toString("utf8"));
      const tail = { size, mtimeMs, tokensUsed, newest: newestMessage(steps) ?? hit?.newest };
      codexTailCache.set(filePath, tail);
      return tail;
    } catch { return {}; } finally { await fh?.close().catch(() => {}); }
  }

  async function readActiveWriterLocks(root: string): Promise<Set<string>> {
    const active = new Set<string>();
    const dir = join(root, "thread-writer-locks");
    try {
      const names = await readdir(dir);
      const cutoff = Date.now() - staleSessionMs;
      await Promise.all(names.map(async (name) => {
        try {
          if ((await statAsync(join(dir, name))).mtimeMs >= cutoff) active.add(name.replace(/\.lock$/i, ""));
        } catch { /* ignore */ }
      }));
    } catch { /* ignore */ }
    return active;
  }

  async function readRecentCodexIndex(root: string, limit: number): Promise<CodexIndexItem[]> {
    try {
      const raw = await readFile(join(root, "session_index.jsonl"), "utf8");
      const byId = new Map<string, CodexIndexItem>();
      for (const line of raw.trim().split(/\r?\n/).slice(-Math.max(limit * 30, 400))) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as CodexIndexItem;
          if (String(parsed.thread_name ?? "").trim().toLowerCase() === "guardian review") continue;
          if (typeof parsed.id === "string" && parsed.id) byId.set(parsed.id, parsed);
        } catch { /* ignore */ }
      }
      return [...byId.values()].sort((a, b) => Date.parse(b.updated_at ?? "") - Date.parse(a.updated_at ?? "")).slice(0, limit);
    } catch { return []; }
  }

  async function readCodexSteps(threadId: string, machine?: ExternalAgentMachine) {
    for (const m of (machine ? [machine] : ["wsl", "win32"]) as ExternalAgentMachine[]) {
      const file = await findCodexRollout(await codexRootFor(m), threadId);
      if (file) {
        const { steps, tokensUsed, cwd } = await readCodexByPath(file);
        return { steps, tokensUsed, cwd };
      }
    }
    return { steps: [] };
  }

  async function listCodexAgents(options: ListStandaloneOptions = {}): Promise<ExternalAgentRecord[]> {
    const limit = options.maxCodexThreadsPerMachine ?? defaultMaxCodex;
    const [wslProcs, winCodexAlive] = await Promise.all([getWslLiveProcesses(), isWindowsCodexRunning()]);
    const wslCodexAlive = [...wslProcs.values()].some((comm) => /(?:codex|node)/.test(comm)) || wslProcs.size === 0;
    const now = Date.now();

    const batches = await Promise.all((["wsl", "win32"] as const).map(async (machine) => {
      const root = await codexRootFor(machine);
      if (!root) return [];
      const [locks, recent] = await Promise.all([readActiveWriterLocks(root), readRecentCodexIndex(root, limit)]);
      const procAlive = machine === "wsl" ? wslCodexAlive : winCodexAlive;
      const visible = recent.filter((item) => !options.excludeSessionIds?.has(item.id));

      const resolved = await Promise.all(visible.map(async (item): Promise<ExternalAgentRecord | null> => {
        const rolloutPath = await findCodexRollout(root, item.id, item.updated_at);
        const header = rolloutPath ? await readCodexHeaderByPath(rolloutPath) : undefined;
        if (header?.isGuardian) return null;
        const parsedTs = item.updated_at ? Date.parse(item.updated_at) : Number.NaN;
        const mtimeMs = header?.mtimeMs ?? (!Number.isNaN(parsedTs) ? parsedTs : undefined);
        const recentWrite = mtimeMs !== undefined && now - mtimeMs <= activeRolloutWindowMs;
        const fresh = mtimeMs !== undefined && now - mtimeMs <= staleSessionMs;
        const attention: ExternalAgentAttention = (locks.has(item.id) && (procAlive || fresh)) || recentWrite
          ? "working" : fresh ? "idle" : "finished";

        return {
          id: `${CODEX_STANDALONE_PREFIX}${machine}:${item.id}`,
          source: "codex-standalone",
          machine,
          program: "codex",
          title: item.thread_name?.trim() || `Codex ${item.id.slice(0, 8)}`,
          attention,
          cwd: header?.cwd,
          workspace: header?.cwd,
          sessionId: item.id,
          tokensUsed: header?.tokensUsed,
          updatedAt: item.updated_at || (mtimeMs !== undefined ? new Date(mtimeMs).toISOString() : new Date().toISOString()),
          canSend: true,
          canKeys: false,
          canInterrupt: false,
        };
      }));
      return resolved.filter((r): r is ExternalAgentRecord => r !== null);
    }));
    return batches.flat();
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
      const isStale = t.mtimeMs === undefined || Date.now() - t.mtimeMs > staleSessionMs;
      const base: ExternalAgentRecord = agent ?? {
        id: `${CLAUDE_STANDALONE_PREFIX}${sessionId}`, source: "claude-standalone", machine: "wsl", program: "claude",
        title: `Claude ${sessionId.slice(0, 8)}`, attention: isStale ? "finished" : "idle", sessionId,
        cwd: t.cwd, workspace: t.cwd, updatedAt: t.mtimeMs ? new Date(t.mtimeMs).toISOString() : new Date().toISOString(),
        canSend: true, canKeys: false, canInterrupt: false,
      };
      return {
        agent: {
          ...base,
          ...(t.cwd && !base.cwd ? { cwd: t.cwd, workspace: t.cwd } : {}),
          ...(t.costUsd !== undefined ? { costUsd: t.costUsd } : {}),
          ...(t.tokensUsed !== undefined ? { tokensUsed: t.tokensUsed } : {}),
        },
        steps: t.steps,
        ...subagentsOf(t, base.attention === "finished" ? Date.now() : claudeMeta.get(sessionId)?.startedAt),
      };
    }
    const machine = parsed.machine ?? agent?.machine ?? "wsl";
    const threadId = agent?.sessionId ?? parsed.rawId;
    const t = await readCodexSteps(threadId, parsed.machine ?? agent?.machine);
    if (!agent && t.steps.length === 0) return null;
    const base: ExternalAgentRecord = agent ?? {
      id: `${CODEX_STANDALONE_PREFIX}${machine}:${threadId}`, source: "codex-standalone", machine, program: "codex",
      title: `Codex ${threadId.slice(0, 8)}`, attention: "finished", cwd: t.cwd, workspace: t.cwd, sessionId: threadId,
      updatedAt: new Date().toISOString(), canSend: true, canKeys: false, canInterrupt: false,
    };
    return { agent: { ...base, ...(t.tokensUsed !== undefined ? { tokensUsed: t.tokensUsed } : {}) }, steps: t.steps };
  }

  function subagentsOf({ subagentEvents }: ClaudeStepsResult, aliveSince?: number): { subagents?: ExternalSubagent[] } {
    const subagents = latestSubagents(subagentEvents, aliveSince);
    return subagents ? { subagents } : {};
  }

  const claudeUnderShell = new Map<number, { at: number; pid?: number }>();

  /** The session of the Claude a terminal runs: its own process, or the one its shell (`sh -c "… claude"`) started. */
  async function claudeSessionOf(claudeDir: string, terminalPid: number): Promise<RawClaudeAgentEntry | undefined> {
    const read = async (pid: number) => {
      try { return JSON.parse(await readFile(join(claudeDir, "sessions", `${pid}.json`), "utf8")) as RawClaudeAgentEntry; } catch { return undefined; }
    };
    const own = await read(terminalPid);
    if (own) return own;
    let child = claudeUnderShell.get(terminalPid);
    if (child?.pid !== undefined) {
      const session = await read(child.pid);
      if (session) return session;
    } else if (child && Date.now() - child.at <= PID_CACHE_TTL_MS) return;

    child = { at: Date.now() };
    claudeUnderShell.set(terminalPid, child);
    const ps = ["ps", "-o", "pid=", "--ppid", String(terminalPid)];
    const [file, ...args] = platform === "win32" ? ["wsl.exe", "-d", wslDistro, "-e", ...ps] : ps;
    const { stdout } = await runExecFile(file!, args, { timeout: 2_500, env: buildEnv() }).catch(() => ({ stdout: "" }));
    for (const pid of stdout.split(/\s+/).filter(Boolean).map(Number)) {
      const session = await read(pid);
      if (session) {
        child.pid = pid;
        return session;
      }
    }
  }

  /** Claude Code counts the context against `autoCompactWindow`; no session file names the window it uses without one. */
  async function claudeContextLeft({ contextUsed }: ClaudeStepsResult): Promise<{ contextLeft?: number }> {
    if (contextUsed === undefined) return {};
    try {
      const { autoCompactWindow, autoCompactEnabled } = JSON.parse(await readFile(join(await wslClaudeDir(), "settings.json"), "utf8")) as Record<string, unknown>;
      return typeof autoCompactWindow === "number" && autoCompactWindow > 0 && autoCompactEnabled !== false ? { contextLeft: percentLeft(contextUsed, autoCompactWindow) } : {};
    } catch { return {}; }
  }

  async function correlateTerminal(input: TerminalCorrelationInput): Promise<TerminalCorrelationMatch | null> {
    const prog = (input.program ?? "").toLowerCase();
    const targetCwd = normalizePath(input.cwd);

    const claudeDir = input.machine === "wsl" && (!prog || prog.includes("claude")) ? await wslClaudeDir() : "";
    if (claudeDir) {
      if (typeof input.pid === "number") {
        try {
          const meta = await claudeSessionOf(claudeDir, input.pid);
          if (meta?.sessionId) {
            if (input.steps) {
              const t = await readClaudeSteps(meta.sessionId, meta.cwd ?? input.cwd, input.quick);
              return { program: "claude", sessionId: meta.sessionId, cwd: meta.cwd ?? t.cwd ?? input.cwd, title: meta.name, ...t, newest: newestMessage(t.steps), ...await claudeContextLeft(t), ...subagentsOf(t, input.ended ? Date.now() : meta.startedAt) };
            }
            const file = await findClaudeFile(meta.sessionId, meta.cwd ?? input.cwd);
            const { costUsd, tokensUsed, newest } = file ? await readClaudeSummaryByPath(file) : {};
            return { program: "claude", sessionId: meta.sessionId, cwd: meta.cwd ?? input.cwd, title: meta.name, costUsd, tokensUsed, newest, steps: [] };
          }
        } catch { /* fall through */ }
      }
      if (input.cwd && prog.includes("claude")) {
        const slugDir = join(claudeDir, "projects", claudeProjectSlug(windowsToWslPath(input.cwd)));
        try {
          const names = (await readdir(slugDir)).filter((n) => n.endsWith(".jsonl"));
          const stats = await Promise.all(names.map(async (n) => ({ n, full: join(slugDir, n), mtime: (await statAsync(join(slugDir, n))).mtimeMs })));
          const latest = stats.sort((a, b) => b.mtime - a.mtime)[0];
          if (latest) {
            const { model: _model, newest: _newest, ...t }: ClaudeStepsResult & { newest?: ExternalAgentStep } = input.steps ? await readClaudeByPath(latest.full, input.quick) : { ...(await readClaudeSummaryByPath(latest.full)), steps: [] };
            return { program: "claude", sessionId: latest.n.replace(/\.jsonl$/, ""), cwd: input.cwd, ...t, ...subagentsOf(t, input.ended ? Date.now() : undefined) };
          }
        } catch { /* ignore */ }
      }
    }

    if (prog.includes("codex")) {
      const root = await codexRootFor(input.machine);
      if (!root) return null;
      for (const candidate of await codexTerminalCandidates(root)) {
        candidate.probe ??= probeCodexSession(root, candidate.item).finally(() => { candidate.probe = undefined; });
        const match = await candidate.probe;
        if (!match || (targetCwd && normalizePath(match.cwd) !== targetCwd)) continue;
        const terminal = { program: "codex" as const, sessionId: candidate.item.id, title: candidate.item.thread_name };
        if (!input.steps) {
          const { tokensUsed, newest } = await readCodexSummaryByPath(match.rolloutPath);
          return { ...terminal, tokensUsed, newest, cwd: match.cwd, steps: [] };
        }
        const rollout = await readCodexByPath(match.rolloutPath);
        return { ...terminal, ...rollout, newest: newestMessage(rollout.steps), cwd: rollout.cwd ?? input.cwd };
      }
    }
    return null;
  }

  async function probeCodexSession(root: string, item: CodexIndexItem) {
    const rolloutPath = await findCodexRollout(root, item.id, item.updated_at);
    if (!rolloutPath) return;
    const { cwd } = await readCodexHeaderByPath(rolloutPath);
    if (cwd) return { rolloutPath, cwd };
  }

  async function codexTerminalCandidates(root: string): Promise<CodexTerminalCandidate[]> {
    let index: { size: number; mtimeMs: number };
    try { index = await statAsync(join(root, "session_index.jsonl")); } catch { return []; }
    const hit = codexCandidates.get(root);
    if (hit && hit.size === index.size && hit.mtimeMs === index.mtimeMs) return hit.list;
    const list = readRecentCodexIndex(root, 25).then((items) => items.map((item) => ({ item })));
    codexCandidates.set(root, { size: index.size, mtimeMs: index.mtimeMs, list });
    return list;
  }

  async function sendMessage(
    idOrSessionId: string, text: string, options?: { machine?: ExternalAgentMachine; cwd?: string },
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
    listAgents, listClaudeAgents, listCodexAgents, getDetail,
    readClaudeSteps, readCodexSteps, readSubagentSteps, readImage, correlateTerminal, sendMessage, interrupt,
  };
}
