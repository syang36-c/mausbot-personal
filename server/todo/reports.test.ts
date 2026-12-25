import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodoAlerts } from "./alerts.ts";
import { createTodos } from "./apply.ts";
import { cardBlocks, createTodoReports, reportBlocks } from "./reports.ts";
import { createTodoSchedule } from "./schedule.ts";

const zoneBefore = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ now: new Date("2026-12-22T02:10:30Z") });
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

it("rings a report within a minute, keeps one to-do per automation, and an answer in its chat finishes it", async () => {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: randomUUID, changed: () => schedule.poke() });
  const schedule: ReturnType<typeof createTodoSchedule> = createTodoSchedule({ todos, now: Date.now, zone: () => "UTC", onChange: () => {}, log: () => {} });
  const reports = createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID, log: (line) => { throw new Error(line); } });
  const rows = () => prepared("SELECT title, note, state, loud FROM todos ORDER BY created_at").all();
  const ringing = () => prepared("SELECT count(*) AS n FROM todo_rings WHERE state = 'ringing'").get();
  const card = { key: "r1", title: "督学官: 每日督学卡", note: "今天读一篇", botId: "b1", botName: "督学官", threadId: "t1" };

  reports.arrived(card);
  schedule.start();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rows()).toEqual([{ title: "督学官: 每日督学卡", note: "今天读一篇", state: "open", loud: "full" }]);
  expect(ringing()).toEqual({ n: 1 });

  vi.setSystemTime(new Date("2026-12-23T02:10:30Z"));
  reports.arrived({ ...card, title: "处理: 写一段", note: "今天写一段" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rows()).toMatchObject([{ title: "处理: 写一段", note: "今天写一段", state: "open" }]);
  expect(ringing()).toEqual({ n: 1 });

  reports.answered("elsewhere");
  expect(rows()).toMatchObject([{ state: "open" }]);
  reports.answered("t1");
  expect(rows()).toMatchObject([{ state: "done" }]);
  expect(ringing()).toEqual({ n: 0 });

  await vi.advanceTimersByTimeAsync(60_000);
  reports.arrived(card);
  expect(rows()).toMatchObject([{ state: "done" }, { state: "open" }]);
  schedule.stop();
});

it("ticks a report's to-do once its cards are handled, and opens it again when one is taken back", () => {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: randomUUID, changed: () => {} });
  const reports = createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID, log: (line) => { throw new Error(line); } });
  const states = () => prepared("SELECT state FROM todos ORDER BY no").all().map((row) => row.state);
  for (const key of ["r1", "r2"]) reports.arrived({ key, title: key, note: "", botId: "b1", botName: "督学官", threadId: "t1" });
  reports.handled("r1", true);
  expect(states()).toEqual(["done", "open"]);
  reports.handled("r1", true);
  reports.handled("r1", false);
  expect(states()).toEqual(["open", "open"]);
});

it("a typed message finishes only the newest open report in its chat, never the brief", async () => {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: randomUUID, changed: () => {} });
  const reports = createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID, log: (line) => { throw new Error(line); } });
  for (const key of ["older", "newer", "brief"]) {
    reports.arrived({ key, title: key, note: "", botId: "b1", botName: "督学官", threadId: "t1" });
    await vi.advanceTimersByTimeAsync(60_000);
  }
  reports.answered("t1");
  expect(prepared("SELECT title, state FROM todos ORDER BY created_at").all()).toEqual([{ title: "older", state: "open" }, { title: "newer", state: "done" }, { title: "brief", state: "open" }]);
});

it("a report's popup opens the newest message of its automation, and a brief's the brief", async () => {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const todos = createTodos({ store, now: Date.now, newId: randomUUID, changed: () => schedule.poke() });
  const schedule: ReturnType<typeof createTodoSchedule> = createTodoSchedule({ todos, now: Date.now, zone: () => "UTC", onChange: () => {}, log: () => {} });
  const reports = createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID });
  const { current } = createTodoAlerts({ todos, now: Date.now, zone: () => "UTC" });
  const wrote = (id: string, kind: string, json: object) => prepared("INSERT INTO messages(thread_id, id, at, role, kind, text, json) VALUES ('t1', ?, ?, 'bot', ?, '', ?)").run(id, Date.now() + Number(id.slice(1)), kind, JSON.stringify({ id, ...json }));
  wrote("m1", "text", { automation: { routineId: "r1" } });
  wrote("m2", "text", { automation: { routineId: "r1" } });
  wrote("m3", "widget", { serverCard: true });
  wrote("m4", "text", { automation: { routineId: "other" } });
  for (const key of ["r1", "brief"]) reports.arrived({ key, title: key, note: "", botId: "b1", botName: "督学官", threadId: "t1" });
  schedule.start();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Object.fromEntries(current().alerts.map((alert) => [alert.title, alert.open.messageId]))).toEqual({ r1: "m2", brief: "m3" });
  expect((todos.sync() as unknown as { todos: Array<{ title: string; source: { message_id?: string } }> }).todos.map((todo) => [todo.title, todo.source.message_id])).toEqual([["r1", "m2"], ["brief", "m3"]]);
  schedule.stop();
});

it("tells the phone which reminder is a report's and which one the person set", async () => {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const told: Array<[string, boolean]> = [];
  const todos = createTodos({ store, now: Date.now, newId: randomUUID, changed: () => schedule.poke() });
  const alerts = createTodoAlerts({ todos, now: Date.now, zone: () => "UTC", remind: (_threadId, title, fromReport) => told.push([title, fromReport]) });
  const schedule: ReturnType<typeof createTodoSchedule> = createTodoSchedule({ todos, now: Date.now, zone: () => "UTC", onChange: alerts.publish, log: () => {} });
  createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID }).arrived({ key: "r1", title: "Digest", note: "", botId: "b1", botName: "督学官", threadId: "t1" });
  todos.apply({ sentAt: Date.now(), ops: [{ opId: "own", at: Date.now(), kind: "create", target: { id: "own" }, fields: { title: "Call the bank", planDate: "2026-12-22", planTime: "02:11" } }] }, { actor: "bot", botId: "b1", botName: "小管家", threadId: "t1" });
  schedule.start();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(told.sort()).toEqual([["Call the bank", false], ["Digest", true]]);
  schedule.stop();
});

it("lays a whole report out: bold first lines as headings, web links kept, tables as rows, no markdown left", () => {
  expect(reportBlocks("**1. Opus 5.6：同价发布**\n对你有什么用：`更强` · https://x.y/z\n\n**注意** 这句是正文")).toEqual([
    { kind: "heading", parts: [{ text: "1. Opus 5.6：同价发布" }] },
    { kind: "text", parts: [{ text: "对你有什么用：" }, { text: "更强", code: true }, { text: " · " }, { text: "https://x.y/z", href: "https://x.y/z" }] },
    { kind: "text", parts: [{ text: "注意", strong: true }, { text: " 这句是正文" }] },
  ]);
  expect(reportBlocks("| 发件人 | 主题 |\n| --- | --- |\n| 王老师 | [周五开会](https://a.b) |\n\n- [本地](file:///c:/a.exe)")).toEqual([
    { kind: "text", parts: [{ text: "发件人：" }, { text: "王老师" }, { text: "\n主题：" }, { text: "周五开会", href: "https://a.b" }] },
    { kind: "item", parts: [{ text: "本地" }] },
  ]);
  expect(cardBlocks("[本地](file:///c:/a.exe)")).toEqual([{ kind: "text", parts: [{ text: "本地", href: "file:///c:/a.exe" }] }]);
  expect(reportBlocks("")).toEqual([]);
});
