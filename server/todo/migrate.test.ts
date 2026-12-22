// Reminders set under the old check_back tool become to-dos: a real server started on an old `check-backs.json` and old
// popups, watched over HTTP, the event stream and the desktop app's private port.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createCheckBacks } from "../host/check-backs.ts";
import { Store } from "../store.ts";
import { launchRestartableServer, type RestartableServer } from "../testing/restartable-server.ts";
import { openSse } from "../testing/sse.ts";
import { createTodos } from "./apply.ts";

const sent = join(tmpdir(), `omb-todo-migrate-port-${randomUUID()}.ndjson`);
const env: NodeJS.ProcessEnv = { OMB_TEST_DESKTOP_SENT: sent, OMB_TEST_DESKTOP_CUA_CONNECTION: join(tmpdir(), "omb-no-cua-connection.json") };
let server: RestartableServer;
let bot: { id: string; threadId: string };

const api = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(server.url + path, {
    method, headers: { "content-type": "application/json", origin: server.url },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000),
  });
  return await response.json() as any;
};
const write = async (kind: string, target: object, fields?: object) =>
  (await api("POST", "/api/todos/ops", { sentAt: Date.now(), ops: [{ opId: randomUUID(), at: Date.now(), kind, target, fields }] })).results[0];
const file = () => join(server.dataDir, "check-backs.json");
const rows = (): string[] => JSON.parse(readFileSync(file(), "utf8")).checkBacks.map((row: { id: string }) => row.id).sort();
const todos = async () => (await api("GET", "/api/todos")).todos as any[];
const ringing = async (): Promise<string[]> => (await api("GET", "/api/todos")).alerts.alerts.map((alert: any) => alert.title).sort();
const hints = async () => (await api("GET", "/api/todos")).hints;
const receipts = (): any[] => readFileSync(sent, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((message) => message.type === "todo.legacy_popups.done");
const restart = async () => { await server.stop(); await server.start(); };

const long = "长".repeat(600);
let soonAt = 0;

beforeAll(async () => {
  server = await launchRestartableServer({ env });
  bot = (await api("POST", "/api/bots", { name: "Scout" })).bot;
  await server.stop();
  const now = Date.now();
  soonAt = now + 12_345;
  const row = (id: string, note: string, dueAt: number, more: object = {}) => ({ id, botId: bot.id, threadId: bot.threadId, note, dueAt, createdAt: now - 3_600_000, zone: "UTC", origin: { kind: "user", request: "watch" }, ...more });
  writeFileSync(file(), JSON.stringify({ version: 1, checkBacks: [
    row("soon", "喝水", soonAt, { remind: true }),
    row("back", "see if CI passed", now - 1_000),
    row("rung", "交表", now - 120_000, { remind: true, remindedAt: now - 120_000 }),
    row("long", long, now - 300_000, { remind: true }),
  ] }));
  await server.start();
}, 60_000);
afterAll(async () => { await server?.close(); });

it("moves each reminder once, rings what is due, and tells an old phone's stream only", async () => {
  const plain = await openSse(`${server.url}/api/events`, { origin: server.url });
  const page = await openSse(`${server.url}/api/events?todos=1`, { origin: server.url });
  try {
    await expect.poll(async () => (await todos()).map((todo) => todo.title).sort()).toEqual(["交表", "喝水", "长".repeat(200)].sort());
    expect((await todos()).find((todo) => todo.title.startsWith("长")).note).toBe(long);
    expect(await hints()).toEqual([{ kind: "migrated", key: "migrated", count: 3 }]);
    await expect.poll(() => rows().includes("back"), { timeout: 20_000 }).toBe(false);
    // The scheduler may be up to its 10 s retry late.
    await expect.poll(ringing, { timeout: 40_000 }).toContain("喝水");
    expect(Date.now()).toBeGreaterThanOrEqual(soonAt);
    expect((await api("GET", "/api/todos")).alerts.alerts.find((alert: any) => alert.title === "喝水").dueAt).toBe(soonAt);
    const reminder = await plain.until((frame) => frame.kind === "notify" && frame.notification.kind === "reminder" && frame.notification.body === "喝水");
    expect(reminder.notification.threadId).toBe(bot.threadId);
    await page.until((frame) => frame.kind === "todo.alerts" && frame.data.alerts.some((alert: any) => alert.title === "喝水"));
    expect(page.frames.filter((frame) => frame.kind === "notify" && frame.notification.kind === "reminder")).toEqual([]);
    expect(plain.frames.filter((frame) => frame.kind === "notify" && frame.notification.kind === "reminder" && frame.notification.body === "喝水")).toHaveLength(1);
    expect(rows()).toEqual(["long", "rung", "soon"]);
  } finally {
    plain.close();
    page.close();
  }
}, 60_000);

// A started server answers health before the migration has run, so what it writes is polled for.
it("rings again after being killed, and drops an old row only once its to-do was shown", async () => {
  await server.kill();
  await server.start();
  expect(await ringing()).toEqual(["交表", "喝水", "长".repeat(200)].sort());
  const alert = (await api("GET", "/api/todos")).alerts.alerts.find((each: any) => each.title === "交表");
  expect(await write("shown", { id: alert.todoId, ringId: alert.id, attempt: alert.attempt }, { on: "desktop" })).toMatchObject({ status: "applied" });
  await expect.poll(rows).toEqual(["long", "soon"]);
  await restart();
  expect(rows()).toEqual(["long", "soon"]);
  expect(await todos()).toHaveLength(3);
}, 90_000);

it("merges a popup it already has, rings one only the desktop held, and says so only once stored", async () => {
  const popup = (id: string, body: string) => ({ id, title: "Scout", body, botId: bot.id, threadId: bot.threadId });
  env.OMB_TEST_DESKTOP_LEGACY_POPUPS = JSON.stringify([popup("n1", "交表"), popup("n2", "只在弹窗里")]);
  await restart();
  await expect.poll(() => receipts().at(-1)?.ids).toEqual(["n1", "n2"]);
  await expect.poll(ringing).toContain("只在弹窗里");
  await restart();
  await expect.poll(() => receipts().length).toBe(2);
  expect((await todos()).map((todo) => todo.title).filter((title) => title === "交表" || title === "只在弹窗里").sort()).toEqual(["交表", "只在弹窗里"].sort());
  expect(await todos()).toHaveLength(4);
  delete env.OMB_TEST_DESKTOP_LEGACY_POPUPS;
}, 90_000);

it("lets only the person put the hint away, and leaves a damaged file as it is", async () => {
  const bots = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: randomUUID, changed: () => {} });
  expect(bots.apply({ sentAt: Date.now(), ops: [{ opId: randomUUID(), at: Date.now(), kind: "hint_dismiss", fields: { key: "migrated" } }] }, { actor: "bot", botId: bot.id, threadId: bot.threadId }))
    .toMatchObject([{ status: "rejected", code: "not_allowed" }]);
  expect(await write("hint_dismiss", {}, { key: "migrated" })).toMatchObject({ status: "applied" });
  await server.stop();
  writeFileSync(file(), "{ damaged");
  await server.start();
  await expect.poll(hints).toEqual([{ kind: "legacy_unread", key: "legacy_unread", count: 1 }]);
  expect(readFileSync(file(), "utf8")).toBe("{ damaged");
}, 90_000);

it("never lets check_back run an old reminder row, keeps it as found, and drops it once handled", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-old-reminders-"));
  const at = Date.UTC(2026, 10, 19, 14, 0);
  const path = join(dir, "check-backs.json");
  const old = { id: "old", botId: "b", threadId: "t", note: "drink some water", dueAt: at, createdAt: at - 60_000, zone: "UTC", origin: { kind: "user", request: "watch" }, remind: true };
  writeFileSync(path, JSON.stringify({ version: 1, checkBacks: [old] }));
  const started: string[] = [];
  const checkBacks = createCheckBacks({ dataDir: dir, now: () => at, alive: () => true, busy: () => false, line: () => undefined, start: async (record) => { started.push(record.id); }, failed: () => {} });
  const kept = () => JSON.parse(readFileSync(path, "utf8")).checkBacks;
  const add = (threadId: string) => checkBacks.create({ botId: "b", threadId, note: "look", dueAt: at + 300_000, zone: "UTC", origin: { kind: "user", request: "watch" } });
  await checkBacks.tick();
  expect(started).toEqual([]);
  expect(checkBacks.list("b", "t")).toEqual([]);
  add("t");
  expect(kept()).toContainEqual(old);
  checkBacks.forget(new Set(["old"]));
  add("u");
  expect(kept().map((row: { threadId: string }) => row.threadId)).toEqual(["t", "u"]);
  // Started again from that file, the old row does not come back.
  const again = createCheckBacks({ dataDir: dir, now: () => at + 600_000, alive: () => true, busy: () => false, line: () => undefined, start: async (record) => { started.push(record.threadId); }, failed: () => {} });
  await again.tick();
  expect(started.sort()).toEqual(["t", "u"]);
  expect(kept()).toEqual([]);
});
