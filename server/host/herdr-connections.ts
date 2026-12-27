import { HerdrRpcError, type JsonRpcLineSession } from "./herdr-rpc.ts";

/** How many requests of each kind herdr-core is given at a time, and so the most connections there are. None takes the
 * room of another: a slow command never holds up a screen, a message, or a file the person opens. */
const ROOM = { terminal: 4, files: 2, background: 2 };
export type HerdrLane = keyof typeof ROOM;
export interface HerdrCallOptions { lane?: HerdrLane; /** Ends the request, and the command it runs. */ signal?: AbortSignal }

/** herdr-core 0.1 works through the requests of one connection one after another, so each gets a connection of its own.
 * It drops what a connection asked for when that closes. */
export function createHerdrConnections(open: () => Promise<JsonRpcLineSession>) {
  const sessions = new Set<JsonRpcLineSession>(), idle: JsonRpcLineSession[] = [];
  const running: Record<HerdrLane, number> = { terminal: 0, files: 0, background: 0 };
  const waiting: Record<HerdrLane, Array<{ start(): void; stop(error: Error): void }>> = { terminal: [], files: [], background: [] };

  const room = async (lane: HerdrLane, signal?: AbortSignal): Promise<void> => {
    if (running[lane] < ROOM[lane]) { running[lane]++; return; }
    await new Promise<void>((start, stop) => {
      const turn = { start, stop };
      waiting[lane].push(turn);
      signal?.addEventListener("abort", () => {
        const at = waiting[lane].indexOf(turn);
        if (at >= 0) { waiting[lane].splice(at, 1); stop(signal.reason as Error); }
      }, { once: true });
    });
  };
  const leave = (lane: HerdrLane) => { const next = waiting[lane].shift(); if (next) next.start(); else running[lane]--; };
  const stopped = () => new HerdrRpcError("herdr stopped", { kind: "unavailable" });
  let stops = 0;
  const connection = async (since: number): Promise<JsonRpcLineSession> => {
    if (since !== stops) throw stopped();
    for (let session = idle.pop(); session; session = idle.pop()) if (!session.isClosed()) return session;
    const session = await open();
    if (since !== stops) { session.close(); throw stopped(); }
    sessions.add(session);
    return session;
  };

  return {
    any: (): boolean => [...sessions].some((session) => !session.isClosed()),
    async call<T>(method: string, params: Record<string, unknown>, timeoutMs: number, { lane = "terminal", signal }: HerdrCallOptions = {}): Promise<T> {
      signal?.throwIfAborted();
      const since = stops;
      await room(lane, signal);
      let session: JsonRpcLineSession | undefined;
      const abort = () => session?.close();
      try {
        session = await connection(since);
        signal?.throwIfAborted();
        signal?.addEventListener("abort", abort, { once: true });
        return await session.call<T>(method, params, timeoutMs);
      } catch (error) {
        // The core is still at it, and would hold up the next request.
        if (error instanceof HerdrRpcError && error.kind === "timeout") session?.close();
        throw error;
      } finally {
        signal?.removeEventListener("abort", abort);
        if (session && !session.isClosed()) idle.push(session); else if (session) sessions.delete(session);
        leave(lane);
      }
    },
    close(): void {
      stops++;
      for (const turns of Object.values(waiting)) for (const { stop } of turns.splice(0)) stop(stopped());
      for (const session of sessions) session.close();
      sessions.clear(); idle.length = 0;
    },
  };
}
