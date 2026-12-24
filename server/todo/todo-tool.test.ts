// person_todos lands on the to-dos that were meant: numbers, group words, dates checked, rings held.
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TodoOp } from "../../shared/todo.ts";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { createTodoToolRoutes, type TodoTurn } from "../routes/todo-tool.ts";
import { Store } from "../store.ts";
import { TODO_RULES_PROMPT } from "../system-prompt.ts";
import { createTodos } from "./apply.ts";

const zone = "America/Los_Angeles";
// Mon 2026-12-21 10:00 there.
const START = Date.UTC(2026, 11, 21, 18);
let now = START;
let ids = 0;
let turns = 0;

beforeEach(() => {
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); now = START; ids = 0;
  vi.stubEnv("TZ", zone); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(START);
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); vi.unstubAllEnvs(); });

function setup() {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const todos = createTodos({ store, now: () => now, newId: () => `new-${ids++}`, changed: () => {} });
  const add = (title: string, fields: object = {}) => {
    const op: TodoOp = { opId: `op-${ids++}`, at: now, kind: "create", target: { id: `id-${ids++}` }, fields: { title, ...fields } };
    todos.apply({ sentAt: now, ops: [op] }, { actor: "you" });
  };
  /** One call of the tool, in its own turn unless `more` names one. */
  const call = async (body: object, said = "照做", more: Partial<TodoTurn> = {}) => {
    let text = "";
    const route = createTodoToolRoutes({
      todos, zone: () => zone, now: () => now, requireActive: () => {}, readBody: async () => ({ said, ...body }),
      turn: () => ({ mode: "write", botId: "bot", botName: "Scout", threadId: "th", turnId: `turn-${++turns}`, said, reads: { outsideNow: false, silencesGuarded: false }, ...more }),
    });
    await route({ res: {}, path: "/api/internal/todos", method: "POST", json: (_res: unknown, _status: number, value: { text: string }) => { text = value.text; } } as never);
    return text;
  };
  const rows = () => prepared("SELECT no, title, state, plan_date AS date, plan_time AS time FROM todos WHERE deleted_at IS NULL ORDER BY no, plan_date").all() as Array<{ no: number; title: string; state: string; date: string | null; time: string | null }>;
  return { store, todos, add, call, rows };
}

describe("changing by number", () => {
  it("lands on that one, and says so", async () => {
    const { add, call, rows } = setup();
    for (const title of ["买菜", "交表", "取快递", "处理药品"]) add(title, { planDate: "2026-12-22" });
    expect(await call({ items: [{ id: "#4", state: "done" }] })).toContain("Saved.");
    expect(rows().map((row) => row.state)).toEqual(["open", "open", "open", "done"]);
    expect(await call({ items: [{ id: "#3", when: "Thu 2026-12-24" }] })).toBe("Saved. #3 取快递: Tue 2026-12-22 -> Thu 2026-12-24.");
  });

  it("changes nothing for a number that is not there, and lists what is close", async () => {
    const { add, call, rows } = setup();
    add("交季度报告");
    const before = rows();
    const text = await call({ items: [{ id: "#1", state: "done" }, { id: "#99", state: "done" }] }, "报告交了");
    expect(text).toContain("Not saved. No to-do #99.");
    expect(text).toContain("#1 交季度报告");
    expect(rows()).toEqual(before);
  });

  it("notes a new one and points at one that looks the same", async () => {
    const { add, call, rows } = setup();
    add("交季度报告");
    const text = await call({ items: [{ title: "交报告" }] }, "交报告");
    expect(text).toContain("Similar and still open: #1 交季度报告. If it may be the same, ask in one short question.");
    expect(rows()).toHaveLength(2);
  });
});

describe("dates", () => {
  it("sends back a weekday that is not that date's, every time", async () => {
    const { call, rows } = setup();
    const body = { items: [{ title: "开会", when: "Wed 2026-12-22" }] };
    for (let n = 0; n < 2; n++) expect(await call(body, "开会", { turnId: "same" })).toContain("2026-12-22 is a Tuesday, not Wednesday");
    expect(rows()).toEqual([]);
  });

  it("sends back a date that reads differently from their words, and takes it when sent again in that turn", async () => {
    const { call, rows } = setup();
    const body = { items: [{ title: "开会", when: "Wed 2026-12-23" }] };
    expect(await call(body, "下周三开会", { turnId: "t" })).toContain('"下周三开会" reads as Wed 2026-12-30, you gave Wed 2026-12-23.');
    expect(rows()).toEqual([]);
    expect(await call(body, "下周三开会", { turnId: "t" })).toContain("Saved.");
    expect(rows()).toMatchObject([{ date: "2026-12-23" }]);
  });

  it("sends back a clock they never gave on a new to-do, and takes it when sent again in that turn", async () => {
    const { call, rows } = setup();
    const body = { items: [{ title: "去银行", when: "Tue 2026-12-22 09:00" }] };
    expect(await call(body, "记一下，明天上午去银行", { turnId: "t" })).toContain('"记一下，明天上午去银行" gives no clock, so it is not to ring.');
    expect(rows()).toEqual([]);
    expect(await call(body, "记一下，明天上午去银行", { turnId: "t" })).toContain("Saved.");
    expect(rows()).toMatchObject([{ date: "2026-12-22", time: "09:00" }]);
  });

  it("takes the clock of a reminder, one they said, and one a to-do has already", async () => {
    const { add, call, rows } = setup();
    expect(await call({ items: [{ title: "带身份证", when: "Tue 2026-12-22 09:00" }] }, "明早提醒我带身份证")).toContain("Saved.");
    expect(await call({ items: [{ title: "体检", when: "Tue 2026-12-22 15:00" }] }, "明天下午三点体检")).toContain("Saved.");
    add("取药", { planDate: "2026-12-21", planTime: "21:30" });
    expect(await call({ items: [{ id: "#3", when: "Tue 2026-12-22 21:30" }] }, "取药推到明天")).toContain("Saved.");
    expect(rows().map((row) => row.time)).toEqual(["09:00", "15:00", "21:30"]);
  });
});

describe("group words", () => {
  const five = (add: ReturnType<typeof setup>["add"]) => {
    add("吃药", { planDate: "2026-12-21", planTime: "20:00", rule: { unit: "day", every: 1, basis: "schedule" } });
    for (const title of ["买菜", "交表", "取快递", "开会"]) add(title, { planDate: "2026-12-21", planTime: "20:00" });
  };

  it("does all of today's, the daily one included, and names its next day", async () => {
    const { add, call, rows } = setup();
    five(add);
    const text = await call({ items: [{ id: "today", state: "done" }] }, "今天的都做完了");
    expect(text).toBe("Saved. Done 5, today's #1 吃药 included (next Tue 2026-12-22 20:00).");
    expect(rows().filter((row) => row.state === "done")).toHaveLength(5);
    expect(rows().filter((row) => row.state === "open")).toMatchObject([{ title: "吃药", date: "2026-12-22" }]);
  });

  it("leaves the repeating one where it is when the group is put off or dropped", async () => {
    const { add, call, rows } = setup();
    five(add);
    expect(await call({ items: [{ id: "today", state: "cancelled" }] }, "今天的都不做了")).toBe("Saved. Cancelled 4. Left alone, repeating: #1 吃药. Tell them.");
    expect(rows().filter((row) => row.state === "open")).toMatchObject([{ title: "吃药" }]);
  });

  it("holds five rings at once and names the day they come back, and asks first for six", async () => {
    const { add, call, todos } = setup();
    const ringing = (n: number) => add(`事项${n}`, { planDate: "2026-12-22", planTime: "09:00" });
    for (let n = 0; n < 5; n++) ringing(n);
    const text = await call({ quiet: "rings until Sun 2026-12-27" }, "提醒停到周日");
    expect(text).toBe("Saved. Rings held for #1, #2, #3, #4, #5 (5 rings) through Sun 2026-12-27; they ring again from Mon 2026-12-28.");
    expect(todos.sync().ringsHalted).toEqual({ reason: "paused", until: "2026-12-28T00:00" });
    expect(await call({ quiet: "resume" }, "可以继续了")).toContain("Saved.");
    expect(todos.sync().ringsHalted).toBeUndefined();
    ringing(5);
    expect(await call({ quiet: "rings until Sun 2026-12-27" }, "提醒停到周日")).toContain("Not saved yet: this stops the rings of 6 to-dos");
    expect(todos.sync().ringsHalted).toBeUndefined();
  });

  it("hides titles until midnight, and has nothing yet for the check-ins", async () => {
    const { call, todos } = setup();
    expect(await call({ quiet: "hide titles" }, "现在别露内容")).toContain("Saved.");
    expect(todos.sync().settings).toMatchObject({ hideContentUntil: "2026-12-22T00:00" });
    expect(await call({ quiet: "morning" }, "早上别发了")).toContain("not available yet");
  });
});

describe("range words", () => {
  const seed = ({ add, todos }: ReturnType<typeof setup>) => {
    add("写论文", { planDate: "2026-12-21" });
    add("吃药", { planDate: "2026-12-21", rule: { unit: "day", every: 1, basis: "schedule" } });
    const id = (title: string) => (todos.sync().todos as Array<{ id: string; title: string }>).find((row) => row.title === title)!.id;
    add("列提纲", { parentId: id("写论文") });
    add("查文献", { parentId: id("写论文"), planDate: "2026-12-21" });
    add("倒水", { parentId: id("吃药") });
  };
  const dates = (rows: ReturnType<ReturnType<typeof setup>["rows"]>) => Object.fromEntries(rows.map((row) => [row.title, row.date]));

  it("moves the to-dos and not their steps, nor a repeating one or its steps", async () => {
    const all = setup();
    seed(all);
    await all.call({ items: [{ id: "all", when: "Tue 2026-12-22" }] }, "全部改到明天");
    expect(dates(all.rows())).toEqual({ 写论文: "2026-12-22", 吃药: "2026-12-21", 列提纲: null, 查文献: "2026-12-21", 倒水: null });
  });

  it("counts and lists no step apart from its todo, and takes steps along with it", async () => {
    const all = setup();
    seed(all);
    expect(await all.call({ find: "today" })).not.toContain("查文献");
    expect(await all.call({ items: [{ id: "today", state: "done" }] }, "今天的都做完了")).toContain("Done 2,");
    expect(all.rows().filter((row) => ["列提纲", "查文献"].includes(row.title)).map((row) => row.state)).toEqual(["cancelled", "cancelled"]);
  });
});

describe("undo", () => {
  it("steps back one change at a time and never redoes", async () => {
    const { call, rows } = setup();
    await call({ items: [{ title: "甲" }] }, "记甲", { turnId: "a" });
    await call({ items: [{ title: "乙" }] }, "记乙", { turnId: "b" });
    await call({ undo: true }, "撤销");
    expect(rows().map((row) => row.title)).toEqual(["甲"]);
    await call({ undo: true }, "撤销");
    expect(rows()).toEqual([]);
    expect(await call({ undo: true }, "撤销")).toBe("Not saved. Nothing was changed here to undo.");
    expect(rows()).toEqual([]);
  });
});

describe("stopping rings", () => {
  it("sends back an end that reads differently, and one already past", async () => {
    const { call, todos } = setup();
    expect(await call({ quiet: "rings until Wed 2026-12-23" }, "下周三前别响")).toContain("reads as Wed 2026-12-30");
    expect(await call({ quiet: "rings until Sun 2026-12-20" }, "停到昨天")).toMatch(/^Not saved\./);
    expect(todos.sync().ringsHalted).toBeUndefined();
  });
});

describe("several in one call", () => {
  const items = (first: string, second: string) => ({ items: [{ title: "投稿", when: first }, { title: "装系统" }, { title: "订机票" }, { title: "买药", when: second }] });
  const said = "记几件事：投稿、装系统、订机票、明天买药";

  it("takes them all when one date is the one they said", async () => {
    const { call, rows } = setup();
    expect(await call(items("Mon 2026-12-21", "Tue 2026-12-22"), said)).toContain("Saved.");
    expect(rows()).toHaveLength(4);
  });

  it("sends them back when none is", async () => {
    const { call, rows } = setup();
    expect(await call(items("Mon 2026-12-21", "Wed 2026-12-23"), said)).toContain("reads as Tue 2026-12-22");
    expect(rows()).toEqual([]);
  });
});

describe("done on a day", () => {
  const closed = () => prepared("SELECT closed_at AS at FROM todos WHERE title = '浇花'").get() as { at: number | null };

  it("records that day, and never a day to come", async () => {
    const { add, call } = setup();
    add("浇花");
    expect(await call({ items: [{ id: "#1", state: "done", when: "Tue 2026-12-22" }] })).toMatch(/^Not saved\./);
    expect(closed().at).toBeNull();
    expect(await call({ items: [{ id: "#1", state: "done", when: "Sun 2026-12-20 09:00" }] })).toContain("Saved.");
    expect(new Date(closed().at!).toLocaleDateString("en-CA", { timeZone: zone })).toBe("2026-12-20");
  });
});

describe("a reply to a card, and a clock nobody said", () => {
  const ids = () => prepared("SELECT id, state, time_assumed AS assumed FROM todos ORDER BY no").all() as Array<{ id: string; state: string; assumed: number }>;

  it("does the one item of the card replied to without asking, and asks which of several", async () => {
    const { add, call } = setup();
    add("交表");
    const [one] = ids();
    const guarded = { reads: { outsideNow: false, silencesGuarded: true } };
    expect(await call({ items: [{ id: "#1", state: "done" }] }, "搞定了", { ...guarded, replied: [one!.id] })).toContain("Saved.");
    add("买菜");
    add("取快递");
    const both = ids().slice(1).map((row) => row.id);
    expect(await call({ items: [{ id: "#2", state: "done" }] }, "搞定了", { replied: both })).toContain("card");
    expect(ids().map((row) => row.state)).toEqual(["done", "open", "open"]);
    expect(await call({ items: [{ id: "#2", state: "done" }] }, "买菜弄完了", { replied: both })).toContain("Saved.");
  });

  it("asks first when the one card replied to is not what is being changed", async () => {
    const { add, call } = setup();
    add("交表");
    add("买菜");
    const replied = [ids()[0]!.id];
    expect(await call({ items: [{ id: "#2", state: "done" }] }, "搞定了", { replied })).toContain("card");
    expect(ids().map((row) => row.state)).toEqual(["open", "open"]);
    expect(await call({ items: [{ id: "#1", state: "done" }] }, "搞定了", { replied })).toContain("Saved.");
  });

  it("marks only a clock of the default table that the part about that to-do does not say", async () => {
    const { call } = setup();
    const add = (said: string, ...items: object[]) => call({ items }, said);
    await add("下午3点开会，另外周五提醒我交表", { title: "开会", when: "Mon 2026-12-21 15:00" }, { title: "交表", when: "Fri 2026-12-25 09:00" });
    // The pasted words that hold the 15:30 are not part of what they typed.
    await add("记下来", { title: "面试", when: "Tue 2026-12-22 15:30" });
    await add("下周二", { title: "体检", when: "Tue 2026-12-29 16:00" });
    await add("一刻钟后提醒我关火", { title: "关火", when: "Mon 2026-12-21 10:15" });
    expect(Object.fromEntries((prepared("SELECT title, time_assumed AS assumed FROM todos").all() as Array<{ title: string; assumed: number }>).map((row) => [row.title, row.assumed])))
      .toEqual({ 开会: 0, 交表: 1, 面试: 0, 体检: 0, 关火: 0 });
  });

  it("marks a clock as the default one unless the person's words say it", async () => {
    const { call } = setup();
    for (const [said, title] of [["提醒我明天交表", "a"], ["明天晚上提醒我", "b"], ["明天9点提醒我", "c"], ["remind me tomorrow at 3pm", "d"], ["八点十点提醒我", "e"], ["20分钟后提醒我", "f"]] as const) {
      expect(await call({ items: [{ title, when: "Tue 2026-12-22 09:00" }] }, said)).toContain("Saved.");
    }
    expect(ids().map((row) => row.assumed)).toEqual([1, 1, 0, 0, 0, 0]);
  });

  it("is told the clocks to use when none is said", () => {
    for (const time of ["09:00", "12:00", "14:00", "18:00", "20:00", "22:00", "in 30 minutes", "in 2 hours"]) expect(TODO_RULES_PROMPT).toContain(time);
  });
});
