import { homedir } from "node:os";
/**
 * Client and state reducer for herdr-core (v0.1.22+, OpenRPC 1.3.2 over JSON-RPC 2.0).
 * In plain newline mode, `events.subscribe` converts its stream into a push-only
 * notification feed, so live watching uses a dedicated subscriber connection while
 * imperative commands lazily share a separate request/response connection.
 */
import { createHerdrConnections, type HerdrCallOptions } from "./herdr-connections.ts";
import { defaultOpenTransport, HerdrRpcError, JsonRpcLineSession } from "./herdr-rpc.ts";
import { basename } from "node:path";
import { CLAUDE_SETTINGS } from "./claude-compaction.ts";
import { modelLabel, nextChoice, pickedModel } from "./terminal-model.ts";
import type {
  ExternalAgentAttention, ExternalAgentCloseResult, ExternalAgentDetail, ExternalAgentInterruptResult,
  ExternalAgentKeysResult, ExternalAgentLabelRequest, ExternalAgentMachine, ExternalAgentMachineInfo,
  ExternalAgentMachineManageRequest, ExternalAgentMachineManageResult, ExternalAgentPruneResult,
  ExternalAgentRecord, ExternalAgentResizeResult, ExternalAgentSendResult, ExternalAgentSpawnRequest,
  ExternalAgentSpawnResult, ExternalAgentTemplateInfo, FormerCoordinator,
} from "../../shared/external-agents.ts";
import { herdrAddressOfAgentId, isCoordinatorDown,
  AI_PROGRAM_ALIASES as PROGRAM_ALIASES,
} from "../../shared/external-agents.ts";
import { COORDINATOR_ENGINES } from "../../shared/herdr-workspace-types.ts";
import type { TerminalTalk } from "./machine-facts.ts";
import { createStartupWatch } from "./startup-questions.ts";
import {
  createHerdrFramedSizer, discoverHerdrEndpoint, ensureHerdrDaemon, resizeHerdrTerminal, type HerdrEndpoint, type HerdrHostKind,
} from "./herdr-daemon.ts";

export { HerdrRpcError, createHerdrFramedSizer, discoverHerdrEndpoint, ensureHerdrDaemon, resizeHerdrTerminal };
export type { HerdrEndpoint, HerdrHostKind };

export interface HerdrTransport {
  writeLine(line: string): void; onLine(listener: (line: string) => void): void;
  onClose(listener: (error?: Error) => void): void; close(): void;
}
export interface HerdrStatusRecord { state: string; kind?: string | null; progress?: number | null; app?: string; title?: string; msg?: string }
export interface HerdrForeground { pid: number; name: string; argv: string[]; cwd: string }
export interface HerdrFirstMessage { sent: boolean; reason?: string | null; started?: boolean | null; turn?: number | null }
export interface HerdrTerminal {
  address: string; argv?: string[]; cols?: number; rows?: number; created_ms?: number; finished_ms?: number | null;
  cwd?: string; exit_code?: number | null; signal?: number | null; reason?: string | null; state: string;
  keep?: boolean; labels?: Record<string, string>; name?: string | null; parent?: string | null; die_with_parent?: boolean; pid?: number | null;
  foreground?: HerdrForeground | null; status?: HerdrStatusRecord | null; status_ms?: number | null;
  records?: Record<string, HerdrStatusRecord>; reported?: boolean; template?: string | null; title?: string;
  turn?: number; first_message?: HerdrFirstMessage | null;
}
export interface HerdrMachineView {
  name: string; target: string; id: string; host: string; version: string; state: string; via?: boolean; temporary?: boolean; why?: string | null;
}
export interface HerdrHelloResult {
  generation: number; version: string; core: { id: string; name: string }; framed: boolean; methods: string[]; features: string[];
}
export interface HerdrScreenResult { text: string; complete: boolean; how: string; why?: string | null }
/** herdr-core holds a message back while a person has a draft in the terminal, 60 s at most, and then delivers it. */
const SEND_HELD_MS = 60_000;

export interface HerdrSendOptions { text: string; force?: boolean; ifStatus?: "idle" | "working"; wait?: boolean; timeoutSec?: number }
export interface HerdrListOptions { includeFinished?: boolean; includeShells?: boolean }
/** `closingId`: a terminal that is about to be closed on purpose; it may outlive the attempt.
 * `resynced`: `agents` was read anew, and says nothing of what became of a terminal it lacks. */
export interface HerdrChangeEvent { agents: ExternalAgentRecord[]; changed?: ExternalAgentRecord; removedId?: string; closingId?: string; docsChanged?: boolean; resynced?: boolean }

export interface HerdrClientDeps {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; resourcesPath?: string;
  exists?: (path: string) => boolean; readDir?: (path: string) => string[];
  endpoint?: HerdrEndpoint | null;
  openTransport?: (endpoint: HerdrEndpoint) => Promise<HerdrTransport> | HerdrTransport;
  resizeTerminal?: (terminal: string, cols: number, rows: number) => Promise<{ cols: number; rows: number }>;
  autoEnsureDaemon?: boolean;
  callTimeoutMs?: number; reconnectInitialMs?: number; reconnectMaxMs?: number; now?: () => string;
}

export interface HerdrClient {
  start(): Promise<void>; stop(): Promise<void>; close(): Promise<void>;
  rpcCall<T>(method: string, params: Record<string, unknown>, timeoutMs?: number, options?: HerdrCallOptions): Promise<T>;
  readonly wslMachineName: string;
  resolveTerminalAddress(id: string): string;
  isConnected(): boolean; endpoint(): HerdrEndpoint | null;
  getAgents(options?: HerdrListOptions): ExternalAgentRecord[];
  listAgents(options?: HerdrListOptions): Promise<ExternalAgentRecord[]>;
  getAgent(idOrTerminal: string): ExternalAgentRecord | null;
  getTerminal(idOrTerminal: string): HerdrTerminal | null;
  getDetail(idOrTerminal: string, options?: { lines?: number }): Promise<ExternalAgentDetail | null>;
  readScreen(idOrTerminal: string, options?: { lines?: number }): Promise<HerdrScreenResult>;
  send(idOrTerminal: string, options: HerdrSendOptions | string): Promise<ExternalAgentSendResult>;
  sendKeys(idOrTerminal: string, keys: string[]): Promise<ExternalAgentKeysResult>;
  interrupt(idOrTerminal: string, timeoutSec?: number): Promise<ExternalAgentInterruptResult>;
  markSeen(idOrTerminal: string, seenTurn?: number): Promise<void>;
  /** `command` runs in place of the one `request.program` and its options stand for. */
  spawn(request: ExternalAgentSpawnRequest, labels?: Record<string, string>, command?: readonly string[]): Promise<ExternalAgentSpawnResult>;
  /** Counts the live terminals `from` started, or was passed before, as started by `to`, and returns them. */
  workersOf(idOrTerminal: string): ExternalAgentRecord[];
  /** Says that all of these are about to be closed, before the first of them is. */
  announceClosing(idsOrTerminals: Iterable<string>): void;
  closeAgent(idOrTerminal: string): Promise<ExternalAgentCloseResult>;
  pruneFinished(): Promise<ExternalAgentPruneResult>;
  resizeAgent(idOrTerminal: string, cols: number, rows: number): Promise<ExternalAgentResizeResult>;
  labelAgent(idOrTerminal: string, options: ExternalAgentLabelRequest): Promise<ExternalAgentRecord | null>;
  listTemplates(): Promise<ExternalAgentTemplateInfo[]>;
  listMachines(): Promise<ExternalAgentMachineInfo[]>;
  manageMachine(request: ExternalAgentMachineManageRequest): Promise<ExternalAgentMachineManageResult>;
  subscribe(listener: (event: HerdrChangeEvent) => void): () => void;
}

const SHELL_NAMES = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "powershell", "cmd", "elvish", "xonsh", "tcsh", "csh", "ksh", "ion"]);
const INTERPRETER_NAMES = new Set(["node", "bun", "bunx", "deno", "python", "python3", "npx", "pnpm", "yarn", "uv", "uvx", "ruby", "bundle", "env", "sudo", "nice", "time"]);
const WORKER_TEMPLATES: Readonly<Record<string, string>> = {
  claude: "claude-worker", codex: "codex-worker", agy: "agy-worker", antigravity: "agy-worker",
};
/** What a terminal types for a key, as the phone's key row sends it (`sendExternalKeys` in Client.kt), by the name herdr-core presses it by. */
const KEY_NAMES: Record<string, string> = {
  "\r": "enter", "\n": "enter", "\t": "tab", "\u001b": "esc", "\u001b[Z": "shift+tab", "\u007f": "backspace", " ": "space", "Space": "space", "\u0003": "ctrl+c",
  "\u001b[A": "up", "\u001b[B": "down", "\u001b[C": "right", "\u001b[D": "left",
};
const PS_QUOTES = new Set(["'", "\u2018", "\u2019", "\u201A", "\u201B"]);

function executableStem(raw: string): string {
  const trimmed = (raw.split(/[/\\]/).pop() ?? raw).replace(/^-+/, "");
  return trimmed.toLowerCase().endsWith(".exe") ? trimmed.slice(0, -4) : trimmed;
}

function parsePowerShellWords(line: string): string[] | null {
  if (!line.startsWith("& ")) return null;
  const words: string[] = [];
  for (let i = 2; i < line.length; ) {
    if (line[i] === " ") { i += 1; continue; }
    if (!PS_QUOTES.has(line[i]!)) return null;
    i += 1;
    let word = "";
    while (i < line.length) {
      const cur = line[i++]!;
      if (PS_QUOTES.has(cur)) {
        if (i < line.length && PS_QUOTES.has(line[i]!)) { word += line[i++]!; continue; }
        break;
      }
      word += cur;
    }
    words.push(word);
  }
  return words;
}

/** A terminal started as `hc wait` only tells a coordinator that a worker stopped, so it is not listed. */
const isWaiter = ({ argv }: Pick<HerdrTerminal, "argv">) => argv?.[1] === "wait" && executableStem(argv[0]!) === "hc";

/** Classifies a terminal's active program from OSC 7501 `app` or foreground `argv`; a template's command line hides its program
 * in a script, so one such as `codex-worker` is known by its name. */
export function classifyHerdrProgram(statusApp: string | null | undefined, argv: ReadonlyArray<string>, template?: string | null): string {
  const cleanApp = statusApp?.trim().toLowerCase();
  if (cleanApp) return PROGRAM_ALIASES[cleanApp] ?? cleanApp;
  if (argv.length === 0) return "shell";
  const firstLower = executableStem(argv[0]!).toLowerCase();
  if (
    argv.length > 4 && SHELL_NAMES.has(firstLower) && argv[1]!.startsWith("-") && argv[1]!.endsWith("c") &&
    (argv[2]!.includes('"$@"') || argv[2]!.startsWith("command $argv[2..]"))
  ) {
    return classifyHerdrProgram(null, argv.slice(4));
  }
  if (template && argv.length === 3 && SHELL_NAMES.has(firstLower) && argv[1] === "-c") {
    return template.split("-").map((word) => PROGRAM_ALIASES[word]).find(Boolean) ?? "shell";
  }
  if (argv.length === 4 && SHELL_NAMES.has(firstLower) && argv[1] === "-NoExit" && argv[2] === "-Command") {
    const inner = parsePowerShellWords(argv[3]!);
    return inner?.length ? classifyHerdrProgram(null, inner) : "shell";
  }
  if (INTERPRETER_NAMES.has(firstLower)) {
    for (const arg of argv.slice(1)) {
      if (arg.startsWith("-")) continue;
      const stem = executableStem(arg).replace(/\.(c?js|mjs|ts|py|rb)$/i, "").toLowerCase();
      const matched = PROGRAM_ALIASES[stem];
      if (matched && !INTERPRETER_NAMES.has(matched)) return matched;
    }
  }
  return PROGRAM_ALIASES[firstLower] ?? (SHELL_NAMES.has(firstLower) ? "shell" : (firstLower || "program"));
}

/** A terminal this one started, at any depth, or a part of its own that it reports, is at work. */
export function hasWorkingHelper(terminal: HerdrTerminal, all: ReadonlyArray<HerdrTerminal>, leadOf = (child: HerdrTerminal) => child.parent, seen = new Set<string>()): boolean {
  if (seen.has(terminal.address)) return false;
  seen.add(terminal.address);
  return Object.values(terminal.records ?? {}).some((record) => record.state === "working")
    || all.some((child) => leadOf(child) === terminal.address && child.state === "live" && (child.status?.state === "working" || hasWorkingHelper(child, all, leadOf, seen)));
}

const REPORTS_READY = new Set(["claude", "codex", "antigravity"]);
/** Claude Code 2.1, Codex 0.180 and Antigravity 1.6 report a state once they take messages. Before that they report none, or that
 * they wait for a sign-in or for the folder to be trusted. */
function isStarting({ state, status }: HerdrTerminal, program: string): boolean {
  if (state !== "live" || !REPORTS_READY.has(program)) return false;
  return !status?.state?.trim() || (status.state === "blocked" && (status.kind === "auth" || /^trust this folder\b/i.test(status.msg ?? "")));
}

/** A coordinator that ended stays listed, for the person to start it again. */
const isGone = ({ state, labels }: HerdrTerminal) => state === "finished" && !(labels?.["herdr.role"] === "coordinator" && labels["herdr.space"]);

/** Maps OSC 7501 state + `herdr.seen` turn labels to Herdr's cross-client attention state. */
export function deriveHerdrAttention(
  terminal: HerdrTerminal,
  highSeenTurn?: number,
): { attention: ExternalAgentAttention; blockedKind?: string; seenTurn?: number; unreadDone: boolean } {
  if (terminal.state === "finished") return { attention: "finished", unreadDone: false };
  const turn = typeof terminal.turn === "number" ? terminal.turn : 0;
  const labelRaw = terminal.labels?.["herdr.seen"];
  const parsedSeen = labelRaw !== undefined && /^\d+$/.test(labelRaw) ? Number(labelRaw) : undefined;
  const seenTurn = parsedSeen !== undefined && highSeenTurn !== undefined ? Math.max(parsedSeen, highSeenTurn) : (parsedSeen ?? highSeenTurn);
  const word = terminal.status?.state?.trim();
  if (!word) return { attention: "idle", seenTurn, unreadDone: false };
  if (word === "working") return { attention: "working", seenTurn, unreadDone: false };
  if (word === "blocked") return { attention: "blocked", blockedKind: terminal.status?.kind ?? undefined, seenTurn, unreadDone: false };
  if (word === "error") return { attention: "error", seenTurn, unreadDone: false };
  const unreadDone = seenTurn !== undefined ? turn > seenTurn : word === "done";
  return { attention: unreadDone ? "done" : "idle", seenTurn, unreadDone };
}

/** Runs `"$@"` the way a terminal the person opens in WSL would: herdr-core inside WSL is started from Windows by a
 * non-interactive `sh`, so its PATH lacks what bash's login and interactive startup files add (nvm, ~/.local/bin), where
 * claude, codex and agy are installed. */
export const WSL_LOGIN_SHELL = ["bash", "-lic", 'exec "$@"', "omb"] as const;

/** Builds `terminal.run` argv with `codex --no-daemon` and `agy -i` safeguards; a program, not a herdr template, starts
 * through the person's login shell when `loginShell` is set. */
export function buildSpawnArgv(
  request: ExternalAgentSpawnRequest,
  options: { availableTemplates?: ReadonlySet<string>; loginShell?: boolean } = {},
): string[] {
  const task = request.task?.trim() || undefined;
  const explicitTemplate = request.template?.trim() || undefined;
  if (explicitTemplate) return task ? [explicitTemplate, task] : [explicitTemplate];
  const rawProgram = request.program.trim();
  if (!rawProgram || rawProgram === "shell") return [];
  const normalized = PROGRAM_ALIASES[rawProgram.toLowerCase()] ?? rawProgram;
  const tpl = WORKER_TEMPLATES[rawProgram.toLowerCase()] ?? WORKER_TEMPLATES[normalized];
  if (task && tpl && options.availableTemplates?.has(tpl)) return [tpl, task];
  const argv = programArgv(request, rawProgram, normalized, task, options.loginShell);
  return options.loginShell ? [...WSL_LOGIN_SHELL, ...argv] : argv;
}

function programArgv(request: ExternalAgentSpawnRequest, rawProgram: string, normalized: string, task: string | undefined, inWsl = false): string[] {
  const parts = rawProgram.split(/\s+/).filter(Boolean);
  const head = executableStem(parts[0] ?? rawProgram).toLowerCase();
  if (head === "codex" || normalized === "codex") {
    const argv = parts[0]?.toLowerCase() === "codex" ? [...parts] : ["codex", ...parts.slice(1)];
    if (!argv.includes("--no-daemon")) argv.splice(1, 0, "--no-daemon");
    if (request.model && !argv.includes("--model") && !argv.includes("-m")) argv.push("--model", request.model);
    if (request.effort) argv.push("-c", `model_reasoning_effort="${request.effort}"`);
    return task ? [...argv, task] : argv;
  }
  if (head === "agy" || normalized === "antigravity") {
    const argv = head === "agy" ? [...parts] : ["agy", ...parts.slice(1)];
    if (request.model && !argv.includes("--model")) argv.push("--model", request.model);
    if (request.effort) argv.push("--effort", request.effort);
    return task && !argv.includes("-i") ? [...argv, "-i", task] : argv;
  }
  if (head === "claude" || normalized === "claude") {
    const argv = head === "claude" ? [...parts] : ["claude", ...parts.slice(1)];
    if (request.model && !argv.includes("--model")) argv.push("--model", request.model);
    if (request.effort) argv.push("--effort", request.effort);
    if (inWsl && !argv.includes("--settings")) argv.push("--settings", CLAUDE_SETTINGS);
    return task ? [...argv, task] : argv;
  }
  return task ? [...parts, task] : [...parts];
}

function cleanTerminalTitle(raw: string | undefined): string {
  return (raw ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}~/\\])+/u, "").trim();
}
function isGenericShellTitle(t: string, addr: string): boolean {
  return !t || t === addr || /^[^@\s]+@[^:\s]+:\s*\S+/.test(t) || /^(?:~|\/|[A-Za-z]:\\)/.test(t);
}
function folderLeaf(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const trimmed = cwd.replace(/[/\\]+$/, "");
  return trimmed ? (basename(trimmed) || trimmed) : cwd;
}
const hasLed = (labels: HerdrTerminal["labels"]) => labels?.["herdr.role"] === "coordinator" || labels?.["herdr.role"] === "former";
const qualifyWithMachine = (id: string | undefined, pfx: string | null) => (!id || !pfx || id.includes("/") ? id : `${pfx}/${id}`);
const stripMachinePrefix = (id: string, pfx: string | null) => (pfx && id.startsWith(`${pfx}/`) ? id.slice(pfx.length + 1) : id);

/** Pure state reducer mirroring `EventLines` in `herdr-app/src/hc.rs`. */
export class HerdrEventReducer {
  private seq = 0;
  private terminals = new Map<string, HerdrTerminal>();
  private highSeen = new Map<string, number>();
  private coreInfo: { id: string; name: string } | null = null;
  private machines: HerdrMachineView[] = [];

  setTopology(coreInfo: { id: string; name: string } | null, machines: HerdrMachineView[]): void {
    this.coreInfo = coreInfo;
    this.machines = [...machines];
  }
  currentSeq(): number { return this.seq; }
  getTerminal(address: string): HerdrTerminal | null { return this.terminals.get(address) ?? null; }
  allTerminals(): HerdrTerminal[] { return [...this.terminals.values()]; }
  seenTurnOf(address: string): number | undefined { return this.highSeen.get(address); }
  remove(address: string): boolean { this.highSeen.delete(address); return this.terminals.delete(address); }

  reset(snapshot: { seq?: number; terminals?: HerdrTerminal[] }): void {
    this.seq = typeof snapshot.seq === "number" ? snapshot.seq : this.seq;
    this.terminals.clear();
    for (const raw of snapshot.terminals ?? []) this.upsert(raw);
  }

  upsert(terminal: HerdrTerminal): HerdrTerminal {
    const normalized = this.normalizeParent(structuredClone(terminal));
    this.terminals.set(normalized.address, normalized);
    this.recordSeen(normalized.address, normalized.labels);
    return normalized;
  }

  noteLocalSeen(address: string, turn: number): void {
    this.highSeen.set(address, Math.max(this.highSeen.get(address) ?? 0, turn));
    const existing = this.terminals.get(address);
    if (existing) existing.labels = { ...existing.labels, "herdr.seen": String(turn) };
  }

  applyNotification(message: Record<string, unknown>): {
    terminalsChanged: boolean; docsChanged: boolean; changedAddress?: string; removedAddress?: string; resynced?: boolean;
  } {
    const method = typeof message.method === "string" ? message.method : "";
    const params = message.params && typeof message.params === "object" ? (message.params as Record<string, unknown>) : {};
    if (method === "missed") {
      this.highSeen.clear();
      this.reset({ seq: typeof params.seq === "number" ? params.seq : this.seq, terminals: Array.isArray(params.terminals) ? (params.terminals as HerdrTerminal[]) : [] });
      return { terminalsChanged: true, docsChanged: true, resynced: true };
    }
    if (method === "heartbeat") {
      if (typeof params.seq === "number" && params.seq > this.seq) this.seq = params.seq;
      return { terminalsChanged: false, docsChanged: false };
    }
    if (method !== "event") return { terminalsChanged: false, docsChanged: false };
    const eventSeq = typeof params.seq === "number" ? params.seq : undefined;
    if (eventSeq !== undefined && eventSeq <= this.seq) return { terminalsChanged: false, docsChanged: false };
    if (eventSeq !== undefined) this.seq = eventSeq;

    const kind = typeof params.type === "string" ? params.type : "";
    if (kind === "doc") return { terminalsChanged: false, docsChanged: true };
    const address = typeof params.terminal === "string" ? params.terminal : "";
    if (!address) return { terminalsChanged: false, docsChanged: false };
    const data = params.data && typeof params.data === "object" ? (params.data as Record<string, unknown>) : {};

    if (kind === "created" || kind === "restarted") {
      this.upsert(data as unknown as HerdrTerminal);
      return { terminalsChanged: true, docsChanged: false, changedAddress: address };
    }
    if (kind === "labels" && data.record && typeof data.record === "object") {
      this.upsert(data.record as unknown as HerdrTerminal);
      return { terminalsChanged: true, docsChanged: false, changedAddress: address };
    }
    if (kind === "removed") {
      this.remove(address);
      return { terminalsChanged: true, docsChanged: false, removedAddress: address };
    }
    const current = this.terminals.get(address);
    if (!current) return { terminalsChanged: false, docsChanged: false };

    switch (kind) {
      case "lost":
      case "finished":
        current.reason = (data.reason as string | null | undefined) ?? null;
        current.exit_code = (data.exit_code as number | null | undefined) ?? null;
        current.signal = (data.signal as number | null | undefined) ?? null;
        current.finished_ms = kind === "lost" ? null : ((data.finished_ms as number | null | undefined) ?? null);
        current.state = kind;
        if (kind === "lost") {
          current.pid = null;
          current.status = { state: "error" };
          delete current.records;
          current.reported = false;
        }
        delete current.foreground;
        break;
      case "status":
        current.status = (data.status as HerdrStatusRecord | null | undefined) ?? null;
        current.records = (data.records as Record<string, HerdrStatusRecord> | undefined) ?? {};
        current.reported = Boolean(data.reported); current.status_ms = Date.now();
        break;
      case "turn": if (typeof data.turn === "number") current.turn = data.turn; break;
      case "title": current.title = typeof data.title === "string" ? data.title : ""; break;
      case "labels": current.labels = (data.labels as Record<string, string> | undefined) ?? {}; this.recordSeen(address, current.labels); break;
      case "keep": current.keep = Boolean(data.keep); break;
      case "size":
        if (typeof data.cols === "number") current.cols = data.cols;
        if (typeof data.rows === "number") current.rows = data.rows;
        break;
      case "foreground":
        if (data && typeof data.pid === "number") current.foreground = data as unknown as HerdrForeground;
        else delete current.foreground;
        break;
      default: return { terminalsChanged: false, docsChanged: false };
    }
    return { terminalsChanged: true, docsChanged: false, changedAddress: address };
  }

  private recordSeen(address: string, labels: Record<string, string> | undefined): void {
    const raw = labels?.["herdr.seen"];
    if (raw !== undefined && /^\d+$/.test(raw)) this.highSeen.set(address, Math.max(this.highSeen.get(address) ?? 0, Number(raw)));
  }

  private normalizeParent(terminal: HerdrTerminal): HerdrTerminal {
    const parent = terminal.parent;
    if (!parent || !parent.includes("/")) return terminal;
    const slash = parent.indexOf("/");
    const prefix = parent.slice(0, slash);
    const localId = parent.slice(slash + 1);
    if (this.coreInfo && (prefix === this.coreInfo.id || prefix === this.coreInfo.name)) {
      terminal.parent = localId;
      return terminal;
    }
    const byNameOrId = this.machines.find((m) => m.name === prefix || m.id === prefix);
    if (byNameOrId) { terminal.parent = `${byNameOrId.name}/${localId}`; return terminal; }
    const byHost = this.machines.filter((m) => m.host === prefix);
    if (byHost.length === 1) terminal.parent = `${byHost[0]!.name}/${localId}`;
    return terminal;
  }
}

export function createHerdrClient(deps: HerdrClientDeps = {}): HerdrClient {
  const callTimeoutMs = deps.callTimeoutMs ?? 10_000;
  const reconnectInitialMs = deps.reconnectInitialMs ?? 500;
  const reconnectMaxMs = deps.reconnectMaxMs ?? 15_000;
  const openTransport = deps.openTransport ?? defaultOpenTransport;
  const autoEnsureDaemon = deps.autoEnsureDaemon ?? (deps.openTransport === undefined && deps.endpoint === undefined);
  const nowIso = deps.now ?? (() => new Date().toISOString());

  const reducer = new HerdrEventReducer();
  const sizer = createHerdrFramedSizer();
  const listeners = new Set<(event: HerdrChangeEvent) => void>();
  const localTemplates = new Set<string>();
  const remoteTemplateCache = new Map<string, Set<string>>();
  const remoteHomeCache = new Map<string, string>();

  let activeEndpoint: HerdrEndpoint | null = null, subSession: JsonRpcLineSession | null = null;
  let daemon: Promise<unknown> | null = null;
  let wslMachineName: string | null = null, running = false, connected = false;
  let startup: Promise<void> | undefined;
  let generation = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null, reconnectDelay = reconnectInitialMs;

  const resolveEndpoint = (): HerdrEndpoint | null =>
    deps.endpoint !== undefined ? deps.endpoint : discoverHerdrEndpoint({ platform: deps.platform, env: deps.env, resourcesPath: deps.resourcesPath, exists: deps.exists, readDir: deps.readDir });

  function machineOfAddress(address: string): { machine: ExternalAgentMachine; machinePrefix: string | null; localTerminalId: string } {
    const hostKind = activeEndpoint?.hostKind;
    if (address.includes("/")) {
      const slash = address.indexOf("/");
      const prefix = address.slice(0, slash);
      const localTerminalId = address.slice(slash + 1);
      return { machine: prefix === (wslMachineName ?? "wsl") ? "wsl" : "win32", machinePrefix: prefix, localTerminalId };
    }
    return { machine: hostKind === "wsl-local" ? "wsl" : "win32", machinePrefix: null, localTerminalId: address };
  }

  const agentIdFor = (machine: ExternalAgentMachine, localId: string) => `herdr:${machine}:${localId}`;
  const idFromAddress = (address: string) => {
    const m = machineOfAddress(address);
    return agentIdFor(m.machine, m.machinePrefix && m.machine !== "wsl" ? `${m.machinePrefix}:${m.localTerminalId}` : m.localTerminalId);
  };

  function resolveTerminalAddress(idOrTerminal: string): string {
    const trimmed = idOrTerminal.trim();
    const hostKind = activeEndpoint?.hostKind;
    const wslPrefix = wslMachineName ?? "wsl";
    if (trimmed.startsWith("herdr:")) {
      const parts = trimmed.split(":");
      if (parts.length >= 3) {
        const localId = herdrAddressOfAgentId(trimmed);
        return parts[1] === "wsl" && hostKind !== "wsl-local" ? `${wslPrefix}/${localId}` : localId;
      }
    }
    if (hostKind === "wsl-local" && trimmed.startsWith(`${wslPrefix}/`)) return trimmed.slice(wslPrefix.length + 1);
    return trimmed;
  }

  function inputAddress(id: string) {
    const address = resolveTerminalAddress(id);
    if (reducer.getTerminal(address)?.state === "lost") throw new HerdrRpcError("Terminal process lost", { kind: "unavailable" });
    return address;
  }

  const programOf = ({ status, foreground, argv = [], template }: HerdrTerminal) =>
    classifyHerdrProgram(status?.app, foreground?.argv?.length ? foreground.argv : argv, template);
  const startupWatch = createStartupWatch({
    unreported: () => reducer.allTerminals().flatMap((terminal) => (!terminal.status?.state && isStarting(terminal, programOf(terminal)) ? [terminal.address] : [])),
    read: async (address) => (await rpcCall<{ text?: string }>("terminal.read", { terminal: address, lines: 0 }, undefined, { lane: "background" })).text ?? "",
    changed: (changedAddress) => emitChange({ changedAddress }),
  });

  /** herdr sets a terminal's parent once, at its start; `herdr.lead` names the coordinator that took it over since, or whose
   * flow opened it, by the address it has on the terminal's own machine when no machine is in front. */
  const leadOf = ({ address, labels, parent }: HerdrTerminal) => (labels?.["herdr.lead"]
    ? resolveTerminalAddress(qualifyWithMachine(labels["herdr.lead"], machineOfAddress(address).machinePrefix)!) : parent);
  const isDispatched = ({ labels, parent }: HerdrTerminal, all: ReadonlyArray<HerdrTerminal>): boolean => {
    if (hasLed(labels)) return false;
    const starter = labels?.["herdr.lead"] ? undefined : all.find(({ address }) => address === parent);
    return Boolean(labels?.["herdr.lead"] || (starter && (hasLed(starter.labels) || isDispatched(starter, all))));
  };
  const spaceOf = ({ address, labels }: HerdrTerminal) => {
    const { machine, machinePrefix } = machineOfAddress(address);
    return qualifyWithMachine(labels?.["herdr.space"], machinePrefix ?? (machine === "wsl" ? "wsl" : null));
  };
  const formersOf = (terminal: HerdrTerminal, all: ReadonlyArray<HerdrTerminal>): FormerCoordinator[] => {
    const replaces = terminal.labels?.["herdr.replaces"], replaced = replaces && resolveTerminalAddress(replaces);
    return all.filter((each) => each.address === replaced || (each.labels?.["herdr.role"] === "former" && spaceOf(each) === spaceOf(terminal)
      && machineOfAddress(each.address).machinePrefix === machineOfAddress(terminal.address).machinePrefix))
      .sort((a, b) => (b.finished_ms ?? Infinity) - (a.finished_ms ?? Infinity))
      .map((each) => ({ id: idFromAddress(each.address), program: each.labels?.["herdr.talk"] ? (JSON.parse(each.labels["herdr.talk"]) as TerminalTalk).program : programOf(each), ...(each.finished_ms ? { endedAt: new Date(each.finished_ms).toISOString() } : {}) }));
  };

  function toExternalAgentRecord(terminal: HerdrTerminal, allTerminals: ReadonlyArray<HerdrTerminal>): ExternalAgentRecord {
    const { machine, machinePrefix, localTerminalId } = machineOfAddress(terminal.address);
    const program = programOf(terminal), starting = isStarting(terminal, program) && !startupWatch.isReady(terminal.address);
    const asked = starting && !terminal.status?.state ? startupWatch.question(terminal.address) : undefined;
    const own = deriveHerdrAttention(terminal, reducer.seenTurnOf(terminal.address)), { blockedKind, seenTurn } = own;
    // One that stopped to wait for terminals it started is not finished.
    const helping = (own.attention === "idle" || own.attention === "done") && hasWorkingHelper(terminal, allTerminals, leadOf);
    const attention = asked ? "blocked" as const : helping ? "working" as const : own.attention, unreadDone = !helping && own.unreadDone;
    const cwd = terminal.foreground?.cwd || terminal.cwd || undefined;
    const whereLabel = terminal.labels?.where?.trim() || undefined;
    const workspace = whereLabel || folderLeaf(cwd);

    const customLabelTitle = terminal.labels?.["herdr.title"]?.trim() || "";
    const cleanedTitle = cleanTerminalTitle(terminal.title);
    const topic = terminal.labels?.["herdr.topic"]?.trim(), helps = terminal.labels?.["herdr.for"]?.trim(), tickets = terminal.labels?.["herdr.tickets"]?.split(",").filter(Boolean) ?? [];
    const usableScreenTitle = isGenericShellTitle(cleanedTitle, terminal.address) ? "" : cleanedTitle;
    const statusTitle = terminal.status?.title?.trim() || "";
    const why = terminal.labels?.["herdr.compacting"];
    const compacting = program === "claude" && own.attention === "working" && (why === "manual" || why === "auto") ? why : undefined;
    const nextModel = nextChoice(terminal.labels?.["herdr.model-next"], terminal.foreground?.pid);
    const statusMsg = compacting ? "compacting" : terminal.status?.msg?.trim() || asked || "";
    const shortMsg = statusMsg.split(/\r?\n/)[0]?.replace(/[*#`]+/g, "").trim().slice(0, 80) ?? "";
    const title =
      customLabelTitle || terminal.name?.trim() || usableScreenTitle || statusTitle ||
      (program === "antigravity" && shortMsg ? shortMsg : "") || whereLabel || `${program} (${terminal.address})`;
    const statusMessage = statusMsg || statusTitle || (terminal.state === "finished" && terminal.reason ? terminal.reason : undefined);

    const updatedMs = terminal.finished_ms ?? terminal.status_ms ?? terminal.created_ms;
    const updatedAt = typeof updatedMs === "number" && updatedMs > 0 ? new Date(updatedMs).toISOString() : nowIso();
    const isLive = terminal.state === "live" && terminal.reason !== "spawn_pending";
    const role = terminal.labels?.["herdr.role"], replaces = terminal.labels?.["herdr.replaces"];
    const coordinator = role === "coordinator", parent = coordinator ? undefined : leadOf(terminal), formers = coordinator ? formersOf(terminal, allTerminals) : [];
    const leadsSince = Number(terminal.labels?.["herdr.leads-since"]);
    const engine = COORDINATOR_ENGINES.find((name) => name === terminal.labels?.["herdr.engine"]);
    const pid = terminal.foreground?.pid ?? terminal.pid ?? undefined;
    const canonicalTerminalId = machinePrefix ? `${machinePrefix}/${localTerminalId}` : (machine === "wsl" ? `${wslMachineName ?? "wsl"}/${localTerminalId}` : localTerminalId);

    return {
      id: idFromAddress(terminal.address), source: "herdr", machine, program, title, ...(customLabelTitle ? { named: true } : {}), ...(topic ? { topic } : {}), ...(helps ? { helps: idFromAddress(resolveTerminalAddress(qualifyWithMachine(helps, machinePrefix)!)) } : {}), ...(tickets.length ? { tickets } : {}), attention, ...(helping ? { helping: true } : {}),
      ...(blockedKind ? { blockedKind } : {}), ...(statusMessage ? { statusMessage } : {}),
      ...(cwd ? { cwd } : {}), ...(workspace ? { workspace } : {}), ...(typeof pid === "number" ? { pid } : {}),
      ...(terminal.created_ms ? { startedAt: new Date(terminal.created_ms).toISOString() } : {}),
      terminalId: canonicalTerminalId,
      ...(parent ? { parent: idFromAddress(parent), ...(terminal.die_with_parent && parent === terminal.parent ? { endsWithParent: true } : {}) } : {}),
      ...(isDispatched(terminal, allTerminals) ? { dispatched: true as const } : {}),
      ...(terminal.labels?.["herdr.space"] ? { space: spaceOf(terminal) } : {}),
      ...(terminal.labels?.["herdr.tab"] ? { tab: qualifyWithMachine(terminal.labels["herdr.tab"], machinePrefix ?? (machine === "wsl" ? "wsl" : null)) } : {}),
      ...(coordinator ? { coordinator, ...(engine ? { coordinatorEngine: engine } : {}), ...(terminal.labels?.["herdr.took-over"] ? { tookOver: true as const } : {}), ...(leadsSince ? { leadsSince: new Date(leadsSince).toISOString() } : {}) } : {}),
      ...(formers.length ? { formers } : {}), ...(coordinator && !replaces && terminal.labels?.["herdr.handover"] ? { handoverFailed: terminal.labels["herdr.handover"] } : {}),
      ...(replaces && (role === "successor" || role === "appointee") ? { successorOf: idFromAddress(resolveTerminalAddress(replaces)), ...(terminal.labels?.["herdr.now"] ? { takesOverAtOnce: true } : {}), ...(engine ? { coordinatorEngine: engine } : {}) } : {}), ...(starting ? { starting } : {}),
      ...(terminal.labels?.["herdr.model"] ? { chosenModel: pickedModel(terminal.labels["herdr.model"]) } : {}),
      ...(compacting ? { compacting } : {}), ...(nextModel ? { nextModel } : {}),
      ...(typeof terminal.cols === "number" && terminal.cols > 0 ? { cols: terminal.cols } : {}),
      ...(typeof terminal.rows === "number" && terminal.rows > 0 ? { rows: terminal.rows } : {}),
      ...(typeof terminal.keep === "boolean" ? { keep: terminal.keep } : {}),
      turn: typeof terminal.turn === "number" ? terminal.turn : 0,
      ...(seenTurn !== undefined ? { seenTurn } : {}), unreadDone,
      updatedAt, canSend: isLive && !isCoordinatorDown({ coordinator, program, attention }), canKeys: isLive, canInterrupt: isLive,
    };
  }

  function filterAndProject(terminals: ReadonlyArray<HerdrTerminal>, options: HerdrListOptions = {}): ExternalAgentRecord[] {
    const includeFinished = options.includeFinished ?? false;
    const includeShells = options.includeShells ?? true;
    const records: ExternalAgentRecord[] = [];
    for (const terminal of terminals) {
      if (!includeFinished && isGone(terminal)) continue;
      if (isWaiter(terminal)) continue;
      const projected = toExternalAgentRecord(terminal, terminals);
      if (!includeShells && projected.program === "shell" && !terminal.reported) continue;
      records.push(projected);
    }
    return records;
  }

  function emitChange(info: { changedAddress?: string; removedAddress?: string; closingAddress?: string; docsChanged?: boolean; resynced?: boolean }): void {
    startupWatch.check();
    if (listeners.size === 0) return;
    const allTerminals = reducer.allTerminals();
    const changed = info.changedAddress ? allTerminals.find((terminal) => terminal.address === info.changedAddress) : undefined;
    const payload: HerdrChangeEvent = {
      agents: filterAndProject(allTerminals),
      ...(changed && !isWaiter(changed) ? { changed: toExternalAgentRecord(changed, allTerminals) } : {}),
      ...(info.removedAddress ? { removedId: idFromAddress(info.removedAddress) } : {}),
      ...(info.closingAddress ? { closingId: idFromAddress(info.closingAddress) } : {}),
      ...(info.docsChanged ? { docsChanged: true } : {}),
      ...(info.resynced ? { resynced: true } : {}),
    };
    for (const listener of listeners) listener(payload);
  }

  const connections = createHerdrConnections(async () => {
    if (autoEnsureDaemon && !connections.any()) {
      await (daemon ??= ensureHerdrDaemon({ platform: deps.platform, env: deps.env, resourcesPath: deps.resourcesPath }).catch(() => {}).finally(() => { daemon = null; }));
    }
    const endpoint = activeEndpoint ?? resolveEndpoint();
    if (!endpoint) throw new HerdrRpcError("herdr-core unavailable", { kind: "unavailable" });
    activeEndpoint = endpoint;
    const session = new JsonRpcLineSession(await openTransport(endpoint));
    try {
      await session.call<HerdrHelloResult>("hello", { generation: 1 }, callTimeoutMs);
      return session;
    } catch (error) {
      session.close();
      throw error;
    }
  });

  const rpcCall = <T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = callTimeoutMs, options?: HerdrCallOptions): Promise<T> =>
    connections.call<T>(method, params, timeoutMs, options);

  function scheduleReconnect(): void {
    if (!running || reconnectTimer) return;
    const waitMs = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, reconnectMaxMs);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; if (running) void connectSubscriber(); }, waitMs);
    reconnectTimer.unref?.();
  }

  async function connectSubscriber(): Promise<void> {
    const epoch = generation;
    if (autoEnsureDaemon) {
      try { await ensureHerdrDaemon({ platform: deps.platform, env: deps.env, resourcesPath: deps.resourcesPath }); } catch { /* best-effort */ }
    }
    if (epoch !== generation) return;
    const endpoint = resolveEndpoint();
    activeEndpoint = endpoint;
    if (!endpoint) { connected = false; scheduleReconnect(); return; }
    let session: JsonRpcLineSession | null = null;
    try {
      const transport = await openTransport(endpoint);
      if (epoch !== generation) { transport.close(); return; }
      session = new JsonRpcLineSession(transport);
      subSession = session;
      session.onClose(() => { if (subSession === session) { subSession = null; connected = false; scheduleReconnect(); } });
      const pending: Record<string, unknown>[] = [];
      session.onNotification(msg => pending.push(msg));
      const apply = (msg: Record<string, unknown>) => {
        const outcome = reducer.applyNotification(msg);
        if (outcome.terminalsChanged || outcome.docsChanged) emitChange(outcome);
      };

      const hello = await session.call<HerdrHelloResult>("hello", { generation: 1 }, callTimeoutMs);
      let machines = hello.methods?.includes("machine.list")
        ? ((await session.call<{ machines?: HerdrMachineView[] }>("machine.list", {}, callTimeoutMs)).machines ?? [])
        : [];
      let wslEntry = machines.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
      if (wslEntry && wslEntry.state !== "connected" && hello.methods?.includes("machine.connect")) {
        try {
          const view = await session.call<HerdrMachineView>("machine.connect", { machine: wslEntry.name }, callTimeoutMs);
          machines = machines.map((m) => (m.name === view.name ? view : m));
          wslEntry = view;
        } catch { /* retry later */ }
      }
      wslMachineName = wslEntry?.name ?? (endpoint.hostKind === "win32-bridge" ? "wsl" : null);
      reducer.setTopology(hello.core ?? null, machines);

      if (hello.methods?.includes("templates.list")) {
        try {
          const tplRes = await session.call<{ templates?: Array<{ name: string; error?: string | null }> }>("templates.list", {}, callTimeoutMs);
          localTemplates.clear();
          for (const tpl of tplRes.templates ?? []) if (!tpl.error) localTemplates.add(tpl.name);
        } catch { /* optional */ }
      }
      reducer.reset(await session.call<{ seq: number; terminals: HerdrTerminal[] }>("events.subscribe", {}, callTimeoutMs));
      session.onNotification(apply);
      for (const message of pending) apply(message);
      connected = true;
      reconnectDelay = reconnectInitialMs;
      emitChange({ docsChanged: true, resynced: true });
    } catch {
      session?.close();
      if (epoch !== generation) return;
      if (subSession === session) subSession = null;
      connected = false;
      scheduleReconnect();
    }
  }

  async function templatesForTarget(onMachine: string | null): Promise<ReadonlySet<string>> {
    if (!onMachine) return localTemplates;
    const cached = remoteTemplateCache.get(onMachine);
    if (cached) return cached;
    const discovered = new Set<string>();
    for (const candidate of new Set(Object.values(WORKER_TEMPLATES))) {
      try { await rpcCall("file.read", { on: onMachine, path: `.config/herdr-core/templates/${candidate}.md`, limit: 5 }, 3_000); discovered.add(candidate); }
      catch { /* template absent */ }
    }
    remoteTemplateCache.set(onMachine, discovered);
    return discovered;
  }

  async function stop(): Promise<void> {
    generation++; startup = undefined;
    running = false; connected = false;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    startupWatch.stop(); sizer.close(); subSession?.close(); subSession = null; connections.close();
  }

  return {
    start() { running = true; return startup ??= connectSubscriber(); },
    stop, close: stop, isConnected: () => connected,
    get wslMachineName() { return wslMachineName ?? "wsl"; },
    resolveTerminalAddress, rpcCall,
    endpoint: () => activeEndpoint ?? resolveEndpoint(),
    getAgents: (options) => filterAndProject(reducer.allTerminals(), options),

    async listAgents(options?: HerdrListOptions): Promise<ExternalAgentRecord[]> {
      if (connected && !options?.includeFinished) return filterAndProject(reducer.allTerminals(), options);
      const res = await rpcCall<{ terminals?: HerdrTerminal[]; machines?: HerdrMachineView[] }>("terminal.list", { all: Boolean(options?.includeFinished) });
      if (res.machines) {
        const wslEntry = res.machines.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
        if (wslEntry) wslMachineName = wslEntry.name;
        reducer.setTopology(null, res.machines);
      }
      const list = res.terminals ?? [];
      for (const t of list) reducer.upsert(t);
      return filterAndProject(list, options);
    },

    getAgent(idOrTerminal: string): ExternalAgentRecord | null {
      const terminal = reducer.getTerminal(resolveTerminalAddress(idOrTerminal));
      return terminal ? toExternalAgentRecord(terminal, reducer.allTerminals()) : null;
    },
    getTerminal: (idOrTerminal) => reducer.getTerminal(resolveTerminalAddress(idOrTerminal)),
    async readScreen(idOrTerminal: string, options?: { lines?: number }): Promise<HerdrScreenResult> {
      const res = await rpcCall<{ text: string; complete: boolean; how: string; why?: string | null }>("terminal.read", { terminal: resolveTerminalAddress(idOrTerminal), lines: options?.lines ?? 120 });
      return { text: res.text ?? "", complete: Boolean(res.complete), how: res.how ?? "screen", why: res.why ?? null };
    },
    async getDetail(idOrTerminal: string, options?: { lines?: number }): Promise<ExternalAgentDetail | null> {
      const address = resolveTerminalAddress(idOrTerminal);
      const cached = reducer.getTerminal(address);
      let agent = cached && toExternalAgentRecord(cached, reducer.allTerminals());
      if (!agent) {
        try { agent = toExternalAgentRecord(reducer.upsert(await rpcCall<HerdrTerminal>("terminal.get", { terminal: address })), reducer.allTerminals()); }
        catch (err) {
          if (err instanceof HerdrRpcError && err.kind === "not_found") return null;
          throw err;
        }
      }
      try { const screen = await this.readScreen(address, options); return { agent, screenText: screen.text, screenComplete: screen.complete }; }
      catch (err) {
        if (!(err instanceof HerdrRpcError && err.kind === "not_found")) return { agent };
        reducer.remove(address);
        emitChange({ removedAddress: address });
        return null;
      }
    },
    async send(idOrTerminal: string, optionsOrText: HerdrSendOptions | string): Promise<ExternalAgentSendResult> {
      const options = typeof optionsOrText === "string" ? { text: optionsOrText } : optionsOrText;
      const terminal = inputAddress(idOrTerminal);
      const cached = reducer.getTerminal(terminal);
      if (cached && !options.force && toExternalAgentRecord(cached, reducer.allTerminals()).attention === "blocked") {
        throw new HerdrRpcError(`Terminal ${terminal} is blocked waiting for user input; pass force: true or use sendKeys`, { kind: "blocked" });
      }
      const params: Record<string, unknown> = {
        terminal, text: options.text, force: Boolean(options.force), wait: Boolean(options.wait),
        ...(options.ifStatus ? { if: options.ifStatus } : {}), ...(options.timeoutSec !== undefined ? { timeout: options.timeoutSec } : {}),
      };
      const rpcTimeout = options.wait ? Math.max(callTimeoutMs, ((options.timeoutSec ?? 180) + 5) * 1000) : callTimeoutMs + SEND_HELD_MS;
      const res = await rpcCall<{ turn: number; started?: boolean | null; status?: string | null }>("terminal.send", params, rpcTimeout);
      return { ok: true, turn: res.turn, started: res.started ?? null, status: res.status ?? null };
    },
    async sendKeys(idOrTerminal: string, keys: string[]): Promise<ExternalAgentKeysResult> {
      const res = await rpcCall<{ turn: number; status?: string | null }>("terminal.keys", { terminal: inputAddress(idOrTerminal), keys: keys.map((key) => KEY_NAMES[key] ?? key) });
      return { ok: true, turn: res.turn, status: res.status ?? null };
    },
    async interrupt(idOrTerminal: string, timeoutSec = 10): Promise<ExternalAgentInterruptResult> {
      const res = await rpcCall<{ key: string; outcome: string }>("terminal.interrupt", { terminal: inputAddress(idOrTerminal), timeout: timeoutSec }, Math.max(callTimeoutMs, (timeoutSec + 5) * 1000));
      return { ok: true, key: res.key, outcome: res.outcome };
    },

    async markSeen(idOrTerminal: string, explicitTurn?: number): Promise<void> {
      const terminal = resolveTerminalAddress(idOrTerminal);
      let targetTurn = explicitTurn;
      if (targetTurn === undefined) {
        const cached = reducer.getTerminal(terminal);
        if (cached && typeof cached.turn === "number") targetTurn = cached.turn;
        else targetTurn = typeof reducer.upsert(await rpcCall<HerdrTerminal>("terminal.get", { terminal })).turn === "number"
          ? reducer.getTerminal(terminal)!.turn! : 0;
      }
      await rpcCall<HerdrTerminal>("terminal.label", { terminal, labels: { "herdr.seen": String(targetTurn) } });
      reducer.noteLocalSeen(terminal, targetTurn);
      emitChange({ changedAddress: terminal });
    },

    workersOf(idOrTerminal: string): ExternalAgentRecord[] {
      const lead = resolveTerminalAddress(idOrTerminal), all = reducer.allTerminals();
      return all.filter((each) => leadOf(each) === lead && each.state === "live" && !isWaiter(each)).map((each) => toExternalAgentRecord(each, all));
    },

    async spawn(request: ExternalAgentSpawnRequest, extraLabels: Record<string, string> = {}, command?: readonly string[]): Promise<ExternalAgentSpawnResult> {
      const hostKind = (activeEndpoint ?? resolveEndpoint())?.hostKind ?? "wsl-local";
      const requestedMachine: ExternalAgentMachine = request.machine ?? "wsl";
      let onMachine: string | null = request.on?.trim() || null;
      if (!onMachine) {
        if (hostKind === "win32-bridge" && requestedMachine === "wsl") onMachine = wslMachineName ?? "wsl";
        else if (hostKind === "wsl-local" && requestedMachine === "win32") {
          throw new HerdrRpcError("Cannot spawn a win32 terminal from a WSL-only herdr-core connection", { kind: "invalid_params" });
        }
      }
      const resolveTargetHome = async (): Promise<string | undefined> => {
        if (!onMachine) return homedir();
        const cached = remoteHomeCache.get(onMachine);
        if (cached) return cached;
        try {
          const res = await rpcCall<{ stdout?: string; code?: number }>("machine.exec", { on: onMachine, argv: ["sh", "-c", 'printf %s "$HOME"'], timeout: 5 }, 6_000);
          const home = Buffer.from(res.stdout ?? "", "base64").toString("utf8").trim();
          if (res.code !== 0 || !home.startsWith("/")) return undefined;
          remoteHomeCache.set(onMachine, home);
          return home;
        } catch { return undefined; }
      };
      let effectiveCwd = request.cwd?.trim() || "";
      const inHome = /^~(?:[\\/]+(.*))?$/.exec(effectiveCwd);
      if (inHome || (!effectiveCwd && (onMachine || requestedMachine === "wsl"))) {
        const home = await resolveTargetHome(), rest = inHome?.[1] ?? "";
        // herdr itself starts a terminal in the machine's home when it is given no folder.
        if (!home && rest) throw new HerdrRpcError(`Could not read the home folder of ${onMachine}`, { kind: "unavailable" });
        const sep = !onMachine && requestedMachine === "win32" ? "\\" : "/";
        effectiveCwd = home && rest ? `${home.replace(/[\\/]+$/, "")}${sep}${rest}` : home ?? "";
      }
      const loginShell = requestedMachine === "wsl" && !request.on?.trim();
      const argv = command ? [...(loginShell ? WSL_LOGIN_SHELL : []), ...command]
        : buildSpawnArgv(request, { availableTemplates: await templatesForTarget(onMachine), loginShell });
      const trimmedName = request.name?.trim() || "";
      const validCoreName = /^[a-z0-9][a-z0-9._-]{0,31}$/.test(trimmedName) && !/^t[0-9a-z]+$/.test(trimmedName) &&
        !reducer.allTerminals().some((t) => t.state === "live" && t.name === trimmedName);
      const labels: Record<string, string> = {
        "herdr.seen": "0", ...(trimmedName ? { "herdr.title": trimmedName } : {}),
        ...(request.space ? { "herdr.space": stripMachinePrefix(request.space, onMachine) } : {}),
        ...(request.tab ? { "herdr.tab": stripMachinePrefix(request.tab, onMachine) } : {}),
        ...(request.template?.startsWith("coordinator-") ? { "herdr.role": "coordinator", "herdr.engine": request.template.slice("coordinator-".length) } : {}),
        ...extraLabels,
        ...(request.model || request.effort ? { "herdr.model": modelLabel(request, 0) } : {}),
      };
      const params: Record<string, unknown> = {
        argv, keep: request.keep ?? true, labels, wait: false,
        env: { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "herdr",
          // A template's own command takes these where it names them.
          ...(request.model ? { OMB_MODEL: request.model } : {}), ...(request.effort ? { OMB_EFFORT: request.effort } : {}) },
        ...(effectiveCwd ? { cwd: effectiveCwd } : {}), ...(validCoreName ? { name: trimmedName } : {}), ...(onMachine ? { on: onMachine } : {}),
      };
      let runResult: HerdrTerminal;
      try { runResult = await rpcCall<HerdrTerminal>("terminal.run", params, 65_000); }
      catch (err) {
        if (validCoreName && err instanceof HerdrRpcError && err.kind === "name_taken") {
          const { name: _omit, ...retryParams } = params;
          runResult = await rpcCall<HerdrTerminal>("terminal.run", retryParams, 65_000);
        } else throw err;
      }
      const stored = reducer.upsert(runResult);
      const agent = toExternalAgentRecord(stored, reducer.allTerminals());
      emitChange({ changedAddress: stored.address });
      return { ok: true, agent, terminalId: agent.terminalId, firstMessageSent: runResult.first_message?.sent };
    },

    announceClosing(idsOrTerminals) {
      for (const id of idsOrTerminals) emitChange({ closingAddress: resolveTerminalAddress(id) });
    },

    async closeAgent(idOrTerminal: string): Promise<ExternalAgentCloseResult> {
      const terminal = resolveTerminalAddress(idOrTerminal);
      emitChange({ closingAddress: terminal });
      sizer.detach(terminal);
      let current = reducer.getTerminal(terminal);
      if (!current) {
        try { current = reducer.upsert(await rpcCall<HerdrTerminal>("terminal.get", { terminal })); }
        catch (err) {
          if (!(err instanceof HerdrRpcError && err.kind === "not_found")) throw err;
          emitChange({ removedAddress: terminal });
          return { ok: true, removed: terminal };
        }
      }
      if (current.state !== "finished") {
        if (current.keep !== false) { try { current = reducer.upsert(await rpcCall<HerdrTerminal>("terminal.keep", { terminal, keep: false })); } catch { /* exited */ } }
        try { current = reducer.upsert(await rpcCall<HerdrTerminal>("terminal.kill", { terminal })); } catch { /* exited */ }
      }
      try {
        await rpcCall<{ removed: string }>("terminal.rm", { terminal });
      } catch (err) {
        if (err instanceof HerdrRpcError && err.kind === "live") {
          await new Promise((r) => setTimeout(r, 150));
          try { await rpcCall("terminal.kill", { terminal }); } catch { /* ignore */ }
          await rpcCall<{ removed: string }>("terminal.rm", { terminal });
        } else if (!(err instanceof HerdrRpcError && err.kind === "not_found")) throw err;
      }
      reducer.remove(terminal);
      emitChange({ removedAddress: terminal });
      return { ok: true, removed: terminal };
    },

    async pruneFinished(): Promise<ExternalAgentPruneResult> {
      const res = await rpcCall<{ terminals?: HerdrTerminal[] }>("terminal.list", { all: true });
      const removed: string[] = [];
      for (const term of res.terminals ?? []) {
        if (term.state !== "finished" || hasLed(term.labels)) continue;
        sizer.detach(term.address);
        try { await rpcCall<{ removed: string }>("terminal.rm", { terminal: term.address }); }
        catch (err) { if (!(err instanceof HerdrRpcError && err.kind === "not_found")) continue; }
        reducer.remove(term.address);
        removed.push(term.address);
      }
      for (const removedAddress of removed) emitChange({ removedAddress });
      return { ok: true, removed };
    },

    async resizeAgent(idOrTerminal: string, cols: number, rows: number): Promise<ExternalAgentResizeResult> {
      const terminal = resolveTerminalAddress(idOrTerminal);
      const clampedCols = Math.max(20, Math.min(500, Math.trunc(cols)));
      const clampedRows = Math.max(8, Math.min(300, Math.trunc(rows)));
      const applied = deps.resizeTerminal
        ? await deps.resizeTerminal(terminal, clampedCols, clampedRows)
        : await sizer.resize(activeEndpoint ?? resolveEndpoint(), terminal, clampedCols, clampedRows);
      const cached = reducer.getTerminal(terminal);
      if (cached) { cached.cols = applied.cols; cached.rows = applied.rows; emitChange({ changedAddress: terminal }); }
      return { ok: true, cols: applied.cols, rows: applied.rows };
    },

    async labelAgent(idOrTerminal: string, options: ExternalAgentLabelRequest): Promise<ExternalAgentRecord | null> {
      const terminal = resolveTerminalAddress(idOrTerminal);
      const { machinePrefix } = machineOfAddress(terminal);
      const labels: Record<string, string> = { ...options.labels };
      if (options.title !== undefined) labels["herdr.title"] = options.title.trim();
      if (options.space !== undefined) labels["herdr.space"] = options.space.trim() ? stripMachinePrefix(options.space.trim(), machinePrefix) : "";
      if (options.tab !== undefined) labels["herdr.tab"] = options.tab.trim() ? stripMachinePrefix(options.tab.trim(), machinePrefix) : "";
      if (Object.keys(labels).length > 0) reducer.upsert(await rpcCall<HerdrTerminal>("terminal.label", { terminal, labels }));
      if (typeof options.keep === "boolean") reducer.upsert(await rpcCall<HerdrTerminal>("terminal.keep", { terminal, keep: options.keep }));
      emitChange({ changedAddress: terminal });
      return this.getAgent(terminal);
    },

    async listTemplates(): Promise<ExternalAgentTemplateInfo[]> {
      return (await rpcCall<{ templates?: ExternalAgentTemplateInfo[] }>("templates.list", {})).templates ?? [];
    },

    async listMachines(): Promise<ExternalAgentMachineInfo[]> {
      const list = (await rpcCall<{ machines?: HerdrMachineView[] }>("machine.list", {})).machines ?? [];
      const wslEntry = list.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
      if (wslEntry) wslMachineName = wslEntry.name;
      reducer.setTopology(null, list);
      return list;
    },

    async manageMachine(request: ExternalAgentMachineManageRequest): Promise<ExternalAgentMachineManageResult> {
      if (request.action === "add") {
        const machine = await rpcCall<HerdrMachineView>("machine.add", {
          ...(request.name ? { name: request.name.trim() } : {}), ...(request.target ? { target: request.target.trim() } : {}),
          ...(request.via ? { via: request.via.trim() } : {}), ...(request.temporary !== undefined ? { temporary: request.temporary } : {}),
        }, 30_000);
        return { ok: true, machine, machines: await this.listMachines() };
      }
      const name = request.name?.trim();
      if (!name) throw new HerdrRpcError(`machine.${request.action} requires a machine name`, { kind: "invalid_params" });
      if (request.action === "connect") {
        const machine = await rpcCall<HerdrMachineView>("machine.connect", { machine: name }, 20_000);
        return { ok: true, machine, machines: await this.listMachines() };
      }
      if (request.action === "rm") {
        const res = await rpcCall<{ removed: string }>("machine.rm", { machine: name });
        return { ok: true, removed: res.removed, machines: await this.listMachines() };
      }
      throw new HerdrRpcError(`Unsupported machine action: ${String(request.action)}`, { kind: "invalid_params" });
    },

    subscribe(listener: (event: HerdrChangeEvent) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
