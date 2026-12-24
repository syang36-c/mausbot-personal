import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { groupTodos, type TodoItem } from "../../shared/todo-views.ts";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos } from "./apply.ts";

const NOW = Date.UTC(2026, 11, 21, 18);
const DAY = "2026-12-21";

function setup() {
  let ids = 0;
  let ops = 0;
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: () => NOW, newId: () => `new-${ids++}`, changed: () => {} });
  const one = (kind: string, id?: string, fields?: object, batchId = `batch-${ops}`) =>
    todos.apply({ batchId, sentAt: NOW, ops: [{ opId: `op-${ops++}`, at: NOW, kind, target: id ? { id } : undefined, fields }] }, { actor: "you" })[0]!;
  const step = (id: string, title: string, parentId = "paper") => one("create", id, { title, parentId });
  const view = () => groupTodos(todos.sync().todos as TodoItem[], DAY);
  const paper = () => {
    one("create", "paper", { title: "写论文" });
    step("outline", "列提纲");
    step("method", "写方法");
    step("figure", "画图");
  };
  return { todos, one, step, view, paper };
}

const lines = (rows: Array<{ title: string; step?: string; parentTitle?: string; indented?: boolean }>) =>
  rows.map(({ title, step, parentTitle, indented }) => ({ title, step, parentTitle, indented }));
const column = (id: string, name: string) => (prepared(`SELECT ${name} AS value FROM todos WHERE id = ?`).get(id) as { value: unknown }).value;

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => closeMessageDb());

describe("todo steps and lists", () => {
  it("names the next step and leaves the whole thing open when every step is done", () => {
    const { one, view, paper } = setup();
    paper();
    expect(lines(view().later)).toEqual([{ title: "写论文", step: "列提纲" }]);
    one("done", "outline");
    expect(view().later[0]!.step).toBe("写方法");
    one("done", "method");
    one("done", "figure");
    expect(lines(view().later)).toEqual([{ title: "写论文" }]);
    expect(column("paper", "state")).toBe("open");
  });

  it("gives a dated step its own row, under its todo when both fall in the same group", () => {
    const { one, view, paper } = setup();
    paper();
    one("set", "method", { planDate: DAY });
    expect(lines(view().today)).toEqual([{ title: "写方法", parentTitle: "写论文" }]);
    one("set", "paper", { planDate: DAY });
    expect(lines(view().today)).toEqual([{ title: "写论文", step: "列提纲" }, { title: "写方法", indented: true, parentTitle: "写论文" }]);
  });

  it("closes the unfinished steps with their todo, all back in one undo, and keeps to one level and fifty", () => {
    const { one, step, paper } = setup();
    paper();
    one("done", "outline");
    one("done", "paper", undefined, "finish");
    expect(["method", "figure"].map((id) => column(id, "state"))).toEqual(["cancelled", "cancelled"]);
    one("undo", undefined, { batchId: "finish" });
    expect(["paper", "method", "figure"].map((id) => column(id, "state"))).toEqual(["open", "open", "open"]);

    expect(step("deeper", "再细分", "method").status).toBe("rejected");
    expect(step("orphan", "无主", "nothing").status).toBe("rejected");
    one("create", "other", { title: "另一件" });
    expect(one("set", "paper", { parentId: "other" }).status).toBe("rejected");
    for (let n = 4; n <= 50; n++) expect(step(`s${n}`, `第 ${n} 步`).status).toBe("applied");
    expect(step("s51", "第 51 步")).toMatchObject({ status: "rejected", code: "too_many_steps" });

    one("create", "pill", { title: "吃药", planDate: DAY, rule: { unit: "day", every: 1, basis: "schedule" } });
    step("water", "倒水", "pill");
    expect(one("set", "water", { planDate: DAY }).status).toBe("rejected");
    expect(one("create", "cup", { title: "洗杯", parentId: "pill", dueDate: DAY }).status).toBe("rejected");
    expect(one("set", "pill", { parentId: "other" }).status).toBe("rejected");
  });

  it("files todos under a list, and deleting it leaves them unfiled, undoably", () => {
    const { todos, one, paper } = setup();
    paper();
    expect(one("list_create", "lab", { name: "实验室" }, "made").status).toBe("applied");
    expect(one("list_create", "lab2", { name: "实验室 " })).toMatchObject({ status: "already", todoId: "lab" });
    one("set", "paper", { listId: "lab" });
    one("list_rename", "lab", { name: "毕业" });
    expect(todos.sync().lists).toMatchObject([{ id: "lab", name: "毕业" }]);
    expect(one("set", "method", { listId: "lab" }).status).toBe("already");
    expect(one("set", "paper", { listId: "gone" }).status).toBe("rejected");

    expect(one("list_delete", "lab", undefined, "dropped").status).toBe("applied");
    expect(column("paper", "list_id")).toBeNull();
    expect(column("paper", "state")).toBe("open");
    expect(todos.sync().lists).toEqual([]);
    one("undo", undefined, { batchId: "dropped" });
    expect(column("paper", "list_id")).toBe("lab");
    expect(todos.sync().lists).toMatchObject([{ name: "毕业" }]);
  });
});
