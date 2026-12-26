/** Event-driven watch & auto-wakeup manager for Chief (`MausBot`) external sub-agent dispatch. */
import { randomUUID } from "node:crypto";
import type { ExternalAgentDetail, ExternalAgentRecord, ExternalAgentStep, ExternalAgentUpdatedEvent } from "../../shared/external-agents.ts";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";

export type ExternalAgentWatchOutcome = "done" | "blocked" | "error";

export interface ExternalAgentWatch {
  id: string;
  agentId: string;
  botId: string;
  threadId: string;
  taskText: string;
  doneWhen?: string;
  baselineTurn: number;
  baselineStepCount: number;
  sawActivity: boolean;
  createdAt: number;
}

export interface ExternalAgentWatchSettledEvent {
  watch: ExternalAgentWatch;
  agent: ExternalAgentRecord;
  outcome: ExternalAgentWatchOutcome;
  terminalTail: string;
  recentSteps: ExternalAgentStep[];
}

export interface ArmExternalAgentWatchInput {
  agentId: string;
  botId: string;
  threadId: string;
  taskText: string;
  doneWhen?: string;
  baselineTurn?: number;
  baselineStepCount?: number;
  baselineScreen?: string;
  initialAgent?: ExternalAgentRecord;
}

export interface ExternalAgentWatchManager {
  armWatch(input: ArmExternalAgentWatchInput): ExternalAgentWatch;
  listWatches(filter?: { botId?: string; threadId?: string }): ExternalAgentWatch[];
  cancelWatch(idOrAgentId: string, threadId?: string): boolean;
  close(): void;
}

export interface ExternalAgentWatchManagerDeps {
  host: Pick<ExternalAgentsRouteHost, "list" | "readDetail" | "subscribe"> & { start?: () => Promise<void> };
  onSettled: (event: ExternalAgentWatchSettledEvent) => void | Promise<void>;
  pollMs?: number;
  graceMs?: number;
  now?: () => number;
}

interface InternalWatchEntry {
  watch: ExternalAgentWatch;
  baselineScreen?: string;
  lastAgent?: ExternalAgentRecord;
  settling: boolean;
}

function tailLines(text: string | undefined, maxLines = 36): string {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd());
  while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop();
  return lines.slice(-maxLines).join("\n").slice(-4000);
}

export function createExternalAgentWatchManager(deps: ExternalAgentWatchManagerDeps): ExternalAgentWatchManager {
  const pollMs = deps.pollMs ?? 2_500;
  const graceMs = deps.graceMs ?? 3_000;
  const now = deps.now ?? Date.now;
  const entries = new Map<string, InternalWatchEntry>();
  let unsubHost: (() => void) | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const syncTimers = () => {
    if (closed || entries.size === 0) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (unsubHost) { unsubHost(); unsubHost = null; }
      return;
    }
    if (!unsubHost) {
      unsubHost = deps.host.subscribe((event: ExternalAgentUpdatedEvent) => {
        if (event.removedId) {
          for (const entry of entries.values()) if (entry.watch.agentId === event.removedId) void maybeSettleRemoved(entry);
          return;
        }
        if (event.agent) {
          for (const entry of entries.values()) if (entry.watch.agentId === event.agent.id) void evaluateEntry(entry, event.agent, null);
        }
      });
    }
    if (!pollTimer) {
      pollTimer = setInterval(() => { void pollActiveWatches(); }, pollMs);
      pollTimer.unref?.();
    }
  };

  const settleEntry = async (
    entry: InternalWatchEntry,
    agent: ExternalAgentRecord,
    outcome: ExternalAgentWatchOutcome,
    prefetched: ExternalAgentDetail | null,
  ) => {
    if (entry.settling || !entries.has(entry.watch.id)) return;
    entry.settling = true;
    entries.delete(entry.watch.id);
    syncTimers();
    const detail = prefetched ?? (await deps.host.readDetail(entry.watch.agentId).catch(() => null));
    await deps.onSettled({
      watch: { ...entry.watch },
      agent: detail?.agent ?? agent,
      outcome,
      terminalTail: tailLines(detail?.screenText),
      recentSteps: (detail?.steps ?? []).filter((step) => step.summary).slice(-8),
    });
  };

  const maybeSettleRemoved = async (entry: InternalWatchEntry) => {
    if (entry.settling || !entries.has(entry.watch.id)) return;
    if (!entry.watch.sawActivity && now() - entry.watch.createdAt < graceMs) return;
    const fallback: ExternalAgentRecord = entry.lastAgent ?? {
      id: entry.watch.agentId, source: "herdr", machine: "wsl", program: "shell",
      title: entry.watch.agentId, attention: "finished", updatedAt: new Date(now()).toISOString(),
      canSend: false, canKeys: false, canInterrupt: false,
    };
    await settleEntry(entry, { ...fallback, attention: "finished" }, "done", null);
  };

  const evaluateEntry = async (entry: InternalWatchEntry, agent: ExternalAgentRecord, prefetched: ExternalAgentDetail | null) => {
    if (entry.settling || !entries.has(entry.watch.id)) return;
    entry.lastAgent = agent;
    const turnAdvanced = (agent.turn ?? 0) > entry.watch.baselineTurn;
    if (agent.attention === "working" || turnAdvanced) entry.watch.sawActivity = true;
    if (now() - entry.watch.createdAt < graceMs) return;
    if (agent.attention === "blocked") return settleEntry(entry, agent, "blocked", prefetched);
    if (agent.attention === "error") return settleEntry(entry, agent, "error", prefetched);
    if (agent.attention === "done" || agent.attention === "idle" || agent.attention === "finished") {
      const detail = prefetched ?? (await deps.host.readDetail(entry.watch.agentId).catch(() => null));
      if (detail?.agent.attention === "working") { entry.watch.sawActivity = true; return; }
      if (!entry.watch.sawActivity) {
        const stepAdvanced = (detail?.steps?.length ?? 0) > entry.watch.baselineStepCount;
        const screenAdvanced = entry.baselineScreen !== undefined && detail?.screenText !== undefined && detail.screenText.trim() !== entry.baselineScreen.trim();
        if (stepAdvanced || screenAdvanced) entry.watch.sawActivity = true;
      }
      if (entry.watch.sawActivity) await settleEntry(entry, detail?.agent ?? agent, "done", detail);
    }
  };

  const pollActiveWatches = async () => {
    if (closed || entries.size === 0) { syncTimers(); return; }
    for (const entry of Array.from(entries.values())) {
      if (entry.settling || !entries.has(entry.watch.id)) continue;
      const detail = await deps.host.readDetail(entry.watch.agentId).catch(() => undefined);
      if (detail === undefined) continue;
      if (!detail) { await maybeSettleRemoved(entry); continue; }
      await evaluateEntry(entry, detail.agent, detail);
    }
  };

  return {
    armWatch(input) {
      for (const [id, ex] of entries) {
        if (ex.watch.botId === input.botId && ex.watch.threadId === input.threadId && ex.watch.agentId === input.agentId) entries.delete(id);
      }
      const watch: ExternalAgentWatch = {
        id: randomUUID(),
        agentId: input.agentId,
        botId: input.botId,
        threadId: input.threadId,
        taskText: input.taskText.slice(0, 2000),
        ...(input.doneWhen ? { doneWhen: input.doneWhen.slice(0, 1000) } : {}),
        baselineTurn: input.baselineTurn ?? 0,
        baselineStepCount: input.baselineStepCount ?? 0,
        sawActivity: false,
        createdAt: now(),
      };
      entries.set(watch.id, { watch, baselineScreen: input.baselineScreen, lastAgent: input.initialAgent, settling: false });
      void deps.host.start?.().catch(() => {});
      syncTimers();
      return { ...watch };
    },
    listWatches(filter) {
      return Array.from(entries.values())
        .map((e) => ({ ...e.watch }))
        .filter((w) => (!filter?.botId || w.botId === filter.botId) && (!filter?.threadId || w.threadId === filter.threadId));
    },
    cancelWatch(idOrAgentId, threadId) {
      let removed = false;
      for (const [id, entry] of entries) {
        if ((id === idOrAgentId || entry.watch.agentId === idOrAgentId) && (!threadId || entry.watch.threadId === threadId)) {
          entries.delete(id);
          removed = true;
        }
      }
      syncTimers();
      return removed;
    },
    close() { closed = true; entries.clear(); syncTimers(); },
  };
}

export function formatWatchWakeupPrompt(event: ExternalAgentWatchSettledEvent): string {
  const { watch, agent, outcome, terminalTail, recentSteps } = event;
  const label = agent.title?.trim() || agent.program;
  const lines = [
    `[External sub-agent ${outcome.toUpperCase()}] "${label}" (${agent.id}, ${agent.machine}/${agent.program}${agent.cwd ? `, cwd=${agent.cwd}` : ""})`,
    `Dispatched task: ${watch.taskText.replace(/\s+/g, " ").trim().slice(0, 400)}`,
  ];
  if (watch.doneWhen) lines.push(`Completion criteria (done_when): ${watch.doneWhen}`);
  if (recentSteps.length > 0) {
    lines.push("Recent steps:", ...recentSteps.map((s) => `  - [#${s.index} ${s.role}${s.toolName ? `:${s.toolName}` : ""}] ${String(s.content || s.summary || s.toolName || "").replace(/\s+/g, " ").trim().slice(0, 220)}`));
  }
  if (terminalTail) lines.push("Terminal tail:", "```", terminalTail, "```");
  lines.push(
    outcome === "blocked"
      ? "Action required: The sub-agent is paused at an interactive prompt. If the choice clearly follows from the user's goal, steer it via `external_agents` (`keys` or `send`); otherwise present the options concisely to the user."
      : outcome === "error"
        ? "Action required: The sub-agent reported an error. Diagnose what failed from the output above and either steer a recovery or report clearly to the user."
        : "Action required: Review the sub-agent's output against the user's goal (and `done_when` if set). If further sub-agent work is needed, dispatch it; otherwise summarize the completed result for the user.",
  );
  return lines.join("\n");
}

export function createExternalAgentWatchWakeup(deps: {
  threadExists: (botId: string, threadId: string) => boolean;
  threadBusy: (botId: string, threadId: string) => boolean;
  startTurn: (botId: string, threadId: string, prompt: string) => Promise<unknown>;
  onNotify?: (event: ExternalAgentWatchSettledEvent) => void;
  retryMs?: number;
  maxRetries?: number;
}) {
  const retryMs = deps.retryMs ?? 1_500;
  const maxRetries = deps.maxRetries ?? 40;
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const later = (event: ExternalAgentWatchSettledEvent, failuresLeft: number) => {
    const timer = setTimeout(() => { pendingTimers.delete(timer); attempt(event, failuresLeft); }, retryMs);
    timer.unref?.();
    pendingTimers.add(timer);
  };

  const attempt = (event: ExternalAgentWatchSettledEvent, failuresLeft: number) => {
    const { botId, threadId } = event.watch;
    if (!deps.threadExists(botId, threadId)) return;
    if (deps.threadBusy(botId, threadId)) return later(event, failuresLeft);
    deps.onNotify?.(event);
    void deps.startTurn(botId, threadId, formatWatchWakeupPrompt(event)).catch(() => {
      if (failuresLeft > 0) later(event, failuresLeft - 1);
    });
  };

  return {
    handleSettled: (event: ExternalAgentWatchSettledEvent) => attempt(event, maxRetries),
    close: () => { for (const t of pendingTimers) clearTimeout(t); pendingTimers.clear(); },
  };
}
