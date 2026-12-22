// The owner's todo endpoints over real HTTP and the real event stream: what a page reads back after writing, what
// survives a restart, and who is turned away.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchRestartableServer, type RestartableServer } from "./testing/restartable-server.ts";
import { openSse } from "./testing/sse.ts";

const env: NodeJS.ProcessEnv = {};
let server: RestartableServer;
beforeAll(async () => { server = await launchRestartableServer({ env }); }, 60_000);
afterAll(async () => { await server.close(); });

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(server.url + path, {
    method, headers: { "content-type": "application/json", origin: server.url, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, body: await response.json() as any };
}
const op = (kind: string, id: string, fields?: object) => ({ opId: randomUUID(), at: Date.now(), kind, target: { id }, ...(fields ? { fields } : {}) });
const write = (ops: object[], query = "") => api("POST", `/api/todos/ops${query}`, { sentAt: Date.now(), ops });

let epoch: string;

it("applies the owner's ops, tells the stream, and answers a read with what changed", async () => {
  const stream = await openSse(`${server.url}/api/events`, { origin: server.url });
  try {
    const made = await write([op("create", "a", { title: "one" }), op("create", "b", { title: "two" })]);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.results.map((result: any) => result.status)).toEqual(["applied", "applied"]);
    expect(await stream.until((frame) => frame.kind === "todos" && frame.todoSeq === 2)).toMatchObject({ kind: "todos", todoSeq: 2 });
  } finally {
    stream.close();
  }
  epoch = (await api("GET", "/api/todos")).body.epoch;
  const since = await api("GET", `/api/todos?since=0&epoch=${epoch}`);
  expect(since.body).toMatchObject({ full: false, seq: 2, epoch });
  expect(since.body.todos.map((todo: any) => todo.title)).toEqual(["one", "two"]);
  expect((await api("GET", `/api/todos?since=2&epoch=${epoch}`)).body.todos).toEqual([]);
  expect((await api("GET", "/api/todos?since=0&epoch=other")).body.full).toBe(true);
});

it("keeps todos and the epoch over a restart, and pages the done list 100 at a time", async () => {
  await server.stop();
  await server.start();
  const after = (await api("GET", "/api/todos")).body;
  expect(after.epoch).toBe(epoch);
  expect(after.todos.map((todo: any) => todo.title)).toEqual(["one", "two"]);

  const ids = Array.from({ length: 101 }, (_, i) => `n${i}`);
  for (let i = 0; i < ids.length; i += 50) await write(ids.slice(i, i + 50).map((id) => op("create", id, { title: id })));
  for (let i = 0; i < ids.length; i += 50) await write(ids.slice(i, i + 50).map((id) => op("done", id)));
  const first = (await api("GET", "/api/todos/history?view=done")).body;
  expect(first.items).toHaveLength(100);
  const second = (await api("GET", `/api/todos/history?view=done&before=${encodeURIComponent(first.next)}`)).body;
  expect(second.items).toHaveLength(1);
  expect(second.next).toBeNull();
  expect(new Set([...first.items, ...second.items].map((todo: any) => todo.id)).size).toBe(101);

  expect((await write([op("delete", "a")])).status).toBe(200);
  expect((await api("GET", "/api/todos/history?view=trash")).body.items.map((todo: any) => todo.id)).toEqual(["a"]);
  const history = (await api("GET", "/api/todos/history?view=item&todoId=a")).body;
  expect(history.items.map((event: any) => event.kind)).toEqual(["delete", "create"]);
  expect(Object.keys(history.items[0]).sort()).toEqual(["actor", "after", "at", "batchId", "before", "kind", "seq"]);
}, 90_000);

it("lets only the owner in, refuses a bad shape, and never answers the owner with a conflict", async () => {
  const late = await write([op("set", "n0", { planDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) })]);
  expect(late.status, JSON.stringify(late.body)).toBe(200);
  expect((await write(Array.from({ length: 51 }, (_, i) => op("create", `x${i}`, { title: "x" })))).status).toBe(400);
  const fraction = await write([{ ...op("create", "x", { title: "x" }), at: Date.now() + 0.5 }]);
  expect(fraction.status).toBe(400);
  expect((await api("GET", "/api/todos/history?view=everything")).status).toBe(400);

  const invite = await api("POST", "/api/auth/pairing", { label: "Guest", scopes: ["client"] });
  const guest = (await api("POST", "/api/auth/pair", { code: invite.body.code })).body.token;
  const refused = async (headers: Record<string, string>) => [
    (await api("GET", "/api/todos", undefined, headers)).status,
    (await api("POST", "/api/todos/ops", { sentAt: Date.now(), ops: [] }, headers)).status,
    (await api("GET", "/api/todos/history?view=done", undefined, headers)).status,
  ];
  expect(await refused({ authorization: `Bearer ${guest}` })).toEqual([403, 403, 403]);
  expect(await refused({ authorization: "Bearer bak_a-bot-key" })).toEqual([403, 403, 403]);
  expect(await refused({ origin: "https://elsewhere.example" })).toEqual([403, 403, 403]);

  env.OMB_LOOPBACK_TRUST = "service";
  await server.stop();
  await server.start();
  expect(await refused({})).toEqual([403, 403, 403]);
}, 90_000);

it("carries the rings still waiting on every read, with a snooze's new time, until it is dealt with", async () => {
  delete env.OMB_LOOPBACK_TRUST;
  await server.stop();
  await server.start();
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const made = (await write([op("create", "ringer", { title: "水电", planDate: day, planTime: "09:00" })])).body;
  const rings = async (query = "") => (await api("GET", `/api/todos${query}`)).body.rings.filter((ring: any) => ring.todoId === "ringer");
  const [ring] = await rings();
  expect(ring).toEqual({ id: expect.any(String), todoId: "ringer", kind: "plan", title: "水电", wall: `${day}T09:00`, sounds: [0], loud: "full", insist: false, once: false });

  const before = (await api("GET", "/api/todos")).body.seq;
  const pressed = Date.now();
  const snoozed = (await write([{ opId: randomUUID(), at: pressed, kind: "snooze", target: { ringId: ring.id }, fields: { minutes: 10 } }], `?since=${made.seq}&epoch=${made.epoch}`)).body;
  expect(snoozed.seq).toBeGreaterThan(before);
  const later = await rings(`?since=${snoozed.seq}&epoch=${snoozed.epoch}`);
  expect(later).toMatchObject([{ kind: "snooze", title: "水电" }]);
  expect(Math.abs(later[0].dueAt - pressed - 600_000)).toBeLessThan(5_000);
  expect(later[0]).not.toHaveProperty("wall");

  expect((await write([op("set", "ringer", { planTime: "10:00" })])).body.rings.filter((each: any) => each.todoId === "ringer")).toMatchObject([{ kind: "plan", wall: `${day}T10:00` }]);
  await write([op("done", "ringer")]);
  expect(await rings()).toEqual([]);
}, 90_000);
