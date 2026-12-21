// One Stop per press. The desktop learns each thread's running turn from its live runtime frames and names it in
// the Stop, so a Stop the server receives after that turn ended reaches nothing (it answers "already-stopped")
// instead of the queued message that started next. A repeat within a second, the second click of a double click,
// never leaves this client at all.
import { useSyncExternalStore } from "react";

import type { RuntimeEvent } from "../../shared/runtime-events";
import { isCancelledTranscriptRow } from "../../shared/client-cancel";
import type { Message } from "@/state/store";
import { stopLiveReply } from "@/state/live-reply";

export const STOP_REPEAT_MS = 1_000;

const liveTurns = new Map<string, string>();
const turnStarts = new Map<string, number>();
const lastStops = new Map<string, number>();
const pendingStops = new Map<string, { turnId?: string }>();
const stopsHere = new Map<string, number>();
const watchers = new Set<() => void>();
const notify = () => { for (const watch of Array.from(watchers)) watch(); };
const subscribe = (watch: () => void) => {
  watchers.add(watch);
  return () => { watchers.delete(watch); };
};

/** Follows turn.started and turn.completed frames; a thread between turns has no live turn to name. */
export function noteRuntimeTurn(event: Pick<RuntimeEvent, "type" | "threadId" | "turnId">): void {
  if (!event.turnId) return;
  if (event.type === "turn.started") {
    if (pendingStops.get(event.threadId)?.turnId !== event.turnId) pendingStops.delete(event.threadId);
    liveTurns.set(event.threadId, event.turnId);
    turnStarts.set(event.threadId, (turnStarts.get(event.threadId) ?? 0) + 1);
  }
  else if (event.type === "turn.completed") {
    if (liveTurns.get(event.threadId) === event.turnId) liveTurns.delete(event.threadId);
    const stop = pendingStops.get(event.threadId);
    if (stop && (!stop.turnId || stop.turnId === event.turnId)) pendingStops.delete(event.threadId);
  }
  else return;
  notify();
}

/** The live stream restarted without the frames it missed (or the server restarted): what it knew of turns is stale. */
export function forgetLiveTurns(): void {
  liveTurns.clear();
  pendingStops.clear();
  notify();
}

/** How many turns this client has seen start in a thread: a change means another turn ran. */
export function turnStartCount(threadId: string): number {
  return turnStarts.get(threadId) ?? 0;
}

/** The turn this client saw start in a thread and not yet end; undefined when it has seen none. */
export function liveTurnOf(threadId: string): string | undefined {
  return liveTurns.get(threadId);
}

export function useLiveTurn(threadId: string): string | undefined {
  return useSyncExternalStore(subscribe, () => liveTurns.get(threadId), () => undefined);
}

/** Tests only: start from no live turns and no recent Stops. */
export function forgetStops(): void {
  forgetLiveTurns();
  lastStops.clear();
  stopsHere.clear();
  turnStarts.clear();
}

export function useStopping(threadId: string): boolean {
  return useSyncExternalStore(subscribe, () => pendingStops.has(threadId), () => false);
}

type StopAction = ({ type: "interrupt"; botId: string } | { type: "interruptGroup"; groupId: string }) & { threadId?: string; onError?: () => void };
type Api = (path: string, init?: RequestInit) => Promise<unknown>;

export async function sendStop(api: Api, action: StopAction, showError: (error: unknown) => void): Promise<void> {
  const target = action.type === "interrupt" ? `bots/${action.botId}` : `groups/${action.groupId}`;
  const key = action.threadId ?? target;
  const now = Date.now();
  const last = lastStops.get(key);
  if (pendingStops.has(key) || (last !== undefined && now - last < STOP_REPEAT_MS)) return;
  if (action.type === "interrupt") {
    lastStops.set(key, now);
    if (action.threadId) stopLiveReply(action.threadId);
  }
  const turnId = action.threadId ? liveTurnOf(action.threadId) : undefined;
  const request = { turnId };
  pendingStops.set(key, request);
  notify();
  try {
    const result = await api(`/api/${target}/interrupt`, {
      method: "POST",
      body: action.threadId ? JSON.stringify({ threadId: action.threadId, turnId }) : undefined,
    });
    if (action.type === "interruptGroup") return;
    // That turn was over: this client missed its end. Name none next time, so the next press reaches what runs.
    const over = (result as { outcome?: unknown } | null)?.outcome === "already-stopped";
    if (!over && action.threadId) {
      stopsHere.set(action.threadId, now);
      notify();
    }
    if (over && action.threadId && liveTurns.get(action.threadId) === turnId) {
      liveTurns.delete(action.threadId);
      notify();
    }
  } catch (error) {
    // Refused: the next press is a new Stop, not a repeat.
    if (lastStops.get(key) === now) lastStops.delete(key);
    showError(error);
    action.onError?.();
  } finally {
    if (pendingStops.get(key) === request) {
      pendingStops.delete(key);
      notify();
    }
  }
}

/** When this client's Stop last reached a turn in the thread. */
export function useStoppedAt(threadId: string): number | undefined {
  return useSyncExternalStore(subscribe, () => stopsHere.get(threadId), () => undefined);
}

/** A Stop from here ended the turn on the newest message, and nothing came after it: not an answer, not the server's
 * own stopped row. */
export function stopNoticeDue(messages: readonly Message[], stoppedAt: number | undefined, busy: boolean): boolean {
  if (busy || stoppedAt === undefined) return false;
  const asked = messages.findLastIndex((message) => message.role === "user");
  if (asked < 0 || messages[asked]!.at > stoppedAt) return false;
  return !messages.slice(asked + 1).some((message) => message.kind === "text" || isCancelledTranscriptRow(message));
}
