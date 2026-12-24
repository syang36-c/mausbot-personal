import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TodoOpsRequest } from "../../shared/todo.ts";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb, deleteThread, durableTransaction, prepared, readThread } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos, type TodoContext } from "./apply.ts";

const NOW = Date.UTC(2026, 11, 21, 18);
const THREAD = "thread";
const count = (table: string) => (prepared(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const counts = () => ({ todos: count("todos"), events: count("todo_events"), receipts: count("command_receipts"), messages: count("messages") });
const request = (): TodoOpsRequest => ({
  batchId: "batch", sentAt: NOW,
  ops: ["写论文", "写项目", "买药"].map((title, n) => ({ opId: `op-${n}`, at: NOW, kind: "create", target: { id: `todo-${n}` }, fields: title === "买药" ? { title, planDate: "2026-12-22" } : { title } })),
});
const context: TodoContext = {
  actor: "bot", botId: "bot", threadId: THREAD,
  card: (_results, rows) => ({ threadId: THREAD, text: rows.map((row) => row.title).join("、"), card: { kind: "saved", batchId: "batch", items: rows.map((row) => ({ todoId: row.id, title: row.title })) } }),
};

function setup() {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const frames = vi.fn();
  const changed = vi.fn();
  store.onChange(frames);
  let ids = 0;
  return { store, frames, changed, todos: createTodos({ store, now: () => NOW, newId: () => `new-${ids++}`, changed }) };
}

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => closeMessageDb());

describe("todo apply", () => {
  it("saves a batch with its history, receipts and card, and keeps them across a reopen", () => {
    const { todos, store, changed } = setup();
    expect(todos.apply(request(), context)).toEqual([0, 1, 2].map((n) => ({ opId: `op-${n}`, status: "applied", todoId: `todo-${n}` })));
    expect(store.messagesFor(THREAD)).toMatchObject([{ kind: "todo", role: "bot", text: "写论文、写项目、买药", todo: { kind: "saved" } }]);
    expect(changed).toHaveBeenCalledWith(3);
    closeMessageDb();
    expect(prepared("SELECT no, title, plan_date FROM todos ORDER BY no").all()).toEqual([
      { no: 1, title: "写论文", plan_date: null }, { no: 2, title: "写项目", plan_date: null }, { no: 3, title: "买药", plan_date: "2026-12-22" },
    ]);
    expect(counts()).toEqual({ todos: 3, events: 3, receipts: 3, messages: 1 });
    expect(readThread(THREAD, "").messages).toMatchObject([{ kind: "todo" }]);
  });

  it.each(["todos", "todo_events", "command_receipts", "messages"])("writes nothing when the %s insert fails", (table) => {
    const { todos, store, frames, changed } = setup();
    store.messagesFor(THREAD);
    prepared(`CREATE TRIGGER refuse BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'refused'); END`).run();
    expect(() => todos.apply(request(), context)).toThrow("refused");
    expect(counts()).toEqual({ todos: 0, events: 0, receipts: 0, messages: 0 });
    expect(store.messagesFor(THREAD)).toEqual([]);
    expect(frames).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("rejects the whole batch for a blank title", () => {
    const { todos, store, frames, changed } = setup();
    const bad = request();
    bad.ops[1]!.fields = { title: "  " };
    expect(todos.apply(bad, context).map((result) => result.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(counts()).toEqual({ todos: 0, events: 0, receipts: 0, messages: 0 });
    expect(store.messagesFor(THREAD)).toEqual([]);
    expect(frames).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("answers a resend with the first result, even once the conversation is gone", () => {
    const { todos } = setup();
    const first = todos.apply(request(), context);
    expect(todos.apply(request(), context)).toEqual(first);
    expect(count("messages")).toBe(1);
    deleteThread(THREAD);
    const left = counts();
    expect(todos.apply(request(), context)).toEqual(first);
    expect(left.todos).toBe(3);
    expect(counts()).toEqual(left);
  });

  it("refuses a nested durable transaction", () => {
    expect(() => durableTransaction(() => durableTransaction(() => null))).toThrow("durableTransaction cannot be nested");
  });
});
