import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodoAlerts } from "./alerts.ts";
import { createTodos } from "./apply.ts";
import { occurrenceId } from "./recurrence.ts";
import { createTodoSchedule } from "./schedule.ts";

const ZONE = "America/Los_Angeles";
const at = (day: number, hour: number) => Date.UTC(2026, 11, day, hour + 8);
type Row = { id: string; state: string; occurrence_date: string; plan_date: string; series_id: string; title: string };
const rows = () => prepared("SELECT * FROM todos ORDER BY occurrence_date").all() as unknown as Row[];
const days = () => rows().map((row) => `${row.occurrence_date} ${row.state}`);
const series = () => prepared("SELECT * FROM todo_series").get() as { id: string; left_count: number | null; ended_at: number | null };
const WEEKLY = { unit: "week", every: 1, basis: "schedule", weekdays: [1] };
const DAILY = { unit: "day", every: 1, basis: "schedule" };

let ops = 0;
function setup() {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: () => `new-${ops++}`, changed: () => {} });
  const { current: alerts } = createTodoAlerts({ todos, now: Date.now, zone: () => ZONE });
  const schedule = createTodoSchedule({ todos, now: Date.now, zone: () => ZONE, log: (line) => { throw new Error(line); }, onChange: () => {} });
  const send = (kind: string, id?: string, fields?: object, ringId?: string, batchId = `batch-${ops}`) => {
    const [result] = todos.apply({ batchId, sentAt: Date.now(), ops: [{ opId: `op-${ops++}`, at: Date.now(), kind, target: id ? { id, ringId } : undefined, fields }] }, { actor: "you" });
    schedule.poke();
    return result!;
  };
  const create = (planTime: string | null, rule: object, fields?: object) => send("create", "first", { title: "吃药", planDate: "2026-12-21", planTime, rule, ...fields });
  const undo = (batchId: string) => send("undo", undefined, { batchId });
  return { alerts, todos, schedule, send, create, undo };
}
const until = (instant: number) => vi.advanceTimersByTimeAsync(instant - Date.now());

const zoneBefore = process.env.TZ;
beforeEach(() => {
  process.env.TZ = ZONE;
  vi.useFakeTimers({ now: at(21, 10) });
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

describe("todo series", () => {
  it("makes one next occurrence, takes it back on undo, and brings the same one again", () => {
    const { todos, send, create, undo } = setup();
    expect(create(null, WEEKLY).status).toBe("applied");
    expect(send("done", "first", undefined, undefined, "finish").status).toBe("applied");
    expect(send("done", "first").status).toBe("already");
    expect(days()).toEqual(["2026-12-21 done", "2026-12-28 open"]);
    const next = occurrenceId(series().id, "2026-12-28");
    expect(rows()[1]!.id).toBe(next);

    expect(undo("finish").status).toBe("applied");
    expect(days()).toEqual(["2026-12-21 open"]);
    expect(todos.sync().deleted).toContain(next);
    send("done", "first");
    expect(days()).toEqual(["2026-12-21 done", "2026-12-28 open"]);
    expect(rows()[1]!.id).toBe(next);
    expect(todos.sync().deleted).not.toContain(next);
    // Reopening by hand takes the untouched next one back too; once that one is closed it cannot.
    send("reopen", "first");
    expect(days()).toEqual(["2026-12-21 open"]);
    send("done", "first");
    send("done", next);
    expect(send("reopen", "first").status).toBe("ignored");
    expect(send("unmark", "first").status).toBe("applied");
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-28 done", "2027-01-04 open"]);
  });

  it("offers to skip rather than tomorrow while a daily one rings", async () => {
    const { alerts, schedule, send, create } = setup();
    create("20:00", DAILY);
    schedule.start();
    await until(at(21, 20));
    const [alert] = alerts().alerts;
    expect(alert!.buttons.map((button) => button.action)).toEqual(["done", "snooze10", "snooze60", "skip", "close"]);
    expect(alert!.buttons[3]!.label).toBe("Skip this one");
    expect(send("tomorrow", "first", undefined, alert!.id).status).toBe("rejected");
    expect(send("skip", "first", undefined, alert!.id).status).toBe("applied");
    expect(alerts().alerts).toEqual([]);
    expect(days()).toEqual(["2026-12-21 cancelled", "2026-12-22 open"]);
    await until(at(22, 20));
    expect(alerts().alerts.map((each) => each.occurrenceDate)).toEqual(["2026-12-22"]);
    // A snooze on the new occurrence works and can be taken back.
    send("snooze", rows()[1]!.id, { minutes: 10 }, alerts().alerts[0]!.id, "later");
    expect(alerts().alerts).toEqual([]);
    send("undo", undefined, { batchId: "later" });
    expect(alerts().alerts).toHaveLength(1);
    schedule.stop();
  });

  it("records each day the computer was off, shows only the latest, and completes just the one pressed", async () => {
    const { alerts, schedule, send, create } = setup();
    create("20:00", DAILY);
    vi.setSystemTime(at(25, 9));
    schedule.start();
    await until(at(25, 9) + 1000);
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-22 missed", "2026-12-23 missed", "2026-12-24 missed", "2026-12-25 open"]);
    expect(alerts().alerts).toMatchObject([{ occurrenceDate: "2026-12-24", missed: true, buttons: [{ action: "backfill" }, { action: "close" }] }]);
    expect(send("done", occurrenceId(series().id, "2026-12-22")).status).toBe("applied");
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-22 done", "2026-12-23 missed", "2026-12-24 missed", "2026-12-25 open"]);
    await until(at(25, 20));
    expect(alerts().alerts).toMatchObject([{ occurrenceDate: "2026-12-25", missed: false }]);
    schedule.stop();
  });

  it("hands over at midnight while running, keeping the unanswered one on screen as missed", async () => {
    const { alerts, schedule, create } = setup();
    create("20:00", DAILY, { insist: true });
    schedule.start();
    await until(at(22, 0) + 1000);
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-22 open"]);
    expect(alerts().alerts).toMatchObject([{ occurrenceDate: "2026-12-21", missed: true }]);
    await until(at(22, 20));
    expect(alerts().alerts).toMatchObject([{ occurrenceDate: "2026-12-22", missed: false }]);
    schedule.stop();
  });

  it("keeps a stop a stop once it was undone and done again", () => {
    const { send, create, undo } = setup();
    create(null, WEEKLY);
    send("stop", "first", undefined, undefined, "stop");
    const batch = () => (prepared("SELECT batch_id FROM todo_events ORDER BY seq DESC LIMIT 1").get() as { batch_id: string }).batch_id;
    expect(undo("stop").status).toBe("applied");
    expect(series().ended_at).toBeNull();
    expect(undo(batch()).status).toBe("applied");
    expect(series().ended_at).not.toBeNull();
    send("reopen", "first");
    expect(series().ended_at).not.toBeNull();
  });

  it("puts the steps of the one a new rule replaces away, and keeps the end date within ten years", () => {
    const { send, create } = setup();
    create(null, WEEKLY);
    send("create", "step", { title: "倒水", parentId: "first" });
    expect(send("set", "first", { rule: { ...WEEKLY, weekdays: [3] }, scope: "all" }).status).toBe("applied");
    const steps = prepared("SELECT state, parent_id FROM todos WHERE parent_id IS NOT NULL ORDER BY parent_id = 'first' DESC").all();
    expect(steps).toEqual([{ state: "cancelled", parent_id: "first" }, { state: "open", parent_id: rows().find((row) => row.occurrence_date === "2026-12-23")!.id }]);
    expect(send("set", rows().find((row) => row.occurrence_date === "2026-12-23")!.id, { endsOn: "2040-01-01", scope: "all" }).status).toBe("rejected");
  });

  it("keeps the day the person moved it to when the rule then follows that day", () => {
    const { send, create } = setup();
    create(null, { ...WEEKLY, every: 2 });
    expect(send("set", "first", { planDate: "2026-12-30" }).status).toBe("applied");
    expect(send("set", "first", { rule: { ...WEEKLY, every: 2, weekdays: [3] }, scope: "all" }).status).toBe("applied");
    expect(rows().filter((row) => row.state === "open").map((row) => row.plan_date)).toEqual(["2026-12-30"]);
  });

  it("changes the rule, jumps ahead, counts down only on done, and stops at the end date", () => {
    const { send, create, undo } = setup();
    create(null, WEEKLY);
    send("set", "first", { rule: { ...WEEKLY, weekdays: [3] } }, undefined, "rule");
    expect(days()).toEqual(["2026-12-21 cancelled", "2026-12-23 open"]);
    undo("rule");
    expect(days()).toEqual(["2026-12-21 open"]);
    send("skip_to", "first", { date: "2027-01-05" }, undefined, "jump");
    expect(days()).toEqual(["2026-12-21 cancelled", "2027-01-11 open"]);
    undo("jump");
    expect(days()).toEqual(["2026-12-21 open"]);

    send("set", "first", { leftCount: 10 });
    send("skip", "first");
    expect(series().left_count).toBe(10);
    send("done", rows()[1]!.id, undefined, undefined, "counted");
    expect(series().left_count).toBe(9);
    undo("counted");
    expect(series().left_count).toBe(10);
    send("set", rows()[1]!.id, { title: "理疗" });
    send("done", rows()[1]!.id);
    expect(rows()[2]!.title).toBe("理疗");
    send("stop", rows()[2]!.id);
    expect(series().ended_at).not.toBeNull();
    expect(rows()).toHaveLength(3);
  });

  it("jumps to the day asked for and generates nothing past the end date", () => {
    const { send, create, undo } = setup();
    create(null, { ...WEEKLY, weekdays: [1, 2, 3, 4, 5] }, { endsOn: "2027-01-05" });
    send("skip_to", "first", { date: "2027-01-05" }, undefined, "jump");
    expect(days()).toEqual(["2026-12-21 cancelled", "2027-01-05 open"]);
    undo("jump");
    expect(days()).toEqual(["2026-12-21 open"]);
    send("skip_to", "first", { date: "2027-01-05" });
    send("done", rows()[1]!.id);
    expect(days()).toEqual(["2026-12-21 cancelled", "2027-01-05 done"]);
    expect(series().ended_at).not.toBeNull();
  });

  const stepStates = () => prepared("SELECT p.occurrence_date AS day, s.state FROM todos s JOIN todos p ON p.id = s.parent_id ORDER BY day").all().map((row) => `${row.day} ${row.state}`);
  const ended = () => series().ended_at !== null;

  it("closes the unfinished steps of a missed one and gives the filled-in misses none", () => {
    const { todos, send, create } = setup();
    create(null, DAILY);
    send("create", "step", { title: "倒水", parentId: "first" });
    vi.setSystemTime(at(24, 9));
    todos.handOver(ZONE);
    expect(stepStates()).toEqual(["2026-12-21 cancelled", "2026-12-24 open"]);
  });

  it("leaves the count alone when an undo cannot reopen the occurrence", () => {
    const { send, create, undo } = setup();
    create(null, WEEKLY, { leftCount: 10 });
    send("done", "first", undefined, undefined, "finish");
    send("skip", rows()[1]!.id);
    undo("finish");
    expect(days()).toEqual(["2026-12-21 done", "2026-12-28 cancelled", "2027-01-04 open"]);
    expect(series().left_count).toBe(9);
  });

  it.each([
    ["the rule taken off", "set", { rule: null }, "done"],
    ["stop", "stop", undefined, undefined],
  ] as const)("never revives a series the person ended with %s", (_name, kind, fields, then) => {
    const { send, create } = setup();
    create(null, DAILY);
    send(kind, "first", fields);
    if (then) send(then, "first");
    expect(send("reopen", "first").status).toBe("applied");
    expect(ended()).toBe(true);
    send("delete", "first");
    send("restore", "first");
    expect(ended()).toBe(true);
    expect(days()).toEqual(["2026-12-21 open"]);
  });

  it("revives the series whose end the completion or the delete itself wrote", () => {
    const { send, create } = setup();
    create(null, DAILY, { leftCount: 1 });
    send("done", "first");
    expect(ended()).toBe(true);
    send("reopen", "first");
    expect(ended()).toBe(false);
    send("delete", "first");
    expect(ended()).toBe(true);
    send("restore", "first");
    expect(ended()).toBe(false);
  });

  it("jumps to the very day asked for when counting from the day done", () => {
    const { send, create } = setup();
    create(null, { unit: "day", every: 2, basis: "done" });
    send("skip_to", "first", { date: "2027-01-05" });
    expect(days()).toEqual(["2026-12-21 cancelled", "2027-01-05 open"]);
  });

  it("keeps the current one as the last when a new rule's next day is past the end date", () => {
    const { send, create } = setup();
    create(null, WEEKLY, { endsOn: "2026-12-22" });
    expect(send("set", "first", { rule: { ...WEEKLY, weekdays: [3] } }).status).toBe("applied");
    expect(days()).toEqual(["2026-12-21 open"]);
    expect(ended()).toBe(true);
  });

  it("keeps a reminder at a set moment to the occurrence it was set on", () => {
    const { send, create } = setup();
    create("20:00", DAILY, { reminders: [{ at: "2026-12-24T15:00" }] });
    send("done", "first");
    expect(prepared("SELECT wall FROM todo_rings WHERE state = 'waiting' ORDER BY due_at LIMIT 1").get()).toEqual({ wall: "2026-12-22T20:00" });
    expect(prepared("SELECT reminders FROM todos WHERE state = 'open'").get()).toEqual({ reminders: null });
  });

  it.each([
    ["daily", DAILY, 25, "2026-12-25", "restore"],
    ["weekly", WEEKLY, 30, "2027-01-04", "restore"],
    ["daily by undo", DAILY, 25, "2026-12-25", "undo"],
  ] as const)("brings a %s one out of the trash to the first day from today, with no misses", (_name, rule, day, next, how) => {
    const { send, create, undo } = setup();
    create(null, rule);
    send("delete", "first", undefined, undefined, "bin");
    vi.setSystemTime(at(day, 9));
    if (how === "undo") undo("bin");
    else send("restore", "first");
    expect(days()).toEqual(["2026-12-21 cancelled", `${next} open`]);
  });

  it("does not let an end date and a count stand together", () => {
    const { send, create } = setup();
    create(null, WEEKLY, { endsOn: "2026-12-29" });
    expect(send("set", "first", { leftCount: 3 }).status).toBe("rejected");
    expect(send("set", "first", { endsOn: null, leftCount: 3 }).status).toBe("applied");
    expect(send("set", "first", { endsOn: "2026-12-29" }).status).toBe("rejected");
  });

  it.each(["undo", "reopen"])("hands over at once when a completion is taken back days later by %s", (how) => {
    const { send, create, undo } = setup();
    create(null, WEEKLY);
    send("done", "first", undefined, undefined, "finish");
    vi.setSystemTime(at(29, 9));
    if (how === "undo") send("undo", undefined, { batchId: "finish" }, undefined, "take-back");
    else send("reopen", "first");
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-28 open"]);
    if (how !== "undo") return;
    undo("take-back");
    expect(days()).toEqual(["2026-12-21 done", "2026-12-28 open"]);
  });

  const open = () => prepared("SELECT title, note, plan_date, plan_time, due_date FROM todos WHERE state = 'open'").all();

  it("carries only the fields asked for to the template with scope all", () => {
    const { send, create } = setup();
    create("08:00", DAILY);
    send("set", "first", { planTime: "22:00", scope: "this" });
    send("set", "first", { title: "吃新药", scope: "all" });
    send("done", "first");
    expect(open()).toMatchObject([{ title: "吃新药", plan_time: "08:00" }]);
  });

  it("does not let an old occurrence's row overwrite the template", () => {
    const { send, create } = setup();
    create("08:00", DAILY);
    send("done", "first");
    send("set", rows()[1]!.id, { title: "B新", planTime: "09:00", scope: "all" });
    send("set", "first", { note: "饭后", scope: "all" });
    send("done", rows()[1]!.id);
    expect(open()).toMatchObject([{ title: "B新", note: "饭后", plan_time: "09:00" }]);
  });

  it.each(["set", "create"])("starts a rule given by %s on a past day from today, moving the row", (how) => {
    const { todos, send, create } = setup();
    if (how === "create") create(null, DAILY, { planDate: "2026-12-10" });
    else {
      send("create", "first", { title: "吃药", planDate: "2026-12-10" });
      send("set", "first", { rule: DAILY });
    }
    expect(days()).toEqual(["2026-12-21 open"]);
    expect(open()).toMatchObject([{ plan_date: "2026-12-21" }]);
    vi.setSystemTime(at(22, 0) + 1000);
    todos.handOver(ZONE);
    expect(days()).toEqual(["2026-12-21 missed", "2026-12-22 open"]);
  });

  it("moves the plan day with a past deadline, and undoing the create still deletes", () => {
    const { create, undo } = setup();
    create(null, DAILY, { planDate: "2026-12-08", dueDate: "2026-12-10" });
    expect(open()).toMatchObject([{ plan_date: "2026-12-19", due_date: "2026-12-21" }]);
    const batch = (prepared("SELECT batch_id FROM todo_events ORDER BY seq LIMIT 1").get() as { batch_id: string }).batch_id;
    undo(batch);
    expect(prepared("SELECT deleted_at IS NOT NULL AS gone FROM todos").get()).toEqual({ gone: 1 });
  });

  it.each([
    ["another clock", { planTime: "20:00" }, DAILY, { plan_date: "2026-12-21", plan_time: "20:00" }, { plan_date: "2026-12-22", plan_time: "20:00" }],
    ["another day and clock", { planDate: "2026-12-30", planTime: "20:00" }, DAILY, { plan_date: "2026-12-30", plan_time: "20:00" }, { plan_date: "2026-12-31", plan_time: "20:00" }],
    ["a deadline in place of the day", { planDate: null, dueDate: "2026-12-30" }, DAILY, { plan_date: null, due_date: "2026-12-30" }, { plan_date: null, due_date: "2026-12-31" }],
    ["a day the new rule leaves out", { planDate: "2026-12-26" }, { ...WEEKLY, weekdays: [1, 2, 3, 4, 5] }, { plan_date: "2026-12-26" }, { plan_date: "2026-12-28" }],
  ] as const)("repeats what the todo is now when it was stopped, given %s, and made to repeat again", (_name, fields, rule, now, next) => {
    const { send, create } = setup();
    create("12:00", DAILY);
    send("set", "first", { rule: null, scope: "this" });
    expect(send("set", "first", { ...fields, scope: "this" }).status).toBe("applied");
    expect(send("set", "first", { rule, scope: "all" }).status).toBe("applied");
    const open = () => rows().filter((row) => row.state === "open");
    expect(open()).toMatchObject([{ id: "first", ...now }]);
    send("done", "first");
    expect(open()).toMatchObject([next]);
    expect(rows()).toHaveLength(2);
  });

  it("starts over when an ended series is given its rule again", () => {
    const { todos, send, create } = setup();
    create(null, DAILY);
    send("set", "first", { rule: null });
    send("set", "first", { planDate: "2026-12-30" });
    send("set", "first", { rule: DAILY });
    vi.setSystemTime(at(22, 0) + 1000);
    todos.handOver(ZONE);
    expect(open()).toMatchObject([{ plan_date: "2026-12-30" }]);
    expect(rows().filter((row) => row.state === "missed")).toEqual([]);
  });

  it("takes a new rule's day from the row, not from today", () => {
    const { send, create } = setup();
    create(null, { unit: "month", every: 1, basis: "schedule", day: 28 }, { planDate: "2026-12-28" });
    send("set", "first", { rule: { unit: "year", every: 1, basis: "schedule" } });
    expect(open()).toMatchObject([{ plan_date: "2026-12-28" }]);
    expect(JSON.parse((prepared("SELECT rule FROM todo_series").get() as { rule: string }).rule)).toMatchObject({ unit: "year", day: 28 });
  });
});
