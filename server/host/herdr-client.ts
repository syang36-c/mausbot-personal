/**
 * Client and state reducer for herdr-core (v0.1.22+, OpenRPC 1.3.2 over JSON-RPC 2.0).
 * In plain newline mode, `events.subscribe` converts its stream into a push-only
 * notification feed, so live watching uses a dedicated subscriber connection while
 * imperative commands lazily share a separate request/response connection.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir, userInfo } from "node:os";
import { basename, join, posix, win32 } from "node:path";
import type { Readable } from "node:stream";

import type {
  ExternalAgentAttention, ExternalAgentDetail, ExternalAgentInterruptResult, ExternalAgentKeysResult,
  ExternalAgentMachine, ExternalAgentRecord, ExternalAgentSendResult, ExternalAgentSpawnRequest,
  ExternalAgentSpawnResult, ExternalAgentSubtask,
} from "../../shared/external-agents.ts";

export type HerdrHostKind = "win32-bridge" | "wsl-local";
export type HerdrEndpoint =
  | { kind: "command"; command: string; args: string[]; hostKind: HerdrHostKind }
  | { kind: "socket"; path: string; hostKind: HerdrHostKind };

export interface HerdrTransport {
  writeLine(line: string): void;
  onLine(listener: (line: string) => void): void;
  onClose(listener: (error?: Error) => void): void;
  close(): void;
}

export interface HerdrStatusRecord {
  state: string; kind?: string | null; progress?: number | null; app?: string; title?: string; msg?: string;
}
export interface HerdrForeground { pid: number; name: string; argv: string[]; cwd: string }
export interface HerdrFirstMessage { sent: boolean; reason?: string | null; started?: boolean | null; turn?: number | null }

export interface HerdrTerminal {
  address: string; argv?: string[]; cols?: number; rows?: number; created_ms?: number; finished_ms?: number | null;
  cwd?: string; exit_code?: number | null; signal?: number | null; reason?: string | null; state: string;
  keep?: boolean; labels?: Record<string, string>; name?: string | null; parent?: string | null; pid?: number | null;
  foreground?: HerdrForeground | null; status?: HerdrStatusRecord | null; status_ms?: number | null;
  records?: Record<string, HerdrStatusRecord>; reported?: boolean; template?: string | null; title?: string;
  turn?: number; first_message?: HerdrFirstMessage | null;
}

export interface HerdrMachineView {
  name: string; target: string; id: string; host: string; version: string; state: string; via?: boolean; temporary?: boolean;
}
export interface HerdrHelloResult {
  generation: number; version: string; core: { id: string; name: string }; framed: boolean; methods: string[]; features: string[];
}
export interface HerdrScreenResult { text: string; complete: boolean; how: string; why?: string | null }
export interface HerdrSendOptions { text: string; force?: boolean; ifStatus?: "idle" | "working"; wait?: boolean; timeoutSec?: number }
export interface HerdrListOptions { includeFinished?: boolean; includeShells?: boolean }
export interface HerdrChangeEvent { agents: ExternalAgentRecord[]; changed?: ExternalAgentRecord; removedId?: string; docsChanged?: boolean }

export interface HerdrClientDeps {
  platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean; readDir?: (path: string) => string[];
  endpoint?: HerdrEndpoint | null;
  openTransport?: (endpoint: HerdrEndpoint) => Promise<HerdrTransport> | HerdrTransport;
  callTimeoutMs?: number; reconnectInitialMs?: number; reconnectMaxMs?: number; now?: () => string;
}

export interface HerdrClient {
  start(): Promise<void>; stop(): Promise<void>; close(): Promise<void>;
  isConnected(): boolean; endpoint(): HerdrEndpoint | null;
  getAgents(options?: HerdrListOptions): ExternalAgentRecord[];
  listAgents(options?: HerdrListOptions): Promise<ExternalAgentRecord[]>;
  getAgent(idOrTerminal: string): ExternalAgentRecord | null;
  getDetail(idOrTerminal: string, options?: { lines?: number }): Promise<ExternalAgentDetail | null>;
  readScreen(idOrTerminal: string, options?: { lines?: number }): Promise<HerdrScreenResult>;
  send(idOrTerminal: string, options: HerdrSendOptions | string): Promise<ExternalAgentSendResult>;
  sendKeys(idOrTerminal: string, keys: string[]): Promise<ExternalAgentKeysResult>;
  interrupt(idOrTerminal: string, timeoutSec?: number): Promise<ExternalAgentInterruptResult>;
  markSeen(idOrTerminal: string, seenTurn?: number): Promise<void>;
  spawn(request: ExternalAgentSpawnRequest): Promise<ExternalAgentSpawnResult>;
  subscribe(listener: (event: HerdrChangeEvent) => void): () => void;
}

export class HerdrRpcError extends Error {
  readonly code: number; readonly kind: string; readonly hint?: string;
  constructor(message: string, options: { code?: number; kind?: string; hint?: string } = {}) {
    super(options.hint ? `${message} (${options.hint})` : message);
    this.name = "HerdrRpcError"; this.code = options.code ?? -32000;
    this.kind = options.kind ?? "rpc_error"; this.hint = options.hint;
  }
}

const SHELL_NAMES = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "powershell", "cmd", "elvish", "xonsh", "tcsh", "csh", "ksh", "ion"]);
const INTERPRETER_NAMES = new Set(["node", "bun", "bunx", "deno", "python", "python3", "npx", "pnpm", "yarn", "uv", "uvx", "ruby", "bundle", "env", "sudo", "nice", "time"]);
const PROGRAM_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude", "claude-code": "claude", codex: "codex", agy: "antigravity", antigravity: "antigravity",
  pi: "pi", pig: "pig", opencode: "opencode", cursor: "cursor", "cursor-agent": "cursor", agent: "cursor",
  copilot: "copilot", "github-copilot": "copilot", amp: "amp", grok: "grok", "grok-build": "grok",
  goose: "goose", gemini: "gemini", kimi: "kimi", "kimi-code": "kimi", kimicodecli: "kimi",
  kiro: "kiro", "kiro-cli": "kiro", hermes: "hermes", crush: "crush", omp: "omp", "oh-my-pi": "omp", qoder: "qoder", qodercli: "qoder",
};
const WORKER_TEMPLATES: Readonly<Record<string, string>> = {
  claude: "claude-worker", codex: "codex-worker", agy: "agy-worker", antigravity: "agy-worker",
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

/** Classifies a terminal's active program from OSC 7501 `app` or foreground `argv`. */
export function classifyHerdrProgram(statusApp: string | null | undefined, argv: ReadonlyArray<string>): string {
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

/** Builds `terminal.run` argv with `codex --no-daemon` and `agy -i` safeguards. */
export function buildSpawnArgv(
  request: ExternalAgentSpawnRequest,
  options: { availableTemplates?: ReadonlySet<string> } = {},
): string[] {
  const task = request.task?.trim() || undefined;
  const explicitTemplate = request.template?.trim() || undefined;
  if (explicitTemplate) return task ? [explicitTemplate, task] : [explicitTemplate];
  const rawProgram = request.program.trim();
  if (!rawProgram || rawProgram === "shell") return [];
  const normalized = PROGRAM_ALIASES[rawProgram.toLowerCase()] ?? rawProgram;
  const tpl = WORKER_TEMPLATES[rawProgram.toLowerCase()] ?? WORKER_TEMPLATES[normalized];
  if (task && tpl && options.availableTemplates?.has(tpl)) return [tpl, task];

  const parts = rawProgram.split(/\s+/).filter(Boolean);
  const head = executableStem(parts[0] ?? rawProgram).toLowerCase();
  if (head === "codex" || normalized === "codex") {
    const argv = parts[0]?.toLowerCase() === "codex" ? [...parts] : ["codex", ...parts.slice(1)];
    if (!argv.includes("--no-daemon")) argv.splice(1, 0, "--no-daemon");
    if (request.model && !argv.includes("--model") && !argv.includes("-m")) argv.push("--model", request.model);
    return task ? [...argv, task] : argv;
  }
  if (head === "agy" || normalized === "antigravity") {
    const argv = head === "agy" ? [...parts] : ["agy", ...parts.slice(1)];
    if (request.model && !argv.includes("--model")) argv.push("--model", request.model);
    return task && !argv.includes("-i") ? [...argv, "-i", task] : argv;
  }
  if (head === "claude" || normalized === "claude") {
    const argv = head === "claude" ? [...parts] : ["claude", ...parts.slice(1)];
    if (request.model && !argv.includes("--model")) argv.push("--model", request.model);
    return task ? [...argv, task] : argv;
  }
  return task ? [...parts, task] : [...parts];
}

/** Discovers the preferred herdr-core endpoint on Windows or WSL. */
export function discoverHerdrEndpoint(
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean; readDir?: (p: string) => string[] } = {},
): HerdrEndpoint | null {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  const listDir = options.readDir ?? ((dir: string) => { try { return readdirSync(dir); } catch { return []; } });

  const explicitSocket = env.HC_SOCKET?.trim();
  if (explicitSocket) return { kind: "socket", path: explicitSocket, hostKind: platform === "win32" ? "win32-bridge" : "wsl-local" };
  const explicitBin = env.HERDR_CORE_BIN?.trim() || env.HC_BIN?.trim();
  if (explicitBin && exists(explicitBin)) {
    const isExe = explicitBin.toLowerCase().endsWith(".exe") || platform === "win32";
    return { kind: "command", command: explicitBin, args: ["connect"], hostKind: isExe ? "win32-bridge" : "wsl-local" };
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || win32.join(env.USERPROFILE || homedir(), "AppData", "Local");
    for (const binName of ["hc.exe", "herdr-core.exe"]) {
      const candidate = win32.join(localAppData, "Programs", "herdr-core", binName);
      if (exists(candidate)) return { kind: "command", command: candidate, args: ["connect"], hostKind: "win32-bridge" };
    }
    const username = env.USERNAME || safeUsername();
    if (username) {
      const pipe = `\\\\.\\pipe\\herdr-core-${username}-${env.HC_SESSION?.trim() || "default"}.sock`;
      if (exists(pipe)) return { kind: "socket", path: pipe, hostKind: "win32-bridge" };
    }
    return null;
  }
  const wslInterop = Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || exists("/proc/sys/fs/binfmt_misc/WSLInterop");
  if (wslInterop && exists("/mnt/c/Users")) {
    const skip = new Set(["Public", "Default", "Default User", "All Users"]);
    for (const user of ["admin", ...listDir("/mnt/c/Users").filter((u) => u !== "admin" && !skip.has(u))]) {
      for (const binName of ["hc.exe", "herdr-core.exe"]) {
        const winBin = posix.join("/mnt/c/Users", user, "AppData/Local/Programs/herdr-core", binName);
        if (exists(winBin)) return { kind: "command", command: winBin, args: ["connect"], hostKind: "win32-bridge" };
      }
    }
  }
  const home = env.HOME || homedir();
  for (const binName of ["hc", "herdr-core"]) {
    const localBin = join(home, ".local", "bin", binName);
    if (exists(localBin)) return { kind: "command", command: localBin, args: ["connect"], hostKind: "wsl-local" };
  }
  const runtimeDir = env.XDG_RUNTIME_DIR?.trim() || (typeof process.getuid === "function" ? `/run/user/${process.getuid()}` : "");
  if (runtimeDir) {
    const sock = posix.join(runtimeDir, "herdr-core", `${env.HC_SESSION?.trim() || "default"}.sock`);
    if (exists(sock)) return { kind: "socket", path: sock, hostKind: "wsl-local" };
  }
  return null;
}

function safeUsername(): string { try { return userInfo().username; } catch { return ""; } }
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
    terminalsChanged: boolean; docsChanged: boolean; changedAddress?: string; removedAddress?: string;
  } {
    const method = typeof message.method === "string" ? message.method : "";
    const params = message.params && typeof message.params === "object" ? (message.params as Record<string, unknown>) : {};
    if (method === "missed") {
      this.highSeen.clear();
      this.reset({ seq: typeof params.seq === "number" ? params.seq : this.seq, terminals: Array.isArray(params.terminals) ? (params.terminals as HerdrTerminal[]) : [] });
      return { terminalsChanged: true, docsChanged: true };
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
      const existed = this.terminals.delete(address);
      this.highSeen.delete(address);
      return { terminalsChanged: existed, docsChanged: false, ...(existed ? { removedAddress: address } : {}) };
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
        current.state = kind === "lost" ? "live" : "finished";
        if (kind === "lost") current.pid = null;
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

function wireLineStream(readable: Readable, writeRaw: (t: string) => void, disposeRaw: () => void) {
  const lineListeners: Array<(line: string) => void> = [];
  const closeListeners: Array<(error?: Error) => void> = [];
  let buffer = "";
  let closed = false;
  readable.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.length > 0) for (const cb of lineListeners) cb(line);
    }
  });
  return {
    transport: {
      writeLine(line: string) { if (!closed) writeRaw(line.endsWith("\n") ? line : `${line}\n`); },
      onLine(cb: (line: string) => void) { lineListeners.push(cb); },
      onClose(cb: (err?: Error) => void) { closeListeners.push(cb); },
      close() { closed = true; disposeRaw(); },
    } satisfies HerdrTransport,
    emitClose(err?: Error) {
      if (closed) return;
      closed = true;
      for (const cb of closeListeners) cb(err);
    },
  };
}

function defaultOpenTransport(endpoint: HerdrEndpoint): Promise<HerdrTransport> {
  if (endpoint.kind === "socket") {
    return new Promise((resolve, reject) => {
      const socket = createConnection(endpoint.path);
      let settled = false;
      const { transport, emitClose } = wireLineStream(socket, (s) => socket.write(s), () => socket.destroy());
      socket.once("connect", () => { settled = true; resolve(transport); });
      socket.on("error", (err) => { if (!settled) { settled = true; reject(err); } else emitClose(err); });
      socket.on("close", () => emitClose());
    });
  }
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try { child = spawn(endpoint.command, endpoint.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); }
    catch (err) { reject(err); return; }
    let stderrBuf = "";
    let spawned = false;
    child.stderr?.on("data", (chunk: Buffer) => { if (stderrBuf.length < 16_384) stderrBuf += chunk.toString("utf8"); });
    const { transport, emitClose } = wireLineStream(
      child.stdout!,
      (s) => { if (child.stdin && !child.stdin.destroyed) child.stdin.write(s); },
      () => { try { child.stdin?.end(); child.kill(); } catch { /* exited */ } },
    );
    child.once("error", (err) => { if (!spawned) reject(err); else emitClose(err); });
    child.once("spawn", () => { spawned = true; resolve(transport); });
    child.once("close", (code) => emitClose(code && code !== 0 ? new Error(stderrBuf.trim() || `hc connect exited with code ${code}`) : undefined));
  });
}

class JsonRpcLineSession {
  private readonly transport: HerdrTransport;
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private notificationHandler: ((msg: Record<string, unknown>) => void) | null = null;
  private closeHandler: ((error?: Error) => void) | null = null;

  constructor(transport: HerdrTransport) {
    this.transport = transport;
    this.transport.onLine((line) => this.handleLine(line));
    this.transport.onClose((err) => this.handleClose(err));
  }
  isClosed(): boolean { return this.closed; }
  onNotification(handler: (msg: Record<string, unknown>) => void): void { this.notificationHandler = handler; }
  onClose(handler: (error?: Error) => void): void { this.closeHandler = handler; }

  call<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<T> {
    if (this.closed) return Promise.reject(new HerdrRpcError(`${method}: connection closed`, { kind: "unavailable" }));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HerdrRpcError(`${method}: timed out after ${timeoutMs}ms`, { kind: "timeout" }));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.transport.writeLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(new HerdrRpcError("herdr connection closed", { kind: "unavailable" }));
    this.transport.close();
  }

  private handleLine(line: string): void {
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(line) as Record<string, unknown>; } catch { return; }
    if (typeof parsed.id === "number") {
      const entry = this.pending.get(parsed.id);
      if (!entry) return;
      this.pending.delete(parsed.id);
      clearTimeout(entry.timer);
      if (parsed.error && typeof parsed.error === "object") {
        const errObj = parsed.error as Record<string, unknown>;
        const dataObj = errObj.data && typeof errObj.data === "object" ? (errObj.data as Record<string, unknown>) : {};
        entry.reject(new HerdrRpcError(typeof errObj.message === "string" ? errObj.message : "herdr-core RPC failed", {
          code: typeof errObj.code === "number" ? errObj.code : -32000,
          kind: typeof dataObj.kind === "string" ? dataObj.kind : "rpc_error",
          hint: typeof dataObj.hint === "string" ? dataObj.hint : undefined,
        }));
      } else entry.resolve(parsed.result);
      return;
    }
    this.notificationHandler?.(parsed);
  }

  private handleClose(error?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(error ?? new HerdrRpcError("lost connection to herdr-core", { kind: "unavailable" }));
    this.closeHandler?.(error);
  }

  private rejectAll(error: Error): void {
    for (const [, entry] of this.pending) { clearTimeout(entry.timer); entry.reject(error); }
    this.pending.clear();
  }
}

export function createHerdrClient(deps: HerdrClientDeps = {}): HerdrClient {
  const callTimeoutMs = deps.callTimeoutMs ?? 10_000;
  const reconnectInitialMs = deps.reconnectInitialMs ?? 500;
  const reconnectMaxMs = deps.reconnectMaxMs ?? 15_000;
  const openTransport = deps.openTransport ?? defaultOpenTransport;
  const nowIso = deps.now ?? (() => new Date().toISOString());

  const reducer = new HerdrEventReducer();
  const listeners = new Set<(event: HerdrChangeEvent) => void>();
  const localTemplates = new Set<string>();
  const remoteTemplateCache = new Map<string, Set<string>>();

  let activeEndpoint: HerdrEndpoint | null = null;
  let subSession: JsonRpcLineSession | null = null;
  let rpcSession: JsonRpcLineSession | null = null;
  let rpcConnecting: Promise<JsonRpcLineSession> | null = null;
  let wslMachineName: string | null = null;
  let running = false;
  let connected = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelay = reconnectInitialMs;

  const resolveEndpoint = (): HerdrEndpoint | null =>
    deps.endpoint !== undefined ? deps.endpoint : discoverHerdrEndpoint({ platform: deps.platform, env: deps.env, exists: deps.exists, readDir: deps.readDir });

  function machineOfAddress(address: string): { machine: ExternalAgentMachine; machinePrefix: string | null; localTerminalId: string } {
    const hostKind = activeEndpoint?.hostKind ?? "wsl-local";
    if (address.includes("/")) {
      const slash = address.indexOf("/");
      const prefix = address.slice(0, slash);
      const localTerminalId = address.slice(slash + 1);
      return { machine: prefix === (wslMachineName ?? "wsl") || prefix.toLowerCase().startsWith("wsl") ? "wsl" : "win32", machinePrefix: prefix, localTerminalId };
    }
    return { machine: hostKind === "win32-bridge" ? "win32" : "wsl", machinePrefix: null, localTerminalId: address };
  }

  const agentIdFor = (machine: ExternalAgentMachine, localId: string) => `herdr:${machine}:${localId}`;

  function resolveTerminalAddress(idOrTerminal: string): string {
    const trimmed = idOrTerminal.trim();
    const hostKind = activeEndpoint?.hostKind ?? "wsl-local";
    const wslPrefix = wslMachineName ?? "wsl";
    if (trimmed.startsWith("herdr:")) {
      const parts = trimmed.split(":");
      if (parts.length >= 3) {
        const localId = parts.slice(2).join(":");
        return parts[1] === "wsl" && hostKind === "win32-bridge" ? `${wslPrefix}/${localId}` : localId;
      }
    }
    if (hostKind === "wsl-local" && trimmed.startsWith(`${wslPrefix}/`)) return trimmed.slice(wslPrefix.length + 1);
    if (hostKind === "win32-bridge" && !trimmed.includes("/") && !reducer.getTerminal(trimmed) && reducer.getTerminal(`${wslPrefix}/${trimmed}`)) {
      return `${wslPrefix}/${trimmed}`;
    }
    return trimmed;
  }

  function toExternalAgentRecord(terminal: HerdrTerminal, allTerminals: ReadonlyArray<HerdrTerminal>): ExternalAgentRecord {
    const { machine, machinePrefix, localTerminalId } = machineOfAddress(terminal.address);
    const activeArgv = terminal.foreground?.argv?.length ? terminal.foreground.argv : (terminal.argv ?? []);
    const program = classifyHerdrProgram(terminal.status?.app, activeArgv);
    const { attention, blockedKind, seenTurn, unreadDone } = deriveHerdrAttention(terminal, reducer.seenTurnOf(terminal.address));
    const cwd = terminal.foreground?.cwd || terminal.cwd || undefined;
    const whereLabel = terminal.labels?.where?.trim() || undefined;
    const workspace = whereLabel || folderLeaf(cwd);

    const cleanedTitle = cleanTerminalTitle(terminal.title);
    const usableScreenTitle = isGenericShellTitle(cleanedTitle, terminal.address) ? "" : cleanedTitle;
    const statusTitle = terminal.status?.title?.trim() || "";
    const statusMsg = terminal.status?.msg?.trim() || "";
    const shortMsg = statusMsg.split(/\r?\n/)[0]?.replace(/[*#`]+/g, "").trim().slice(0, 80) ?? "";
    const title =
      terminal.name?.trim() || usableScreenTitle || statusTitle ||
      (program === "antigravity" && shortMsg ? shortMsg : "") || whereLabel || `${program} (${terminal.address})`;
    const statusMessage = statusMsg || statusTitle || (terminal.state === "finished" && terminal.reason ? terminal.reason : undefined);

    const subtasks: ExternalAgentSubtask[] = [];
    if (terminal.records) {
      for (const [subId, rec] of Object.entries(terminal.records)) {
        subtasks.push({ id: subId, state: rec.state, ...(rec.title ? { title: rec.title } : {}), ...(rec.msg ? { message: rec.msg } : {}) });
      }
    }
    for (const child of allTerminals) {
      if (child.parent === terminal.address && child.state === "live") {
        subtasks.push({
          id: child.address, state: child.status?.state ?? "working",
          title: child.name || child.template || child.title || child.address,
          ...(child.status?.msg ? { message: child.status.msg } : {}),
        });
      }
    }

    const updatedMs = terminal.finished_ms ?? terminal.status_ms ?? terminal.created_ms;
    const updatedAt = typeof updatedMs === "number" && updatedMs > 0 ? new Date(updatedMs).toISOString() : nowIso();
    const isLive = terminal.state === "live" && terminal.reason !== "spawn_pending";
    const pid = terminal.foreground?.pid ?? terminal.pid ?? undefined;
    const canonicalTerminalId = machine === "wsl" ? `${wslMachineName ?? "wsl"}/${localTerminalId}` : localTerminalId;

    return {
      id: agentIdFor(machine, localTerminalId), source: "herdr", machine, program, title, attention,
      ...(blockedKind ? { blockedKind } : {}),
      ...(statusMessage ? { statusMessage } : {}),
      ...(cwd ? { cwd } : {}),
      ...(workspace ? { workspace } : {}),
      ...(typeof pid === "number" ? { pid } : {}),
      terminalId: activeEndpoint?.hostKind === "wsl-local" ? localTerminalId : canonicalTerminalId,
      ...(terminal.labels?.["herdr.space"] ? { space: qualifyWithMachine(terminal.labels["herdr.space"], machinePrefix) } : {}),
      ...(terminal.labels?.["herdr.tab"] ? { tab: qualifyWithMachine(terminal.labels["herdr.tab"], machinePrefix) } : {}),
      turn: typeof terminal.turn === "number" ? terminal.turn : 0,
      ...(seenTurn !== undefined ? { seenTurn } : {}),
      unreadDone,
      ...(subtasks.length > 0 ? { subtasks } : {}),
      updatedAt, canSend: isLive, canKeys: isLive, canInterrupt: isLive,
    };
  }

  function filterAndProject(terminals: ReadonlyArray<HerdrTerminal>, options: HerdrListOptions = {}): ExternalAgentRecord[] {
    const includeFinished = options.includeFinished ?? false;
    const includeShells = options.includeShells ?? true;
    const records: ExternalAgentRecord[] = [];
    for (const terminal of terminals) {
      if (!includeFinished && terminal.state !== "live") continue;
      const projected = toExternalAgentRecord(terminal, terminals);
      if (!includeShells && projected.program === "shell" && !terminal.reported) continue;
      records.push(projected);
    }
    return records;
  }

  function emitChange(info: { changedAddress?: string; removedAddress?: string; docsChanged?: boolean }): void {
    if (listeners.size === 0) return;
    const allTerminals = reducer.allTerminals();
    const changedTerm = info.changedAddress ? reducer.getTerminal(info.changedAddress) : null;
    const removedId = info.removedAddress
      ? (() => { const m = machineOfAddress(info.removedAddress!); return agentIdFor(m.machine, m.localTerminalId); })()
      : undefined;
    const payload: HerdrChangeEvent = {
      agents: filterAndProject(allTerminals),
      ...(changedTerm ? { changed: toExternalAgentRecord(changedTerm, allTerminals) } : {}),
      ...(removedId ? { removedId } : {}),
      ...(info.docsChanged ? { docsChanged: true } : {}),
    };
    for (const listener of listeners) listener(payload);
  }

  async function ensureRpcSession(): Promise<JsonRpcLineSession> {
    if (rpcSession && !rpcSession.isClosed()) return rpcSession;
    if (rpcConnecting) return rpcConnecting;
    const endpoint = activeEndpoint ?? resolveEndpoint();
    if (!endpoint) throw new HerdrRpcError("herdr-core is not installed or running", { kind: "unavailable" });
    activeEndpoint = endpoint;
    rpcConnecting = (async () => {
      const session = new JsonRpcLineSession(await openTransport(endpoint));
      session.onClose(() => { if (rpcSession === session) rpcSession = null; });
      await session.call<HerdrHelloResult>("hello", { generation: 1 }, callTimeoutMs);
      rpcSession = session;
      return session;
    })();
    try { return await rpcConnecting; } finally { rpcConnecting = null; }
  }

  const rpcCall = async <T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = callTimeoutMs): Promise<T> =>
    (await ensureRpcSession()).call<T>(method, params, timeoutMs);

  function scheduleReconnect(): void {
    if (!running || reconnectTimer) return;
    const waitMs = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, reconnectMaxMs);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; if (running) void connectSubscriber(); }, waitMs);
    reconnectTimer.unref?.();
  }

  async function connectSubscriber(): Promise<void> {
    const endpoint = resolveEndpoint();
    activeEndpoint = endpoint;
    if (!endpoint) { connected = false; scheduleReconnect(); return; }
    let session: JsonRpcLineSession | null = null;
    try {
      const transport = await openTransport(endpoint);
      if (!running) { transport.close(); return; }
      session = new JsonRpcLineSession(transport);
      subSession = session;
      session.onClose(() => { if (subSession === session) { subSession = null; connected = false; scheduleReconnect(); } });
      session.onNotification((msg) => {
        const outcome = reducer.applyNotification(msg);
        if (outcome.terminalsChanged || outcome.docsChanged) emitChange(outcome);
      });

      const hello = await session.call<HerdrHelloResult>("hello", { generation: 1 }, callTimeoutMs);
      const machines = hello.methods?.includes("machine.list")
        ? ((await session.call<{ machines?: HerdrMachineView[] }>("machine.list", {}, callTimeoutMs)).machines ?? [])
        : [];
      const wslEntry = machines.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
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
      connected = true;
      reconnectDelay = reconnectInitialMs;
      emitChange({});
    } catch {
      session?.close();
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
    running = false; connected = false;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    subSession?.close(); subSession = null; rpcSession?.close(); rpcSession = null;
  }

  return {
    async start(): Promise<void> { if (!running) { running = true; await connectSubscriber(); } },
    stop, close: stop, isConnected: () => connected,
    endpoint: () => activeEndpoint ?? resolveEndpoint(),
    getAgents: (options) => filterAndProject(reducer.allTerminals(), options),

    async listAgents(options?: HerdrListOptions): Promise<ExternalAgentRecord[]> {
      if (connected) return filterAndProject(reducer.allTerminals(), options);
      try {
        const res = await rpcCall<{ terminals?: HerdrTerminal[]; machines?: HerdrMachineView[] }>("terminal.list", { all: Boolean(options?.includeFinished) });
        if (res.machines) {
          const wslEntry = res.machines.find((m) => m.name.toLowerCase() === "wsl" || (m.via && m.target.toLowerCase().includes("wsl.exe")));
          if (wslEntry) wslMachineName = wslEntry.name;
          reducer.setTopology(null, res.machines);
        }
        const list = res.terminals ?? [];
        for (const t of list) reducer.upsert(t);
        return filterAndProject(list, options);
      } catch { return []; }
    },

    getAgent(idOrTerminal: string): ExternalAgentRecord | null {
      const terminal = reducer.getTerminal(resolveTerminalAddress(idOrTerminal));
      return terminal ? toExternalAgentRecord(terminal, reducer.allTerminals()) : null;
    },

    async readScreen(idOrTerminal: string, options?: { lines?: number }): Promise<HerdrScreenResult> {
      const res = await rpcCall<{ text: string; complete: boolean; how: string; why?: string | null }>("terminal.read", { terminal: resolveTerminalAddress(idOrTerminal), lines: options?.lines ?? 120 });
      return { text: res.text ?? "", complete: Boolean(res.complete), how: res.how ?? "screen", why: res.why ?? null };
    },

    async getDetail(idOrTerminal: string, options?: { lines?: number }): Promise<ExternalAgentDetail | null> {
      const address = resolveTerminalAddress(idOrTerminal);
      let agent = this.getAgent(address);
      if (!agent) {
        try { agent = toExternalAgentRecord(reducer.upsert(await rpcCall<HerdrTerminal>("terminal.get", { terminal: address })), reducer.allTerminals()); }
        catch { return null; }
      }
      try {
        const screen = await this.readScreen(address, options);
        return { agent, screenText: screen.text, screenComplete: screen.complete };
      } catch { return agent.attention === "finished" ? { agent } : null; }
    },

    async send(idOrTerminal: string, optionsOrText: HerdrSendOptions | string): Promise<ExternalAgentSendResult> {
      const options = typeof optionsOrText === "string" ? { text: optionsOrText } : optionsOrText;
      const terminal = resolveTerminalAddress(idOrTerminal);
      const cached = reducer.getTerminal(terminal);
      if (cached && !options.force && deriveHerdrAttention(cached, reducer.seenTurnOf(terminal)).attention === "blocked") {
        throw new HerdrRpcError(`Terminal ${terminal} is blocked waiting for user input; pass force: true or use sendKeys`, { kind: "blocked" });
      }
      const params: Record<string, unknown> = {
        terminal, text: options.text, force: Boolean(options.force), wait: Boolean(options.wait),
        ...(options.ifStatus ? { if: options.ifStatus } : {}),
        ...(options.timeoutSec !== undefined ? { timeout: options.timeoutSec } : {}),
      };
      const rpcTimeout = options.wait ? Math.max(callTimeoutMs, ((options.timeoutSec ?? 180) + 5) * 1000) : callTimeoutMs;
      const res = await rpcCall<{ turn: number; started?: boolean | null; status?: string | null }>("terminal.send", params, rpcTimeout);
      return { ok: true, turn: res.turn, started: res.started ?? null, status: res.status ?? null };
    },

    async sendKeys(idOrTerminal: string, keys: string[]): Promise<ExternalAgentKeysResult> {
      const res = await rpcCall<{ turn: number; status?: string | null }>("terminal.keys", { terminal: resolveTerminalAddress(idOrTerminal), keys });
      return { ok: true, turn: res.turn, status: res.status ?? null };
    },

    async interrupt(idOrTerminal: string, timeoutSec = 10): Promise<ExternalAgentInterruptResult> {
      const res = await rpcCall<{ key: string; outcome: string }>(
        "terminal.interrupt", { terminal: resolveTerminalAddress(idOrTerminal), timeout: timeoutSec }, Math.max(callTimeoutMs, (timeoutSec + 5) * 1000),
      );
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

    async spawn(request: ExternalAgentSpawnRequest): Promise<ExternalAgentSpawnResult> {
      const hostKind = (activeEndpoint ?? resolveEndpoint())?.hostKind ?? "wsl-local";
      const requestedMachine: ExternalAgentMachine = request.machine ?? "wsl";
      let onMachine: string | null = null;
      if (hostKind === "win32-bridge" && requestedMachine === "wsl") onMachine = wslMachineName ?? "wsl";
      else if (hostKind === "wsl-local" && requestedMachine === "win32") {
        throw new HerdrRpcError("Cannot spawn a win32 terminal from a WSL-only herdr-core connection", { kind: "invalid_params" });
      }
      const argv = buildSpawnArgv(request, { availableTemplates: await templatesForTarget(onMachine) });
      const labels: Record<string, string> = {
        "herdr.seen": "0",
        ...(request.space ? { "herdr.space": stripMachinePrefix(request.space, onMachine) } : {}),
        ...(request.tab ? { "herdr.tab": stripMachinePrefix(request.tab, onMachine) } : {}),
      };
      const params: Record<string, unknown> = {
        argv, keep: true, labels, wait: false,
        env: { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "herdr" },
        ...(request.cwd ? { cwd: request.cwd } : {}),
        ...(request.name ? { name: request.name } : {}),
        ...(onMachine ? { on: onMachine } : {}),
      };
      const runResult = await rpcCall<HerdrTerminal>("terminal.run", params, 65_000);
      const stored = reducer.upsert(runResult);
      const agent = toExternalAgentRecord(stored, reducer.allTerminals());
      emitChange({ changedAddress: stored.address });
      return { ok: true, agent, terminalId: agent.terminalId, firstMessageSent: runResult.first_message?.sent };
    },

    subscribe(listener: (event: HerdrChangeEvent) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
