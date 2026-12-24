// One old reminder that cannot be taken over must neither stop the others nor whatever starts after the migration.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

import type { TodoItem } from "../../shared/todo-views.ts";
import { checkBackRow, markReminderMoved } from "../host/check-back-host.ts";
import { durableTransaction } from "../message-db.ts";
import "../server-line-packs.ts";
import { Store } from "../store.ts";
import { createTodos } from "./apply.ts";
import { migrateReminders } from "./migrate.ts";

vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule("node:fs");
  process.env.OMB_DATA_DIR = mkdtempSync(`${process.getBuiltinModule("node:os").tmpdir()}/omb-migrate-keep-`);
});

const NOW = Date.UTC(2026, 11, 21, 10, 0);
const row = (id: string, note: string, dueAt?: number, threadId = "t") => ({ id, botId: "b", threadId, note, remind: true, zone: "UTC", ...(dueAt === undefined ? {} : { dueAt }) });

function world(checkBacks: object[], more: object = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "omb-migrate-keep-file-"));
  const file = join(dataDir, "check-backs.json");
  writeFileSync(file, JSON.stringify({ version: 1, checkBacks }));
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "m" })), now: () => NOW, newId: randomUUID, changed: () => {} });
  const log: string[] = [];
  const legacy = migrateReminders({ dataDir, todos, now: () => NOW, zone: () => "UTC", forget: () => {}, changed: () => {}, log: (line) => log.push(line), ...more });
  return { file, todos, legacy, log, titles: () => (todos.sync().todos as TodoItem[]).map((todo) => todo.title).sort() };
}

it("leaves a row it cannot take in the file, says so, and goes on with the next", () => {
  durableTransaction((db) => db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON todos WHEN NEW.title = '写不进' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END"));
  const { file, todos, legacy, log, titles } = world([row("far", "太远", 1e20), row("full", "写不进", NOW + 60_000), row("bare", "没有时间"), row("good", "喝水", NOW + 60_000)]);
  const before = readFileSync(file, "utf8");
  legacy.run();
  expect(titles()).toEqual(["喝水"]);
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(todos.sync().hints).toContainEqual({ kind: "legacy_unread", key: "legacy_unread", count: 3 });
  expect(log).toHaveLength(2);
  durableTransaction((db) => db.exec("DROP TRIGGER disk_full"));
});

it("does not throw when the store itself cannot be written", () => {
  durableTransaction((db) => db.exec("CREATE TRIGGER meta_full BEFORE INSERT ON todo_meta BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END"));
  const { legacy, log } = world([row("bare", "没有时间")]);
  expect(() => legacy.run()).not.toThrow();
  expect(log.join()).toContain("disk is full");
  durableTransaction((db) => db.exec("DROP TRIGGER meta_full"));
});

it("merges a popup only into a reminder that is due and still waiting", () => {
  const { legacy, titles } = world([row("later", "吃药", NOW + 3_600_000, "same")]);
  expect(legacy.popups([{ id: "p", title: "Scout", body: "吃药", botId: "b", threadId: "same" }])).toEqual(["p"]);
  expect(titles().filter((title) => title === "吃药")).toHaveLength(2);
});

it("turns the chat line that promised a reminder into one that says it moved, once", () => {
  const store = new Store(() => ({ instanceId: "claude", model: "m" }));
  const bot = store.createBot({ name: "Scout", instanceId: "claude", model: "m" } as never);
  const line = { id: "old", dueAt: NOW + 60_000, status: "pending" as const, note: "浇花", remind: true as const };
  const said = store.appendMessage(bot.threadId, checkBackRow({ dueAt: line.dueAt, zone: "UTC" }, line, "en"));
  const { legacy, todos } = world([{ ...row("old", "浇花", line.dueAt, bot.threadId), lineMessageId: said.id }],
    { moved: (threadId: string, messageId: string, todoId: string) => markReminderMoved(store, threadId, messageId, todoId, "zh") });
  legacy.run();
  legacy.run();
  const after = store.messagesFor(bot.threadId).find((message) => message.id === said.id)!;
  expect(after.tool?.name).toBe("已搬进待办");
  expect(after.checkBack).toMatchObject({ status: "moved", todoId: (todos.sync().todos as TodoItem[]).find((todo) => todo.title === "浇花")!.id });
});

it("never cuts an emoji in two when a long reminder becomes a title", () => {
  const family = "👨‍👩‍👧";
  const { legacy, titles } = world([row("emoji", `${"长".repeat(196)}${family}${"长".repeat(400)}`, NOW + 60_000)]);
  legacy.run();
  expect(titles()).toContain("长".repeat(196));
});
