// Engines and gateways may end a turn by saying only that its request was cancelled or aborted (Claude Code's
// "Request was aborted.", a gateway's "context canceled"). After a Stop that sentence is the stop. When nothing asked
// this engine to stop, it is a failure, and the person must read that in words, not see "Stopped" as if they had.
import { clientCancellation } from "../../shared/client-cancel.ts";
import { newEventId, type ProviderInstance, type RuntimeEvent } from "../contracts.ts";
import { noticeFailure } from "../chat-notices.ts";

const SAID_CHARS = 120;

export function unaskedStopFailure(said: string) {
  const quoted = said.replace(/\s+/g, " ").trim().slice(0, SAID_CHARS).replaceAll('"', "'");
  return noticeFailure("chat.notice.unaskedStop", { said: quoted });
}

export function unaskedStopMessage(said: string): string {
  return unaskedStopFailure(said).message;
}

export function withUnaskedStops(instance: ProviderInstance): ProviderInstance {
  const adapter = instance.adapter;
  const running = new Set<string>();
  const starting = new Set<string>();
  const asked = new Set<string>();
  const shown = (item: RuntimeEvent): RuntimeEvent => {
    if (item.type === "turn.started") running.add(item.threadId);
    if (item.type === "turn.completed") {
      running.delete(item.threadId);
      asked.delete(item.threadId);
    }
    if (item.type !== "runtime.error" || asked.has(item.threadId)) return item;
    const said = clientCancellation(item.message);
    return said === null ? item : { ...item, ...unaskedStopFailure(said) };
  };
  (instance as { adapter: ProviderInstance["adapter"] }).adapter = {
    ...adapter,
    onEvent: (listener) => adapter.onEvent((item) => {
      // A turn an engine reports as cancelled, with no Stop asked of it, did not finish: it ends as the failure it is.
      const unasked = item.type === "turn.completed" && item.ok && item.stopReason === "cancelled" && !asked.has(item.threadId);
      const out = shown(item);
      if (!unasked) return listener(out);
      const { eventId: _eventId, ...at } = item;
      listener({ ...at, eventId: newEventId(), type: "runtime.error", terminal: true, ...unaskedStopFailure("cancelled") } as RuntimeEvent);
      listener({ ...out, ok: false } as RuntimeEvent);
    }),
    sendTurn: async (input) => {
      starting.add(input.threadId);
      try {
        return await adapter.sendTurn(input);
      } finally {
        starting.delete(input.threadId);
        if (!running.has(input.threadId)) asked.delete(input.threadId);
      }
    },
    interruptTurn: (threadId, turnId) => {
      if (running.has(threadId) || starting.has(threadId)) asked.add(threadId);
      return adapter.interruptTurn(threadId, turnId);
    },
    stopAll: () => {
      for (const threadId of running) asked.add(threadId);
      return adapter.stopAll();
    },
  };
  const dispose = instance.dispose;
  instance.dispose = async () => {
    for (const threadId of running) asked.add(threadId);
    return dispose();
  };
  return instance;
}
