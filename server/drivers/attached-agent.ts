/** ProviderDriver bridging adopted external CLI and desktop agent sessions into OpenMausBot turns and approval cards. */
import type {
  DriverCreateInput,
  ProviderDriver,
  ProviderInstance,
  RequestOutcome,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
  SteerOutcome,
} from "../contracts.ts";
import { newEventId, newId, TurnNotStartedError } from "../contracts.ts";
import type {
  ExternalAgentDetail,
  ExternalAgentInterruptResult,
  ExternalAgentKeysRequest,
  ExternalAgentKeysResult,
  ExternalAgentRecord,
  ExternalAgentSendRequest,
  ExternalAgentSendResult,
  ExternalAgentTargetBinding,
  ExternalAgentUpdatedEvent,
} from "../../shared/external-agents.ts";
import { bestEffortPermissionRequest } from "../../shared/permission-request.ts";
import { suggestedKeys } from "../../shared/startup-question.ts";

export const ATTACHED_AGENT_DRIVER_KIND = "attachedAgent";
export const ATTACHED_AGENT_INSTANCE_ID = "attached-agent";
export const ATTACHED_AGENT_MODEL_ID = "attached";

export interface AttachedAgentBridge {
  resolveAgent(binding: ExternalAgentTargetBinding): Promise<ExternalAgentRecord | null> | ExternalAgentRecord | null;
  bindingForThread?(threadId: string): ExternalAgentTargetBinding | null;
  rawUserText?(threadId: string): string | undefined;
  readDetail(agentId: string): Promise<ExternalAgentDetail | null>;
  send(agentId: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult>;
  sendKeys(agentId: string, req: ExternalAgentKeysRequest): Promise<ExternalAgentKeysResult>;
  interrupt(agentId: string): Promise<ExternalAgentInterruptResult>;
  markSeen?(id: string, req?: number | { seenTurn?: number }): Promise<{ ok: boolean } | void>;
  subscribe(listener: (event: ExternalAgentUpdatedEvent) => void): () => void;
}

export interface AttachedAgentDriverConfig {
  pollMs?: number;
  turnTimeoutMs?: number;
  bridge?: AttachedAgentBridge;
}

let activeBridge: AttachedAgentBridge | null = null;

export function bindAttachedAgentBridge(bridge: AttachedAgentBridge | null): void {
  activeBridge = bridge;
}

export function parseTargetBinding(raw: unknown): ExternalAgentTargetBinding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const targetKind = candidate.targetKind;
  const machine = candidate.machine;
  if (
    targetKind !== "herdr" &&
    targetKind !== "agy-desktop" &&
    targetKind !== "claude-standalone" &&
    targetKind !== "codex-standalone"
  ) {
    return null;
  }
  if (machine !== "win32" && machine !== "wsl") return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const binding: ExternalAgentTargetBinding = {
    targetKind,
    machine,
    ...(str(candidate.agentId) ? { agentId: str(candidate.agentId) } : {}),
    ...(str(candidate.terminalId) ? { terminalId: str(candidate.terminalId) } : {}),
    ...(str(candidate.sessionId) ? { sessionId: str(candidate.sessionId) } : {}),
    ...(str(candidate.cwd) ? { cwd: str(candidate.cwd) } : {}),
    ...(str(candidate.program) ? { program: str(candidate.program) } : {}),
  };
  if (!binding.agentId && !binding.terminalId && !binding.sessionId) return null;
  return binding;
}

interface ActiveTurnState {
  threadId: string;
  turnId: string;
  agentId: string;
  initialTurn: number;
  initialStepCount: number;
  emittedStepCount: number;
  emittedAssistantChars: number;
  assistantText: string;
  initialScreenText: string;
  lastObservedScreen: string;
  screenChangedOnce: boolean;
  sawWorking: boolean;
  openRequestId: string | null;
  lastBlockedKey: string | null;
  lastTokens: number | undefined;
  initialCost: number | undefined;
  settled: boolean;
  syncing: boolean;
  resyncWanted: boolean;
  latestHint: ExternalAgentRecord | undefined;
  cleanup: () => void;
}

function summarizeScreenDelta(before: string, after: string): string {
  const trimmedAfter = after.trimEnd();
  if (!trimmedAfter) return "";
  const trimmedBefore = before.trimEnd();
  if (!trimmedBefore) return trimmedAfter.slice(-2_000);
  if (trimmedAfter === trimmedBefore) return "";
  if (trimmedAfter.startsWith(trimmedBefore)) {
    return trimmedAfter.slice(trimmedBefore.length).trim();
  }
  const beforeLines = trimmedBefore.split("\n");
  const afterLines = trimmedAfter.split("\n");
  const anchor = beforeLines[beforeLines.length - 1]?.trim();
  if (anchor) {
    const idx = afterLines.lastIndexOf(anchor);
    if (idx >= 0 && idx + 1 < afterLines.length) {
      return afterLines.slice(idx + 1).join("\n").trim();
    }
  }
  return afterLines.slice(-16).join("\n").trim();
}

export const AttachedAgentDriver: ProviderDriver<AttachedAgentDriverConfig> = {
  driverKind: ATTACHED_AGENT_DRIVER_KIND,
  metadata: {
    displayName: "Attached Agent",
    access: "custom",
  },
  models: {
    default: ATTACHED_AGENT_MODEL_ID,
    options: [{ id: ATTACHED_AGENT_MODEL_ID, label: "Attached session", custom: true }],
  },
  decodeConfig(raw: unknown): AttachedAgentDriverConfig {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const record = raw as Record<string, unknown>;
    return {
      ...(typeof record.pollMs === "number" && record.pollMs >= 50 ? { pollMs: record.pollMs } : {}),
      ...(typeof record.turnTimeoutMs === "number" && record.turnTimeoutMs >= 500
        ? { turnTimeoutMs: record.turnTimeoutMs }
        : {}),
      ...(record.bridge && typeof record.bridge === "object"
        ? { bridge: record.bridge as AttachedAgentBridge }
        : {}),
    };
  },
  defaultConfig: () => ({}),
  async create(input: DriverCreateInput<AttachedAgentDriverConfig>): Promise<ProviderInstance> {
    const listeners = new Set<RuntimeEventListener>();
    const activeTurns = new Map<string, ActiveTurnState>();
    const knownSessions = new Set<string>();
    const starting = new Map<string, { stopped: boolean }>();
    const pollMs = input.config.pollMs ?? 1_200;
    const turnTimeoutMs = input.config.turnTimeoutMs ?? 30 * 60_000;
    const getBridge = (): AttachedAgentBridge | null => input.config.bridge ?? activeBridge;

    type DistributivePayload<T> = T extends RuntimeEvent ? Omit<T, "eventId" | "provider" | "providerInstanceId" | "threadId" | "createdAt" | "turnId"> : never;
    const emit = (
      threadId: string,
      turnId: string | undefined,
      payload: DistributivePayload<RuntimeEvent>,
    ) => {
      const event = {
        eventId: newEventId(),
        provider: ATTACHED_AGENT_DRIVER_KIND,
        providerInstanceId: input.instanceId,
        threadId,
        createdAt: new Date().toISOString(),
        ...(turnId ? { turnId } : {}),
        ...payload,
      } as RuntimeEvent;
      for (const listener of Array.from(listeners)) listener(event);
    };

    const settleTurn = (
      state: ActiveTurnState,
      outcome: { ok: boolean; stopReason: string; errorMessage?: string; finalAgent?: ExternalAgentRecord },
    ) => {
      if (state.settled) return;
      state.settled = true;
      activeTurns.delete(state.threadId);
      state.cleanup();
      if (state.openRequestId) {
        const closedId = state.openRequestId;
        state.openRequestId = null;
        emit(state.threadId, state.turnId, {
          type: "request.resolved",
          requestId: closedId,
          behavior: "deny",
          source: "system",
        });
      }
      if (!outcome.ok && outcome.errorMessage) {
        emit(state.threadId, state.turnId, {
          type: "runtime.error",
          message: outcome.errorMessage,
          terminal: true,
        });
      }
      const endCost = outcome.finalAgent?.costUsd;
      const costDelta =
        typeof endCost === "number" && typeof state.initialCost === "number"
          ? Math.max(0, endCost - state.initialCost)
          : typeof endCost === "number"
            ? endCost
            : null;
      emit(state.threadId, state.turnId, {
        type: "turn.completed",
        ok: outcome.ok,
        stopReason: outcome.stopReason,
        cost: costDelta,
      });
    };

    const runSingleSync = async (bridge: AttachedAgentBridge, state: ActiveTurnState) => {
      if (state.settled) return;
      const hint = state.latestHint;
      state.latestHint = undefined;
      const detail = await bridge.readDetail(state.agentId).catch(() => null);
      if (state.settled) return;
      const agent = detail?.agent ?? hint;
      if (!agent) return;

      if (typeof agent.tokensUsed === "number" && agent.tokensUsed !== state.lastTokens) {
        state.lastTokens = agent.tokensUsed;
        emit(state.threadId, state.turnId, {
          type: "thread.token-usage.updated",
          input: agent.tokensUsed,
          output: 0,
          contextTokens: agent.tokensUsed,
        });
      }

      const steps = detail?.steps ?? [];
      while (state.emittedStepCount < steps.length) {
        const step = steps[state.emittedStepCount]!;
        state.emittedStepCount++;
        if (step.role === "tool" || (step.toolName && !step.content)) {
          if (!step.toolName && !step.summary) continue;
          const itemId = `step-${step.index}`;
          emit(state.threadId, state.turnId, {
            type: "item.started",
            itemId,
            itemType: "tool",
            title: step.toolName ?? "tool",
            reads: "outside",
            summary: step.summary.slice(0, 200),
          });
          emit(state.threadId, state.turnId, {
            type: "item.completed",
            itemId,
            itemType: "tool",
            ok: true,
          });
        } else if (step.role === "assistant") {
          const body = (step.content ?? step.summary).trim();
          if (body) {
            const chunk = state.assistantText ? `\n\n${body}` : body;
            state.assistantText += chunk;
            state.emittedAssistantChars += body.length;
            emit(state.threadId, state.turnId, {
              type: "content.delta",
              itemId: `assistant-${state.turnId}`,
              streamKind: "assistant_text",
              delta: chunk,
            });
          }
        }
      }

      if (agent.attention === "working") {
        state.sawWorking = true;
      }

      if (agent.attention === "blocked") {
        state.sawWorking = true;
        const blockedKey = `${agent.turn ?? 0}:${agent.blockedKind ?? "permission"}:${agent.statusMessage ?? ""}`;
        if (!state.openRequestId && state.lastBlockedKey !== blockedKey) {
          state.lastBlockedKey = blockedKey;
          const requestId = newId();
          state.openRequestId = requestId;
          const asked = agent.blockedKind === "permission" && !agent.starting ? bestEffortPermissionRequest(agent.program, detail?.screenText ?? "") : null;
          const screenExcerpt = asked ? `${asked.title}\n${asked.body}` : detail?.screenText?.trim().slice(-600);
          emit(state.threadId, state.turnId, {
            type: "request.opened",
            requestId,
            requestType: agent.blockedKind === "question" ? "question" : "permission",
            tool: agent.program,
            summary: agent.statusMessage ?? `${agent.title} is waiting for confirmation`,
            ...(screenExcerpt ? { detail: screenExcerpt } : {}),
          });
        }
        return;
      }

      if (state.openRequestId) {
        const resolvedId = state.openRequestId;
        state.openRequestId = null;
        emit(state.threadId, state.turnId, {
          type: "request.resolved",
          requestId: resolvedId,
          behavior: "allow",
          source: "auto",
        });
      }

      const turnAdvanced = typeof agent.turn === "number" && agent.turn > state.initialTurn;
      const stepsAdvanced =
        steps.length > state.initialStepCount &&
        steps.slice(state.initialStepCount).some((step) => step.role === "assistant");
      let shellOutputSettled = false;
      if (agent.program === "shell" && detail?.screenText !== undefined) {
        const delta = summarizeScreenDelta(state.initialScreenText, detail.screenText);
        if (delta) {
          if (detail.screenText !== state.lastObservedScreen) {
            state.lastObservedScreen = detail.screenText;
            state.screenChangedOnce = true;
          } else if (state.screenChangedOnce && agent.attention === "idle") {
            shellOutputSettled = true;
          }
        }
      }
      const finishedAfterWork =
        (agent.attention === "done" || agent.attention === "idle" || agent.attention === "finished") &&
        (turnAdvanced || state.sawWorking || stepsAdvanced || shellOutputSettled);

      if (agent.attention === "error" && (state.sawWorking || turnAdvanced)) {
        settleTurn(state, {
          ok: false,
          stopReason: "error",
          errorMessage: agent.statusMessage ?? "External agent reported an error.",
          finalAgent: agent,
        });
        return;
      }

      if (finishedAfterWork) {
        if (state.emittedAssistantChars === 0 && detail?.screenText) {
          const fallback = summarizeScreenDelta(state.initialScreenText, detail.screenText);
          if (fallback) {
            state.assistantText += fallback;
            state.emittedAssistantChars += fallback.length;
            emit(state.threadId, state.turnId, {
              type: "content.delta",
              itemId: `assistant-${state.turnId}`,
              streamKind: "assistant_text",
              delta: fallback,
            });
          }
        }
        if (state.assistantText.trim()) {
          emit(state.threadId, state.turnId, {
            type: "item.completed",
            itemId: `assistant-${state.turnId}`,
            itemType: "assistant_text",
            text: state.assistantText,
          });
        }
        await bridge.markSeen?.(state.agentId, agent.turn).catch(() => {});
        settleTurn(state, { ok: true, stopReason: "end_turn", finalAgent: agent });
      }
    };

    const scheduleSync = async (bridge: AttachedAgentBridge, state: ActiveTurnState, latest?: ExternalAgentRecord) => {
      if (state.settled) return;
      if (latest) state.latestHint = latest;
      if (state.syncing) {
        state.resyncWanted = true;
        return;
      }
      state.syncing = true;
      try {
        do {
          state.resyncWanted = false;
          await runSingleSync(bridge, state);
        } while (state.resyncWanted && !state.settled);
      } finally {
        state.syncing = false;
      }
    };

    const instance: ProviderInstance = {
      instanceId: input.instanceId,
      driverKind: ATTACHED_AGENT_DRIVER_KIND,
      displayName: input.displayName ?? "Attached Agent",
      enabled: input.enabled,
      models: AttachedAgentDriver.models,
      snapshot: async () =>
        getBridge()
          ? { state: "available", version: "1.0.0", authenticated: true }
          : { state: "unavailable", reason: "External agent bridge is not initialized." },
      adapter: {
        provider: ATTACHED_AGENT_DRIVER_KIND,
        capabilities: {
          sessionModelSwitch: "unsupported",
          queueing: true,
          computerMcp: true,
          localComputerMcp: true,
          browserMcp: true,
        },
        async sendTurn(turn: SendTurnInput) {
          const turnId = newId();
          const bridge = getBridge();
          if (!bridge) throw new TurnNotStartedError(turnId, "External agent bridge is unavailable.");
          const binding = parseTargetBinding(turn.resumeCursor) ?? bridge.bindingForThread?.(turn.threadId) ?? null;
          if (!binding) {
            throw new TurnNotStartedError(turnId, "This conversation is not attached to an external agent session.");
          }
          const launch = { stopped: false };
          starting.set(turn.threadId, launch);
          const stoppedBeforeSend = () => {
            if (!launch.stopped) return false;
            emit(turn.threadId, turnId, { type: "turn.completed", ok: false, stopReason: "interrupted", cost: null });
            return true;
          };
          let agent: ExternalAgentRecord | null, beforeDetail: ExternalAgentDetail | null;
          try {
            agent = await bridge.resolveAgent(binding);
            if (stoppedBeforeSend()) return { turnId, resumeCursor: binding };
            if (!agent) {
              throw new TurnNotStartedError(turnId, "The attached external agent session is no longer running.");
            }

            const existing = activeTurns.get(turn.threadId);
            if (existing) {
              settleTurn(existing, { ok: false, stopReason: "superseded" });
            }

            beforeDetail = await bridge.readDetail(agent.id).catch(() => null);
            if (stoppedBeforeSend()) return { turnId, resumeCursor: binding };
          } finally {
            if (starting.get(turn.threadId) === launch) starting.delete(turn.threadId);
          }
          const initialSteps = beforeDetail?.steps ?? [];
          knownSessions.add(turn.threadId);
          emit(turn.threadId, turnId, {
            type: "session.started",
            sessionId: null,
            model: agent.program,
          });
          emit(turn.threadId, turnId, { type: "turn.started" });

          let unsub = () => {};
          let pollTimer: ReturnType<typeof setInterval> | null = null;
          let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

          const state: ActiveTurnState = {
            threadId: turn.threadId,
            turnId,
            agentId: agent.id,
            initialTurn: agent.turn ?? 0,
            initialStepCount: initialSteps.length,
            emittedStepCount: initialSteps.length,
            emittedAssistantChars: 0,
            assistantText: "",
            initialScreenText: beforeDetail?.screenText ?? "",
            lastObservedScreen: beforeDetail?.screenText ?? "",
            screenChangedOnce: false,
            sawWorking: false,
            openRequestId: null,
            lastBlockedKey: null,
            lastTokens: agent.tokensUsed,
            initialCost: agent.costUsd,
            settled: false,
            syncing: false,
            resyncWanted: false,
            latestHint: undefined,
            cleanup: () => {
              unsub();
              if (pollTimer) clearInterval(pollTimer);
              if (deadlineTimer) clearTimeout(deadlineTimer);
              pollTimer = null;
              deadlineTimer = null;
            },
          };
          activeTurns.set(turn.threadId, state);

          unsub = bridge.subscribe((event) => {
            if (state.settled) return;
            if (event.removedId === state.agentId) {
              settleTurn(state, {
                ok: false,
                stopReason: "exited",
                errorMessage: "The external agent session exited before finishing the turn.",
              });
              return;
            }
            const match =
              event.agent?.id === state.agentId
                ? event.agent
                : event.agents?.find((candidate) => candidate.id === state.agentId);
            if (match) void scheduleSync(bridge, state, match);
          });

          pollTimer = setInterval(() => {
            void scheduleSync(bridge, state);
          }, pollMs);
          pollTimer.unref?.();

          deadlineTimer = setTimeout(() => {
            settleTurn(state, {
              ok: false,
              stopReason: "timeout",
              errorMessage: "Timed out waiting for the external agent session to settle.",
            });
          }, turnTimeoutMs);
          deadlineTimer.unref?.();

          try {
            const outboundText = bridge.rawUserText?.(turn.threadId)?.trim() || turn.text;
            const sent = await bridge.send(agent.id, { text: outboundText, force: false });
            if (!sent.ok) {
              settleTurn(state, {
                ok: false,
                stopReason: "rejected",
                errorMessage: sent.status
                  ? `External agent rejected input (${sent.status}).`
                  : "External agent rejected input.",
              });
              return { turnId, resumeCursor: binding };
            }
            void scheduleSync(bridge, state);
          } catch (error) {
            settleTurn(state, {
              ok: false,
              stopReason: "error",
              errorMessage: error instanceof Error ? error.message : String(error),
            });
          }

          return { turnId, resumeCursor: binding };
        },
        async interruptTurn(threadId: string) {
          const launch = starting.get(threadId);
          if (launch) launch.stopped = true;
          const state = activeTurns.get(threadId);
          if (!state) return;
          const bridge = getBridge();
          const stopped = await bridge?.interrupt(state.agentId).catch(() => null);
          if (!stopped?.ok) {
            emit(threadId, state.turnId, { type: "runtime.error", message: "Could not reach the external agent to stop it. It may still be running." });
            return;
          }
          settleTurn(state, { ok: false, stopReason: "interrupted" });
        },
        async respondToRequest(
          threadId: string,
          requestId: string,
          decision: { behavior: "allow" | "deny" | "answer"; message?: string; always?: boolean },
        ): Promise<RequestOutcome> {
          const state = activeTurns.get(threadId);
          const bridge = getBridge();
          if (!state || state.openRequestId !== requestId || !bridge) return "unavailable";
          state.openRequestId = null;
          const unavailable = (): RequestOutcome => { if (!state.settled) state.openRequestId = requestId; return "unavailable"; };
          const failed = { ok: false };
          const detail = await bridge.readDetail(state.agentId).catch(() => null);
          const agent = detail?.agent;

          if (decision.behavior === "allow") {
            const ok = agent?.canKeys
              ? (await bridge.sendKeys(state.agentId, { keys: agent.starting ? suggestedKeys(detail?.screenText) : ["Enter"] }).catch(() => failed)).ok
              : (await bridge.send(state.agentId, { text: decision.message?.trim() || "yes", force: true }).catch(() => failed)).ok;
            if (!ok) return unavailable();
            emit(threadId, state.turnId, {
              type: "request.resolved",
              requestId,
              behavior: "allow",
              source: "user",
            });
            return "allowed-once";
          }

          if (decision.behavior === "deny") {
            const denied = agent?.canKeys
              ? (await bridge.sendKeys(state.agentId, { keys: ["Escape"] }).catch(() => failed)).ok
              : agent?.canInterrupt && (await bridge.interrupt(state.agentId).catch(() => failed)).ok;
            if (!denied) return unavailable();
            emit(threadId, state.turnId, {
              type: "request.resolved",
              requestId,
              behavior: "deny",
              source: "user",
            });
            return "rejected";
          }

          const answerText = decision.message?.trim() ?? "";
          const sent = await bridge.send(state.agentId, { text: answerText, force: true }).catch(() => failed);
          if (!sent.ok) return unavailable();
          emit(threadId, state.turnId, {
            type: "request.resolved",
            requestId,
            behavior: "answer",
            source: "user",
          });
          return "answered";
        },
        async steer(threadId: string, text: string, images): Promise<SteerOutcome> {
          if (images && images.length > 0) return "refused";
          const state = activeTurns.get(threadId);
          const bridge = getBridge();
          if (!state || !bridge) return "refused";
          const res = await bridge.send(state.agentId, { text, force: true }).catch(() => ({ ok: false }));
          return res.ok ? "steered" : "refused";
        },
        hasSession: (threadId: string) => knownSessions.has(threadId) || activeTurns.has(threadId),
        stopAll: async () => {
          for (const state of Array.from(activeTurns.values())) {
            settleTurn(state, { ok: false, stopReason: "stopped" });
          }
          knownSessions.clear();
        },
        onEvent: (listener: RuntimeEventListener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      dispose: async () => {
        for (const state of Array.from(activeTurns.values())) {
          settleTurn(state, { ok: false, stopReason: "disposed" });
        }
        knownSessions.clear();
        listeners.clear();
      },
    };
    return instance;
  },
};
