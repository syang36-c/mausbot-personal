// What the desktop and the page are sent while todos ring, over real HTTP, the real event stream and the desktop app's
// private port, on a todo clock the fixture moves (server/testing/todo-clock-hooks.mjs).
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchRestartableServer, type RestartableServer } from "./testing/restartable-server.ts";
import { openSse } from "./testing/sse.ts";

const sent = join(tmpdir(), `omb-todo-port-${randomUUID()}.ndjson`);
let server: RestartableServer;

/** `HH:mm:ss` on 2026-12-21 in Los Angeles. */
const at = (hour: number, minute = 0, second = 0) => Date.UTC(2026, 11, 21, hour + 8, minute, second);
let offset = 0;
const setClock = (instant: number) => {
  offset = instant - Date.now();
  writeFileSync(join(server.dataDir, "todo-clock-ms"), String(offset));
};

beforeAll(async () => {
  server = await launchRestartableServer({ env: {
    TZ: "America/Los_Angeles", OMB_TEST_TODO_CLOCK: "1", OMB_TEST_DESKTOP_SENT: sent,
    // Loads the fixture's desktop port; the driver record it names does not exist.
    OMB_TEST_DESKTOP_CUA_CONNECTION: join(tmpdir(), "omb-no-cua-connection.json"),
  } });
  await server.stop();
  const config = join(server.dataDir, "config.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), language: "zh" }));
  await server.start();
  setClock(at(10));
}, 60_000);
afterAll(async () => { await server.close(); });

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(server.url + path, {
    method, headers: { "content-type": "application/json", origin: server.url, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000),
  });
  return await response.json() as any;
}
const write = async (kind: string, target: object, fields?: object) =>
  (await api("POST", "/api/todos/ops", { sentAt: Date.now() + offset, ops: [{ opId: randomUUID(), at: Date.now() + offset, kind, target, fields }] })).results[0];
const port = (): any[] => {
  try { return readFileSync(sent, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; }
};
const frames = () => port().filter((message) => message.type === "todo.alerts").map((message) => message.data);
const asks = () => port().filter((message) => message.type === "todo.desktop.ask").length;
const settle = () => new Promise((resolve) => setTimeout(resolve, 800));
const stream = (query: string, headers: Record<string, string> = {}) => openSse(`${server.url}/api/events${query}`, { origin: server.url, ...headers });

let seqBefore = 0;

it("sends the desktop and the page everything ringing, asks before it is due, and repeats an unshown frame once", async () => {
  await write("create", { id: "paper" }, { title: "写论文", planDate: "2026-12-21", planTime: "15:00" });
  await write("create", { id: "pills" }, { title: "吃药", planDate: "2026-12-21", planTime: "15:00" });
  const invite = await api("POST", "/api/auth/pairing", { label: "Guest", scopes: ["client"] });
  const guest = { authorization: `Bearer ${(await api("POST", "/api/auth/pair", { code: invite.code })).token}` };
  const page = await stream("?todos=1"), plain = await stream(""), other = await stream("?todos=1", guest);
  try {
    const cursors = await Promise.all([plain, other].map(async (each) => (await each.until((frame) => frame.kind === "hello")).cursor));

    setClock(at(14, 59, 40));
    await expect.poll(asks, { timeout: 10_000 }).toBe(1);
    expect(frames().filter((data) => data.alerts.length)).toEqual([]);

    setClock(at(15));
    await expect.poll(() => frames().at(-1)?.alerts.length, { timeout: 10_000 }).toBe(2);
    const first = frames().at(-1);
    for (const alert of first.alerts) {
      expect(alert.buttons.map((button: any) => button.label)).toEqual(["完成", "10 分钟后", "1 小时后", "明天 15:00", "关闭"]);
      expect(alert.buttons.map((button: any) => button.action)).toEqual(["done", "snooze10", "snooze60", "tomorrow", "close"]);
    }
    expect(first.alerts.find((alert: any) => alert.todoId === "paper")).toMatchObject({ todoId: "paper", title: "写论文", attempt: 1, when: "15:00", dueAt: at(15), shownBefore: false, missed: false, open: { todoId: "paper" } });
    expect((await page.until((frame) => frame.kind === "todo.alerts" && frame.data.alerts.length === 2)).data).toEqual(first);
    expect((await api("GET", "/api/todos")).alerts).toEqual(first);
    const late = [await stream("?todos=1"), await stream("?todos=1", guest)];
    expect((await late[0]!.until((frame) => frame.kind === "todo.alerts")).data).toEqual(first);
    await settle();
    expect(late[1]!.frames.filter((frame) => frame.kind === "todo.alerts")).toEqual([]);
    for (const each of late) each.close();

    const before = frames().length;
    setClock(at(15, 0, 16));
    await expect.poll(() => frames().length, { timeout: 10_000 }).toBe(before + 1);
    expect(frames().at(-1)).toEqual(first);
    setClock(at(15, 0, 40));
    await settle();
    expect(frames().length).toBe(before + 1);

    expect((await write("done", { id: "paper" })).status).toBe("applied");
    await expect.poll(() => frames().at(-1).alerts.map((alert: any) => alert.todoId), { timeout: 10_000 }).toEqual(["pills"]);
    const ring = frames().at(-1).alerts[0];
    expect((await write("shown", { id: "pills", ringId: ring.id, attempt: ring.attempt }, { on: "desktop" })).status).toBe("applied");
    seqBefore = frames().at(-1).seq;

    await settle();
    expect(plain.frames.filter((frame) => frame.kind === "todo.alerts")).toEqual([]);
    expect(other.frames.filter((frame) => frame.kind === "todo.alerts")).toEqual([]);
    const again = [await stream(`?since=${encodeURIComponent(cursors[0]!)}`), await stream(`?todos=1&since=${encodeURIComponent(cursors[1]!)}`, guest)];
    await settle();
    for (const replay of again) {
      expect(replay.frames.find((frame) => frame.kind === "hello")).toMatchObject({ resumed: true });
      expect(replay.frames.filter((frame) => frame.kind === "todo.alerts")).toEqual([]);
      replay.close();
    }
  } finally {
    page.close(); plain.close(); other.close();
  }
}, 60_000);

it("sends what still rings again after a restart, with the todo sequence going on and what was shown marked so", async () => {
  await server.stop();
  writeFileSync(sent, "");
  await server.start();
  await expect.poll(() => frames().at(-1)?.alerts.length, { timeout: 10_000 }).toBe(1);
  expect(frames().at(-1).seq).toBeGreaterThanOrEqual(seqBefore);
  expect(frames().at(-1).alerts[0]).toMatchObject({ todoId: "pills", shownBefore: true });
}, 60_000);

it("sends a phone a reminder with what answers it, also for a to-do from no chat, and takes it back once it is answered anywhere", async () => {
  const guestCode = await api("POST", "/api/auth/pairing", { label: "Guest", scopes: ["client"] });
  const guest = { authorization: `Bearer ${(await api("POST", "/api/auth/pair", { code: guestCode.code })).token}` };
  const phone = await stream(""), page = await stream("?todos=1"), other = await stream("", guest);
  const reminded = async (title: string, not?: string) => (await phone.until((frame) => frame.kind === "notify" && frame.notification.kind === "reminder" && frame.notification.body === title && frame.notification.ringId !== not, 15_000)).notification;
  const maus = (await api("GET", "/api/bots")).bots.find((bot: any) => bot.defaultBot);
  try {
    setClock(at(16));
    for (const id of ["water", "mail", "open"]) await write("create", { id }, { title: id, planDate: "2026-12-21", planTime: "16:05" });
    setClock(at(16, 5));
    const water = await reminded("water"), mail = await reminded("mail"), open = await reminded("open");
    expect(water).toMatchObject({ kind: "reminder", botId: maus.id, todoId: "water", ringId: expect.any(String), attempt: 1 });
    expect(maus.tasks.map((task: any) => task.threadId)).toContain(water.threadId);

    // On the phone: done.
    const target = { id: water.todoId, ringId: water.ringId, attempt: water.attempt };
    expect((await write("done", target)).status).toBe("applied");
    await phone.until((frame) => frame.kind === "notifications.read" && frame.ids.includes(water.ringId), 10_000);
    expect(frames().at(-1).alerts.map((alert: any) => alert.todoId)).not.toContain("water");
    expect((await write("done", target)).status).toBe("already");

    // On the desktop: in 10 minutes.
    expect((await write("snooze", { id: "mail", ringId: mail.ringId, attempt: 1 }, { minutes: 10 })).status).toBe("applied");
    await phone.until((frame) => frame.kind === "notifications.read" && frame.ids.includes(mail.ringId), 10_000);
    setClock(at(16, 15, 5));
    const again = await reminded("mail", mail.ringId);
    expect(again).toMatchObject({ todoId: "mail", attempt: 1 });

    await settle();
    expect(page.frames.filter((frame) => frame.kind === "notify")).toEqual([]);
    expect(other.frames.filter((frame) => frame.kind === "notify" || frame.kind === "notifications.read")).toEqual([]);
    expect(await (await fetch(`${server.url}/api/notifications`, { headers: guest })).json()).toMatchObject({ notifications: [] });

    // A phone that was away while the app restarted hears of it on its next stream.
    await write("done", { id: "mail", ringId: again.ringId, attempt: 1 });
    const { cursor } = await phone.until((frame) => frame.kind === "hello");
    await server.stop();
    await server.start();
    const back = await stream(`?since=${encodeURIComponent(cursor)}`);
    expect((await back.until((frame) => frame.kind === "hello")).resumed).toBe(false);
    const missed = await back.until((frame) => frame.kind === "notifications.read", 10_000);
    expect(missed.ids).toEqual(expect.arrayContaining([water.ringId, mail.ringId, again.ringId]));
    expect(missed.ids).not.toContain(open.ringId);
    back.close();
  } finally {
    phone.close(); page.close(); other.close();
  }
}, 90_000);

it("rings the phone again for a to-do that insists and was only closed", async () => {
  const phone = await stream("");
  try {
    setClock(at(17));
    await write("create", { id: "insist" }, { title: "insist", planDate: "2026-12-21", planTime: "17:05", insist: true });
    setClock(at(17, 5));
    const first = (await phone.until((frame) => frame.kind === "notify" && frame.notification.todoId === "insist", 15_000)).notification;
    await write("close", { id: "insist", ringId: first.ringId, attempt: 1 });
    await phone.until((frame) => frame.kind === "notifications.read" && frame.ids.includes(first.ringId), 10_000);
    setClock(at(17, 15, 1));
    expect((await phone.until((frame) => frame.kind === "notify" && frame.notification.todoId === "insist" && frame.notification.attempt === 2, 15_000)).notification.ringId).toBe(first.ringId);
  } finally { phone.close(); }
}, 60_000);
