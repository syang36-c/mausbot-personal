import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import {
  applyPendingWorkspaceRestore, commitPendingWorkspaceRestore, createWorkspaceBackupSnapshot, stagedWorkspaceData, stageWorkspaceBackup,
} from "../workspace-backup.ts";
import { createTodos, type TodoContext } from "./apply.ts";

vi.mock("node:crypto", async (original) => (await import("../testing/memo-scrypt.ts")).memoScrypt(await original()));

const NOW = Date.UTC(2026, 11, 21, 18);
const PASSWORD = "correct horse battery staple";
const TABLES = ["todos", "todo_series", "todo_lists", "todo_events", "todo_rings", "todo_daily", "todo_seen", "todo_log", "todo_meta"];
const scratch: string[] = [];
const directory = () => { const path = mkdtempSync(join(tmpdir(), "omb-todo-life-")); scratch.push(path); return path; };

const newStore = () => new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));

function save(store: Store, context: TodoContext, titles: string[]) {
  let ids = 0;
  const todos = createTodos({ store, now: () => NOW, newId: () => `new-${ids++}`, changed: () => {} });
  const results = todos.apply({ batchId: "batch", sentAt: NOW, ops: titles.map((title, n) => ({ opId: `op-${n}`, at: NOW, kind: "create", target: { id: `todo-${n}` }, fields: { title } })) }, context);
  expect(results.map((result) => result.status)).toEqual(titles.map(() => "applied"));
  return todos;
}

function read(data: string, sql: string): unknown[] {
  const db = new DatabaseSync(join(data, "messages.db"), { readOnly: true });
  try { return db.prepare(sql).all(); } finally { db.close(); }
}
const meta = (data: string) => Object.fromEntries((read(data, "SELECT key, value FROM todo_meta WHERE key IN ('epoch', 'alerts_halted', 'backup_at')") as Array<{ key: string; value: string }>).map((row) => [row.key, JSON.parse(row.value)]));

async function backup(source: string, target: string) {
  const made = await createWorkspaceBackupSnapshot(source, { password: PASSWORD, appVersion: "test" });
  return stageWorkspaceBackup(target, made.path, { password: PASSWORD, currentAppVersion: "test" });
}
function restore(target: string, id: string): void {
  commitPendingWorkspaceRestore(target, id);
  expect(applyPendingWorkspaceRestore(target).restored).toBe(true);
}

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => {
  closeMessageDb();
  vi.unstubAllEnvs();
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("todos across restore, export and deletion", () => {
  it("restores the todos under a new epoch with alerts halted, and the preflight changes neither", async () => {
    save(newStore(), { actor: "you" }, ["写论文", "写项目", "买药"]);
    prepared("INSERT INTO todo_meta(key, value) VALUES ('epoch', ?)").run(JSON.stringify("before"));
    closeMessageDb();
    const target = directory();
    const { id } = await backup(DATA_DIR, target);
    expect(meta(stagedWorkspaceData(target, id).data)).toEqual({ epoch: "before" });
    restore(target, id);
    expect(read(target, "SELECT title FROM todos ORDER BY no")).toEqual([{ title: "写论文" }, { title: "写项目" }, { title: "买药" }]);
    expect(meta(target)).toEqual({ epoch: expect.any(String), alerts_halted: true, backup_at: expect.any(Number) });
    expect(Math.abs(meta(target).backup_at - Date.now())).toBeLessThan(60_000);
    expect(meta(target).epoch).not.toBe("before");
  });

  it("restores a backup from before todos and starts with empty tables", async () => {
    const source = directory();
    const db = new DatabaseSync(join(source, "messages.db"));
    db.exec("CREATE TABLE messages(thread_id TEXT, id TEXT, at INTEGER, role TEXT, kind TEXT, text TEXT, json TEXT, PRIMARY KEY(thread_id,id)); CREATE TABLE thread_state(thread_id TEXT PRIMARY KEY, active_leaf_id TEXT);");
    db.close();
    writeFileSync(join(source, "bots.json"), "[]");
    const { id } = await backup(source, DATA_DIR);
    restore(DATA_DIR, id);
    for (const table of TABLES) expect(prepared(`SELECT count(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 });
  });

  it("leaves every todo table out of a Team Cloud's export", async () => {
    save(newStore(), { actor: "you" }, ["买药"]);
    for (const sql of [
      "INSERT INTO todo_series(id, rule, start_date, template, created_at, updated_at) VALUES ('s', '{}', '2026-12-21', '{\"title\":\"买药\"}', 1, 1)",
      "INSERT INTO todo_lists(id, name, sort, created_at, updated_at) VALUES ('l', '买药', 1, 1, 1)",
      "INSERT INTO todo_rings(id, todo_id, kind, def, wall, due_at, state, created_at, updated_at) VALUES ('r', 'todo-0', 'remind', 'd', 'w', 1, 'waiting', 1, 1)",
      "INSERT INTO todo_daily(kind, local_date, zone, state, claimed_at) VALUES ('morning', '2026-12-21', 'UTC', 'sent', 1)",
      "INSERT INTO todo_seen(todo_id, local_date) VALUES ('todo-0', '2026-12-21')",
      "INSERT INTO todo_log(at, code) VALUES (1, 'x')",
    ]) prepared(sql).run();
    for (const table of TABLES) expect((prepared(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, table).toBeGreaterThan(0);
    closeMessageDb();
    vi.stubEnv("OMB_CLOUD_ROLE", "team");
    const target = directory();
    const { id } = await backup(DATA_DIR, target);
    const { data } = stagedWorkspaceData(target, id);
    for (const table of TABLES) expect(read(data, `SELECT count(*) AS n FROM ${table}`), table).toEqual([{ n: 0 }]);
    const holding = readdirSync(data, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && readFileSync(join(entry.parentPath, entry.name)).includes("买药")).map((entry) => entry.name);
    expect(holding).toEqual([]);
  });

  it("keeps a todo when its conversation or bot is deleted, forgetting where and what was said", () => {
    const store = newStore();
    const bot = store.createBot({ name: "小助" });
    const thread = store.createTask(bot.id, "闲聊")!.threadId;
    const todos = save(store, { actor: "bot", botId: bot.id, botName: "小助", threadId: thread, messageId: "line", said: "记一下买药" }, ["买药"]);
    const todo = () => prepared("SELECT * FROM todos").get() as { source: string };
    const source = () => JSON.parse(todo().source);
    expect(source()).toEqual({ kind: "chat", bot_id: bot.id, bot_name: "小助", thread_id: thread, message_id: "line", said: "记一下买药" });
    const before = todo();

    const held = todos.sync();
    expect(store.deleteTask(bot.id, thread)).toBeTruthy();
    expect(todos.sync(held.seq, held.epoch), "a phone that already holds the line is told to drop it").toMatchObject({ full: false, todos: [{ source: { kind: "chat", bot_id: bot.id, bot_name: "小助" } }] });
    expect(JSON.stringify(todos.sync(held.seq, held.epoch))).not.toContain("记一下");
    expect(source()).toEqual({ kind: "chat", bot_id: bot.id, bot_name: "小助" });
    expect({ ...todo(), source: before.source }).toEqual(before);

    const kept = todo();
    expect(store.deleteBot(bot.id)).toBe(true);
    expect(todo()).toEqual(kept);
  });
});
