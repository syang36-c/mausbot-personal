// What a bot may write at once, and what waits for the person's press on a card.
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TodoCard, TodoOp } from "../../shared/todo.ts";
import { DATA_DIR } from "../config.ts";
import { closeMessageDb, deleteThread, durableTransaction, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodoAlerts } from "./alerts.ts";
import { createTodos, type TodoContext } from "./apply.ts";
import { decide } from "./gate.ts";
import { createTodoSchedule } from "./schedule.ts";

const zone = "America/Los_Angeles";
// 2026-12-21 10:00 there.
const START = Date.UTC(2026, 11, 21, 18);
const THREAD = "thread";
let now = START;
let ids = 0;

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); now = START; ids = 0; vi.stubEnv("TZ", zone); });
afterEach(() => { closeMessageDb(); vi.unstubAllEnvs(); });

function setup() {
  const store = new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }));
  const todos = createTodos({ store, now: () => now, newId: () => `new-${ids++}`, changed: () => {} });
  const op = (kind: string, id: string, fields?: object): TodoOp => ({ opId: `op-${ids++}`, at: now, kind, target: { id }, ...(fields ? { fields } : {}) });
  const send = (ops: TodoOp[], context: TodoContext) => todos.apply({ batchId: `batch-${ids++}`, sentAt: now, ops }, context);
  const you = (...ops: TodoOp[]) => send(ops, { actor: "you" });
  const add = (id: string, fields: object) => you(op("create", id, fields));
  const card = () => store.messagesFor(THREAD).findLast((message) => message.kind === "todo") as { id: string; todo: TodoCard } | undefined;
  const titles = () => (prepared("SELECT title, state FROM todos WHERE deleted_at IS NULL ORDER BY no").all() as Array<{ title: string; state: string }>);
  const press = (kind: "confirm" | "reject", messageId: string, rows?: object[], opId = `press-${ids++}`) =>
    send([{ opId, at: now, kind, fields: { messageId, ...(rows ? { rows } : {}) } }], { actor: "you" });
  return { store, todos, op, send, you, add, card, titles, press };
}

const bot = (said: string, more: Partial<TodoContext> = {}): TodoContext => ({ actor: "bot", botId: "bot", botName: "Scout", threadId: THREAD, turnId: `turn-${said}`, said, quoted: said, ...more });
const read = { reads: { outsideNow: true, silencesGuarded: true } };
const later = { reads: { outsideNow: false, silencesGuarded: true } };
const statuses = (results: Array<{ status: string }>) => results.map((result) => result.status);

describe("decide", () => {
  const verdict = (ops: TodoOp[], context: TodoContext) => durableTransaction((db) => decide(db, ops, context));

  it("holds writes of a turn that read outside, and lets a later one add", () => {
    const { op } = setup();
    expect(verdict([op("create", "a", { title: "交表" })], bot("记一下交表", read))).toMatchObject({ kind: "confirm", reason: "outside" });
    expect(verdict([op("create", "a", { title: "交表" })], bot("记一下交表", later))).toEqual({ kind: "run" });
    expect(verdict([op("create", "a", { title: "交表" })], bot("记一下交表", { reads: { outsideNow: false, silencesGuarded: false } }))).toEqual({ kind: "run" });
  });

  it("asks before silencing a todo the person did not name", () => {
    const { op, add } = setup();
    add("med", { title: "吃药" });
    const cancel = (said: string, more: Partial<TodoContext> = later) => verdict([op("cancel", "med")], bot(said, more));
    expect(cancel("继续总结")).toMatchObject({ kind: "confirm", reason: "silences" });
    expect(cancel("不用吃药了")).toEqual({ kind: "run" });
    expect(cancel("#1 不用了")).toEqual({ kind: "run" });
    expect(cancel("药不用吃了")).toMatchObject({ kind: "confirm", reason: "silences" });
    expect(cancel("继续总结", {})).toEqual({ kind: "run" });
    expect(verdict([op("set", "med", { note: "饭后" })], bot("继续总结", later))).toEqual({ kind: "run" });
    expect(verdict([op("set", "med", { planDate: "2026-12-24" })], bot("继续总结", later))).toMatchObject({ kind: "confirm", reason: "silences" });
  });

  it("counts more than five changes over the whole turn", () => {
    const { op, add, send } = setup();
    for (let n = 0; n < 7; n++) add(`t${n}`, { title: `事项${n}` });
    const note = (from: number, to: number) => Array.from({ length: to - from }, (_, n) => op("set", `t${from + n}`, { note: "改" }));
    expect(statuses(send(note(0, 4), bot("都备注一下")))).toEqual(["applied", "applied", "applied", "applied"]);
    expect(verdict(note(4, 7), bot("都备注一下"))).toMatchObject({ kind: "confirm", reason: "bulk" });
    expect(verdict(note(4, 5), bot("都备注一下"))).toEqual({ kind: "run" });
    expect(verdict(note(4, 7), bot("另一轮"))).toEqual({ kind: "run" });
  });

  it("counts a repeating one done among five others", () => {
    const { op, add } = setup();
    for (let n = 0; n < 5; n++) add(`t${n}`, { title: `事项${n}` });
    add("daily", { title: "吃药", planDate: "2026-12-21", rule: { unit: "day", every: 1, basis: "schedule" } });
    const done = ["t0", "t1", "t2", "t3", "t4", "daily"].map((id) => op("done", id));
    expect(verdict(done, bot("都搞定了"))).toMatchObject({ kind: "confirm", reason: "bulk" });
    expect(verdict(done.slice(1), bot("都搞定了"))).toEqual({ kind: "run" });
  });

  it("checks the quoted line, and what was not typed", () => {
    const { op, add } = setup();
    add("med", { title: "吃药" });
    const create = [op("create", "a", { title: "交表" })], change = [op("set", "med", { note: "饭后" })];
    expect(verdict(create, bot("周四交表", { quoted: "周五交表" }))).toMatchObject({ kind: "confirm", reason: "said" });
    expect(verdict(create, bot("看看", { quoted: "周四交表" }))).toMatchObject({ kind: "confirm", reason: "said" });
    expect(verdict(create, bot("周四交表", { quoted: undefined }))).toEqual({ kind: "run" });
    const pasted = (admitted: boolean) => bot("记下来", { quoted: "周四交表", input: { via: "pasted", admitted } });
    expect(verdict(create, pasted(false))).toMatchObject({ kind: "confirm" });
    expect(verdict(create, pasted(true))).toEqual({ kind: "run" });
    expect(verdict(create, { ...pasted(true), ...read })).toEqual({ kind: "run" });
    expect(verdict(change, pasted(true))).toMatchObject({ kind: "confirm" });
    for (const via of ["file", "forwarded"] as const) expect(verdict(create, bot("记下来", { input: { via, admitted: true } })), via).toMatchObject({ kind: "confirm" });
  });
});

describe("a confirm card", () => {
  const three = (op: ReturnType<typeof setup>["op"]) => [
    op("create", "a", { title: "开会", planDate: "2026-12-21", planTime: "15:00" }),
    op("create", "b", { title: "交表", planDate: "2026-12-22", planTime: "15:00" }),
    op("create", "c", { title: "买菜" }),
  ];

  it("writes nothing until pressed, then the rows kept, once", () => {
    const { op, send, card, titles, press } = setup();
    const ops = three(op);
    expect(statuses(send(ops, bot("记三件", read)))).toEqual(["confirm", "confirm", "confirm"]);
    expect(titles()).toEqual([]);
    // The engine sending the same call again shows no second card.
    expect(statuses(send(ops, bot("记三件", read)))).toEqual(["confirm", "confirm", "confirm"]);
    const shown = card()!;
    expect(shown.todo).toMatchObject({ kind: "confirm", items: [{ opId: ops[0]!.opId, title: "开会" }, { opId: ops[1]!.opId, title: "交表" }, { opId: ops[2]!.opId, title: "买菜" }] });
    expect(JSON.stringify(shown)).not.toContain('"fields"');

    const rows = [{ opId: ops[0]!.opId }, { opId: ops[1]!.opId, fields: { planTime: "16:00" } }];
    const first = press("confirm", shown.id, rows, "press");
    expect(statuses(first)).toEqual(["applied", "applied", "applied"]);
    expect(prepared("SELECT title, plan_time FROM todos ORDER BY no").all()).toEqual([{ title: "开会", plan_time: "15:00" }, { title: "交表", plan_time: "16:00" }]);
    expect(press("confirm", shown.id, rows, "press")).toEqual(first);
    expect(statuses(press("confirm", shown.id, rows))).toEqual(["already", "applied", "applied"]);
    closeMessageDb();
    expect(new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })).messagesFor(THREAD).find((message) => message.id === shown.id)?.todo?.outcome).toMatchObject({ kind: "applied" });
    expect(titles()).toHaveLength(2);
    expect(prepared("SELECT count(*) AS n FROM todo_meta WHERE key LIKE 'confirm:%'").get()).toEqual({ n: 0 });
  });

  it("refuses a row it does not have, and anything but a time", () => {
    const { op, send, card, titles, press } = setup();
    const ops = three(op);
    send(ops, bot("记三件", read));
    for (const rows of [[{ opId: ops[0]!.opId }, { opId: "other" }], [{ opId: ops[0]!.opId, fields: { title: "别的" } }]]) {
      expect(statuses(press("confirm", card()!.id, rows))).toEqual(["rejected"]);
    }
    expect(titles()).toEqual([]);
    expect(statuses(send([{ opId: "bot-press", at: now, kind: "confirm", fields: { messageId: card()!.id, rows: [] } }], bot("好", {})))).toEqual(["rejected"]);
    expect(statuses(press("reject", card()!.id))).toEqual(["applied"]);
    expect(statuses(press("confirm", card()!.id, [{ opId: ops[0]!.opId }]))).toEqual(["already"]);
    expect(titles()).toEqual([]);
  });

  it("moves the to-do an earlier card of the same message made, when the later one gives another time", () => {
    const { op, send, card, press } = setup();
    const at = (planTime: string) => {
      const make = op("create", `at-${planTime}`, { title: "吃药", planDate: "2026-12-22", planTime });
      send([make], bot(`吃药 ${planTime}`, { ...read, sourceKeys: { [make.opId]: "key" } }));
      return [card()!.id, make.opId] as const;
    };
    const [eight, nine] = [at("08:00"), at("09:00")];
    press("confirm", eight[0], [{ opId: eight[1] }]);
    expect(press("confirm", nine[0], [{ opId: nine[1] }])).toMatchObject([{ status: "applied" }, { status: "applied", todoId: "at-08:00" }]);
    expect(prepared("SELECT plan_time FROM todos").all()).toEqual([{ plan_time: "09:00" }]);
  });

  it("skips and names what changed since", () => {
    const { op, send, add, you, card, titles, press } = setup();
    for (const [id, title] of [["a", "周报"], ["b", "发票"]] as const) add(id, { title });
    const ops = [op("done", "a"), op("done", "b")];
    send(ops, bot("都好了", read));
    you(op("set", "b", { note: "改过" }));
    const results = press("confirm", card()!.id, ops.map(({ opId }) => ({ opId })));
    expect(results.slice(1)).toMatchObject([{ status: "applied", todoId: "a" }, { status: "ignored", todoId: "b", text: expect.stringContaining("发票") }]);
    expect(titles()).toEqual([{ title: "周报", state: "done" }, { title: "发票", state: "open" }]);
  });

  it("raises one banner at its time and changes nothing", async () => {
    const { op, send, todos, titles } = setup();
    send(three(op), bot("记三件", read));
    const alerts = createTodoAlerts({ todos, now: () => now, zone: () => zone });
    const changed = vi.fn();
    const schedule = createTodoSchedule({ todos, now: () => now, zone: () => zone, onChange: changed, log: () => {} });
    vi.useFakeTimers();
    schedule.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(alerts.current().notices).toEqual([]);
    expect(schedule.nextDueAt()).toBe(Date.UTC(2026, 11, 21, 23));
    changed.mockClear();
    now = Date.UTC(2026, 11, 21, 23, 0, 1);
    schedule.poke();
    await vi.advanceTimersByTimeAsync(1);
    schedule.poke();
    await vi.advanceTimersByTimeAsync(1);
    schedule.stop();
    vi.useRealTimers();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(alerts.current().notices).toEqual([{ kind: "confirm", key: expect.stringContaining("op-"), text: expect.stringContaining("等你确认"), messageId: expect.any(String) }]);
    expect(titles()).toEqual([]);
  });

  it("is gone after seven days, after its conversation, and cannot be pressed", async () => {
    const { op, send, card, todos, titles, press } = setup();
    const kept = () => (prepared("SELECT count(*) AS n FROM todo_meta WHERE key LIKE 'confirm:%'").get() as { n: number }).n;
    const ops = three(op);
    send(ops, bot("记三件", read));
    const id = card()!.id;
    now += 7 * 24 * 3_600_000 + 1;
    expect(press("confirm", id, [{ opId: ops[0]!.opId }])).toMatchObject([{ status: "rejected", text: expect.stringContaining("过期") }]);
    vi.useFakeTimers();
    const schedule = createTodoSchedule({ todos, now: () => now, zone: () => zone, onChange: () => {}, log: () => {} });
    schedule.start();
    await vi.advanceTimersByTimeAsync(1);
    schedule.stop();
    vi.useRealTimers();
    expect(kept()).toBe(0);
    send(three(op).map((each) => ({ ...each, at: now })), bot("再记", read));
    expect(kept()).toBe(1);
    deleteThread(THREAD);
    expect(kept()).toBe(0);
    expect(titles()).toEqual([]);
  });
});

describe("what a card holds beside its rows", () => {
  const list = (id: string): TodoOp => ({ opId: `list-op-${id}`, at: now, kind: "list_create", target: { id }, fields: { name: "家里" } });

  it("compares said and quoted without spaces or marks, and matches nothing by nothing", () => {
    const { op } = setup();
    const verdict = (said: string, quoted: string) => durableTransaction((db) => decide(db, [op("create", "a", { title: "交表" })], bot(said, { quoted })));
    expect(verdict("周四 交表。", "周四交表")).toEqual({ kind: "run" });
    expect(verdict("周四交表", "，。 ！")).toMatchObject({ kind: "confirm", reason: "said" });
    expect(verdict("周四交表", "")).toMatchObject({ kind: "confirm", reason: "said" });
  });

  it("gives a list no row of its own, and makes it with the row that uses it", () => {
    const { op, send, card, press } = setup();
    const ops = [list("l1"), op("create", "a", { title: "买菜", listId: "l1" }), op("create", "b", { title: "交表" })];
    send(ops, bot("记两件", read));
    const shown = card()!;
    expect(shown.todo.items.map((item) => item.title)).toEqual(["买菜", "交表"]);
    expect(press("confirm", shown.id, [{ opId: ops[2]!.opId }]).map((result) => result.status)).toEqual(["applied", "applied"]);
    expect(prepared("SELECT count(*) AS n FROM todo_lists").get()).toEqual({ n: 0 });
    const again = [list("l2"), op("create", "c", { title: "买米", listId: "l2" })];
    send(again, bot("再记", read));
    press("confirm", card()!.id, [{ opId: again[1]!.opId }]);
    expect(prepared("SELECT list_id FROM todos WHERE title = '买米'").get()).toEqual({ list_id: "l2" });
  });

  it("skips the steps of a row that was not kept, and says so", () => {
    const { op, send, card, titles, press } = setup();
    const ops = [op("create", "a", { title: "出差" }), op("create", "b", { title: "订票", parentId: "a" }), op("create", "c", { title: "买菜" })];
    send(ops, bot("记三件", read));
    const results = press("confirm", card()!.id, [{ opId: ops[1]!.opId }, { opId: ops[2]!.opId }]);
    expect(results).toMatchObject([{ status: "applied" }, { status: "ignored", text: expect.stringContaining("订票") }, { status: "applied" }]);
    expect(titles()).toEqual([{ title: "买菜", state: "open" }]);
  });

  it("confirms two cards of the same thing one after the other without a second row", () => {
    const { op, send, card, titles, press } = setup();
    const first = op("create", "a", { title: "交报告" });
    send([first], bot("记一下", { ...read, sourceKeys: { [first.opId]: "key" } }));
    const one = card()!.id;
    const second = op("create", "b", { title: "交 报告" });
    send([second], bot("再记", { ...read, sourceKeys: { [second.opId]: "key" } }));
    const two = card()!.id;
    const third = op("create", "c", { title: "交报告。" });
    send([third], bot("又记", read));
    const three = card()!.id;
    press("confirm", one, [{ opId: first.opId }]);
    expect(press("confirm", two, [{ opId: second.opId }])).toMatchObject([{ status: "applied" }, { status: "already", todoId: "a" }]);
    expect(press("confirm", three, [{ opId: third.opId }])).toMatchObject([{ status: "applied" }, { status: "already", todoId: "a" }]);
    expect(titles()).toHaveLength(1);
  });

  it("writes on the card how it was settled, once, and a later press leaves that alone", async () => {
    const { store, op, send, add, you, card, titles, press } = setup();
    const outcome = () => card()!.todo.outcome;
    add("b", { title: "发票" });
    add("gone", { title: "旧事" });
    const ops = [op("create", "a", { title: "交表" }), op("set", "b", { planDate: "2026-12-24" }), op("done", "gone"), op("create", "c", { title: "买菜" })];
    send(ops, bot("记", read));
    expect(card()!.todo.items.map((item) => Boolean(item.when))).toEqual([true, true, false, true]);
    expect(outcome()).toBeUndefined();
    you(op("set", "b", { note: "改过" }));
    you(op("delete", "gone"));
    const results = press("confirm", card()!.id, ops.map(({ opId }) => ({ opId })), "press");
    expect(results.slice(2, 4)).toMatchObject([{ status: "ignored", code: "changed", todoId: "b" }, { status: "ignored", code: "gone", todoId: "gone" }]);
    const settled = { kind: "applied", count: 2, batchId: expect.any(String), kept: [{ title: "发票", code: "changed" }, { title: "旧事", code: "gone" }] };
    expect(outcome()).toEqual(settled);
    press("confirm", card()!.id, [], "another");
    press("reject", card()!.id);
    expect(outcome()).toEqual(settled);
    you({ opId: "undo", at: now, kind: "undo", fields: { batchId: outcome()!.batchId } });
    expect(titles().map((row) => row.title)).toEqual(["发票"]);
    expect(outcome()).toEqual(settled);

    send([op("create", "r", { title: "看书" })], bot("记书", read));
    press("reject", card()!.id);
    expect(outcome()).toEqual({ kind: "rejected", count: 0 });
    expect(store.messagesFor(THREAD).filter((message) => message.kind === "todo")).toHaveLength(2);
  });

  it("writes expired on a card after seven days, and on one whose commands a restore did not bring back", async () => {
    const { op, send, card, todos, titles, press } = setup();
    send([op("create", "c", { title: "看书" })], bot("记书", read));
    now += 7 * 24 * 3_600_000 + 1;
    const changed = vi.fn();
    vi.useFakeTimers();
    const schedule = createTodoSchedule({ todos, now: () => now, zone: () => zone, onChange: changed, log: () => {} });
    schedule.start();
    await vi.advanceTimersByTimeAsync(1);
    schedule.stop();
    vi.useRealTimers();
    expect(card()!.todo.outcome).toEqual({ kind: "expired", count: 0 });
    expect(changed).toHaveBeenCalled();

    const make = op("create", "d", { title: "跑步" });
    send([make], bot("记跑步", read));
    prepared("DELETE FROM todo_meta WHERE key LIKE 'confirm:%'").run();
    const id = card()!.id;
    expect(press("confirm", id, [{ opId: make.opId }], "late")).toMatchObject([{ status: "rejected", code: "gone" }]);
    expect(card()!.todo.outcome).toEqual({ kind: "expired", count: 0 });
    expect(press("confirm", id, [{ opId: make.opId }])).toMatchObject([{ status: "rejected", code: "gone" }]);
    expect(titles()).toEqual([]);
  });
});

describe("what a card says about each row", () => {
  it("gives the dates a confirm would write, on a row that adds or moves one only", () => {
    const { op, add, send, card } = setup();
    add("med", { title: "吃药", planDate: "2026-12-21", planTime: "20:00" });
    send([op("create", "a", { title: "交表", dueDate: "2026-12-26" }), op("create", "b", { title: "买菜" }), op("set", "med", { planDate: "2026-12-23" })], bot("记", read));
    expect(card()!.todo.items.map((item) => item.when)).toEqual([{ dueDate: "2026-12-26" }, {}, { planDate: "2026-12-23", planTime: "20:00" }]);
    send([op("set", "med", { note: "饭后" })], bot("备注", read));
    expect(card()!.todo.items[0]).not.toHaveProperty("when");
  });

  it("takes a time on a press only for a row that has one to give", () => {
    const { op, add, send, card, press } = setup();
    add("med", { title: "吃药" });
    send([op("set", "med", { note: "饭后" })], bot("备注", read));
    const [row] = card()!.todo.items;
    expect(statuses(press("confirm", card()!.id, [{ opId: row!.opId, fields: { planDate: "2026-12-23" } }]))).toEqual(["rejected"]);
  });

  it("raises its banner by the first row's command, counting to-dos, pointing at its message", () => {
    const { store, todos, op, send, card } = setup();
    send([op("list_create", "l", { name: "家" }), op("create", "a", { title: "交表", planDate: "2026-12-21", planTime: "11:00", listId: "l" })], bot("记", read));
    now = START + 2 * 3_600_000;
    const alerts = createTodoAlerts({ todos, now: () => now, zone: () => zone });
    createTodoSchedule({ todos, now: () => now, zone: () => zone, onChange: () => {}, log: () => {} });
    prepared("UPDATE todo_meta SET value = json_set(value, '$.noticed', json('true')) WHERE key LIKE 'confirm:%'").run();
    expect(store.messagesFor(THREAD)).toHaveLength(1);
    expect(alerts.current().notices).toEqual([{ kind: "confirm", key: expect.stringContaining("confirm:"), text: "还有 1 条待办等你确认", messageId: card()!.id }]);
  });
});
