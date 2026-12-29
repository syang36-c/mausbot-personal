/** Transcript parsing, tool-call metadata extraction, and tail/annotation state signals for Desktop Antigravity. */
import type { ExternalAgentStep, ExternalAgentToolCall } from "../../../shared/external-agents.ts";
import { jsonlRows, type JsonlParse } from "./appended-jsonl.ts";
import { STOPPED } from "./program-rows.ts";
import { agyAnswers } from "./question-answers.ts";
import { imageRefs } from "./transcript-images.ts";

interface RawTranscriptLine {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  thinking?: string;
  input_tokens?: number;
  output_tokens?: number;
  model?: string;
  tool_calls?: Array<{ name?: string; args?: Record<string, unknown> }>;
  media?: Array<{ mime_type?: string; uri?: string }>;
  truncated_fields?: string[];
}

export interface AgyToolCallSummaryInfo {
  detail?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
}

export interface AgyTranscriptTailSignals {
  hasModelResponse: boolean;
  blocked?: { kind: string; message: string };
  mtimeMs: number;
  stepCount: number;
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

/** The last thing said by either side, tool output and a program's own prompts left out. */
export const newestMessage = (steps: readonly ExternalAgentStep[]): ExternalAgentStep | undefined =>
  steps.findLast((step) => Boolean(step.content) && (step.role === "assistant" || (step.role === "user" && step.origin !== "program")));

/** Strips inline Markdown links/images (`[label](url)` -> `label`), headings/emphasis, and caps conversation titles. */
export function formatAgyConversationTitle(raw: string | undefined, maxLen = 96): string {
  const cleaned = cleanHarnessStepText(raw, "user");
  if (!cleaned) return "";
  let line = cleaned.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? "";
  if (!line) return "";
  for (let pass = 0; pass < 2; pass++) {
    line = line.replace(/!?\[([^\][\r\n]+)\]\((?:[^()\r\n]|\([^()\r\n]*\))+\)/g, "$1");
  }
  line = line
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return "";
  return line.length > maxLen ? `${line.slice(0, maxLen - 1).trimEnd()}…` : line;
}

export function decodeFileUriToPath(uri: string | undefined): string | undefined {
  if (!uri || !uri.startsWith("file://")) return undefined;
  try {
    const parsed = new URL(uri);
    let pathname = decodeURIComponent(parsed.pathname);
    if (parsed.host && (parsed.host === "wsl.localhost" || parsed.host === "wsl$")) {
      return `\\\\${parsed.host}${pathname.replace(/\//g, "\\")}`;
    }
    if (/^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1).replace(/\//g, "\\");
    }
    return pathname || undefined;
  } catch {
    return undefined;
  }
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

export function oneLine(value: unknown, maxLen = 90): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A model a session file names by its id; `at` in ms. */
export interface ModelSeen { model: string; name: string; effort?: string; at?: number }
export const modelSeen = (model: string, effort: unknown, timestamp: unknown): ModelSeen => {
  const at = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  return { model, name: shortModelName(model), ...(typeof effort === "string" ? { effort } : {}), ...(at ? { at } : {}) };
};

const AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** agy 1.6 ends a model's id with its thinking level, where it has levels: `gemini-helium-low`. */
export function agyModel(id: string): { model: string; effort?: string } {
  const at = id.lastIndexOf("-"), effort = id.slice(at + 1);
  return AGY_EFFORTS.includes(effort) ? { model: id.slice(0, at), effort } : { model: id };
}

/** A model id as its program words it: `claude-opus-5-6` is "Opus 5.6". One of another shape stays as it is. */
export function shortModelName(id: string): string {
  const claude = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(id);
  if (claude) return `${capital(claude[1]!)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  const gpt = /^gpt-([\d.]+)((?:-[a-z]+)*)$/.exec(id);
  if (gpt) return ["GPT-" + gpt[1], ...gpt[2]!.split("-").filter(Boolean).map(capital)].join(" ");
  const gemini = /^gemini-(?:\d+-)?([a-z]+)(?:-tiered)?(?:-(?:low|medium|high|xhigh))?$/.exec(id);
  return gemini ? `Gemini ${capital(gemini[1]!)}` : id;
}

function normalizeRawFilePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("file://")) return decodeFileUriToPath(trimmed) ?? trimmed;
  return trimmed;
}

function pathLabel(value: unknown): string | undefined {
  const normalized = normalizeRawFilePath(value);
  if (!normalized) return undefined;
  const trimmed = normalized.replace(/[\\/]+$/, "");
  if (!trimmed) return undefined;
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  const base = parts.at(-1);
  if (!base) return undefined;
  if (/^(?:index|route|page|layout)\.[a-z0-9]+$/i.test(base) && parts.length >= 2) {
    return `${parts.at(-2)}/${base}`;
  }
  return base;
}

export function summarizeAgyToolCallInfo(name: string, rawArgs?: Record<string, unknown>): AgyToolCallSummaryInfo {
  if (!rawArgs) return {};
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) args[k] = unwrapAgyArgValue(v);
  const lower = name.toLowerCase();

  if (lower === "read_file" || lower === "view_file" || lower === "view_file_outline") {
    const rawTarget = args.Path ?? args.AbsolutePath ?? args.FilePath ?? args.TargetFile;
    const filePath = normalizeRawFilePath(rawTarget);
    const file = pathLabel(rawTarget);
    if (!file) return {};
    const s = asFiniteNumber(args.StartLine ?? args.startLine);
    const e = asFiniteNumber(args.EndLine ?? args.endLine);
    const detail = s !== undefined && e !== undefined
      ? `${file} (L${s}-${e})`
      : s !== undefined
        ? `${file} (L${s}+)`
        : e !== undefined
          ? `${file} (L1-${e})`
          : file;
    return {
      detail,
      ...(filePath ? { filePath } : {}),
      ...(s !== undefined ? { startLine: s } : {}),
      ...(e !== undefined ? { endLine: e } : {}),
    };
  }
  if (lower === "write_file" || lower === "edit_file" || lower === "multi_edit" || lower === "replace_file_content" || lower === "multi_replace_file_content") {
    const rawTarget = args.Path ?? args.TargetFile ?? args.FilePath ?? args.AbsolutePath;
    const filePath = normalizeRawFilePath(rawTarget);
    const detail = pathLabel(rawTarget);
    return { ...(detail ? { detail } : {}), ...(filePath ? { filePath } : {}) };
  }
  if (lower === "ask_question") {
    const questions = (Array.isArray(args.questions) ? args.questions : []).map((each) => (each as { question?: unknown } | null)?.question).filter((each) => typeof each === "string");
    return questions.length ? { detail: questions.join(" / ") } : {};
  }
  if (lower === "run_command") {
    const summary = oneLine(args.toolSummary ?? args.Description, 60);
    const cmd = oneLine(args.CommandLine ?? args.command, 90);
    return { detail: summary && cmd ? `${summary}: ${cmd}` : cmd ?? summary };
  }
  if (lower === "search_web" || lower === "search_marketplace") {
    const listQ = Array.isArray(args.queries) ? args.queries.filter((q): q is string => typeof q === "string").join(", ") : undefined;
    const q = oneLine(args.query ?? args.Query ?? listQ, 90);
    const dom = oneLine(args.domain, 40);
    return { detail: q && dom ? `${q} (${dom})` : q };
  }
  if (lower === "grep_search" || lower === "find_by_name" || lower === "code_search") {
    const q = oneLine(args.Query ?? args.Pattern ?? args.query ?? args.pattern, 70);
    const sp = pathLabel(args.SearchPath ?? args.SearchDirectory ?? args.Directory ?? args.Path);
    return { detail: q && sp ? `${q} in ${sp}` : q ?? sp };
  }
  if (lower === "invoke_subagent") {
    return { detail: oneLine(args.Role ?? args.TypeName ?? args.SubagentName ?? args.Name ?? args.Prompt, 80) };
  }
  if (lower === "swarm") {
    const action = oneLine(args.action, 24);
    const target = oneLine(args.name ?? args.title, 40);
    return { detail: action ? (target ? `${action} ${target}` : action) : target };
  }
  if (lower === "post_message") return { detail: oneLine(args.text, 72) };
  if (lower === "read_board") {
    const since = asFiniteNumber(args.since);
    if (since !== undefined) return { detail: `since #${since}` };
    return { detail: args.status === true || args.status === "true" ? "status" : "latest" };
  }
  if (lower === "swarm_wait") {
    const since = asFiniteNumber(args.since);
    return { detail: since !== undefined ? `since #${since}` : "idle" };
  }
  const fallbackFile = normalizeRawFilePath(args.Path ?? args.path ?? args.TargetFile);
  const fallbackDetail = pathLabel(fallbackFile)
    ?? oneLine(args.query ?? args.Query ?? args.url ?? args.Url ?? args.Action ?? args.action ?? args.name ?? args.Name ?? args.TaskId, 80);
  return {
    ...(fallbackDetail ? { detail: fallbackDetail } : {}),
    ...(fallbackFile ? { filePath: fallbackFile } : {}),
  };
}

export function summarizeAgyToolCallDetail(name: string, rawArgs?: Record<string, unknown>): string | undefined {
  return summarizeAgyToolCallInfo(name, rawArgs).detail;
}

function summarizeStepText(text: string | undefined, fallback: string): string {
  const firstLine = (text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  if (!firstLine) return fallback;
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}...` : firstLine;
}

export interface AgyTranscript { steps: ExternalAgentStep[]; tokensUsed?: number; model?: string; effort?: string; used?: ModelSeen; stepsUnread?: true; truncatedSteps?: number[] }

function transcriptEntryRole(entry: RawTranscriptLine, hasToolName: boolean): ExternalAgentStep["role"] {
  const src = typeof entry.source === "string" ? entry.source : "";
  const typ = typeof entry.type === "string" ? entry.type : "";
  if (src === "USER" || src.startsWith("USER_") || typ === "USER_INPUT") return "user";
  if (src.startsWith("SYSTEM") || typ === "SYSTEM_MESSAGE" || typ === "EPHEMERAL_MESSAGE") return "system";
  if (src.startsWith("TOOL") || typ === "TOOL_RESPONSE" || typ === "TOOL_RESULT" || (typ === "GENERIC" && !entry.thinking && !hasToolName)) return "tool";
  return "assistant";
}

/** What a session file that could not be read gives: nothing was said yet when there is none. */
export const unreadSteps = (error: unknown): { steps: ExternalAgentStep[]; stepsUnread?: true } =>
  ({ steps: [], ...((error as NodeJS.ErrnoException).code === "ENOENT" ? {} : { stepsUnread: true as const }) });

export function parseAgyTranscriptJsonl(raw: string, previous?: JsonlParse<AgyTranscript>): AgyTranscript {
  const steps: ExternalAgentStep[] = [...(previous?.value.steps ?? [])];
  const truncatedSteps = new Set<number>(previous?.value.truncatedSteps);
  let totalTokens = previous?.value.tokensUsed ?? 0;
  let hasTokens = previous?.value.tokensUsed !== undefined;
  let used = previous?.value.used;

  for (const row of jsonlRows(raw, previous)) {
    const entry = row.entry as RawTranscriptLine;

    if (typeof entry.input_tokens === "number" || typeof entry.output_tokens === "number") {
      totalTokens += (entry.input_tokens ?? 0) + (entry.output_tokens ?? 0);
      hasTokens = true;
    }

    if (typeof entry.model === "string" && entry.model) {
      const { model, effort } = agyModel(entry.model);
      used = modelSeen(model, effort, entry.created_at);
    }

    const stepIndex = typeof entry.step_index === "number" ? entry.step_index : row.line;
    const toolCalls: ExternalAgentToolCall[] = [];
    for (const call of entry.tool_calls ?? []) {
      if (typeof call.name !== "string" || !call.name) continue;
      const info = summarizeAgyToolCallInfo(call.name, call.args);
      toolCalls.push({
        name: call.name,
        ...(info.detail ? { detail: info.detail } : {}),
        ...(info.filePath ? { filePath: info.filePath } : {}),
        ...(info.startLine !== undefined ? { startLine: info.startLine } : {}),
        ...(info.endLine !== undefined ? { endLine: info.endLine } : {}),
      });
    }
    const toolNames = toolCalls.map((call) => call.name);
    const toolName = toolNames.length ? toolNames.join(", ") : undefined;

    const src = typeof entry.source === "string" ? entry.source : "";
    let role = transcriptEntryRole(entry, Boolean(toolName));

    const asked = role === "tool" ? steps.at(-1)?.toolCalls?.find((call) => call.name === "ask_question") : undefined;
    const answered = asked && typeof entry.content === "string" ? agyAnswers(entry.content, asked.detail) : undefined;
    if (answered) role = "user";
    if (!answered && (role === "user" || role === "assistant") && Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes("content")) {
      truncatedSteps.add(stepIndex);
    }
    const cleanedContent = answered ?? cleanHarnessStepText(entry.content, role);
    const content = cleanedContent.length > 0 ? cleanedContent : undefined;
    const thinking = typeof entry.thinking === "string" && entry.thinking.trim().length > 0 ? entry.thinking : undefined;
    const media = imageRefs(row.offset)(entry.media);
    // Antigravity cancels its last step when the person stops it; after a single cancelled call it goes on.
    const stopped = entry.status === "CANCELED";
    const last = steps.at(-1);
    if (last?.stopped && src === "MODEL" && stepIndex === last.index + 1) {
      const { stopped: _, ...kept } = last;
      steps.splice(-1, 1, ...(kept.role === "system" ? [] : [kept]));
    }
    // It joins what waits into one message, so a second one with nothing in between cut the first one's turn short.
    if (role === "user" && last?.role === "user" && content && !content.startsWith("<hc")) steps.splice(-1, 1, { ...last, stopped: true });
    if (!media.images) {
      if (stopped && !content && !thinking && !toolName) steps.push({ index: stepIndex, ...STOPPED, timestamp: entry.created_at });
      if (!content && !thinking && !toolName) continue;
      if (role === "system" && !content) continue;
      if (role === "tool" && content === "OK" && !toolName) continue;
    }

    const fallbackSummary = toolName ? `Tool: ${toolName}` : `${role} step #${stepIndex}`;
    const summary = toolName && !content
      ? `Tool call: ${toolName}`
      : summarizeStepText(content ?? thinking, media.images ? "" : fallbackSummary);

    steps.push({
      index: stepIndex,
      role,
      summary,
      content,
      thinking,
      toolName,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...media,
      ...(stopped ? { stopped } : {}),
      timestamp: typeof entry.created_at === "string" ? entry.created_at : undefined,
    });
  }

  return {
    steps,
    ...(hasTokens ? { tokensUsed: totalTokens } : {}),
    ...(used ? { used, model: used.name } : {}),
    ...(used?.effort ? { effort: used.effort } : {}),
    ...(truncatedSteps.size ? { truncatedSteps: [...truncatedSteps] } : {}),
  };
}

/** Extracts untruncated `user` and `assistant` message bodies from `transcript_full.jsonl`, skipping bulky tool output. */
export function parseAgyFullContentJsonl(raw: string, previous?: JsonlParse<{ contents: ReadonlyMap<number, string> }>): { contents: ReadonlyMap<number, string> } {
  const contents = new Map<number, string>(previous?.value.contents);
  for (const row of jsonlRows(raw, previous)) {
    const entry = row.entry as RawTranscriptLine;
    const hasToolName = Boolean(entry.tool_calls?.some((call) => typeof call.name === "string" && call.name));
    const role = transcriptEntryRole(entry, hasToolName);
    if ((role !== "user" && role !== "assistant") || typeof entry.content !== "string") continue;
    const cleaned = cleanHarnessStepText(entry.content, role);
    if (!cleaned) continue;
    const stepIndex = typeof entry.step_index === "number" ? entry.step_index : row.line;
    contents.set(stepIndex, cleaned);
  }
  return { contents };
}

/** Replaces truncated `user`/`assistant` steps from compact `transcript.jsonl` with full bodies from `transcript_full.jsonl`. */
export function applyFullTranscriptContent(transcript: AgyTranscript, fullByIndex: ReadonlyMap<number, string>): AgyTranscript {
  if (!transcript.truncatedSteps?.length || fullByIndex.size === 0) return transcript;
  const targets = new Set(transcript.truncatedSteps);
  let changed = false;
  const steps = transcript.steps.map((step) => {
    if (!targets.has(step.index) || (step.role !== "user" && step.role !== "assistant")) return step;
    const full = fullByIndex.get(step.index);
    if (!full || full === step.content) return step;
    changed = true;
    return { ...step, content: full, summary: summarizeStepText(full, step.summary) };
  });
  if (!changed) return transcript;
  const remaining = transcript.truncatedSteps.filter((idx) => !fullByIndex.has(idx));
  const { truncatedSteps: _, ...rest } = transcript;
  return { ...rest, steps, ...(remaining.length ? { truncatedSteps: remaining } : {}) };
}

/** Antigravity 1.6 records nothing of a turn stopped before its first step; only its screen says so, under the message. */
export function stoppedOnScreen(steps: ExternalAgentStep[], screen: string): ExternalAgentStep[] {
  const last = steps.at(-1);
  const turn = screen.split("\n").findLast((line) => /^> \S|^\s*⎿\s+Interrupted ·/.test(line));
  return last?.role === "user" && turn && !turn.startsWith(">") ? [...steps.slice(0, -1), { ...last, stopped: true }] : steps;
}

export function parseAgyPbtxtLastViewMs(rawPbtxt: string): number | undefined {
  const m = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/.exec(rawPbtxt);
  if (!m) return undefined;
  const sec = Number(m[1]);
  const nanos = Number(m[2] ?? "0");
  if (!Number.isFinite(sec) || sec <= 0) return undefined;
  return sec * 1000 + Math.floor((Number.isFinite(nanos) ? nanos : 0) / 1_000_000);
}

/** Inspects the tail of `transcript.jsonl` to detect waiting-for-user (`blocked`) or completed assistant output. */
export function inspectAgyTranscriptTailText(rawTail: string, mtimeMs = 0): AgyTranscriptTailSignals {
  const parsedEntries: RawTranscriptLine[] = [];
  for (const rawLine of rawTail.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || !trimmed.startsWith("{")) continue;
    try {
      parsedEntries.push(JSON.parse(trimmed) as RawTranscriptLine);
    } catch { /* skip partial first line in tail slice */ }
  }

  let lastUserIdx = -1;
  let maxStepIndex = 0;
  for (let i = 0; i < parsedEntries.length; i++) {
    const e = parsedEntries[i]!;
    if (typeof e.step_index === "number" && e.step_index > maxStepIndex) maxStepIndex = e.step_index;
    const src = typeof e.source === "string" ? e.source : "";
    const typ = typeof e.type === "string" ? e.type : "";
    if (src === "USER" || src.startsWith("USER_") || typ === "USER_INPUT") {
      lastUserIdx = i;
    }
  }

  const afterUser = parsedEntries.slice(lastUserIdx + 1);
  let hasModelResponse = false;
  let pendingBlocked: { kind: string; message: string } | undefined;

  for (let i = 0; i < afterUser.length; i++) {
    const entry = afterUser[i]!;
    const src = typeof entry.source === "string" ? entry.source : "";
    const typ = typeof entry.type === "string" ? entry.type : "";
    const isModel = src === "MODEL" || typ === "PLANNER_RESPONSE";
    if (isModel && (entry.content?.trim() || (entry.tool_calls && entry.tool_calls.length > 0))) {
      hasModelResponse = true;
    }

    for (const call of entry.tool_calls ?? []) {
      const name = String(call.name ?? "").toLowerCase();
      const rawArgs = call.args ?? {};
      if (name === "ask_question") {
        const questionsVal = unwrapAgyArgValue(rawArgs.questions);
        const firstQ = Array.isArray(questionsVal) && questionsVal[0] && typeof questionsVal[0] === "object"
          ? oneLine((questionsVal[0] as Record<string, unknown>).question, 80)
          : oneLine(unwrapAgyArgValue(rawArgs.question), 80);
        // Only treat ask_question as still blocked if no subsequent tool result answered it, OR if it is at the end of the turn.
        const answered = afterUser.slice(i + 1).some((later) => {
          const lTyp = String(later.type ?? "");
          const lContent = cleanHarnessStepText(later.content, "tool");
          return (lTyp === "GENERIC" || lTyp.startsWith("TOOL")) && Boolean(lContent) && !/waiting|cancelled|error/i.test(lContent);
        });
        if (!answered) {
          pendingBlocked = { kind: "question", message: firstQ ? `等待输入: ${firstQ}` : "等待用户输入或选择" };
        }
      } else if (name === "exit_plan_mode") {
        pendingBlocked = { kind: "plan_review", message: "等待计划确认 (Plan Review)" };
      } else if (name === "write_file" || name === "edit_file") {
        const meta = unwrapAgyArgValue(rawArgs.ArtifactMetadata);
        if (meta && typeof meta === "object" && (meta as Record<string, unknown>).RequestFeedback === true) {
          const targetName = pathLabel(unwrapAgyArgValue(rawArgs.Path)) ?? "方案文档";
          // If this was one of the final 3 steps of the turn, the agent paused requesting user feedback on the plan/artifact.
          if (i >= afterUser.length - 4) {
            pendingBlocked = { kind: "feedback", message: `等待审阅确认: ${targetName}` };
          }
        }
      }
    }
  }

  return {
    hasModelResponse,
    ...(pendingBlocked ? { blocked: pendingBlocked } : {}),
    mtimeMs,
    stepCount: maxStepIndex > 0 ? maxStepIndex + 1 : parsedEntries.length,
  };
}
