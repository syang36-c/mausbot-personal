/** Unified host coordinator combining Herdr Core, Desktop Antigravity, and standalone Claude/Codex sessions. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  cleanExternalAgentTitle, DEFAULT_EXTERNAL_DESKTOP_PROVIDERS, externalAgentMachineName,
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
  type TerminalModelChoice, type TerminalModelResult,
} from "../../shared/external-agents.ts";
import { archivedOverview, coordinatorOverview, type ArchivedOverview, type CoordinatorOverview, type OverviewAction, type OverviewActionResult } from "../../shared/coordinator-overview.ts";
import type { AttachedAgentBridge } from "../drivers/attached-agent.ts";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";
import { createAgyModel } from "./agy-model.ts";
import { createAgentCommands } from "./agent-commands.ts";
import { keptArgs, RESUMABLE, type Conversation, type ResumableProgram } from "./agent-resume.ts";
import { formatAgyConversationTitle, newestMessage, stoppedOnScreen } from "./adapters/agy-transcript.ts";
import { imageFile, MAX_IMAGE_BYTES } from "./adapters/transcript-images.ts";
import { AGY_AGENT_ID_PREFIX, createAgyDesktopAdapter, type AgyDesktopAdapter, type AgyDesktopAdapterDeps, type AgyListResult } from "./adapters/agy-desktop.ts";
import type { TerminalTalk } from "./machine-facts.ts";
import { changeable, modelInUse, switchModel, type RunsOn } from "./terminal-model.ts";
import { closeOpenPanel, conflict, inOrder, offeredChoices, pickPromptOption, pressPanelKeys, readTerminal, refusedCommand, sendCommand, sendNow, staysBlocked, stopTerminal, typedText } from "./terminal-panel.ts";
import { createTerminalRestore } from "./terminal-restore.ts";
import { createTerminalTalks } from "./terminal-talks.ts";
import { createCoordinatorDesk } from "./coordinator-desk.ts";
import { createTerminalTitles } from "./terminal-titles.ts";
import { createTerminalWaits, type TerminalWaitFrame } from "./terminal-waits.ts";
import {
  CLAUDE_STANDALONE_PREFIX, CODEX_STANDALONE_PREFIX,
  createClaudeCodexSessionsAdapter, type ClaudeCodexSessionsAdapter, type TerminalCorrelationInput, type TerminalCorrelationMatch,
} from "./adapters/claude-codex-sessions.ts";
import { createHerdrClient, HerdrRpcError, type HerdrClient } from "./herdr-client.ts";
import { stageClipboardPasteImage } from "./herdr-fs-resolve.ts";
import { createHerdrWorkspaceHost, type HerdrWorkspaceHost } from "./herdr-workspace.ts";
import { createCoordinatorHandover } from "./coordinator-handover.ts";
import { holdUntilReady } from "./startup-questions.ts";
import { opensPanel } from "../../shared/open-panel.ts";
import { bestEffortPermissionRequest } from "../../shared/permission-request.ts";

const WAITS_FOR_ANSWER = "它正停下来等你回答，这条没有发送。先回答它，再发一次。";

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
  listModels: HerdrWorkspaceHost["listModels"];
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
  found: Pick<ExternalAgentRecord, "sessionId" | "costUsd" | "tokensUsed" | "said">;
}
interface PersistedSeenEntry { turn?: number; updatedAt?: string; }

const CORRELATION_TTL_MS = 10_000;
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


export function createExternalAgentsHost(deps: ExternalAgentsHostDeps = {}): ExternalAgentsHost {
  const enabled = deps.enabled ?? true;
  const platform = deps.platform ?? process.platform;
  const dataDir = deps.dataDir ?? (process.env.OMB_DATA_DIR?.trim() || join(homedir(), ".openmausbot"));
  const providersFile = join(dataDir, "external-providers.json");
  const seenFile = join(dataDir, "seen-external-agents.json");
  const herdr = deps.herdr ?? createHerdrClient();
  const workspace = deps.workspace ?? createHerdrWorkspaceHost({ herdrClient: herdr, rpcCall: herdr.rpcCall, passWorkers: (from, to) => handover.passWorkers(from, to) });
  const agy = deps.agy ?? createAgyDesktopAdapter({ ...deps.agyDeps, platform });
  const sessions = deps.sessions ?? createClaudeCodexSessionsAdapter();
  const talks = createTerminalTalks(herdr);
  const agentCommands = createAgentCommands(async ({ input, ...params }) => {
    const { stdout } = await herdr.rpcCall<{ stdout?: string }>(
      "machine.exec", { ...params, ...(input ? { input: Buffer.from(input).toString("base64") } : {}) }, (params.timeout + 1) * 1000, { lane: "background" });
    return Buffer.from(stdout ?? "", "base64").toString("utf8");
  }, { file: join(dataDir, "terminal-commands.json") });
  const waits = createTerminalWaits({ dataDir, connected: () => herdr.isConnected(), send: (frame) => deps.onWait?.(frame) });
  const titles = createTerminalTitles({ dataDir, herdr });
  const lostRunsOn = async (agent: ExternalAgentRecord, talk: Conversation) => runsOn({ ...agent, program: talk.program }, talk, await readTalk(agent, talk, { steps: true }));
  /** The conversation a terminal is in, also while that is being opened again. */
  const talkNow = async (agent: ExternalAgentRecord) => { const takenUp = restore.takenUp(agent.id); return takenUp === undefined ? talks.of(agent) : takenUp; };
  const stepsSaid = async (agent: ExternalAgentRecord) => {
    const talk = await talkNow(agent), read = talk ? await readTalk(agent, talk, { steps: true }) : undefined;
    return talk === null ? [] : read?.stepsUnread ? undefined : read?.steps;
  };
  const restore = createTerminalRestore({ dataDir, herdr, isInSplit: (id) => workspace.isInSplit(herdr.resolveTerminalAddress(id)), runsOn: lostRunsOn, changed: (id) => {
    talks.forget(id);
    const agent = herdr.getAgent(id);
    if (agent) emit({ type: "external_agent.updated", agent: withAdoptionAndSeen(agent), at: new Date().toISOString() });
  } });
  const desk = createCoordinatorDesk({ dataDir, herdr, conversationOf: restore.conversationOf, stepsOf: stepsSaid, runsOn: lostRunsOn, moveList: workspace.moveCoordinatorList, tell: (id, text) => deliver(id, { text }) });
  const agyModel = createAgyModel({ herdr, reopen: restore.reopen, talkOf: talks.of });
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const seenTurns = new Map<string, number>();
  const previouslyWorkingIds = new Set<string>();
  const correlationCache = new Map<string, CorrelationCacheEntry>();
  const agySignatureCache = new Map<string, string>();
  let started: Promise<void> | undefined;
  let layoutCleanup = Promise.resolve();
  const handover = createCoordinatorHandover({
    herdr,
    replacePane: (from, to, spaceId) => {
      const done = layoutCleanup.then(() => workspace.replacePane(from, to, spaceId));
      layoutCleanup = done.catch(() => {});
      return done;
    },
    talkOf: talks.of,
    lastWords: async (id) => (await readOwnDetail(id))?.agent.said,
  });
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
    const agent: ExternalAgentRecord = restore.isReopening(known.id) ? { ...known, program: "antigravity", attention: known.unreadDone ? "done" : "idle", starting: true, canSend: true } : failure ? { ...known, attention: "error", statusMessage: failure } : known;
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

  const saidOf = (agent: ExternalAgentRecord, newest: ExternalAgentStep | undefined): { said?: string } => {
    if (newest?.role !== "assistant") return {};
    if (agent.startedAt && newest.timestamp && Date.parse(newest.timestamp) < Date.parse(agent.startedAt)) return {};
    const said = formatAgyConversationTitle(newest.content, 200);
    return said ? { said } : {};
  };

  /** Reads the conversation a terminal's own program is in. */
  const readTalk = async (agent: ExternalAgentRecord, { program, id: sessionId, cwd, startedAt, said }: TerminalTalk, how: Pick<TerminalCorrelationInput, "steps" | "quick"> = {}): Promise<Omit<TerminalCorrelationMatch, "program">> => {
    if (said === false) return { sessionId, steps: [] };
    if (program === "antigravity") {
      const { steps, tokensUsed, used, stepsUnread } = await agy.readSteps(sessionId, "wsl-cli");
      return { sessionId, steps, tokensUsed, used, stepsUnread, newest: newestMessage(steps) };
    }
    return await sessions.correlateTerminal({ machine: agent.machine, program, sessionId, cwd: cwd ?? agent.cwd, startedAt, ended: agent.attention === "finished", ...how }).catch(() => ({ sessionId, steps: [], stepsUnread: true as const })) ?? { sessionId, steps: [] };
  };
  /** What the next message to a terminal runs on. Before anything is said in it, only how its program was started tells. */
  const runsOn = (agent: ExternalAgentRecord, talk: Pick<TerminalTalk, "args" | "startedAt"> | null | undefined, { used, switched, changed, stepsUnread }: Partial<TerminalCorrelationMatch> = {}): RunsOn => {
    const program = agent.program as ResumableProgram;
    return modelInUse({
      program, turn: agent.turn, picked: agent.chosenModel, used, switched, changed, unread: stepsUnread || talk === undefined,
      ...(talk ? { args: talk.args, startedAt: talk.startedAt } : { args: keptArgs(program, herdr.getTerminal(agent.id)?.foreground?.argv ?? []) ?? [] }),
    });
  };
  const modelShown = ({ name, effort, unknown }: RunsOn) => ({ ...(name ? { model: name } : {}), ...(effort ? { effort } : {}), ...(unknown ? { modelUnknown: true as const } : {}) });
  const foundIn = (agent: ExternalAgentRecord, { sessionId, costUsd, tokensUsed, newest }: Omit<TerminalCorrelationMatch, "program">): CorrelationCacheEntry["found"] =>
    ({ sessionId, ...(costUsd !== undefined ? { costUsd } : {}), ...(tokensUsed !== undefined ? { tokensUsed } : {}), ...saidOf(agent, newest) });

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
      return withAdoptionAndSeen({ ...agent, ...cached.found });
    }

    const talk = await talks.of(agent);
    const match = talk && await readTalk(agent, talk);
    if (match) {
      const found = foundIn(agent, match);
      correlationCache.set(agent.id, { at: now, turn: agent.turn, pid: agent.pid, title: agent.title, statusMessage: agent.statusMessage, found });
      return withAdoptionAndSeen({ ...agent, ...found });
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
      agyModel.look();
      titles.changed();
      handover.look();
      if (change.docsChanged) emit({ type: "external_agent.updated", docsChanged: true, at: new Date().toISOString() });
      if (change.resynced) {
        correlationCache.clear();
        void list().then(({ agents }) => { if (!closed) emit({ type: "external_agent.updated", agents, at: new Date().toISOString() }); });
        return;
      }
      if (change.removedId) {
        correlationCache.delete(change.removedId);
        talks.forget(change.removedId);
        const address = herdr.resolveTerminalAddress(change.removedId);
        layoutCleanup = layoutCleanup.then(() => workspace.removeTerminal(address)).catch(error => console.warn("herdr layout", error));
        emit({ type: "external_agent.updated", removedId: change.removedId, at: new Date().toISOString() });
        return;
      }
      if (change.changed) {
        if (!change.changed.canSend) correlationCache.delete(change.changed.id);
        void enrichHerdrSummary(change.changed).then((enriched) => {
          emit({ type: "external_agent.updated", agent: enriched, at: new Date().toISOString() });
        });
      }
    });

    started = herdr.start();
    await started;
    handover.look();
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

  const tellAll = async () => emit({ type: "external_agent.updated", agents: (await list()).agents, at: new Date().toISOString() });

  const readSwarm = async (id: string): Promise<AgySwarmSnapshot | null> => {
    if (!enabled || !id.startsWith(AGY_AGENT_ID_PREFIX)) return null;
    return agy.readSwarm(id).catch(() => null);
  };

  const commandTerminal = (agent: ExternalAgentRecord) => {
    const [on, local] = herdr.resolveTerminalAddress(agent.id).split("/");
    const at = local === undefined ? { windows: agent.machine === "win32" } : { on };
    return { ...at, program: agent.program, ...(agent.cwd ? { cwd: agent.cwd } : {}) };
  };
  const readCommands = async (id: string, now = false) => {
    if (!enabled) return null;
    await ensureStarted();
    const agent = herdr.getAgent(id);
    if (!agent?.canKeys) return null;
    if (!now) return { commands: [...await agentCommands.list(commandTerminal(agent))] };
    const { commands, asking } = agentCommands.known(commandTerminal(agent));
    return { commands: [...commands], asking };
  };

  const readDetail = async (id: string, subagentId?: string, quick = false): Promise<ExternalAgentDetail | null> => {
    const detail = await readOwnDetail(id, quick);
    if (!detail || subagentId === undefined) return detail;
    const { program, sessionId, cwd } = detail.agent;
    const steps = program === "claude" && sessionId ? await sessions.readSubagentSteps(sessionId, subagentId, cwd) : undefined;
    return steps ? { ...detail, steps } : null;
  };

  const coordinatorAt = (id: string) => {
    const coordinator = herdr.getAgent(id), name = coordinator?.space?.split("/").at(-1);
    if (!coordinator?.coordinator) return null;
    return { coordinator, space: coordinator.space ?? "", place: name && /^[\w.-]+$/.test(name) ? { machine: externalAgentMachineName(coordinator), space: name } : null };
  };

  const readOverview = async (id: string): Promise<CoordinatorOverview | null> => {
    if (!enabled) return null;
    await ensureStarted();
    const at = coordinatorAt(id);
    if (!at) return null;
    const { coordinator, space, place } = at;
    const [terminals, list, items] = await Promise.all([
      Promise.all(herdr.getAgents().filter((each) => each.id !== id).map((each) => enrichHerdrSummary(each))),
      place ? workspace.readCoordinatorList(place).catch(() => "unread" as const) : null,
      place ? workspace.readFlowItems(place).catch(() => "unread" as const) : undefined,
    ]);
    const read = list === "unread" ? undefined : list ?? undefined, putAway = desk.putAway(space, read?.writtenAt);
    return {
      ...coordinatorOverview({ coordinator, terminals, list: read, items: items === "unread" ? undefined : items, ...await desk.facts(coordinator, read) }),
      ...(read?.archived ? { archived: read.archived } : {}), ...(putAway ? { putAway } : {}), ...(list === "unread" ? { unread: true as const } : {}),
      ...(items === "unread" ? { itemsUnread: true as const } : {}),
    };
  };

  const readArchivedOverview = async (id: string): Promise<ArchivedOverview | null> => {
    if (!enabled) return null;
    await ensureStarted();
    const at = coordinatorAt(id);
    return at && archivedOverview(at.place ? await workspace.readCoordinatorArchive(at.place) : "");
  };

  /** One after another: the computer and the phone may ask for the same at once. */
  const actOnOverview = (id: string, request: OverviewAction): Promise<OverviewActionResult | null> => inOrder(`overview:${id}`, async () => {
    const before = await readOverview(id), at = coordinatorAt(id);
    if (!before || !at) return null;
    if (before.unread) throw conflict("现在读不到总协调者记的任务，稍后再试。");
    const done = await desk.act(at.coordinator, request, before);
    return { ...done, overview: (await readOverview(id)) ?? before };
  });

  const readImage = async (id: string, ref: string, subagentId?: string) => {
    const agent = (await readOwnDetail(id, true))?.agent;
    if (!agent?.sessionId) return undefined;
    if (agent.program === "claude" || agent.program === "codex") return sessions.readImage(agent, ref, subagentId);
    return subagentId === undefined ? agy.readImage(agent.sessionId, ref, agent.source === "agy-desktop" ? "desktop" : "wsl-cli") : undefined;
  };

  /** Security: only a picture the record of one of the space's jobs names is read, whatever `path` says. */
  const readShot = async (id: string, path: string) => {
    if (!enabled) return undefined;
    await ensureStarted();
    const place = coordinatorAt(id)?.place;
    const items = place && await workspace.readFlowItems(place).catch(() => undefined);
    if (!items?.some(({ report }) => report?.shots.includes(path))) return undefined;
    try {
      const { size, stream } = await workspace.readRawFile({ machine: place!.machine, path }), chunks: Uint8Array[] = [];
      if (size > MAX_IMAGE_BYTES) return undefined;
      if (size > 0) for await (const chunk of stream(0, size - 1)) chunks.push(chunk);
      return imageFile(Buffer.concat(chunks));
    } catch { return undefined; }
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
    const herdrDetail: ExternalAgentDetail | null = known ? { agent: known } : await readTerminal(herdr, id);
    if (!herdrDetail) return null;
    let agent = withAdoptionAndSeen(herdrDetail.agent);
    let steps = herdrDetail.steps;
    let subagents: ExternalAgentDetail["subagents"];
    let context: Pick<ExternalAgentDetail, "model" | "modelUnknown" | "effort" | "contextLeft"> = {};
    let read: Pick<ExternalAgentDetail, "recentOnly" | "stepsUnread" | "conversationUnknown"> = {};

    if (Object.hasOwn(RESUMABLE, agent.program)) {
      const talk = await talkNow(agent);
      if (talk) {
        const match = await readTalk(agent, talk, { steps: true, quick });
        agent = withAdoptionAndSeen({ ...agent, ...foundIn(agent, match) });
        if (match.steps.length) steps = match.steps;
        if (match.recentOnly) read = { recentOnly: true };
        if (match.stepsUnread) read = { stepsUnread: true };
        subagents = match.subagents;
        context = { ...modelShown(runsOn(agent, talk, match)), contextLeft: match.contextLeft };
      } else {
        context = modelShown(runsOn(agent, talk));
        if (talk === undefined) read = { conversationUnknown: true };
      }
    }

    const choices = offeredChoices(agent, herdrDetail.screenText);
    // Codex reports no command, and Antigravity a part of it.
    const asked = agent.blockedKind === "permission" && !agent.starting && /^$|…$/.test(agent.statusMessage ?? "") ? bestEffortPermissionRequest(agent.program, herdrDetail.screenText ?? "") : null;
    return {
      ...herdrDetail,
      agent: asked ? { ...agent, statusMessage: `${asked.title}\n${asked.body}` } : agent,
      ...(choices.length ? { choices } : {}),
      ...context,
      ...read,
      ...(steps ? { steps: titles.signed(id, agent.program === "antigravity" && agent.attention !== "working" ? stoppedOnScreen(steps, herdrDetail.screenText ?? "") : steps) } : {}),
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
      emit({ type: "external_agent.updated", agent: detail.agent, at: new Date().toISOString() });
    }
  };

  const sendToTerminal = async (id: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult> => {
    const { sent, waited } = await holdUntilReady(herdr, id, req.text, req.force), force = req.force || waited;
    const picked = sent ?? (force ? await pickPromptOption(herdr, id, req.text) : null);
    if (picked) return picked;
    if (!await closeOpenPanel(herdr, id)) throw conflict("终端里开着一个界面，没能关掉，消息没有发送。请到终端里关掉它再发。");
    const agent = herdr.getAgent(id);
    if (!force && await staysBlocked(herdr, id)) throw conflict(WAITS_FOR_ANSWER);
    if (req.now === "waiting") return sendNow(herdr, id, req.text, true);
    if (agent && req.text.startsWith("/") && await agentCommands.lacks(commandTerminal(agent), req.text)) {
      throw conflict(`Claude Code 没有 ${req.text.split(/\s/, 1)[0]} 这个命令，收不到这条，所以没有发送。想当普通话说，就去掉开头的“/”。`);
    }
    const result = req.now ? await sendNow(herdr, id, req.text, false)
      : opensPanel(agent?.program ?? "", req.text) ? await sendCommand(herdr, id, { text: req.text, force })
        : await herdr.send(id, { text: typedText(agent?.program, req.text), force, wait: req.wait });
    const refusal = await refusedCommand(herdr, id, req.text, !req.now && agent?.attention === "working");
    if (refusal) throw conflict(refusal);
    return result;
  };

  const send = async (id: string, { about, ...req }: ExternalAgentSendRequest): Promise<ExternalAgentSendResult> => {
    if (!about || !coordinatorAt(id)) return deliver(id, req);
    // One after another: the computer and the phone may answer the same question at once.
    return inOrder(`about:${id}`, async () => {
      const at = coordinatorAt(id);
      if (!at) return deliver(id, req);
      if ("question" in about && desk.answerTo(at.space, about.question)) {
        const overview = await readOverview(id);
        if (!overview || overview.unread) throw conflict("现在读不到总协调者记的任务，稍后再试。");
        // The look at the overview marked it if it was lost on the way.
        const given = desk.answerTo(at.space, about.question), isAsked = overview.rows.some(({ asks, name }) => asks && name === about.question);
        if (given && (!isAsked || Date.parse(about.writtenAt ?? "") < (given.readAt ?? given.at))) {
          if (given.text === req.text) return { ok: true };
          throw conflict(`这个问题已经答过了${given.text && `：${given.text}`}。这一条没有发送。`);
        }
      }
      const settle = await desk.noteSent(at.coordinator, about, req.text);
      let went = false;
      try {
        const result = await deliver(id, req);
        went = result.ok;
        return result;
      } finally { settle(went); }
    });
  };

  const deliver = async (id: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    let result: ExternalAgentSendResult;
    if (id.startsWith(AGY_AGENT_ID_PREFIX)) {
      result = await agy.sendMessage(id, req.text);
    } else if (id.startsWith(CLAUDE_STANDALONE_PREFIX) || id.startsWith(CODEX_STANDALONE_PREFIX)) {
      result = await sessions.sendMessage(id, req.text);
    } else {
      try {
        result = await inOrder(id, () => sendToTerminal(id, req));
      } catch (error) {
        if (error instanceof HerdrRpcError && error.kind === "blocked") {
          throw conflict(WAITS_FOR_ANSWER);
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
    const result = await inOrder(id, () => (req.panel ? pressPanelKeys(herdr, id, req.keys) : herdr.sendKeys(id, req.keys)));
    void notifyAgentChanged(id);
    return result;
  };

  const switchTerminalModel = async (id: string, { force, ...choice }: TerminalModelChoice & { force?: boolean }): Promise<TerminalModelResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    await ensureStarted();
    const result = await inOrder(id, async (): Promise<TerminalModelResult> => {
      const agent = changeable(herdr, id), talk = await talks.of(agent);
      const now = runsOn(agent, talk, talk ? await readTalk(agent, talk, { steps: true, quick: true }) : undefined);
      if (agent.program === "antigravity") return agyModel.pick(id, { ...choice, force }, now);
      await switchModel(herdr, id, choice, now);
      return { ok: true };
    });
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
      result = await stopTerminal(herdr, id);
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
      if (req.template?.startsWith("coordinator-")) handover.refuseSecond(req.space);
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
    if ([AGY_AGENT_ID_PREFIX, CLAUDE_STANDALONE_PREFIX, CODEX_STANDALONE_PREFIX].some((prefix) => id.startsWith(prefix))) {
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
    await tellAll();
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
    const leads = req.labels?.["herdr.role"] === "coordinator";
    if (leads) handover.refuseSecond(herdr.getAgent(id)?.space, id);
    const updated = await herdr.labelAgent(id, leads ? { ...req, labels: { ...req.labels, "herdr.leads-since": String(Date.now()), "herdr.took-over": "" } } : req);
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
    await tellAll();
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
    typed: (id, data) => { agyModel.typed(id, data); restore.typed(id, data); },
    ptyAddress: async id => { await ensureStarted(); return herdr.resolveTerminalAddress(id); },
    close: async () => {
      closed = true;
      restore.close();
      agyModel.close();
      handover.close();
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
    readOverview,
    readArchivedOverview,
    actOnOverview,
    readImage,
    readShot,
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
    switchModel: switchTerminalModel,
    handOver: async (id, req) => { await ensureStarted(); await handover.begin(id, req); handover.look(); },
    endHandover: async (id) => { await ensureStarted(); await handover.end(id); },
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
    createSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const sp = await workspace.createSpace(req); await tellAll(); return sp; },
    updateSpace: async (id, req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); return workspace.updateSpace(id, req); },
    deleteSpace: async (id, opts) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.deleteSpace(id, opts); await tellAll(); return out; },
    createWorktreeSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.createWorktreeSpace(req); await tellAll(); return out; },
    listDirectory: async (opts) => { await ensureStarted(); return workspace.listDirectory(opts); },
    resolveFile: async (req) => { await ensureStarted(); return workspace.resolveFile(req); },
    readFileContent: async (opts) => { await ensureStarted(); return workspace.readFileContent(opts); },
    readRawFile: async (opts) => { await ensureStarted(); return workspace.readRawFile(opts); },
    writeFileContent: async (opts) => { await ensureStarted(); return workspace.writeFileContent(opts); },
    listModels: async (at) => { await ensureStarted(); return workspace.listModels(at); },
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
