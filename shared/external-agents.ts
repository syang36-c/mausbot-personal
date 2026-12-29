/** Wire contract for discovering, observing, and steering external CLI and desktop agents. */
import type { CoordinatorEngine } from "./herdr-workspace-types.ts";

export type ExternalAgentSource =
  | "herdr"
  | "agy-desktop"
  | "claude-standalone"
  | "codex-standalone";

export type ExternalAgentMachine = "win32" | "wsl";

export type ExternalAgentAttention =
  | "working"
  | "blocked"
  | "done"
  | "idle"
  | "finished"
  | "error";

/** A background subagent of a Claude session. `startedAt`/`endedAt` are ISO times; one resumed after it ended has no `endedAt`. */
export interface ExternalSubagent {
  id: string;
  title: string;
  state: "running" | "done" | "failed";
  startedAt: string;
  endedAt?: string;
}

export interface ExternalAgentToolCall {
  name: string;
  /** What the call is for, on one line: its description, else its command. */
  detail?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
}

export interface ExternalAgentStep {
  /** Grows through a conversation, with gaps; a step keeps its own from one read to the next. */
  index: number;
  role: "user" | "assistant" | "system" | "tool";
  summary: string;
  content?: string;
  thinking?: string;
  toolName?: string;
  toolCalls?: ReadonlyArray<ExternalAgentToolCall>;
  /** Opaque refs of the step's images, in order; `GET /api/external-agents/:id/image?ref=` returns one. Never image data. */
  images?: string[];
  timestamp?: string;
  /** Set on a `user` step the program wrote itself, such as a prompt it had scheduled. */
  origin?: "program";
  /** Set on an `assistant` step its program marks as said before the turn is over. */
  interim?: true;
  /** Set on an `assistant` step that says a usage limit was reached: the model it is on, as its program calls it, absent for the whole account, and when it ends, in ms. */
  limit?: { model?: string; resetsAt?: number };
  /** The turn was stopped at this step. A `system` step with nothing in it only says so. */
  stopped?: true;
}

export interface ExternalAgentRecord {
  id: string;
  source: ExternalAgentSource;
  machine: ExternalAgentMachine;
  program: string;
  title: string;
  /** `title` was given to the terminal, not taken from its program. */
  named?: boolean;
  attention: ExternalAgentAttention;
  /** The big thing the person knows its work as part of, as whoever started it said. */
  topic?: string;
  /** The `id` of the terminal whose work it reviews or looks into. */
  helps?: string;
  /** The steps of the space's flow it was given last, each the number of a job and that of one of its `runs`, such as `W3.2`. */
  tickets?: string[];
  /** `attention` is `working` only because terminals it started are; its own turn is over. */
  helping?: boolean;
  blockedKind?: string;
  statusMessage?: string;
  /** What the agent last said in words of its own, one plain line; absent once it was written to since. */
  said?: string;
  cwd?: string;
  workspace?: string;
  pid?: number;
  /** When the terminal was opened. */
  startedAt?: string;
  terminalId?: string;
  /** The `id` of the terminal that started this one. */
  parent?: string;
  /** It is stopped when that terminal ends. */
  endsWithParent?: boolean;
  /** A coordinator, whether or not it still leads, opened it or had it opened: a space's layout never holds it. */
  dispatched?: true;
  sessionId?: string;
  space?: string;
  /** Antigravity project the conversation belongs to. */
  projectId?: string;
  /** The Antigravity conversation coordinates a swarm; `/api/external-agents/:id/swarm` reads it. */
  hasSwarm?: boolean;
  tab?: string;
  /** The terminal that talks requirements with the person and hands the space's work to the others. */
  coordinator?: boolean;
  /** A coordinator another one handed its space to, with its list. */
  tookOver?: true;
  /** When it became coordinator, where that was after `startedAt`. */
  leadsSince?: string;
  /** The AI it was started on as coordinator, or to become one, kept when only a shell is left of it; absent when it was made one later. */
  coordinatorEngine?: CoordinatorEngine;
  /** Coordinators this one took over from, the latest first; `/api/external-agents/:id/screen` still has what each said. */
  formers?: FormerCoordinator[];
  /** Why the last attempt to put another coordinator in its place came to nothing, for the person to read. */
  handoverFailed?: string;
  /** The `id` of the coordinator it is getting ready to replace; it is not one yet. */
  successorOf?: string;
  /** It does not wait for that one to end its turn. */
  takesOverAtOnce?: true;
  /** Its AI takes no messages yet: it is still loading, or asks something first, and then `attention` is `blocked`. */
  starting?: true;
  /** What was last picked in the app for the AI here, at `turn` and, in ms, `at`; what it runs on now is `model` of its detail. */
  chosenModel?: TerminalModelChoice & { turn: number; at?: number; /** `model` as its program words it. */ name?: string };
  /** Claude is compacting its conversation, as its own hooks say: `manual` when `/compact` told it to. */
  compacting?: "manual" | "auto";
  /** What it changes to once its turn is over; until then a message runs on `model` of its detail. */
  nextModel?: TerminalModelChoice & { name?: string };
  cols?: number;
  rows?: number;
  keep?: boolean;
  turn?: number;
  seenTurn?: number;
  unreadDone?: boolean;
  costUsd?: number;
  tokensUsed?: number;
  updatedAt: string;
  canSend: boolean;
  canKeys: boolean;
  canInterrupt: boolean;
  adoptedBotId?: string;
  adoptedThreadId?: string;
}

export interface FormerCoordinator { id: string; program: string; endedAt?: string }

/** Puts another AI, newly started or already open in the space, in a coordinator's place; that one stops once the other is ready
 * and its own turn is over, or, with `now`, in the middle of it. */
export type CoordinatorHandoverRequest = { now?: boolean } & (({ coordinator: CoordinatorEngine } & TerminalModelChoice) | { agentId: string });

export interface ExternalAgentDetail {
  agent: ExternalAgentRecord;
  screenText?: string;
  screenComplete?: boolean;
  /** What a prompt or an open menu offers, as the screen words it; `send` with `force` and one of these picks it. */
  choices?: string[];
  /** The model the next message runs on, short: "Opus 5.6", "GPT-6.3 Astra"; absent when it is the default of new conversations. */
  model?: string;
  /** Nothing on record says what the next message runs on, so there is no `model`. */
  modelUnknown?: true;
  /** The thinking level it runs on, as its program words it; absent when that cannot be told. */
  effort?: string;
  /** Percent of the context still free, 0-100, as the terminal's program shows it; absent when its window is not on file, and after a compaction until the next answer. */
  contextLeft?: number;
  /** The latest batch of a Claude session's background subagents; absent when it never had one. `/screen?subagent=<id>` reads one's steps. */
  subagents?: ExternalSubagent[];
  steps?: ExternalAgentStep[];
  /** `/screen?quick=1` read only the end of a long conversation: older steps exist, and `/screen` has them. */
  recentOnly?: true;
  /** The conversation is on file but could not be read, so `steps` says nothing of what it holds. */
  stepsUnread?: true;
  /** Which conversation the terminal's program is in cannot be told, so there are no `steps`; `screenText` is still its own. */
  conversationUnknown?: true;
}

/** One thing a terminal's program takes from its command list: `text` is typed as it stands. */
export interface ExternalAgentCommand {
  /** `/name`; `$name` for a Codex skill. */
  text: string;
  /** One line on what it does. */
  about: string;
  group: "builtin" | "skill";
  /** `send` goes at once; `fill` goes in the box for the person to add what it is about; `confirm` is asked about first. */
  tap: "send" | "fill" | "confirm";
}

/** `GET /api/external-agents/:id/commands`, in the order to show. */
export interface ExternalAgentCommandsResponse {
  commands: ExternalAgentCommand[];
  /** With `?now=1`: the program is still being asked, so there may be more soon. */
  asking?: boolean;
}

/** An Antigravity project, listed even when it has no conversations, as Antigravity's own sidebar does. */
export interface ExternalAgentProject {
  id: string;
  name: string;
  cwd?: string;
}

export interface ExternalAgentsListResponse {
  agents: ExternalAgentRecord[];
  agyProjects?: ExternalAgentProject[];
  herdrConnected?: boolean;
  agyConnected?: boolean;
}

export interface AgySwarmPost {
  seq: number;
  time?: string;
  text: string;
}

export interface AgySwarmMember {
  name: string;
  /** `monitor` is the member Antigravity's swarm starts to watch the others; it shows in no view. */
  role: "coordinator" | "worker" | "monitor";
  killed: boolean;
  /** Its conversation is running a turn now; otherwise it is parked waiting for a mention. */
  working: boolean;
  conversationId?: string;
  model?: string;
  posts: number;
  last?: AgySwarmPost;
  /** The first brief the coordinator posted to it, which names its job when the plan does not. */
  brief?: string;
}

export interface AgySwarmThread {
  id: string;
  title: string;
  goal?: string;
  /** Member names, as plan.json lists them. */
  tasks: string[];
}

/** One board post. `to` are the names it opens with (`@a @b ...`); `all` is an opening `@all`. */
export interface AgySwarmMessage {
  seq: number;
  agent: string;
  to: string[];
  all?: boolean;
  text: string;
  time?: string;
  brief?: boolean;
}

/** Every post without its text: what the graph replays. `done` is a post that opens with `[done]` after its names. */
export interface AgySwarmEvent {
  seq: number;
  agent: string;
  to: string[];
  all?: boolean;
  time?: string;
  done?: boolean;
  /** It asks something (`?`, "could you", "please", ...). */
  ask?: boolean;
}

/** A swarm as Antigravity keeps it beside its coordinator conversation. */
export interface AgySwarmSnapshot {
  title: string;
  goal?: { title?: string; line?: string };
  /** plan.json `tasks`: each member's task title. */
  tasks: Record<string, string>;
  members: AgySwarmMember[];
  threads: AgySwarmThread[];
  /** The newest board posts, oldest first. */
  messages: AgySwarmMessage[];
  events: AgySwarmEvent[];
}

export interface ExternalAgentSendRequest {
  text: string;
  /** The text answers what the terminal asks; without it, a terminal that waits for an answer takes no message. */
  force?: boolean;
  wait?: boolean;
  /** Has a working AI read the message at once: a `new` one, or one sent before that is still `waiting` in its queue.
   * Codex is interrupted for it, Claude Code moves a running command to the background, and Antigravity ends its step first. */
  now?: "new" | "waiting";
  /** What the message is to a coordinator: the answer to this question of its overview, or the word to go on with what an
   * earlier one left. The overview goes by this and never by the words. `writtenAt` is that of the overview the question was
   * read in: an answer to a question as it stood before its last answer was read is not taken for one asked again since. */
  about?: { question: string; writtenAt?: string } | { leftover: true };
}

const linesOf = (text: string) => `\n${text.trim().split(/\r?\n/).map((line) => line.trim()).join("\n")}\n`;
/** Whether a recorded message is or contains one the person sent, outside what `hc send` brought from other terminals: Antigravity records those that waited together as one. */
export const holdsMessage = (recorded: string, sent: string): boolean => linesOf(recorded.replace(/<hc(?: [^>]*)?>[\s\S]*?<\/hc>/g, "\n")).includes(linesOf(sent));

export interface ExternalAgentSendResult {
  ok: boolean;
  turn?: number;
  started?: boolean | null;
  status?: string | null;
  /** Whether a command that opens a panel, such as `/model`, has it open; absent for any other text. */
  opened?: boolean;
}

export interface ExternalAgentKeysRequest {
  keys: string[];
  /** The keys are for a panel such as `/model`: they are dropped when it is no longer open, where they would reach the message box. */
  panel?: boolean;
}

export interface ExternalAgentKeysResult {
  ok: boolean;
  turn?: number;
  status?: string | null;
}

export interface ExternalAgentInterruptResult {
  ok: boolean;
  key?: string;
  outcome?: string;
}

export interface ExternalAgentSeenRequest {
  seenTurn?: number;
}

export interface ExternalAgentAdoptRequest {
  botId?: string;
  title?: string;
}

export interface ExternalAgentAdoptResult {
  ok: boolean;
  botId: string;
  threadId: string;
}

export type ExternalAgentSpawnProgram =
  | "claude"
  | "codex"
  | "agy"
  | "shell"
  | (string & {});

/** What a terminal's AI runs on, in its engine's own ids; a part left out stays as the engine has it. */
export interface TerminalModelChoice {
  model?: string;
  effort?: string;
}
/** `holdsWords`: nothing was changed, as words typed in the terminal may not have been sent and would be lost; the same again
 * with `force` changes it. */
export interface TerminalModelResult { ok: boolean; holdsWords?: true }

/** A model an AI's program lists, and the thinking levels it takes. */
export interface TerminalModel {
  id: string;
  label: string;
  efforts: string[];
  /** Its program keeps it for those who still want it. */
  older?: true;
}

export interface TerminalModels {
  models: TerminalModel[];
  /** What a terminal starts on when nothing is picked, as far as the program's own settings tell. */
  default?: { label: string; effort?: string };
}

export interface ExternalAgentSpawnRequest extends TerminalModelChoice {
  source?: "herdr" | "agy-desktop";
  machine?: ExternalAgentMachine;
  on?: string;
  program: ExternalAgentSpawnProgram;
  task?: string;
  cwd?: string;
  name?: string;
  template?: string;
  space?: string;
  tab?: string;
  /** The Antigravity project a desktop conversation starts in. */
  projectId?: string;
  keep?: boolean;
}

export interface ExternalAgentCloseResult {
  ok: boolean;
  removed?: string;
}

export interface ExternalAgentPruneResult {
  ok: boolean;
  removed: string[];
}

export interface ExternalAgentResizeRequest {
  cols: number;
  rows: number;
}

export interface ExternalAgentResizeResult {
  ok: boolean;
  cols: number;
  rows: number;
}

export interface ExternalAgentLabelRequest {
  title?: string;
  space?: string;
  tab?: string;
  keep?: boolean;
  labels?: Record<string, string>;
}

export interface ExternalAgentTemplateInfo {
  name: string;
  description: string;
  command: string;
  error?: string | null;
}

export interface ExternalAgentMachineInfo {
  name: string;
  target: string;
  id?: string;
  host?: string;
  version?: string;
  state: string;
  via?: boolean;
  temporary?: boolean;
  why?: string | null;
}

export interface ExternalAgentMachineManageRequest {
  action: "add" | "connect" | "rm";
  name?: string;
  target?: string;
  via?: string;
  temporary?: boolean;
}

export interface ExternalAgentMachineManageResult {
  ok: boolean;
  machine?: ExternalAgentMachineInfo;
  removed?: string;
  machines: ExternalAgentMachineInfo[];
}

export interface ExternalAgentSpawnResult {
  ok: boolean;
  agent?: ExternalAgentRecord;
  terminalId?: string;
  sessionId?: string;
  firstMessageSent?: boolean;
}

export interface ExternalAgentTargetBinding {
  targetKind: ExternalAgentSource;
  machine: ExternalAgentMachine;
  agentId?: string;
  terminalId?: string;
  sessionId?: string;
  cwd?: string;
  program?: string;
}

export interface ExternalDesktopProvidersConfig {
  agyDesktop: boolean;
  codexDesktop: boolean;
  claudeDesktop: boolean;
}

export const DEFAULT_EXTERNAL_DESKTOP_PROVIDERS: ExternalDesktopProvidersConfig = {
  agyDesktop: true,
  codexDesktop: false,
  claudeDesktop: false,
};

/** A picture, or any other file when `fileName` names it, up to 25 MB; the reply's `path` is one the terminal's machine can open, kept for a day. */
export interface ExternalAgentPasteImageRequest {
  mimeType: string;
  dataBase64: string;
  fileName?: string;
}

export interface ExternalAgentPasteImageResult {
  ok: boolean;
  path: string;
  shellText: string;
}

export interface ExternalAgentUpdatedEvent {
  docsChanged?: boolean;
  type: "external_agent.updated";
  agents?: ExternalAgentRecord[];
  agent?: ExternalAgentRecord;
  removedId?: string;
  at: string;
}

/** What makes an open terminal its space's coordinator, worded as the `coordinator-*` herdr templates open with it. */
export const COORDINATOR_BRIEF = "Read ~/.config/herdr-core/coordinator.md in full and work by it. Reply in one line that you are ready.";
/** The file that brief names, on the coordinator's own machine. */
export const COORDINATOR_RULES = "~/.config/herdr-core/coordinator.md";

/** Claude Code's wrapper around a long message typed into its prompt. */
export const PASTE_WRAPPER = /<pasted_content id="[^"]*">\n?|\n?<\/pasted_content id="[^"]*">/g;

const HC_MESSAGE = /^<hc(?: from="([^"]*)")?[^>]*>([\s\S]*)$/;
const HC_END = "</hc>";

/** Whose words a `user` step holds. `terminal`: another terminal's, by `hc send`; `hc`: a notice from `hc` itself. */
export type StepSpeaker =
  | { by: "person" }
  | { by: "brief" }
  | { by: "terminal"; from: string; text: string }
  | { by: "hc" | "subagent" | "program"; text: string };

/** Anything not known to come from elsewhere is the person's. */
export function stepSpeaker(step: Pick<ExternalAgentStep, "summary" | "content" | "origin">, recorded = step.content || step.summary): StepSpeaker {
  const text = recorded.replace(PASTE_WRAPPER, "").trim();
  if (/^<task-notification>/i.test(text)) return { by: "subagent", text: text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
  const [, from, body = ""] = HC_MESSAGE.exec(text) ?? [];
  const end = body.lastIndexOf(HC_END);
  const said = (end < 0 ? body : body.slice(0, end)).trim();
  if (text === COORDINATOR_BRIEF || said === COORDINATOR_BRIEF) return { by: "brief" };
  if (said && (end < 0 || !body.slice(end + HC_END.length).trim())) return from ? { by: "terminal", from, text: said } : { by: "hc", text: said };
  return step.origin === "program" ? { by: "program", text } : { by: "person" };
}

const RAW_HASH_LABEL_RE =
  /^(?:(?:wsl|win32)[/:])?(?:sp[0-9a-f]{10,}|t[0-9][0-9a-z]{0,5}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const GENERIC_FOLDER_NAMES = new Set([
  "", "~", "home", "users", "user", "admin", "yangshuo", "root", "mnt", "c", "d",
]);

export function isRawExternalAgentHash(value: string | undefined | null): boolean {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return true;
  return RAW_HASH_LABEL_RE.test(trimmed);
}

export function cleanExternalAgentSpace(space: string | undefined | null): string | null {
  const trimmed = String(space ?? "").trim();
  if (!trimmed || trimmed === "~" || isRawExternalAgentHash(trimmed)) return null;
  return trimmed;
}

const GENERIC_WORKSPACE_LABELS = new Set([
  "claude", "claude code", "claude-code", "codex", "agy", "antigravity", "shell", "terminal", "bash", "zsh", "pwsh", "powershell",
]);

export function extractExternalAgentFolder(
  cwd: string | undefined | null,
  workspace?: string | undefined | null,
): string | null {
  const rawCwd = String(cwd ?? "").trim().replace(/[\\/]+$/, "");
  if (rawCwd) {
    const last = rawCwd.split(/[\\/]+/).map((p) => p.trim()).filter(Boolean).at(-1) ?? "";
    const lower = last.toLowerCase();
    if (last && !/^[a-z]:$/i.test(last) && !GENERIC_FOLDER_NAMES.has(lower) && !GENERIC_WORKSPACE_LABELS.has(lower) && !isRawExternalAgentHash(last)) {
      return last;
    }
  }
  const rawWs = String(workspace ?? "").trim();
  if (rawWs) {
    for (const seg of rawWs.split(/[\\/]+/).map((p) => p.trim()).filter(Boolean)) {
      const lower = seg.toLowerCase();
      if (/^[a-z]:$/i.test(seg) || GENERIC_FOLDER_NAMES.has(lower) || GENERIC_WORKSPACE_LABELS.has(lower) || isRawExternalAgentHash(seg)) continue;
      return seg;
    }
  }
  return null;
}
/** The AI programs a terminal's command is recognised as, by the names they are started by; `ExternalAgentRecord.program` is the value. */
export const AI_PROGRAM_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude", "claude-code": "claude", codex: "codex", agy: "antigravity", antigravity: "antigravity",
  pi: "pi", pig: "pig", opencode: "opencode", cursor: "cursor", "cursor-agent": "cursor", agent: "cursor",
  copilot: "copilot", "github-copilot": "copilot", amp: "amp", grok: "grok", "grok-build": "grok",
  goose: "goose", gemini: "gemini", kimi: "kimi", "kimi-code": "kimi", kimicodecli: "kimi",
  kiro: "kiro", "kiro-cli": "kiro", hermes: "hermes", crush: "crush", omp: "omp", "oh-my-pi": "omp", qoder: "qoder", qodercli: "qoder",
};
const AI_PROGRAMS = new Set(Object.values(AI_PROGRAM_ALIASES));
export const isAiProgram = (program: string): boolean => AI_PROGRAMS.has(program);

export function humanizeExternalProgram(program: string | undefined | null): string {
  const lower = String(program ?? "").trim().toLowerCase();
  if (lower === "claude" || lower === "claude-code") return "Claude Code";
  if (lower === "codex") return "Codex";
  if (lower === "agy" || lower === "antigravity") return "Antigravity";
  if (lower === "shell" || lower === "bash" || lower === "zsh" || lower === "pwsh" || lower === "powershell") return "Terminal";
  return program?.trim() || "Agent";
}

export function cleanExternalAgentTitle(agent: Pick<ExternalAgentRecord, "title" | "program" | "cwd" | "workspace" | "space">): string {
  const folder = extractExternalAgentFolder(agent.cwd, agent.workspace);
  const space = cleanExternalAgentSpace(agent.space);
  const rawTitle = String(agent.title ?? "").replace(/\s+/g, " ").trim();
  const progLabel = humanizeExternalProgram(agent.program);
  const progLower = progLabel.toLowerCase();
  const rawProgLower = String(agent.program ?? "").trim().toLowerCase();
  const seen = new Set<string>();
  const segments: string[] = [];
  for (const part of rawTitle.split(/\s*·\s*|\s+\/\s+/)) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "~" || isRawExternalAgentHash(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    segments.push(trimmed);
  }
  const filteredSegments = segments.length > 1
    ? segments.filter((s) => s.toLowerCase() !== progLower && s.toLowerCase() !== rawProgLower)
    : segments;
  const dedupedTitle = (filteredSegments.length > 0 ? filteredSegments : segments).join(" · ");
  if (dedupedTitle) {
    const genericProg = dedupedTitle.toLowerCase() === progLower || dedupedTitle.toLowerCase() === rawProgLower;
    if (!genericProg) return dedupedTitle;
  }
  if (space && space.toLowerCase() !== progLower && space.toLowerCase() !== rawProgLower) return progLabel + " · " + space;
  if (folder && folder.toLowerCase() !== progLower && folder.toLowerCase() !== rawProgLower) return progLabel + " · " + folder;
  return progLabel;
}
export function externalAgentMachineName(agent: ExternalAgentRecord): string {
  const { source, terminalId, machine } = agent;
  return source === "herdr" && terminalId?.includes("/") ? terminalId.slice(0, terminalId.indexOf("/")) : machine;
}

/** The terminal address inside a Herdr agent id `herdr:<machine>:<rest>`. An agent id is one URL path segment, so a named remote
 * machine's `lab/t42` travels as `lab:t42`; the slash form is read back too. */
export function herdrAddressOfAgentId(id: string): string {
  const [, machine, ...rest] = id.split(":");
  return machine !== "wsl" && rest.length > 1 ? `${rest[0]}/${rest.slice(1).join(":")}` : rest.join(":");
}

/** A coordinator whose AI has ended, with nothing or only a shell left of it: a message would run as a command. */
export function isCoordinatorDown(agent: Pick<ExternalAgentRecord, "coordinator" | "program" | "attention">): boolean {
  return Boolean(agent.coordinator) && (agent.program === "shell" || agent.attention === "finished");
}

/** Unified coordinator lifecycle state for a single space, shared across server and UI. */
export type SpaceCoordinatorState =
  | { kind: "none" }
  | { kind: "active"; lead: ExternalAgentRecord }
  | { kind: "down"; lead: ExternalAgentRecord }
  | { kind: "handover"; lead?: ExternalAgentRecord; next: ExternalAgentRecord }
  | { kind: "handover_failed"; lead: ExternalAgentRecord; reason: string };

export function spaceCoordinatorState(
  spaceAgents: readonly ExternalAgentRecord[],
): SpaceCoordinatorState {
  const next = spaceAgents.find((a) => Boolean(a.successorOf) && a.attention !== "finished");
  if (next) {
    const lead = spaceAgents.find((a) => a.id === next.successorOf) ?? spaceAgents.find((a) => a.coordinator);
    return { kind: "handover", ...(lead ? { lead } : {}), next };
  }
  const active = spaceAgents.find((a) => Boolean(a.coordinator) && !isCoordinatorDown(a));
  if (active) {
    return active.handoverFailed
      ? { kind: "handover_failed", lead: active, reason: active.handoverFailed }
      : { kind: "active", lead: active };
  }
  const down = spaceAgents.find((a) => Boolean(a.coordinator));
  if (down) {
    return down.handoverFailed
      ? { kind: "handover_failed", lead: down, reason: down.handoverFailed }
      : { kind: "down", lead: down };
  }
  return { kind: "none" };
}
/** Whether its own turn is under way, one that waits for the person included; waiting for terminals it started is not. */
export function isMidTurn({ attention, helping }: Pick<ExternalAgentRecord, "attention" | "helping">): boolean {
  return attention === "blocked" || (attention === "working" && !helping);
}
export function isLiveExternalAgent(agent: Pick<ExternalAgentRecord, "source" | "attention">): boolean {
  if (agent.source === "herdr") return agent.attention !== "finished";
  return agent.attention === "working" || agent.attention === "blocked";
}
export function externalAgentFromCursors(cursors: Record<string, unknown> | undefined) {
  const raw = cursors?.["attached-agent"];
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.targetKind !== "string" || (rec.machine !== "win32" && rec.machine !== "wsl")) return undefined;
  return {
    targetKind: rec.targetKind,
    machine: rec.machine as ExternalAgentMachine,
    ...(typeof rec.agentId === "string" && rec.agentId ? { agentId: rec.agentId } : {}),
    ...(typeof rec.program === "string" && rec.program ? { program: rec.program } : {}),
    ...(typeof rec.terminalId === "string" && rec.terminalId ? { terminalId: rec.terminalId } : {}),
    ...(typeof rec.sessionId === "string" && rec.sessionId ? { sessionId: rec.sessionId } : {}),
  };
}
