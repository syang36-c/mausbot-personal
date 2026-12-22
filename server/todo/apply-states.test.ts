import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos, type TodoContext } from "./apply.ts";

const NOW = Date.UTC(2026, 11, 21, 18);
const you: TodoContext = { actor: "you" };
const todo = (id: string) => prepared("SELECT * FROM todos WHERE id = ?").get(id) as Record<string, unknown> | undefined;
const history = () => (prepared("SELECT count(*) AS n FROM todo_events").get() as { n: number }).n;

function setup() {
  let ids = 0;
  let ops = 0;
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: () => NOW, newId: () => `new-${ids++}`, changed: () => {} });
  const send = (batchId: string, list: Array<{ kind: string; id?: string; fields?: object }>, context = you) =>
    todos.apply({ batchId, sentAt: NOW, ops: list.map(({ kind, id, fields }) => ({ opId: `op-${ops++}`, at: NOW, kind, target: id ? { id } : undefined, fields })) }, context);
  const one = (kind: string, id?: string, fields?: object, context = you) => send(`batch-${ops}`, [{ kind, id, fields }], context)[0]!;
  return { send, one };
}

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => closeMessageDb());

describe("todo states", () => {
  it("walks done, reopen, cancel, done, and a repeat adds no history", () => {
    const { one } = setup();
    one("create", "paper", { title: "写论文" });
    const states = ["done", "reopen", "cancel", "done"].map((kind) => {
      expect(one(kind, "paper").status).toBe("applied");
      return todo("paper")!.state;
    });
    expect(states).toEqual(["done", "open", "cancelled", "done"]);
    const before = history();
    expect(one("done", "paper").status).toBe("already");
    expect(history()).toBe(before);
  });

  it("names nothing that is already back as it was", () => {
    const { send, one } = setup();
    send("made", ["a", "b"].map((id) => ({ kind: "create", id, fields: { title: id } })));
    send("ticked", ["a", "b"].map((id) => ({ kind: "done", id })));
    one("reopen", "b");
    const [undone] = send("undo", [{ kind: "undo", fields: { batchId: "ticked" } }]);
    expect(undone).toMatchObject({ status: "applied" });
    expect(undone).not.toHaveProperty("kept");
    expect(["a", "b"].map((id) => todo(id)!.state)).toEqual(["open", "open"]);
  });

  it("undoes only what was not changed again, names that one, and redoes on a second undo", () => {
    const { send, one } = setup();
    const ids = ["a", "b", "c", "d"];
    send("made", [["a", "写论文"], ["b", "写项目"], ["c", "买药"], ["d", "交表"]].map(([id, title]) => ({ kind: "create", id, fields: { title, planDate: "2026-12-21" } })));
    send("moved", ids.map((id) => ({ kind: "set", id, fields: { planDate: "2026-12-22" } })));
    one("set", "a", { title: "改论文", planDate: "2026-12-24" });

    const [undone] = send("undo", [{ kind: "undo", fields: { batchId: "moved" } }]);
    expect(undone).toMatchObject({ status: "applied", kept: ["改论文"], keptCount: 1 });
    expect(ids.map((id) => todo(id)!.plan_date)).toEqual(["2026-12-24", "2026-12-21", "2026-12-21", "2026-12-21"]);
    expect(todo("a")!.title).toBe("改论文");

    expect(send("redo", [{ kind: "undo", fields: { batchId: "undo" } }])[0]!.status).toBe("applied");
    expect(ids.map((id) => todo(id)!.plan_date)).toEqual(["2026-12-24", "2026-12-22", "2026-12-22", "2026-12-22"]);
  });

  it("names at most five of the rows an undo left alone", () => {
    const { send, one } = setup();
    const ids = ["a", "b", "c", "d", "e", "f"];
    send("six", ids.map((id) => ({ kind: "create", id, fields: { title: id } })));
    for (const id of ids) one("set", id, { note: "改过" });
    const result = one("undo", undefined, { batchId: "six" });
    expect(result.kept).toHaveLength(5);
    expect(result.keptCount).toBe(6);
    expect(result.text).toBeUndefined();
  });

  it("restores a deleted todo to its state, and a purged one is gone with its titles", () => {
    const { send, one } = setup();
    one("create", "paper", { title: "写论文" });
    send("noted", [{ kind: "set", id: "paper", fields: { note: "带图" } }]);
    one("set", "paper", { note: "不带图" });
    expect(one("undo", undefined, { batchId: "noted" })).toMatchObject({ kept: ["写论文"], keptCount: 1 });
    one("done", "paper");
    one("delete", "paper");
    expect(todo("paper")!.deleted_at).toBe(NOW);
    one("restore", "paper");
    expect(todo("paper")).toMatchObject({ state: "done", deleted_at: null });
    expect(one("delete", "paper", undefined, { actor: "bot", botId: "bot", threadId: "thread" }).status).toBe("rejected");
    expect(todo("paper")!.deleted_at).toBeNull();

    one("delete", "paper");
    expect(one("purge", "paper").status).toBe("applied");
    expect(todo("paper")).toBeUndefined();
    for (const kind of ["done", "reopen", "restore", "set", "purge", "create"]) expect(one(kind, "paper", { title: "写论文" }).status).toBe("gone");
    expect(prepared("SELECT count(*) AS n FROM todo_events WHERE before LIKE '%写论文%' OR after LIKE '%写论文%'").get()).toEqual({ n: 0 });
    expect(prepared("SELECT count(*) AS n FROM command_receipts WHERE result LIKE '%写论文%'").get()).toEqual({ n: 0 });
  });

  it("closes unfinished steps with their todo and brings them back with it", () => {
    const { one } = setup();
    one("create", "big", { title: "处理设备" });
    one("create", "step", { title: "列清单", parentId: "big" });
    one("done", "big");
    expect(todo("step")!.state).toBe("cancelled");
    one("reopen", "big");
    expect(todo("step")!.state).toBe("open");
  });

  it("keeps every step reachable: undoing a create takes its steps to the trash, and a purge leaves a step taken back out", () => {
    const { send, one } = setup();
    send("made", [{ kind: "create", id: "big", fields: { title: "处理设备" } }]);
    one("create", "step", { title: "列清单", parentId: "big" });
    one("create", "kept", { title: "量尺寸", parentId: "big" });
    send("unmade", [{ kind: "undo", fields: { batchId: "made" } }]);
    expect([todo("big")!.deleted_at, todo("step")!.deleted_at]).toEqual([NOW, NOW]);
    send("remade", [{ kind: "undo", fields: { batchId: "unmade" } }]);
    expect([todo("big")!.deleted_at, todo("step")!.deleted_at]).toEqual([null, null]);

    one("delete", "big");
    one("restore", "kept");
    one("purge", "big");
    expect(todo("step")).toBeUndefined();
    expect(todo("kept")).toMatchObject({ title: "量尺寸", parent_id: null, deleted_at: null });
  });

  it("undoes a date with its time or not at all, and a finish with its moment", () => {
    const { send, one } = setup();
    one("create", "paper", { title: "写论文" });
    send("dated", [{ kind: "set", id: "paper", fields: { planDate: "2026-12-22" } }]);
    one("set", "paper", { planTime: "10:00" });
    expect(send("undated", [{ kind: "undo", fields: { batchId: "dated" } }])[0]).toMatchObject({ status: "already", kept: ["写论文"], keptCount: 1 });
    expect(todo("paper")).toMatchObject({ plan_date: "2026-12-22", plan_time: "10:00" });
    expect(one("set", "paper", { title: "改论文" }).status).toBe("applied");
  });

  it("undoes a create only when nothing was added to it since", () => {
    const { send, one } = setup();
    send("made", [{ kind: "create", id: "paper", fields: { title: "写论文" } }]);
    one("set", "paper", { planDate: "2026-12-22" });
    expect(send("unmade", [{ kind: "undo", fields: { batchId: "made" } }])[0]!.status).toBe("already");
    expect(todo("paper")!.deleted_at).toBeNull();
  });

  it("undoes one change after another back to the start", () => {
    const { send, one } = setup();
    one("create", "paper", { title: "写论文" });
    send("first", [{ kind: "set", id: "paper", fields: { planDate: "2026-12-22" } }]);
    send("second", [{ kind: "set", id: "paper", fields: { planDate: "2026-12-23" } }]);
    for (const batchId of ["second", "first"]) expect(one("undo", undefined, { batchId }).status).toBe("applied");
    expect(todo("paper")!.plan_date).toBeNull();
  });

  it.each([
    ["empty_title", { title: "  " }], ["invalid", { title: "开会", planDate: "2026-12-22", planTime: "09:00", planZone: "Mars/Base" }],
    ["invalid", { title: "开会", planTime: "09:00" }], ["too_far", { title: "开会", planDate: "2037-01-01" }],
    ["too_many_reminders", { title: "开会", planDate: "2026-12-22", reminders: Array.from({ length: 6 }, () => ({ base: "plan", minutes: 5 })) }],
    ["unsupported", { title: "开会", steps: [] }],
  ])("says why it refused: %s", (code, fields) => {
    expect(setup().one("create", "x", fields)).toMatchObject({ status: "rejected", code });
    expect(todo("x")).toBeUndefined();
  });
});
