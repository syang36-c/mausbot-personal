import { expect, it, vi } from "vitest";
import type { HerdrTransport } from "./herdr-client.ts";
import { createHerdrConnections, type HerdrLane } from "./herdr-connections.ts";
import { JsonRpcLineSession } from "./herdr-rpc.ts";

/** herdr-core 0.1: each connection has one request worked on at a time, and "slow" ones until they are let go. */
function core() {
  const slow: Array<() => void> = [];
  const pipes: Array<{ closed: boolean; drop(): void }> = [];
  const open = async () => {
    const lines: Array<(line: string) => void> = [], closes: Array<(error?: Error) => void> = [];
    let work = Promise.resolve();
    const pipe = { closed: false, drop: () => { pipe.closed = true; for (const close of closes) close(new Error("eof")); } };
    pipes.push(pipe);
    const transport: HerdrTransport = {
      onLine: (listen) => { lines.push(listen); }, onClose: (listen) => { closes.push(listen); }, close: () => { pipe.closed = true; },
      writeLine: (line) => {
        const { id, method } = JSON.parse(line) as { id: number; method: string };
        work = work.then(() => (method === "slow" ? new Promise<void>((done) => { slow.push(done); }) : undefined))
          .then(() => { if (!pipe.closed) for (const listen of lines) listen(JSON.stringify({ id, result: method })); });
      },
    };
    return new JsonRpcLineSession(transport);
  };
  return { slow, pipes, open, connections: createHerdrConnections(open) };
}
const settled = async (promise: Promise<unknown>) => { let done = false; promise.then(() => { done = true; }, () => { done = true; }); await new Promise((next) => setTimeout(next, 5)); return done; };

it("answers a quick request while slow ones go on, whatever fills the other kinds' room", async () => {
  const { slow, pipes, connections } = core();
  const ask = (method: string, lane: HerdrLane) => connections.call(method, {}, 1_000, { lane });
  const stuck = [...Array(6)].flatMap(() => [ask("slow", "background"), ask("slow", "files")]);
  expect(await ask("quick", "terminal")).toBe("quick");
  expect(pipes.length).toBeLessThanOrEqual(5);
  const last = ask("quick", "background");
  expect(await settled(last)).toBe(false);
  stuck.push(...[...Array(9)].map(() => ask("slow", "terminal")));
  await vi.waitFor(() => expect(slow.length).toBe(8));
  expect(pipes).toHaveLength(8);
  const release = setInterval(() => slow.splice(0).forEach((done) => done()), 1);
  await Promise.all([...stuck, last]);
  clearInterval(release);
  expect(pipes).toHaveLength(8);
});

it("ends what a page asked for once it has left, and starts nothing that still waited for room", async () => {
  const { slow, pipes, connections } = core();
  const left = new AbortController();
  const asked = [1, 2, 3].map(() => connections.call("slow", {}, 1_000, { lane: "files", signal: left.signal }));
  const results = Promise.allSettled(asked);
  await vi.waitFor(() => expect(slow).toHaveLength(2));
  left.abort();
  expect((await results).map(({ status }) => status)).toEqual(["rejected", "rejected", "rejected"]);
  expect(pipes.map(({ closed }) => closed)).toEqual([true, true]);
  expect(await connections.call("quick", {}, 1_000, { lane: "files" })).toBe("quick");
});

it("does not use a connection again after a timeout or a break, and closes them all at the end", async () => {
  const { slow, pipes, connections } = core();
  await expect(connections.call("slow", {}, 10)).rejects.toThrow("timed out");
  expect(pipes[0]!.closed).toBe(true);
  expect(await connections.call("quick", {}, 1_000)).toBe("quick");
  pipes[1]!.drop();
  expect(await connections.call("quick", {}, 1_000)).toBe("quick");
  expect(pipes).toHaveLength(3);
  const going = connections.call("slow", {}, 1_000);
  await vi.waitFor(() => expect(slow).toHaveLength(2));
  connections.close();
  await expect(going).rejects.toThrow("closed");
  expect(pipes.every(({ closed }) => closed)).toBe(true);
});
