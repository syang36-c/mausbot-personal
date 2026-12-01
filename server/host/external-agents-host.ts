/** Unified host coordinator combining Herdr Core, Desktop Antigravity, and standalone Claude/Codex sessions. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import {
  cleanExternalAgentTitle,
  DEFAULT_EXTERNAL_DESKTOP_PROVIDERS,
  type ExternalAgentAdoptRequest,
  type ExternalAgentAdoptResult,
  type ExternalAgentCloseResult,
  type ExternalAgentDetail,
  type ExternalAgentInterruptResult,
  type ExternalAgentKeysRequest,
  type ExternalAgentKeysResult,
  type ExternalAgentLabelRequest,
  type ExternalAgentMachine,
  type ExternalAgentMachineInfo,
  type ExternalAgentMachineManageRequest,
  type ExternalAgentMachineManageResult,
  type ExternalAgentPasteImageRequest,
  type ExternalAgentPasteImageResult,
  type ExternalAgentPruneResult,
  type ExternalAgentRecord,
  type ExternalAgentResizeRequest,
  type ExternalAgentResizeResult,
  type ExternalAgentSeenRequest,
  type ExternalAgentSendRequest,
  type ExternalAgentSendResult,
  type ExternalAgentsListResponse,
  type ExternalAgentSpawnRequest,
  type ExternalAgentSpawnResult,
  type ExternalAgentTemplateInfo,
  type ExternalAgentTargetBinding,
  type ExternalAgentUpdatedEvent,
  type ExternalDesktopProvidersConfig,
} from "../../shared/external-agents.ts";
import type { AttachedAgentBridge } from "../drivers/attached-agent.ts";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";
import {
  AGY_AGENT_ID_PREFIX,
  createAgyDesktopAdapter,
  type AgyDesktopAdapter,
} from "./adapters/agy-desktop.ts";
import {
  CLAUDE_STANDALONE_PREFIX,
  CODEX_STANDALONE_PREFIX,
  createClaudeCodexSessionsAdapter,
  type ClaudeCodexSessionsAdapter,
} from "./adapters/claude-codex-sessions.ts";
import { createHerdrClient, HerdrRpcError, type HerdrClient } from "./herdr-client.ts";
import { createHerdrWorkspaceHost, type HerdrWorkspaceHost } from "./herdr-workspace.ts";

export interface AdoptedBindingEntry {
  botId: string;
  threadId: string;
  binding: ExternalAgentTargetBinding;
}

export interface ExternalAgentsHostDeps {
  herdr?: HerdrClient; workspace?: HerdrWorkspaceHost; agy?: AgyDesktopAdapter; sessions?: ClaudeCodexSessionsAdapter;
  enabled?: boolean; pollMs?: number; dataDir?: string; clipboardTempDir?: string; platform?: NodeJS.Platform; wslDistro?: string;
  initialProviders?: Partial<ExternalDesktopProvidersConfig>;
  adoptedBindings?: () => ReadonlyArray<AdoptedBindingEntry>;
  rawUserText?: (threadId: string) => string | undefined;
  adoptIntoStore?: (agent: ExternalAgentRecord, binding: ExternalAgentTargetBinding, req: ExternalAgentAdoptRequest) => ExternalAgentAdoptResult;
  onBroadcast?: (event: ExternalAgentUpdatedEvent) => void;
}

export interface ExternalAgentsHost extends Omit<ExternalAgentsRouteHost, "markSeen">, Omit<AttachedAgentBridge, "markSeen"> {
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
  readFileContent: HerdrWorkspaceHost["readFileContent"];
  readRawFile: HerdrWorkspaceHost["readRawFile"];
  revealInExplorer: HerdrWorkspaceHost["revealInExplorer"];
  inspectProjectContext: HerdrWorkspaceHost["inspectProjectContext"];
  getGitChanges: HerdrWorkspaceHost["getGitChanges"];
  getGitDiff: HerdrWorkspaceHost["getGitDiff"];
  start(): Promise<void>;
  close(): Promise<void>;
}

interface CorrelationCacheEntry {
  at: number;
  turn: number | undefined;
  sessionId?: string;
  costUsd?: number;
  tokensUsed?: number;
}

const CORRELATION_TTL_MS = 10_000;
const POLL_NO_LISTENERS_MS = 45_000;
const POLL_IDLE_LISTENERS_MS = 15_000;
const POLL_ACTIVE_LISTENERS_MS = 6_000;
const MAX_PASTE_IMAGE_BYTES = 15 * 1024 * 1024;
const STAGED_PASTE_TTL_MS = 24 * 60 * 60 * 1000;

const IMAGE_MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

function payloadTooLarge(message: string): Error {
  return Object.assign(new Error(message), { status: 413 });
}

function normalizeProvidersConfig(raw: unknown): ExternalDesktopProvidersConfig {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    agyDesktop: typeof rec.agyDesktop === "boolean" ? rec.agyDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.agyDesktop,
    codexDesktop: typeof rec.codexDesktop === "boolean" ? rec.codexDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.codexDesktop,
    claudeDesktop: typeof rec.claudeDesktop === "boolean" ? rec.claudeDesktop : DEFAULT_EXTERNAL_DESKTOP_PROVIDERS.claudeDesktop,
  };
}

function matchesBinding(agent: ExternalAgentRecord, binding: ExternalAgentTargetBinding): boolean {
  if (binding.agentId && agent.id === binding.agentId) return true;
  if (binding.terminalId && agent.terminalId && agent.terminalId === binding.terminalId) return true;
  if (binding.sessionId && agent.sessionId && agent.sessionId === binding.sessionId) return true;
  return false;
}

export function bindingForAgent(agent: ExternalAgentRecord): ExternalAgentTargetBinding {
  return {
    targetKind: agent.source,
    machine: agent.machine,
    agentId: agent.id,
    ...(agent.terminalId ? { terminalId: agent.terminalId } : {}),
    ...(agent.sessionId ? { sessionId: agent.sessionId } : {}),
    ...(agent.cwd ? { cwd: agent.cwd } : {}),
    program: agent.program,
  };
}

function notFound(message: string): Error {
  return Object.assign(new Error(message), { status: 404 });
}

function conflict(message: string): Error {
  return Object.assign(new Error(message), { status: 409 });
}

export function createExternalAgentsHost(deps: ExternalAgentsHostDeps = {}): ExternalAgentsHost {
  const enabled = deps.enabled ?? true;
  const platform = deps.platform ?? process.platform;
  const dataDir = deps.dataDir ?? (process.env.OMB_DATA_DIR?.trim() || join(homedir(), ".openmausbot"));
  const providersFile = join(dataDir, "external-providers.json");
  const herdr = deps.herdr ?? createHerdrClient();
  const workspace = deps.workspace ?? createHerdrWorkspaceHost({ herdrClient: herdr });
  const agy = deps.agy ?? createAgyDesktopAdapter();
  const sessions = deps.sessions ?? createClaudeCodexSessionsAdapter();
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const seenTurns = new Map<string, number>();
  const correlationCache = new Map<string, CorrelationCacheEntry>();
  const agySignatureCache = new Map<string, string>();
  let started = false;
  let closed = false;
  let unsubHerdr: (() => void) | null = null;
  let agyPollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollInFlight: Promise<boolean> | null = null;
  let inFlightAgyFetch: Promise<{ connected: boolean; agents: ExternalAgentRecord[] }> | null = null;
  let lastAgyActive = false;

  const fetchAgySingleFlight = (): Promise<{ connected: boolean; agents: ExternalAgentRecord[] }> => {
    if (inFlightAgyFetch) return inFlightAgyFetch;
    inFlightAgyFetch = agy
      .listAgents()
      .catch(() => ({ connected: false, agents: [] as ExternalAgentRecord[] }))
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

  const withAdoptionAndSeen = (agent: ExternalAgentRecord): ExternalAgentRecord => {
    const adopted = deps.adoptedBindings?.().find((entry) => matchesBinding(agent, entry.binding));
    const localSeen = seenTurns.get(agent.id);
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
      ...(adopted ? { adoptedBotId: adopted.botId, adoptedThreadId: adopted.threadId } : {}),
    };
  };

  const enrichHerdrSummary = async (agent: ExternalAgentRecord): Promise<ExternalAgentRecord> => {
    const now = Date.now();
    const cached = correlationCache.get(agent.id);
    if (cached && cached.turn === agent.turn && now - cached.at < CORRELATION_TTL_MS) {
      return withAdoptionAndSeen({
        ...agent,
        ...(cached.sessionId ? { sessionId: cached.sessionId } : {}),
        ...(cached.costUsd !== undefined ? { costUsd: cached.costUsd } : {}),
        ...(cached.tokensUsed !== undefined ? { tokensUsed: cached.tokensUsed } : {}),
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
        correlationCache.set(agent.id, {
          at: now,
          turn: agent.turn,
          sessionId: match.sessionId,
          costUsd: match.costUsd,
          tokensUsed: match.tokensUsed,
        });
        return withAdoptionAndSeen({
          ...agent,
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.costUsd !== undefined ? { costUsd: match.costUsd } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
      }
    } else if (agent.program === "antigravity" && agent.machine === "wsl") {
      const match = await agy
        .correlateWslCliSession({ sessionId: agent.sessionId, cwd: agent.cwd })
        .catch(() => null);
      if (match) {
        correlationCache.set(agent.id, {
          at: now,
          turn: agent.turn,
          sessionId: match.sessionId,
          tokensUsed: match.tokensUsed,
        });
        return withAdoptionAndSeen({
          ...agent,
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
          if (item.attention === "working" || item.attention === "blocked") anyActive = true;
          const sig = `${item.attention}:${item.updatedAt}:${item.statusMessage ?? ""}`;
          const prev = agySignatureCache.get(item.id);
          if (prev !== undefined && prev !== sig) {
            emit({
              type: "external_agent.updated",
              agent: withAdoptionAndSeen(item),
              at: new Date().toISOString(),
            });
          }
          agySignatureCache.set(item.id, sig);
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
    if (started || !enabled) return;
    started = true;
    closed = false;
    await herdr.start().catch(() => {});
    unsubHerdr = herdr.subscribe((change) => {
      if (change.removedId) {
        correlationCache.delete(change.removedId);
        emit({
          type: "external_agent.updated",
          removedId: change.removedId,
          at: new Date().toISOString(),
        });
        return;
      }
      if (change.changed) {
        void enrichHerdrSummary(change.changed).then((enriched) => {
          emit({
            type: "external_agent.updated",
            agent: enriched,
            at: new Date().toISOString(),
          });
        });
      }
    });

    scheduleNextPoll();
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

    const fetchAgy = async (): Promise<{ connected: boolean; agents: ExternalAgentRecord[] }> => {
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
      return { connected: false, agents: adoptedAgy };
    };

    const [agyResult, standalone] = await Promise.all([
      fetchAgy(),
      collectStandaloneAgents(excludePids, excludeSessionIds),
    ]);

    let anyActive = false;
    for (const item of agyResult.agents) {
      if (item.attention === "working" || item.attention === "blocked") anyActive = true;
      agySignatureCache.set(item.id, `${item.attention}:${item.updatedAt}:${item.statusMessage ?? ""}`);
    }
    lastAgyActive = anyActive;

    const merged = [
      ...enrichedHerdr,
      ...agyResult.agents.map(withAdoptionAndSeen),
      ...standalone.map(withAdoptionAndSeen),
    ];

    return {
      agents: merged,
      herdrConnected: herdr.isConnected(),
      agyConnected: agyResult.connected,
    };
  };

  const readDetail = async (id: string): Promise<ExternalAgentDetail | null> => {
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

    const herdrDetail = await herdr.getDetail(id, { lines: 160 }).catch(() => null);
    if (!herdrDetail) return null;
    let agent = withAdoptionAndSeen(herdrDetail.agent);
    let steps = herdrDetail.steps;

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
        agent = withAdoptionAndSeen({
          ...agent,
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.costUsd !== undefined ? { costUsd: match.costUsd } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
        if (match.steps?.length) steps = match.steps;
      }
    } else if (agent.program === "antigravity" && agent.machine === "wsl") {
      const match = await agy
        .correlateWslCliSession({ sessionId: agent.sessionId, cwd: agent.cwd })
        .catch(() => null);
      if (match) {
        agent = withAdoptionAndSeen({
          ...agent,
          ...(match.sessionId ? { sessionId: match.sessionId } : {}),
          ...(match.tokensUsed !== undefined ? { tokensUsed: match.tokensUsed } : {}),
        });
        if (match.steps?.length) steps = match.steps;
      }
    }

    return {
      ...herdrDetail,
      agent,
      ...(steps ? { steps } : {}),
    };
  };

  const resolveAgent = async (binding: ExternalAgentTargetBinding): Promise<ExternalAgentRecord | null> => {
    if (!enabled) return null;
    await ensureStarted();
    if (binding.agentId) {
      const direct = await readDetail(binding.agentId);
      if (direct) return direct.agent;
    }
    if (binding.targetKind === "herdr" && binding.terminalId) {
      const match = herdr.getAgent(binding.terminalId);
      if (match) return enrichHerdrSummary(match);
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
        result = await herdr.send(id, { text: req.text, force: req.force, wait: req.wait });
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
    if (typeof requestedTurn === "number") {
      seenTurns.set(id, requestedTurn);
    }
    if (!id.startsWith(AGY_AGENT_ID_PREFIX) && !id.startsWith(CLAUDE_STANDALONE_PREFIX) && !id.startsWith(CODEX_STANDALONE_PREFIX)) {
      await herdr.markSeen(id, requestedTurn).catch(() => {});
    }
    void notifyAgentChanged(id);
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
    if (lower.startsWith("herdr:wsl") || lower.startsWith("wsl/") || lower.startsWith("wsl:")) return "wsl";
    if (lower.startsWith("herdr:win32") || lower.startsWith("win32/") || lower.startsWith("win32:") || lower.startsWith(AGY_AGENT_ID_PREFIX)) {
      return "win32";
    }
    const found = herdr.getAgent?.(id);
    if (found?.machine === "wsl" || found?.machine === "win32") return found.machine;
    return platform === "win32" ? "win32" : "wsl";
  };

  const pruneStagedImages = async (dirPath: string): Promise<void> => {
    try {
      const cutoff = Date.now() - STAGED_PASTE_TTL_MS;
      const entries = await readdir(dirPath);
      await Promise.all(entries.map(async (entry) => {
        if (!entry.startsWith("paste-")) return;
        const full = join(dirPath, entry);
        const st = await stat(full).catch(() => null);
        if (st && st.isFile() && st.mtimeMs < cutoff) {
          await unlink(full).catch(() => {});
        }
      }));
    } catch { /* best-effort cleanup */ }
  };

  const pasteImage = async (
    id: string,
    req: ExternalAgentPasteImageRequest,
  ): Promise<ExternalAgentPasteImageResult> => {
    if (!enabled) throw conflict("External agents bridge is disabled.");
    if (req.fileName && (req.fileName.includes("..") || /[\\/\0]/.test(req.fileName))) {
      throw badRequest("Invalid image fileName.");
    }
    const mime = String(req.mimeType ?? "").split(";")[0]!.trim().toLowerCase();
    const ext = IMAGE_MIME_EXT[mime];
    if (!ext) throw badRequest("Unsupported image mimeType.");

    const rawB64 = String(req.dataBase64 ?? "").trim().replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
    if (!rawB64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(rawB64)) {
      throw badRequest("Invalid base64 image payload.");
    }
    const decoded = Buffer.from(rawB64, "base64");
    if (decoded.byteLength === 0) throw badRequest("Empty image payload.");
    if (decoded.byteLength > MAX_PASTE_IMAGE_BYTES) {
      throw payloadTooLarge("Image exceeds the 15 MB paste limit.");
    }

    const targetMachine = inferAgentMachine(id);
    const fileName = `paste-${Date.now()}-${randomBytes(4).toString("hex")}.${ext}`;

    if (targetMachine === "wsl") {
      const posixPath = deps.clipboardTempDir
        ? `${deps.clipboardTempDir.replace(/\\/g, "/").replace(/\/+$/, "")}/${fileName}`
        : posix.join("/tmp/openmausbot-clipboard", fileName);
      let hostDir: string;
      if (deps.clipboardTempDir) {
        hostDir = deps.clipboardTempDir;
      } else if (platform === "win32") {
        const distro = deps.wslDistro || process.env.OMB_WSL_DISTRO || "Ubuntu-24.04";
        const wslLocalhostRoot = `\\\\wsl.localhost\\${distro}\\tmp`;
        const wslDollarRoot = `\\\\wsl$\\${distro}\\tmp`;
        const baseTmp = existsSync(wslLocalhostRoot) || !existsSync(wslDollarRoot) ? wslLocalhostRoot : wslDollarRoot;
        hostDir = win32.join(baseTmp, "openmausbot-clipboard");
      } else {
        hostDir = "/tmp/openmausbot-clipboard";
      }
      await mkdir(hostDir, { recursive: true });
      await writeFile(join(hostDir, fileName), decoded);
      void pruneStagedImages(hostDir);
      const shellSafe = /\s/.test(posixPath) ? `'${posixPath.replace(/'/g, "'\\''")}' ` : `${posixPath} `;
      return { ok: true, path: posixPath, shellText: shellSafe };
    }

    const hostDir = deps.clipboardTempDir ?? (platform === "win32" ? win32.join(tmpdir(), "openmausbot-clipboard") : join(tmpdir(), "openmausbot-clipboard"));
    await mkdir(hostDir, { recursive: true });
    const fullWinPath = platform === "win32" && !deps.clipboardTempDir ? win32.join(hostDir, fileName) : join(hostDir, fileName);
    await writeFile(fullWinPath, decoded);
    void pruneStagedImages(hostDir);
    const shellText = /\s/.test(fullWinPath) ? `"${fullWinPath}" ` : `${fullWinPath} `;
    return { ok: true, path: fullWinPath, shellText };
  };

  return {
    start: ensureStarted,
    close: async () => {
      closed = true;
      if (agyPollTimer) clearTimeout(agyPollTimer);
      agyPollTimer = null;
      unsubHerdr?.();
      unsubHerdr = null;
      await Promise.all([herdr.close().catch(() => {}), agy.close().catch(() => {})]);
      started = false;
    },
    list,
    readDetail,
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
    listSpaces: async () => { if (!enabled) return { spaces: [], versions: {} }; await ensureStarted(); return workspace.listSpaces(); },
    createSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const sp = await workspace.createSpace(req); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return sp; },
    updateSpace: async (id, req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); return workspace.updateSpace(id, req); },
    deleteSpace: async (id, opts) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.deleteSpace(id, opts); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return out; },
    createWorktreeSpace: async (req) => { if (!enabled) throw conflict("Disabled"); await ensureStarted(); const out = await workspace.createWorktreeSpace(req); const fresh = await list(); emit({ type: "external_agent.updated", agents: fresh.agents, at: new Date().toISOString() }); return out; },
    listDirectory: async (opts) => { await ensureStarted(); return workspace.listDirectory(opts); },
    readFileContent: async (opts) => { await ensureStarted(); return workspace.readFileContent(opts); },
    readRawFile: async (opts) => { await ensureStarted(); return workspace.readRawFile(opts); },
    revealInExplorer: async (opts) => { await ensureStarted(); return workspace.revealInExplorer(opts); },
    inspectProjectContext: async (opts) => { await ensureStarted(); return workspace.inspectProjectContext(opts); },
    getGitChanges: async (opts) => { await ensureStarted(); return workspace.getGitChanges(opts); },
    getGitDiff: async (opts) => { await ensureStarted(); return workspace.getGitDiff(opts); },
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
    id: string;
    hidden?: boolean;
    chiefOfStaff?: boolean;
    tasks?: ReadonlyArray<{ threadId: string; archivedAt?: number; resumeCursors: Record<string, unknown> }>;
  }>;
  bot(id: string): { id: string; hidden?: boolean } | null | undefined;
  createTask(botId: string, title?: string, activate?: boolean): { threadId: string; resumeCursors: Record<string, unknown> } | null;
  patchTask(
    botId: string,
    threadId: string,
    patch: {
      title?: string;
      modelSelection?: { instanceId: string; model: string };
      lastInstanceId?: string;
      resumeCursors?: Record<string, unknown>;
      cwd?: string;
    },
  ): unknown;
}

export function collectAdoptedBindings(
  store: ExternalAgentStorePort,
  instanceId: string,
  parseBinding: (raw: unknown) => ExternalAgentTargetBinding | null,
): AdoptedBindingEntry[] {
  const entries: AdoptedBindingEntry[] = [];
  for (const bot of store.bots) {
    if (bot.hidden) continue;
    for (const task of bot.tasks ?? []) {
      if (task.archivedAt !== undefined) continue;
      const parsed = parseBinding(task.resumeCursors?.[instanceId]);
      if (parsed) {
        entries.push({ botId: bot.id, threadId: task.threadId, binding: parsed });
      }
    }
  }
  return entries;
}

export function adoptAgentIntoStore(
  store: ExternalAgentStorePort,
  options: {
    instanceId: string;
    modelId: string;
    onBotChanged?: (botId: string) => void;
  },
  agent: ExternalAgentRecord,
  binding: ExternalAgentTargetBinding,
  req: ExternalAgentAdoptRequest,
): ExternalAgentAdoptResult {
  const targetBot =
    (req.botId ? store.bot(req.botId) : undefined) ??
    store.bots.find((candidate) => !candidate.hidden && candidate.chiefOfStaff) ??
    store.bots.find((candidate) => !candidate.hidden);
  if (!targetBot || targetBot.hidden) {
    throw notFound("No available bot found to host the adopted thread.");
  }
  const title = (req.title?.trim() || cleanExternalAgentTitle(agent)).slice(0, 120);
  const created = store.createTask(targetBot.id, title, true);
  if (!created) {
    throw conflict("Could not create an adopted conversation on the selected bot.");
  }
  store.patchTask(targetBot.id, created.threadId, {
    title,
    modelSelection: { instanceId: options.instanceId, model: options.modelId },
    lastInstanceId: options.instanceId,
    resumeCursors: { ...created.resumeCursors, [options.instanceId]: binding },
    ...(agent.cwd ? { cwd: agent.cwd } : {}),
  });
  options.onBotChanged?.(targetBot.id);
  return { ok: true, botId: targetBot.id, threadId: created.threadId };
}
