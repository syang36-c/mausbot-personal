/** Unified host coordinator combining Herdr Core, Desktop Antigravity, and standalone Claude/Codex sessions. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  cleanExternalAgentTitle, DEFAULT_EXTERNAL_DESKTOP_PROVIDERS,
  type ExternalAgentAdoptRequest, type ExternalAgentAdoptResult, type ExternalAgentCloseResult,
  type ExternalAgentDetail, type ExternalAgentInterruptResult, type ExternalAgentKeysRequest,
  type ExternalAgentKeysResult, type ExternalAgentLabelRequest, type ExternalAgentMachine,
  type ExternalAgentMachineInfo, type ExternalAgentMachineManageRequest, type ExternalAgentMachineManageResult,
  type ExternalAgentPasteImageRequest, type ExternalAgentPasteImageResult, type ExternalAgentPruneResult,
  type ExternalAgentRecord, type ExternalAgentResizeRequest, type ExternalAgentResizeResult,
  type ExternalAgentSeenRequest, type ExternalAgentSendRequest, type ExternalAgentSendResult,
  type ExternalAgentsListResponse, type ExternalAgentSpawnRequest, type ExternalAgentSpawnResult,
  type ExternalAgentStep, type ExternalAgentTemplateInfo, type ExternalAgentTargetBinding, type ExternalAgentUpdatedEvent,
  type ExternalDesktopProvidersConfig, type AgySwarmSnapshot,
} from "../../shared/external-agents.ts";
import { extractBlockedPrompt, extractOpenMenu, type ExternalAgentPromptOption } from "../../shared/prompt-options.ts";
import type { AttachedAgentBridge } from "../drivers/attached-agent.ts";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";
import { createAgentCommands } from "./agent-commands.ts";
import { formatAgyConversationTitle, newestMessage } from "./adapters/agy-transcript.ts";
import { AGY_AGENT_ID_PREFIX, createAgyDesktopAdapter, type AgyDesktopAdapter, type AgyDesktopAdapterDeps, type AgyListResult } from "./adapters/agy-desktop.ts";
import { createTerminalRestore } from "./terminal-restore.ts";
import { createTerminalWaits, type TerminalWaitFrame } from "./terminal-waits.ts";
import {
  CLAUDE_STANDALONE_PREFIX, CODEX_STANDALONE_PREFIX,
  createClaudeCodexSessionsAdapter, type ClaudeCodexSessionsAdapter,
} from "./adapters/claude-codex-sessions.ts";
import { createHerdrClient, HerdrRpcError, type HerdrClient } from "./herdr-client.ts";
import { stageClipboardPasteImage } from "./herdr-fs-resolve.ts";
import { createHerdrWorkspaceHost, type HerdrWorkspaceHost } from "./herdr-workspace.ts";

/** The row of a question that takes typed text. */
const TYPING_ROW_RE = /\btype something\b/i;

/** The options on a terminal's screen: a prompt it waits on, or a menu left open while it is not working. */
function optionsShown({ attention }: ExternalAgentRecord, screenText = ""): ExternalAgentPromptOption[] {
  if (attention === "blocked") return extractBlockedPrompt(screenText).options;
  return attention === "working" || attention === "finished" ? [] : extractOpenMenu(screenText);
}

export interface AdoptedBindingEntry {
  botId: string;
  threadId: string;
  binding: ExternalAgentTargetBinding;
}

export interface ExternalAgentsHostDeps {
  herdr?: HerdrClient; workspace?: HerdrWorkspaceHost; agy?: AgyDesktopAdapter; agyDeps?: Partial<AgyDesktopAdapterDeps>;
  sessions?: ClaudeCodexSessionsAdapter;
  enabled?: boolean; pollMs?: number; dataDir?: string; clipboardTempDir?: string; platform?: NodeJS.Platform; wslDistro?: string;
  initialProviders?: Partial<ExternalDesktopProvidersConfig>;
  adoptedBindings?: () => ReadonlyArray<AdoptedBindingEntry>;
  rawUserText?: (threadId: string) => string | undefined;
  adoptIntoStore?: (agent: ExternalAgentRecord, binding: ExternalAgentTargetBinding, req: ExternalAgentAdoptRequest) => ExternalAgentAdoptResult;
  onBroadcast?: (event: ExternalAgentUpdatedEvent) => void;
  /** What phones are told of terminals that wait for the person. */
  onWait?: (frame: TerminalWaitFrame) => void;
}

export interface ExternalAgentsHost extends Omit<ExternalAgentsRouteHost, "markSeen">, Omit<AttachedAgentBridge, "markSeen" | "readDetail"> {
  markSeen(id: string, req?: number | ExternalAgentSeenRequest): Promise<{ ok: boolean }>;
  getProviders(): Promise<{ providers: ExternalDesktopProvidersConfig }>;
  updateProviders(patch: Partial<ExternalDesktopProvidersConfig>): Promise<{ ok: boolean; providers: ExternalDesktopProvidersConfig }>;
  pasteImage(id: string, req: ExternalAgentPasteImageRequest): Promise<ExternalAgentPasteImageResult>;
  closeAgent(id: string): Promise<ExternalAgentCloseResult>;
  pruneFinished(): Promise<ExternalAgentPruneResult>;
  resizeAgent(id: string, req: ExternalAgentResizeRequest): Promise<ExternalAgentResizeResult>;
  labelAgent(id: string, req: ExternalAgentLabelRequest): Promise<{ ok: boolean; agent?: ExternalAgentRecord | null }>;
  listTemplates(): Promise<{ templates: ExternalAgentTemplateInfo[] }>;
  listMachines(): Promise<{ machines: ExternalAgentMachineInfo[] }>;
  manageMachine(req: ExternalAgentMachineManageRequest): Promise<ExternalAgentMachineManageResult>;
  listSpaces: HerdrWorkspaceHost["listSpaces"];
  createSpace: HerdrWorkspaceHost["createSpace"];
  updateSpace: HerdrWorkspaceHost["updateSpace"];
  deleteSpace: HerdrWorkspaceHost["deleteSpace"];
  createWorktreeSpace: HerdrWorkspaceHost["createWorktreeSpace"];
  listDirectory: HerdrWorkspaceHost["listDirectory"];
  resolveFile: HerdrWorkspaceHost["resolveFile"];
  readFileContent: HerdrWorkspaceHost["readFileContent"];
  writeFileContent: HerdrWorkspaceHost["writeFileContent"];
  writeCoordinatorRules: HerdrWorkspaceHost["writeCoordinatorRules"];
  readRawFile: HerdrWorkspaceHost["readRawFile"];
  revealInExplorer: HerdrWorkspaceHost["revealInExplorer"];
  inspectProjectContext: HerdrWorkspaceHost["inspectProjectContext"];
  getGitChanges: HerdrWorkspaceHost["getGitChanges"];
  getGitDiff: HerdrWorkspaceHost["getGitDiff"];
  start(): Promise<void>;
  close(): Promise<void>;
  /** The ids of the latest terminal waits that ended. */
  endedWaits(): readonly string[];
}

interface CorrelationCacheEntry {
  at: number;
  turn: number | undefined;
  pid?: number;
  title?: string;
  statusMessage?: string;
  sessionId?: string | null;
  costUsd?: number;
  tokensUsed?: number;
  said?: string;
}
interface PersistedSeenEntry { turn?: number; updatedAt?: string; }

const CORRELATION_TTL_MS = 10_000;
const AGY_CLI_DETAIL_CACHE_TTL_MS = 5_000;
const POLL_NO_LISTENERS_MS = 45_000;
const POLL_IDLE_LISTENERS_MS = 15_000;
const POLL_ACTIVE_LISTENERS_MS = 6_000;
const UNREAD_SEED_WINDOW_MS = 12 * 3600 * 1000;

function normalizeProvidersConfig(raw: unknown): ExternalDesktopProvidersConfig {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    agyDesktop: typeof rec.agyDesktop === "boolean" ? rec.agyDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.agyDesktop,
    codexDesktop: typeof rec.codexDesktop === "boolean" ? rec.codexDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.codexDesktop,
    claudeDesktop: typeof rec.claudeDesktop === "boolean" ? rec.claudeDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.claudeDesktop,
  };
}

function bestEffortClaudeCompaction(screen: string): boolean {
  const lines = screen.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const last = lines.at(-1);
  const prompt = lines.findLastIndex((line, i) => line.startsWith("❯") && lines[i - 1]?.startsWith("──"));
  const status = last?.includes("esc to interrupt") || last?.startsWith("──") ? lines[prompt - 2] : last;
  return /^[·✢✳✶✻✽*] Compacting conversation…(?: \([^)]*\))?$/.test(status ?? "");
}

function matchesBinding(agent: ExternalAgentRecord, binding: ExternalAgentTargetBinding): boolean {
  if (binding.targetKind === "herdr" && (agent.source !== "herdr" || agent.machine !== binding.machine ||
    (binding.program && binding.program !== "shell" && agent.program !== binding.program))) return false;
  return Boolean(
    (binding.agentId && agent.id === binding.agentId) ||
    (binding.terminalId && agent.terminalId && agent.terminalId === binding.terminalId) ||
    (binding.sessionId && agent.sessionId && agent.sessionId === binding.sessionId),
  );
}

export function bindingForAgent(agent: ExternalAgentRecord): ExternalAgentTargetBinding {
  return {
    targetKind: agent.source, machine: agent.machine, agentId: agent.id,
    ...(agent.terminalId ? { terminalId: agent.terminalId } : {}),
    ...(agent.sessionId ? { sessionId: agent.sessionId } : {}),
    ...(agent.cwd ? { cwd: agent.cwd } : {}),
    program: agent.program,
  };
}

function notFound(message: string): Error {
  return Object.assign(new Error(message), { status: 404 });
}

/** An option's own words: "2. [ ] Green" is "green". */
const optionKey = (text: string) => text.trim().replace(/^\d{1,2}[.)]\s+/, "").replace(/^\[.\]\s+/, "").toLowerCase();

function conflict(message: string): Error {
  return Object.assign(new Error(message), { status: 409 });
}

export function createExternalAgentsHost(deps: ExternalAgentsHostDeps = {}): ExternalAgentsHost {
  const enabled = deps.enabled ?? true;
  const platform = deps.platform ?? process.platform;
  const dataDir = deps.dataDir ?? (process.env.OMB_DATA_DIR?.trim() || join(homedir(), ".openmausbot"));
  const providersFile = join(dataDir, "external-providers.json");
  const seenFile = join(dataDir, "seen-external-agents.json");
  const herdr = deps.herdr ?? createHerdrClient();
  const workspace = deps.workspace ?? createHerdrWorkspaceHost({ herdrClient: herdr, rpcCall: herdr.rpcCall });
  const agy = deps.agy ?? createAgyDesktopAdapter({
    ...deps.agyDeps,
    platform,
    ...(platform === "win32" && typeof herdr.rpcCall === "function" ? {
      execWslCommand: async (argv) => {
        if (!herdr.isConnected()) return null;
        try {
          const res = await herdr.rpcCall<{ stdout?: string; code?: number }>(
            "machine.exec",
            { on: herdr.wslMachineName || "wsl", argv, timeout: 3 },
            4_000,
          );
          return typeof res?.stdout === "string" ? Buffer.from(res.stdout, "base64").toString("utf8") : null;
        } catch {
          return null;
        }
      },
    } : {}),
  });
  const sessions = deps.sessions ?? createClaudeCodexSessionsAdapter();
  const commandsOf = createAgentCommands(async ({ input, ...params }) => {
    const { stdout } = await herdr.rpcCall<{ stdout?: string }>(
      "machine.exec", { ...params, ...(input ? { input: Buffer.from(input).toString("base64") } : {}) }, (params.timeout + 1) * 1000);
    return Buffer.from(stdout ?? "", "base64").toString("utf8");
  });
  const waits = createTerminalWaits({ dataDir, connected: () => herdr.isConnected(), send: (frame) => deps.onWait?.(frame) });
  const restore = createTerminalRestore({ dataDir, herdr, changed: (id) => {
    const agent = herdr.getAgent(id);
    if (agent) emit({ type: "external_agent.updated", agent: withAdoptionAndSeen(agent), at: new Date().toISOString() });
  } });
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const seenTurns = new Map<string, number>();
  const previouslyWorkingIds = new Set<string>();
  const correlationCache = new Map<string, CorrelationCacheEntry>();
  const agySignatureCache = new Map<string, string>();
  let started: Promise<void> | undefined;
  let layoutCleanup = Promise.resolve();
  let closed = false;
  let unsubHerdr: (() => void) | null = null;
  let agyPollTimer: ReturnType<typeof setTimeout> | null = null;
  let seenFlushTimer: ReturnType<typeof setTimeout> | null = null;
  let pollInFlight: Promise<boolean> | null = null;
  let inFlightAgyFetch: Promise<AgyListResult> | null = null;
  let lastAgyActive = false;

  const loadSeenStoreFromDisk = (): Record<string, PersistedSeenEntry> => {
    try {
      if (existsSync(seenFile)) {
        const parsed = JSON.parse(readFileSync(seenFile, "utf8")) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, PersistedSeenEntry>;
        }
      }
    } catch { /* ignore corrupt file */ }
    return {};
  };
  const seenStore: Record<string, PersistedSeenEntry> = loadSeenStoreFromDisk();

  const saveSeenStoreNow = (): void => {
    if (seenFlushTimer) { clearTimeout(seenFlushTimer); seenFlushTimer = null; }
    try {
      mkdirSync(dirname(seenFile), { recursive: true });
      writeFileSync(seenFile, `${JSON.stringify(seenStore, null, 2)}\n`, "utf8");
    } catch { /* ignore read-only test envs */ }
  };

  const scheduleSaveSeenStore = (): void => {
    if (seenFlushTimer || closed) return;
    seenFlushTimer = setTimeout(() => { seenFlushTimer = null; saveSeenStoreNow(); }, 250);
    seenFlushTimer.unref?.();
  };

  const fetchAgySingleFlight = (): Promise<AgyListResult> => {
    if (inFlightAgyFetch) return inFlightAgyFetch;
    inFlightAgyFetch = agy
      .listAgents()
      .catch((): AgyListResult => ({ connected: false, agents: [], projects: [] }))
      .finally(() => {
        inFlightAgyFetch = null;
      });
    return inFlightAgyFetch;
  };

  const loadProvidersFromDisk = (): ExternalDesktopProvidersConfig => {
    try {
      if (existsSync(providersFile)) {
        return normalizeProvidersConfig(JSON.parse(readFileSync(providersFile, "utf8")));
      }
    } catch { /* fall back to defaults */ }
    return normalizeProvidersConfig(deps.initialProviders);
  };
  let providers: ExternalDesktopProvidersConfig = loadProvidersFromDisk();

  const saveProvidersToDisk = (next: ExternalDesktopProvidersConfig): void => {
    try {
      mkdirSync(dirname(providersFile), { recursive: true });
      writeFileSync(providersFile, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    } catch { /* ignore read-only test envs without dataDir */ }
  };

  const emit = (event: ExternalAgentUpdatedEvent) => {
    for (const listener of Array.from(listeners)) listener(event);
    deps.onBroadcast?.(event);
  };

  const withAdoptionAndSeen = (known: ExternalAgentRecord): ExternalAgentRecord => {
    const failure = known.program === "shell" ? restore.failure(known.id) : undefined;
    const agent: ExternalAgentRecord = failure ? { ...known, attention: "error", statusMessage: failure } : known;
    const adopted = deps.adoptedBindings?.().find((entry) => matchesBinding(agent, entry.binding));
    const adoptFields = adopted ? { adoptedBotId: adopted.botId, adoptedThreadId: adopted.threadId } : {};

    if (agent.attention === "working") {
      previouslyWorkingIds.add(agent.id);
    }

    if (agent.source === "agy-desktop") {
      if (agent.attention === "working" || agent.attention === "blocked") {
        return { ...agent, ...adoptFields };
      }
      const seenEntry = seenStore[agent.id];
      const memSeen = seenTurns.get(agent.id);
      const effectiveSeen = typeof memSeen === "number" ? memSeen : seenEntry?.turn;
      const seenByTurn = typeof effectiveSeen === "number" && typeof agent.turn === "number" && effectiveSeen >= agent.turn;
      const seenByTime = Boolean(seenEntry?.updatedAt && agent.updatedAt && seenEntry.updatedAt >= agent.updatedAt);

      if (seenByTurn || seenByTime) {
        previouslyWorkingIds.delete(agent.id);
        return {
          ...agent,
          attention: "idle",
          unreadDone: false,
          ...(effectiveSeen !== undefined ? { seenTurn: effectiveSeen } : {}),
          ...adoptFields,
        };
      }

      const updMs = Date.parse(agent.updatedAt) || 0;
      const ageMs = updMs > 0 ? Math.max(0, Date.now() - updMs) : 0;
      const justFinished = previouslyWorkingIds.has(agent.id);
      const nativeUnread = agent.unreadDone === true;

      if (!seenEntry && (updMs <= 0 || ageMs > UNREAD_SEED_WINDOW_MS) && !nativeUnread && !justFinished) {
        seenStore[agent.id] = { ...(agent.turn !== undefined ? { turn: agent.turn } : {}), updatedAt: agent.updatedAt };
        scheduleSaveSeenStore();
        return {
          ...agent,
          attention: "idle",
          unreadDone: false,
          ...(agent.turn !== undefined ? { seenTurn: agent.turn } : {}),
          ...adoptFields,
        };
      }

      return {
        ...agent,
        attention: "done",
        unreadDone: true,
        ...(effectiveSeen !== undefined ? { seenTurn: effectiveSeen } : {}),
        ...adoptFields,
      };
    }

    const localSeen = seenTurns.get(agent.id) ?? seenStore[agent.id]?.turn;
    const effectiveSeen =
      typeof localSeen === "number" && (agent.seenTurn === undefined || localSeen > agent.seenTurn)
        ? localSeen
        : agent.seenTurn;
    const unreadDone =
      typeof effectiveSeen === "number" && typeof agent.turn === "number"
        ? agent.attention === "done" && agent.turn > effectiveSeen
        : agent.unreadDone;
    return {
      ...agent,
      ...(effectiveSeen !== undefined ? { seenTurn: effectiveSeen } : {}),
      ...(unreadDone !== undefined ? { unreadDone } : {}),
      ...adoptFields,
    };
  };

  /** A Codex session is found by its folder, so with two terminals in one it may be the other's. */
  const mayBeAnothers = (agent: ExternalAgentRecord) => agent.program === "codex"
    && herdr.getAgents().filter((other) => other.program === "codex" && other.machine === agent.machine && other.cwd === agent.cwd).length > 1;

  const saidOf = (agent: ExternalAgentRecord, newest: ExternalAgentStep | undefined): { said?: string } => {
    if (newest?.role !== "assistant" || mayBeAnothers(agent)) return {};
    if (agent.startedAt && newest.timestamp && Date.parse(newest.timestamp) < Date.parse(agent.startedAt)) return {};
    const said = formatAgyConversationTitle(newest.content, 200);
    return said ? { said } : {};
  };

  const enrichHerdrSummary = async (agent: ExternalAgentRecord): Promise<ExternalAgentRecord> => {
    const now = Date.now();
    const cached = correlationCache.get(agent.id);
    if (
      cached &&
      cached.turn === agent.turn &&
      cached.pid === agent.pid &&
      cached.title === agent.title &&
      cached.statusMessage === agent.statusMessage &&
      now - cached.at < CORRELATION_TTL_MS
    ) {
      if (cached.sessionId === null) return withAdoptionAndSeen(agent);
      return withAdoptionAndSeen({
        ...agent,
        ...(cached.sessionId ? { sessionId: cached.sessionId } : {}),
        ...(cached.costUsd !== undefined ? { costUsd: cached.costUsd } : {}),
        ...(cached.tokensUsed !== undefined ? { tokensUsed: cached.tokensUsed } : {}),
        ...(cached.said ? { said: cached.said } : {}),
      });
    }

    if (agent.program === "claude" || agent.program === "codex") {
      const match = await sessions
        .correlateTerminal({
          machine: agent.machine,
          pid: agent.pid,
          cwd: agent.cwd,
          program: agent.program,
        })
        .catch(() => null);
      if (match) {
        const said = saidOf(agent, match.newest);
        correlationCache.set(agent.id, {
          at: now,
          turn: agent.turn,
          pid: agent.pid,
          title: agent.title,
          statusMessage: agent.statusMessage,
          sessionId: match.sessionId,
          costUsd: match.costUsd,
          tokensUsed: match.tokensUsed,
          ...said,
        });
        return withAdoptionAndSeen({
          ...agent,
          ...said,
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.costUsd !== undefined ? { costUsd: match.costUsd } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
      }
    } else if (agent.program === "antigravity" && agent.machine === "wsl") {
      const match = await agy
        .correlateWslCliSession({
          sessionId: agent.sessionId,
          pid: agent.pid,
          cwd: agent.cwd,
          title: agent.title,
          statusMessage: agent.statusMessage,
        })
        .catch(() => null);
      const said = saidOf(agent, newestMessage(match?.steps ?? []));
      correlationCache.set(agent.id, {
        at: now,
        turn: agent.turn,
        pid: agent.pid,
        title: agent.title,
        statusMessage: agent.statusMessage,
        sessionId: match?.sessionId ?? null,
        ...(match?.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        ...said,
      });
      if (match) {
        return withAdoptionAndSeen({
          ...agent,
          ...said,
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
      }
    }

    return withAdoptionAndSeen(agent);
  };

  const computeNextPollDelayMs = (hasActiveAgy: boolean): number => {
    if (deps.pollMs !== undefined) return deps.pollMs;
    if (listeners.size === 0) return POLL_NO_LISTENERS_MS;
    return hasActiveAgy ? POLL_ACTIVE_LISTENERS_MS : POLL_IDLE_LISTENERS_MS;
  };

  const pollOnce = (): Promise<boolean> => {
    if (pollInFlight) return pollInFlight;
    pollInFlight = (async (): Promise<boolean> => {
      if (!enabled || closed || !providers.agyDesktop) {
        lastAgyActive = false;
        return false;
      }
      try {
        const { agents } = await fetchAgySingleFlight();
        let anyActive = false;
        for (const item of agents) {
          const wrapped = withAdoptionAndSeen(item);
          if (wrapped.attention === "working" || wrapped.attention === "blocked") anyActive = true;
          const sig = `${wrapped.attention}:${wrapped.unreadDone ? 1 : 0}:${wrapped.updatedAt}:${wrapped.statusMessage ?? ""}`;
          const prev = agySignatureCache.get(wrapped.id);
          if (prev !== undefined && prev !== sig) {
            emit({
              type: "external_agent.updated",
              agent: wrapped,
              at: new Date().toISOString(),
            });
          }
          agySignatureCache.set(wrapped.id, sig);
        }
        lastAgyActive = anyActive;
        return anyActive;
      } catch {
        return lastAgyActive;
      }
    })().finally(() => {
      pollInFlight = null;
    });
    return pollInFlight;
  };

  const scheduleNextPoll = (overrideMs?: number): void => {
    if (agyPollTimer) {
      clearTimeout(agyPollTimer);
      agyPollTimer = null;
    }
    if (!started || closed || !enabled) return;
    const delayMs = overrideMs ?? computeNextPollDelayMs(lastAgyActive);
    if (delayMs <= 0) return;
    agyPollTimer = setTimeout(() => {
      agyPollTimer = null;
      void pollOnce().finally(() => {
        scheduleNextPoll();
      });
    }, delayMs);
    agyPollTimer.unref?.();
  };

  const ensureStarted = async () => {
    if (!enabled || started) return started;
    closed = false;
    unsubHerdr = herdr.subscribe((change) => {
      waits.changed(change);
      restore.changed(change);
      if (change.docsChanged) emit({ type: "external_agent.updated", docsChanged: true, at: new Date().toISOString() });
      if (change.resynced) {
        correlationCache.clear();
        void list().then(({ agents }) => { if (!closed) emit({ type: "external_agent.updated", agents, at: new Date().toISOString() }); });
        return;
      }
      if (change.removedId) {
        correlationCache.delete(change.removedId);
        const address = herdr.resolveTerminalAddress(change.removedId);
        layoutCleanup = layoutCleanup.then(() => workspace.removeTerminal(address)).catch(error => console.warn("herdr layout", error));
        emit({
          type: "external_agent.updated",
          removedId: change.removedId,
          at: new Date().toISOString(),
        });
        return;
      }
      if (change.changed) {
        if (!change.changed.canSend) correlationCache.delete(change.changed.id);
        void enrichHerdrSummary(change.changed).then((enriched) => {
          emit({
            type: "external_agent.updated",
            agent: enriched,
            at: new Date().toISOString(),
          });
        });
      }
    });

    started = herdr.start();
    await started;
    if (!closed) scheduleNextPoll();
  };

  const collectStandaloneAgents = async (
    excludePids: ReadonlySet<number>,
    excludeSessionIds: ReadonlySet<string>,
  ): Promise<ExternalAgentRecord[]> => {
    const out: ExternalAgentRecord[] = [];
    const seen = new Set<string>();
    const opts = { excludePids, excludeSessionIds };

    if (providers.claudeDesktop && providers.codexDesktop && typeof sessions.listAgents === "function" &&
      (!sessions.listClaudeAgents || !sessions.listCodexAgents)) {
      for (const item of await sessions.listAgents(opts).catch(() => [])) {
        if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
      }
    } else {
      const [claudeList, codexList] = await Promise.all([
        providers.claudeDesktop
          ? (sessions.listClaudeAgents ? sessions.listClaudeAgents(opts) : sessions.listAgents(opts).then((all) => all.filter((a) => a.source === "claude-standalone"))).catch(() => [])
          : Promise.resolve([] as ExternalAgentRecord[]),
        providers.codexDesktop
          ? (sessions.listCodexAgents ? sessions.listCodexAgents(opts) : sessions.listAgents(opts).then((all) => all.filter((a) => a.source === "codex-standalone"))).catch(() => [])
          : Promise.resolve([] as ExternalAgentRecord[]),
      ]);
      for (const item of [...(claudeList ?? []), ...(codexList ?? [])]) {
        if (!seen.has(item.id)) { seen.add(item.id); out.push(item); }
      }
    }

    // Always retain standalone sessions that have an active adopted bot binding even when Desktop opt-in is off.
    for (const entry of deps.adoptedBindings?.() ?? []) {
      const kind = entry.binding.targetKind;
      if (kind !== "claude-standalone" && kind !== "codex-standalone") continue;
      const lookupId = entry.binding.agentId
        ?? (entry.binding.sessionId
          ? `${kind === "claude-standalone" ? CLAUDE_STANDALONE_PREFIX : CODEX_STANDALONE_PREFIX}${entry.binding.sessionId}`
          : undefined);
      if (!lookupId || seen.has(lookupId)) continue;
      const detail = await sessions.getDetail?.(lookupId)?.catch(() => null);
      if (detail?.agent && !seen.has(detail.agent.id)) {
        seen.add(detail.agent.id);
        out.push(detail.agent);
      }
    }
    return out;
  };

  const list = async (): Promise<ExternalAgentsListResponse> => {
    if (!enabled) return { agents: [], herdrConnected: false, agyConnected: false };
    await ensureStarted();

    const rawHerdr = await herdr.listAgents({ includeFinished: false, includeShells: true }).catch(() => []);
    const enrichedHerdr = await Promise.all(rawHerdr.map((item) => enrichHerdrSummary(item)));

    const excludePids = new Set<number>();
    const excludeSessionIds = new Set<string>();
    for (const item of enrichedHerdr) {
      if (typeof item.pid === "number") excludePids.add(item.pid);
      if (item.sessionId) excludeSessionIds.add(item.sessionId);
    }

    const fetchAgy = async (): Promise<AgyListResult> => {
      if (providers.agyDesktop) {
        return fetchAgySingleFlight();
      }
      const adoptedAgy: ExternalAgentRecord[] = [];
      for (const entry of deps.adoptedBindings?.() ?? []) {
        if (entry.binding.targetKind !== "agy-desktop") continue;
        const target = entry.binding.sessionId ?? entry.binding.agentId;
        if (!target) continue;
        const conv = await agy.getConversation(target).catch(() => null);
        if (conv && !adoptedAgy.some((a) => a.id === conv.id)) adoptedAgy.push(conv);
      }
      return { connected: false, agents: adoptedAgy, projects: [] };
    };

    const [agyResult, standalone] = await Promise.all([
      fetchAgy(),
      collectStandaloneAgents(excludePids, excludeSessionIds),
    ]);

    let anyActive = false;
    const wrappedAgy = agyResult.agents.map((item) => {
      const wrapped = withAdoptionAndSeen(item);
      if (wrapped.attention === "working" || wrapped.attention === "blocked") anyActive = true;
      agySignatureCache.set(wrapped.id, `${wrapped.attention}:${wrapped.unreadDone ? 1 : 0}:${wrapped.updatedAt}:${wrapped.statusMessage ?? ""}`);
      return wrapped;
    });
    lastAgyActive = anyActive;

    const merged = [
      ...enrichedHerdr,
      ...wrappedAgy,
      ...standalone.map(withAdoptionAndSeen),
    ];

    return {
      agents: merged,
      agyProjects: agyResult.projects.map(({ id, name, cwd }) => ({ id, name, ...(cwd ? { cwd } : {}) })),
      herdrConnected: herdr.isConnected(),
      agyConnected: agyResult.connected,
    };
  };

  const readSwarm = async (id: string): Promise<AgySwarmSnapshot | null> => {
    if (!enabled || !id.startsWith(AGY_AGENT_ID_PREFIX)) return null;
    return agy.readSwarm(id).catch(() => null);
  };

  const readCommands = async (id: string) => {
    if (!enabled) return null;
    await ensureStarted();
    const agent = herdr.getAgent(id);
    if (!agent?.canKeys) return null;
    const [on, local] = herdr.resolveTerminalAddress(id).split("/");
    const at = local === undefined ? { windows: agent.machine === "win32" } : { on };
    return { commands: [...await commandsOf({ ...at, program: agent.program, ...(agent.cwd ? { cwd: agent.cwd } : {}) })] };
  };

  const readDetail = async (id: string, subagentId?: string, quick = false): Promise<ExternalAgentDetail | null> => {
    const detail = await readOwnDetail(id, quick);
    if (!detail || subagentId === undefined) return detail;
    const { program, sessionId, cwd } = detail.agent;
    const steps = program === "claude" && sessionId ? await sessions.readSubagentSteps(sessionId, subagentId, cwd) : undefined;
    return steps ? { ...detail, steps } : null;
  };

  const readImage = async (id: string, ref: string, subagentId?: string) => {
    const agent = (await readOwnDetail(id, true))?.agent;
    if (!agent?.sessionId) return undefined;
    if (agent.program === "claude" || agent.program === "codex") return sessions.readImage(agent, ref, subagentId);
    return subagentId === undefined ? agy.readImage(agent.sessionId, ref, agent.source === "agy-desktop" ? "desktop" : "wsl-cli") : undefined;
  };

  const readOwnDetail = async (id: string, quick = false): Promise<ExternalAgentDetail | null> => {
    if (!enabled) return null;
    await ensureStarted();

    if (id.startsWith(AGY_AGENT_ID_PREFIX)) {
      const detail = await agy.getDetail(id).catch(() => null);
      return detail ? { ...detail, agent: withAdoptionAndSeen(detail.agent) } : null;
    }

    if (id.startsWith(CLAUDE_STANDALONE_PREFIX) || id.startsWith(CODEX_STANDALONE_PREFIX)) {
      const detail = await sessions.getDetail(id).catch(() => null);
      return detail ? { ...detail, agent: withAdoptionAndSeen(detail.agent) } : null;
    }

    const known = quick ? herdr.getAgent(id) : null;
    const herdrDetail: ExternalAgentDetail | null = known ? { agent: known } : await herdr.getDetail(id, { lines: 160 });
    if (!herdrDetail) return null;
    let agent = withAdoptionAndSeen(herdrDetail.agent);
    let steps = herdrDetail.steps;
    let subagents: ExternalAgentDetail["subagents"];
    let context: Pick<ExternalAgentDetail, "model" | "contextLeft"> = {};
    let read: Pick<ExternalAgentDetail, "recentOnly" | "stepsUnread"> = {};

    if (agent.program === "claude" && (agent.attention === "idle" || agent.attention === "done" || agent.attention === "working")
      && herdrDetail.screenText && bestEffortClaudeCompaction(herdrDetail.screenText)) {
      agent = { ...agent, attention: "working", statusMessage: "compacting", unreadDone: false };
    }
    if (agent.program === "claude" || agent.program === "codex") {
      const match = await sessions
        .correlateTerminal({
          machine: agent.machine,
          pid: agent.pid,
          cwd: agent.cwd,
          program: agent.program,
          steps: true,
          quick,
          ended: agent.attention === "finished",
        })
        .catch(() => null);
      if (match) {
        agent = withAdoptionAndSeen({
          ...agent,
          ...saidOf(agent, match.newest),
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.costUsd !== undefined ? { costUsd: match.costUsd } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
        if (match.steps?.length) steps = match.steps;
        if (match.recentOnly) read = { recentOnly: true };
        if (match.stepsUnread) read = { stepsUnread: true };
        subagents = match.subagents;
        if (!mayBeAnothers(agent)) context = { model: match.model, contextLeft: match.contextLeft };
      }
    } else if (agent.program === "antigravity" && agent.machine === "wsl") {
      const now = Date.now();
      const cached = correlationCache.get(agent.id);
      const cacheMatches = cached &&
        cached.turn === agent.turn &&
        cached.pid === agent.pid &&
        cached.title === agent.title &&
        cached.statusMessage === agent.statusMessage &&
        now - cached.at < AGY_CLI_DETAIL_CACHE_TTL_MS;
      if (!(cacheMatches && cached.sessionId === null)) {
        const hintSessionId = (cacheMatches && typeof cached.sessionId === "string" ? cached.sessionId : undefined) ?? agent.sessionId;
        const match = await agy
          .correlateWslCliSession({
            sessionId: hintSessionId,
            pid: agent.pid,
            cwd: agent.cwd,
            title: agent.title,
            statusMessage: agent.statusMessage,
          })
          .catch(() => null);
        const said = saidOf(agent, newestMessage(match?.steps ?? []));
        correlationCache.set(agent.id, {
          at: now,
          turn: agent.turn,
          pid: agent.pid,
          title: agent.title,
          statusMessage: agent.statusMessage,
          sessionId: match?.sessionId ?? null,
          ...(match?.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
          ...said,
        });
        if (match) {
          agent = withAdoptionAndSeen({
            ...agent,
            ...said,
            ...(match.sessionId ? { sessionId: match.sessionId } : {}),
            ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
          });
          if (match.steps?.length) steps = match.steps;
          context = { model: match.model };
        }
      }
    }

    const choices = optionsShown(agent, herdrDetail.screenText).map((option) => option.label).filter((label) => !TYPING_ROW_RE.test(label));
    return {
      ...herdrDetail,
      agent,
      ...(choices.length ? { choices } : {}),
      ...context,
      ...read,
      ...(steps ? { steps } : {}),
      ...(subagents ? { subagents } : {}),
    };
  };

  const resolveAgent = async (binding: ExternalAgentTargetBinding): Promise<ExternalAgentRecord | null> => {
    if (!enabled) return null;
    await ensureStarted();
    if (binding.targetKind === "herdr" && (binding.agentId || binding.terminalId)) {
      const detail = await readDetail(binding.agentId || binding.terminalId!);
      return detail?.agent.canSend && matchesBinding(detail.agent, binding) ? detail.agent : null;
    }
    if (binding.agentId) {
      const direct = await readDetail(binding.agentId);
      if (direct) return direct.agent;
    }
    if (binding.targetKind === "agy-desktop" && binding.sessionId) {
      const conv = await agy.getConversation(binding.sessionId).catch(() => null);
      if (conv) return withAdoptionAndSeen(conv);
    }
    const snapshot = await list();
    return snapshot.agents.find((candidate) => matchesBinding(candidate, binding)) ?? null;
  };

  const notifyAgentChanged = async (id: string) => {
    const detail = await readDetail(id).catch(() => null);
    if (detail) {
      emit({
        type: "external_agent.updated",
        agent: detail.agent,
        at: new Date().toISOString(),
      });
    }
  };

  /** A cursor menu ignores typed text, and the Enter after it confirms the highlighted row. Null leaves `text` to be typed. */
  const pickPromptOption = async (id: string, text: string): Promise<ExternalAgentSendResult | null> => {
    const detail = await herdr.getDetail(id);
    if (!detail) return null;
    if (detail.agent.attention === "blocked" && detail.screenText === undefined) throw conflict("读不到这个终端的屏幕，没有发送，请再试一次。");
    const options = optionsShown(detail.agent, detail.screenText);
    const wanted = optionKey(text);
    const picked = options.find((option) => optionKey(option.label) === wanted) ?? options[Number(wanted) - 1];
    if (picked?.action.type === "keys") return herdr.sendKeys(id, picked.action.keys);
    if (picked?.action.type === "send") return herdr.send(id, { text: picked.action.text, force: true });
    if (!options.some((option) => option.action.type === "keys")) return null;
    const typing = options.find((option) => TYPING_ROW_RE.test(option.label));
    if (typing?.action.type !== "keys") {
      const listed = options.map((option, index) => (/^\d/.test(option.label) ? option.label : `${index + 1}. ${option.label}`));
      throw conflict(`这里要选一项：${listed.join(" / ")}。想说别的，先点“取消”。`);
    }
    const toTypingRow = typing.action.keys.slice(0, -1);
    if (toTypingRow.length) await herdr.sendKeys(id, toTypingRow);
    return null;
  };

  const send = async (id: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    let result: ExternalAgentSendResult;
    if (id.startsWith(AGY_AGENT_ID_PREFIX)) {
      result = await agy.sendMessage(id, req.text);
    } else if (id.startsWith(CLAUDE_STANDALONE_PREFIX) || id.startsWith(CODEX_STANDALONE_PREFIX)) {
      result = await sessions.sendMessage(id, req.text);
    } else {
      try {
        result = (req.force ? await pickPromptOption(id, req.text) : null)
          ?? await herdr.send(id, { text: req.text, force: req.force, wait: req.wait });
      } catch (error) {
        if (error instanceof HerdrRpcError && error.kind === "blocked") {
          throw conflict(error.message);
        }
        throw error;
      }
    }
    void notifyAgentChanged(id);
    return result;
  };

  const sendKeys = async (id: string, req: ExternalAgentKeysRequest): Promise<ExternalAgentKeysResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    if (id.startsWith(AGY_AGENT_ID_PREFIX) || id.startsWith(CLAUDE_STANDALONE_PREFIX) || id.startsWith(CODEX_STANDALONE_PREFIX)) {
      return { ok: false, status: "unsupported" };
    }
    const result = await herdr.sendKeys(id, req.keys);
    void notifyAgentChanged(id);
    return result;
  };

  const interrupt = async (id: string): Promise<ExternalAgentInterruptResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    let result: ExternalAgentInterruptResult;
    if (id.startsWith(AGY_AGENT_ID_PREFIX)) {
      result = await agy.interrupt(id);
    } else if (id.startsWith(CLAUDE_STANDALONE_PREFIX) || id.startsWith(CODEX_STANDALONE_PREFIX)) {
      result = await sessions.interrupt(id);
    } else {
      result = await herdr.interrupt(id);
    }
    void notifyAgentChanged(id);
    return result;
  };

  const markSeen = async (id: string, seenOrReq?: number | ExternalAgentSeenRequest): Promise<{ ok: boolean }> => {
    await ensureStarted();
    const requestedTurn = typeof seenOrReq === "number" ? seenOrReq : seenOrReq?.seenTurn;
    const current = id.startsWith(AGY_AGENT_ID_PREFIX) ? await agy.getConversation(id).catch(() => null) : null;
    const effectiveTurn = typeof requestedTurn === "number" ? requestedTurn : current?.turn;
    if (typeof effectiveTurn === "number") {
      seenTurns.set(id, effectiveTurn);
    }
    seenStore[id] = {
      ...(typeof effectiveTurn === "number" ? { turn: effectiveTurn } : {}),
      updatedAt: current?.updatedAt ?? new Date().toISOString(),
    };
    saveSeenStoreNow();
    previouslyWorkingIds.delete(id);
    if (!id.startsWith(AGY_AGENT_ID_PREFIX) && !id.startsWith(CLAUDE_STANDALONE_PREFIX) && !id.startsWith(CODEX_STANDALONE_PREFIX)) {
      await herdr.markSeen(id, requestedTurn).catch(() => {});
    } else {
      await notifyAgentChanged(id);
    }
    return { ok: true };
  };

  const adopt = async (id: string, req: ExternalAgentAdoptRequest): Promise<ExternalAgentAdoptResult> => {
    const detail = await readDetail(id);
    if (!detail) throw notFound("External agent not found.");
    const existing = deps.adoptedBindings?.().find((entry) =>
      matchesBinding(detail.agent, entry.binding) && (!req.botId || entry.botId === req.botId),
    );
    if (existing) {
      return { ok: true, botId: existing.botId, threadId: existing.threadId };
    }
    if (!deps.adoptIntoStore) {
      throw conflict("Thread adoption is not configured on this server.");
    }
    const adopted = deps.adoptIntoStore(detail.agent, bindingForAgent(detail.agent), req);
    void notifyAgentChanged(id);
    return adopted;
  };

  const spawn = async (req: ExternalAgentSpawnRequest): Promise<ExternalAgentSpawnResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    let spawned: ExternalAgentSpawnResult;
    if (req.source === "agy-desktop" || (!req.source && req.program === "agy" && req.machine === "win32")) {
      spawned = await agy.createConversation({
        title: req.name,
        prompt: req.task,
        model: req.model,
        projectId: req.projectId,
      });
    } else {
      spawned = await herdr.spawn(req);
    }
    if (spawned.agent) {
      emit({
        type: "external_agent.updated",
        agent: withAdoptionAndSeen(spawned.agent),
        at: new Date().toISOString(),
      });
    }
    return spawned;
  };

  const assertHerdrTarget = (id: string) => {
    if (
      id.startsWith(AGY_AGENT_ID_PREFIX) ||
      id.startsWith(CLAUDE_STANDALONE_PREFIX) ||
      id.startsWith(CODEX_STANDALONE_PREFIX)
    ) {
      throw conflict("Only Herdr terminal sessions support this operation.");
    }
  };

  const closeAgent = async (id: string): Promise<ExternalAgentCloseResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    assertHerdrTarget(id);
    await ensureStarted();
    const res = await herdr.closeAgent(id);
    correlationCache.delete(id);
    seenTurns.delete(id);
    emit({ type: "external_agent.updated", removedId: id, at: new Date().toISOString() });
    return res;
  };

  const pruneFinished = async (): Promise<ExternalAgentPruneResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    const res = await herdr.pruneFinished();
    const fresh = await list();
    emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() });
    return res;
  };

  const resizeAgent = async (
    id: string,
    req: ExternalAgentResizeRequest,
  ): Promise<ExternalAgentResizeResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    assertHerdrTarget(id);
    await ensureStarted();
    return herdr.resizeAgent(id, req.cols, req.rows);
  };

  const labelAgent = async (
    id: string,
    req: ExternalAgentLabelRequest,
  ): Promise<{ ok: boolean; agent?: ExternalAgentRecord | null }> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    assertHerdrTarget(id);
    await ensureStarted();
    const updated = await herdr.labelAgent(id, req);
    const wrapped = updated ? withAdoptionAndSeen(updated) : null;
    if (wrapped) {
      emit({ type: "external_agent.updated", agent: wrapped, at: new Date().toISOString() });
    }
    return { ok: true, agent: wrapped };
  };

  const listTemplates = async (): Promise<{ templates: ExternalAgentTemplateInfo[] }> => {
    if (!enabled) return { templates: [] };
    await ensureStarted();
    return { templates: await herdr.listTemplates() };
  };

  const listMachines = async (): Promise<{ machines: ExternalAgentMachineInfo[] }> => {
    if (!enabled) return { machines: [] };
    await ensureStarted();
    return { machines: await herdr.listMachines() };
  };

  const manageMachine = async (
    req: ExternalAgentMachineManageRequest,
  ): Promise<ExternalAgentMachineManageResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    return herdr.manageMachine(req);
  };

  const getProviders = async (): Promise<{ providers: ExternalDesktopProvidersConfig }> => {
    return { providers: { ...providers } };
  };

  const updateProviders = async (
    patch: Partial<ExternalDesktopProvidersConfig>,
  ): Promise<{ ok: boolean; providers: ExternalDesktopProvidersConfig }> => {
    providers = normalizeProvidersConfig({ ...providers, ...patch });
    saveProvidersToDisk(providers);
    correlationCache.clear();
    agySignatureCache.clear();
    agy.invalidateCache?.();
    scheduleNextPoll();
    const fresh = await list();
    emit({
      type: "external_agent.updated",
      agents: fresh.agents,
      at: new Date().toISOString(),
    });
    return { ok: true, providers: { ...providers } };
  };

  const inferAgentMachine = (id: string): ExternalAgentMachine => {
    const lower = id.toLowerCase();
    if (lower.startsWith(CLAUDE_STANDALONE_PREFIX) || lower.startsWith(`${CODEX_STANDALONE_PREFIX}wsl:`)) return "wsl";
    if (lower.startsWith(`${CODEX_STANDALONE_PREFIX}win32:`)) return "win32";
    if (lower.startsWith("herdr:wsl") || lower.startsWith("wsl/") || lower.startsWith("wsl:")) return "wsl";
    if (lower.startsWith("herdr:win32") || lower.startsWith("win32/") || lower.startsWith("win32:") || lower.startsWith(AGY_AGENT_ID_PREFIX)) {
      return "win32";
    }
    const found = herdr.getAgent?.(id);
    if (found?.machine === "wsl" || found?.machine === "win32") return found.machine;
    return platform === "win32" ? "win32" : "wsl";
  };

  const pasteImage = async (
    id: string,
    req: ExternalAgentPasteImageRequest,
  ): Promise<ExternalAgentPasteImageResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    return stageClipboardPasteImage(inferAgentMachine(id), req, {
      clipboardTempDir: deps.clipboardTempDir,
      platform,
      wslDistro: deps.wslDistro,
    });
  };

  return {
    start: ensureStarted,
    ptyAddress: async id => { await ensureStarted(); return herdr.resolveTerminalAddress(id); },
    close: async () => {
      closed = true;
      restore.close();
      if (agyPollTimer) clearTimeout(agyPollTimer);
      agyPollTimer = null;
      if (seenFlushTimer) saveSeenStoreNow();
      unsubHerdr?.();
      unsubHerdr = null;
      await layoutCleanup;
      await Promise.all([herdr.close().catch(() => {}), agy.close().catch(() => {})]);
      started = undefined;
    },
    list,
    readDetail,
    readImage,
    readSwarm,
    readCommands,
    getProviders,
    updateProviders,
    pasteImage,
    resolveAgent,
    bindingForThread: (threadId: string) =>
      deps.adoptedBindings?.().find((entry) => entry.threadId === threadId)?.binding ?? null,
    rawUserText: (threadId: string) => deps.rawUserText?.(threadId),
    send,
    sendKeys,
    interrupt,
    markSeen: async (id: string, req?: number | ExternalAgentSeenRequest) => {
      return markSeen(id, req);
    },
    adopt,
    spawn,
    closeAgent,
    pruneFinished,
    resizeAgent,
    labelAgent,
    listTemplates,
    listMachines,
    manageMachine,
    listSpaces: async () => { if (!enabled) return { spaces: [], versions: {} }; await ensureStarted(); await layoutCleanup; return workspace.listSpaces(); },
    createSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const sp = await workspace.createSpace(req); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return sp; },
    updateSpace: async (id, req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); return workspace.updateSpace(id, req); },
    deleteSpace: async (id, opts) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.deleteSpace(id, opts); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return out; },
    createWorktreeSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.createWorktreeSpace(req); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return out; },
    listDirectory: async (opts) => { await ensureStarted(); return workspace.listDirectory(opts); },
    resolveFile: async (req) => { await ensureStarted(); return workspace.resolveFile(req); },
    readFileContent: async (opts) => { await ensureStarted(); return workspace.readFileContent(opts); },
    readRawFile: async (opts) => { await ensureStarted(); return workspace.readRawFile(opts); },
    writeFileContent: async (opts) => { await ensureStarted(); return workspace.writeFileContent(opts); },
    writeCoordinatorRules: async (opts) => { await ensureStarted(); return workspace.writeCoordinatorRules(opts); },
    revealInExplorer: async (opts) => { await ensureStarted(); return workspace.revealInExplorer(opts); },
    inspectProjectContext: async (opts) => { await ensureStarted(); return workspace.inspectProjectContext(opts); },
    getGitChanges: async (opts) => { await ensureStarted(); return workspace.getGitChanges(opts); },
    getGitDiff: async (opts) => { await ensureStarted(); return workspace.getGitDiff(opts); },
    endedWaits: waits.ended,
    subscribe: (listener) => {
      const wasEmpty = listeners.size === 0;
      listeners.add(listener);
      if (wasEmpty && started && !closed && deps.pollMs === undefined && !pollInFlight) {
        scheduleNextPoll(1_000);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && started && !closed && deps.pollMs === undefined && !pollInFlight) {
          scheduleNextPoll(POLL_NO_LISTENERS_MS);
        }
      };
    },
  };
}

export interface ExternalAgentStorePort {
  readonly bots: ReadonlyArray<{
    id: string; hidden?: boolean; chiefOfStaff?: boolean;
    tasks?: ReadonlyArray<{ threadId: string; archivedAt?: number; resumeCursors: Record<string, unknown> }>;
  }>;
  bot(id: string): { id: string; hidden?: boolean } | null | undefined;
  createTask(botId: string, title?: string, activate?: boolean): { threadId: string; resumeCursors: Record<string, unknown> } | null;
  patchTask(botId: string, threadId: string, patch: {
    title?: string; modelSelection?: { instanceId: string; model: string };
    lastInstanceId?: string; resumeCursors?: Record<string, unknown>; cwd?: string;
  }): unknown;
}

export function collectAdoptedBindings(
  store: ExternalAgentStorePort, instanceId: string, parseBinding: (raw: unknown) => ExternalAgentTargetBinding | null,
): AdoptedBindingEntry[] {
  const entries: AdoptedBindingEntry[] = [];
  for (const bot of store.bots) {
    if (bot.hidden) continue;
    for (const task of bot.tasks ?? []) {
      if (task.archivedAt !== undefined) continue;
      const parsed = parseBinding(task.resumeCursors?.[instanceId]);
      if (parsed) entries.push({ botId: bot.id, threadId: task.threadId, binding: parsed });
    }
  }
  return entries;
}

export function adoptAgentIntoStore(
  store: ExternalAgentStorePort,
  options: { instanceId: string; modelId: string; onBotChanged?: (botId: string) => void },
  agent: ExternalAgentRecord, binding: ExternalAgentTargetBinding, req: ExternalAgentAdoptRequest,
): ExternalAgentAdoptResult {
  const targetBot = (req.botId ? store.bot(req.botId) : undefined)
    ?? store.bots.find((c) => !c.hidden && c.chiefOfStaff)
    ?? store.bots.find((c) => !c.hidden);
  if (!targetBot || targetBot.hidden) throw notFound("No available bot found to host the adopted thread.");
  const title = (req.title?.trim() || cleanExternalAgentTitle(agent)).slice(0, 120);
  const created = store.createTask(targetBot.id, title, true);
  if (!created) throw conflict("Could not create an adopted conversation on the selected bot.");
  store.patchTask(targetBot.id, created.threadId, {
    title, modelSelection: { instanceId: options.instanceId, model: options.modelId },
    lastInstanceId: options.instanceId, resumeCursors: { ...created.resumeCursors, [options.instanceId]: binding },
    ...(agent.cwd ? { cwd: agent.cwd } : {}),
  });
  options.onBotChanged?.(targetBot.id);
  return { ok: true, botId: targetBot.id, threadId: created.threadId };
}
