/** Unified host coordinator combining Herdr Core, Desktop Antigravity, and standalone Claude/Codex sessions. */
import {
  cleanExternalAgentTitle,
  type ExternalAgentAdoptRequest,
  type ExternalAgentAdoptResult,
  type ExternalAgentCloseResult,
  type ExternalAgentDetail,
  type ExternalAgentInterruptResult,
  type ExternalAgentKeysRequest,
  type ExternalAgentKeysResult,
  type ExternalAgentLabelRequest,
  type ExternalAgentMachineInfo,
  type ExternalAgentMachineManageRequest,
  type ExternalAgentMachineManageResult,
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
  herdr?: HerdrClient;
  workspace?: HerdrWorkspaceHost;
  agy?: AgyDesktopAdapter;
  sessions?: ClaudeCodexSessionsAdapter;
  enabled?: boolean;
  pollMs?: number;
  adoptedBindings?: () => ReadonlyArray<AdoptedBindingEntry>;
  rawUserText?: (threadId: string) => string | undefined;
  adoptIntoStore?: (
    agent: ExternalAgentRecord,
    binding: ExternalAgentTargetBinding,
    req: ExternalAgentAdoptRequest,
  ) => ExternalAgentAdoptResult;
  onBroadcast?: (event: ExternalAgentUpdatedEvent) => void;
}

export interface ExternalAgentsHost extends Omit<ExternalAgentsRouteHost, "markSeen">, Omit<AttachedAgentBridge, "markSeen"> {
  markSeen(id: string, req?: number | ExternalAgentSeenRequest): Promise<{ ok: boolean }>;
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
  const herdr = deps.herdr ?? createHerdrClient();
  const workspace = deps.workspace ?? createHerdrWorkspaceHost({ herdrClient: herdr });
  const agy = deps.agy ?? createAgyDesktopAdapter();
  const sessions = deps.sessions ?? createClaudeCodexSessionsAdapter();
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const seenTurns = new Map<string, number>();
  const correlationCache = new Map<string, CorrelationCacheEntry>();
  const agySignatureCache = new Map<string, string>();
  let started = false;
  let unsubHerdr: (() => void) | null = null;
  let agyPollTimer: ReturnType<typeof setInterval> | null = null;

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

  const ensureStarted = async () => {
    if (started || !enabled) return;
    started = true;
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

    const pollMs = deps.pollMs ?? 2_500;
    if (pollMs > 0) {
      agyPollTimer = setInterval(() => {
        void agy
          .listAgents()
          .then(({ agents }) => {
            for (const item of agents) {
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
          })
          .catch(() => {});
      }, pollMs);
      agyPollTimer.unref?.();
    }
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

    const [agyResult, standalone] = await Promise.all([
      agy.listAgents().catch(() => ({ connected: false, agents: [] as ExternalAgentRecord[] })),
      sessions.listAgents({ excludePids, excludeSessionIds }).catch(() => [] as ExternalAgentRecord[]),
    ]);

    for (const item of agyResult.agents) {
      agySignatureCache.set(item.id, `${item.attention}:${item.updatedAt}:${item.statusMessage ?? ""}`);
    }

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

  return {
    start: ensureStarted,
    close: async () => {
      if (agyPollTimer) clearInterval(agyPollTimer);
      agyPollTimer = null;
      unsubHerdr?.();
      unsubHerdr = null;
      await Promise.all([herdr.close().catch(() => {}), agy.close().catch(() => {})]);
      started = false;
    },
    list,
    readDetail,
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
      listeners.add(listener);
      return () => listeners.delete(listener);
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
