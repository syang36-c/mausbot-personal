import { describe, expect, it } from "vitest";

import { errorTranscript } from "../../shared/client-cancel.ts";
import type { ProviderInstance, RuntimeEvent, RuntimeEventListener } from "../contracts.ts";
import { unaskedStopMessage, withUnaskedStops } from "./unasked-stop.ts";

function engine() {
  const listeners = new Set<RuntimeEventListener>();
  const interrupted: string[] = [];
  const instance = {
    instanceId: "i1", driverKind: "claude", displayName: "Claude", enabled: true,
    adapter: {
      provider: "claude",
      capabilities: { sessionModelSwitch: "unsupported" as const },
      sendTurn: async () => ({ turnId: "turn-1" }),
      interruptTurn: async (threadId: string) => { interrupted.push(threadId); },
      respondToRequest: async () => "unavailable" as const,
      hasSession: () => false,
      stopAll: async () => {},
      onEvent: (listener: RuntimeEventListener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
    dispose: async () => {},
  } as unknown as ProviderInstance;
  const decorated = withUnaskedStops(instance);
  const seen: RuntimeEvent[] = [];
  decorated.adapter.onEvent((event) => seen.push(event));
  const emit = (threadId: string, event: Partial<RuntimeEvent>) => {
    for (const listener of listeners) listener({ eventId: "e", provider: "claude", createdAt: "", threadId, turnId: "turn-1", ...event } as RuntimeEvent);
  };
  const lastError = () => (seen.findLast((event) => event.type === "runtime.error") as { message: string } | undefined)?.message;
  return { decorated, interrupted, emit, lastError, seen };
}

describe("an engine that ends a turn saying only that its request was aborted", () => {
  it("reads as a failure in words when nothing asked it to stop", () => {
    const { emit, lastError, seen } = engine();
    emit("t1", { type: "turn.started" });
    emit("t1", { type: "runtime.error", message: "Request was aborted." });
    expect(seen.at(-1)).toMatchObject({ text: { key: "chat.notice.unaskedStop", params: { said: "Request was aborted." } } });
    expect(lastError()).toBe(unaskedStopMessage("Request was aborted."));
    expect(errorTranscript(lastError()!).kind).toBe("error");
    expect(lastError()).toContain("nobody stopped it");
  });

  it("stays a stop after a Stop, and only for that thread's turn", async () => {
    const { decorated, interrupted, emit, lastError } = engine();
    emit("t1", { type: "turn.started" });
    emit("t2", { type: "turn.started" });
    await decorated.adapter.interruptTurn("t1");
    expect(interrupted).toEqual(["t1"]);
    emit("t1", { type: "runtime.error", message: "This operation was aborted" });
    expect(lastError()).toBe("This operation was aborted");
    emit("t2", { type: "runtime.error", message: "This operation was aborted" });
    expect(lastError()).toBe(unaskedStopMessage("This operation was aborted"));

    emit("t1", { type: "turn.completed", ok: false });
    emit("t1", { type: "turn.started" });
    emit("t1", { type: "runtime.error", message: "context canceled" });
    expect(lastError()).toBe(unaskedStopMessage("context canceled"));
  });

  it("stays a stop for every running turn when the engine is stopped as a whole", async () => {
    const { decorated, emit, lastError } = engine();
    emit("t1", { type: "turn.started" });
    await decorated.adapter.stopAll();
    emit("t1", { type: "runtime.error", message: "provider returned a streaming completion error: The request was cancelled by the client." });
    expect(lastError()).toBe("provider returned a streaming completion error: The request was cancelled by the client.");
    emit("t2", { type: "turn.started" });
    emit("t2", { type: "runtime.error", message: "provider returned a streaming completion error: The request was cancelled by the client." });
    expect(lastError()).toBe(unaskedStopMessage("The request was cancelled by the client."));
  });

  it("forgets a Stop that found nothing running or starting, but keeps one sent while the turn starts", async () => {
    const { decorated, emit, lastError } = engine();
    await decorated.adapter.interruptTurn("t1");
    emit("t1", { type: "turn.started" });
    emit("t1", { type: "runtime.error", message: "Request was aborted." });
    expect(lastError()).toBe(unaskedStopMessage("Request was aborted."));
    emit("t1", { type: "turn.completed", ok: false });

    const starting = decorated.adapter.sendTurn({ threadId: "t1", text: "x", cwd: "/" } as never);
    const stopped = decorated.adapter.interruptTurn("t1");
    emit("t1", { type: "turn.started" });
    await Promise.all([starting, stopped]);
    emit("t1", { type: "runtime.error", message: "Request was aborted." });
    expect(lastError()).toBe("Request was aborted.");
  });

  it("fails a turn the engine reports as cancelled when no Stop was asked, and keeps a Stop's as it was", async () => {
    const { decorated, emit, seen } = engine();
    emit("t1", { type: "turn.started" });
    emit("t1", { type: "turn.completed", ok: true, stopReason: "cancelled" });
    expect(seen.map((event) => event.type).slice(-2)).toEqual(["runtime.error", "turn.completed"]);
    expect(seen.at(-1)).toMatchObject({ ok: false, stopReason: "cancelled" });
    expect(seen.at(-2)).toMatchObject({ text: { key: "chat.notice.unaskedStop" } });

    emit("t2", { type: "turn.started" });
    await decorated.adapter.interruptTurn("t2");
    emit("t2", { type: "turn.completed", ok: true, stopReason: "cancelled" });
    expect(seen.at(-1)).toMatchObject({ type: "turn.completed", threadId: "t2", ok: true, stopReason: "cancelled" });

    emit("t3", { type: "turn.started" });
    await decorated.dispose();
    emit("t3", { type: "turn.completed", ok: true, stopReason: "cancelled" });
    expect(seen.at(-1)).toMatchObject({ type: "turn.completed", threadId: "t3", ok: true });
  });

  it("leaves every other error as the engine wrote it", () => {
    const { emit, lastError } = engine();
    emit("t1", { type: "turn.started" });
    emit("t1", { type: "runtime.error", message: "API Error: 529 Overloaded" });
    expect(lastError()).toBe("API Error: 529 Overloaded");
    emit("t1", { type: "runtime.error", message: "The request was aborted because the server is restarting." });
    expect(lastError()).toBe("The request was aborted because the server is restarting.");
  });
});
