import { randomBytes } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { CLOSE, generateKeyPair, TRANSPORT_DIRECT } from "../../src/e2e/noise.ts";
import { E2ESession, MuxStream, SEND_BUFFER_HIGH, type RecordTransport } from "../../src/e2e/session.ts";

/** One direction of an in-memory link. `buffered` stands for bytes still in the sender's socket; while it is above
 * zero, records wait in `held` until `release()`. */
function direction(deliver: (message: Uint8Array) => void) {
  const held: Uint8Array[] = [];
  const waiters: Array<() => void> = [];
  const side = {
    buffered: 0,
    drop: false,
    release() {
      side.buffered = 0;
      for (const waiter of waiters.splice(0)) waiter();
      for (const message of held.splice(0)) queueMicrotask(() => deliver(message));
    },
    transport(close: (code: number) => void): RecordTransport {
      return {
        send: (message) => {
          if (side.drop) return;
          if (side.buffered > 0) held.push(message);
          else queueMicrotask(() => deliver(message));
        },
        close: (code) => queueMicrotask(() => close(code)),
        get bufferedAmount() {
          return side.buffered;
        },
        onceDrained: (listener) => (side.buffered === 0 ? queueMicrotask(listener) : waiters.push(listener)),
      };
    },
  };
  return side;
}

function pair(options: { computerPing?: { pingIntervalMs: number; pingTimeoutMs: number } } = {}) {
  const staticKey = generateKeyPair();
  const psk = randomBytes(32);
  const toPhone = direction((message) => phone.receive(message, true));
  const toComputer = direction((message) => computer.receive(message, true));
  const computer: E2ESession<string> = E2ESession.computer({
    transport: toPhone.transport((code) => phone.transportClosed(code)),
    transportByte: TRANSPORT_DIRECT,
    staticKey,
    candidates: () => [{ id: "phone", psk }],
    connectOrigin: () => Promise.reject(new Error("no origin")),
    ...options.computerPing,
  });
  const phone: E2ESession<never> = E2ESession.phone({
    transport: toComputer.transport((code) => computer.transportClosed(code)),
    transportByte: TRANSPORT_DIRECT,
    remoteStatic: staticKey.publicKey,
    psk,
    app: "test/1",
    pingIntervalMs: 1_000_000,
  });
  return { computer, phone, toPhone, toComputer };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an e2e session", () => {
  it("keeps waiting for a pong while its own send queue is still going out, and closes once that queue stalls", async () => {
    vi.useFakeTimers();
    const { computer, toPhone } = pair({ computerPing: { pingIntervalMs: 1_000, pingTimeoutMs: 500 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(computer.state).toBe("open");

    // A slow phone link: two megabytes queued ahead of the ping, going out at 100 KB every 250 ms.
    toPhone.buffered = 2 * SEND_BUFFER_HIGH;
    const moving = setInterval(() => (toPhone.buffered -= 100_000), 250);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(computer.state).toBe("open");
    clearInterval(moving);
    toPhone.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(computer.state).toBe("open");

    // A queue that no longer moves at all is a dead link.
    toPhone.buffered = 2 * SEND_BUFFER_HIGH;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(computer.state).toBe("closed");
    expect(await computer.closed).toBe(CLOSE.goingAway);
  });

  it("asks to be told of a drain once per stream, however often a congested stream is flushed", async () => {
    const { phone, toComputer } = pair();
    await phone.ready;
    toComputer.buffered = 2 * SEND_BUFFER_HIGH;
    const stream = phone.openStream();
    stream.write(Buffer.from("hello"));
    stream.flush();
    stream.flush();
    const flush = vi.spyOn(MuxStream.prototype, "flush");

    toComputer.release();

    expect(flush).toHaveBeenCalledTimes(1);
  });

});
