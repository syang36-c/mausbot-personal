import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodoAlerts } from "./alerts.ts";
import { createTodos } from "./apply.ts";
import { createTodoSchedule } from "./schedule.ts";

const ZONE = "America/Los_Angeles";
const at = (day: number, hour: number, minute = 0, second = 0) => Date.UTC(2026, 11, day, hour + 8, minute, second);
const NOW = at(21, 10);
const MINUTE = 60_000;
type Ring = { id: string; kind: string; wall: string; state: string; answer: string | null; attempt: number; due_at: number; closed_attempt: number | null };
const rings = (todoId: string) => prepared("SELECT * FROM todo_rings WHERE todo_id = ? ORDER BY due_at").all(todoId) as unknown as Ring[];
const ringing = (todoId: string) => rings(todoId).filter((ring) => ring.state === "ringing");
const todoState = (id: string) => (prepared("SELECT state FROM todos WHERE id = ?").get(id) as { state: string }).state;

let ops = 0;
function setup() {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: () => `new-${ops++}`, changed: () => {} });
  const sounds: string[] = [], sounded = new Set<string>();
  const { current: alerts } = createTodoAlerts({ todos, now: Date.now, zone: () => process.env.TZ! });
  const schedule = createTodoSchedule({ todos, now: Date.now, zone: () => process.env.TZ!, log: (line) => { throw new Error(line); },
    // A screen sounds once per ring and attempt, however often it is sent.
    onChange: () => {
      const fresh = alerts().alerts.map((alert) => `${alert.id} ${alert.attempt}`).filter((key) => !sounded.has(key));
      for (const key of fresh) sounded.add(key);
      if (fresh.length) sounds.push(new Date(Date.now()).toISOString().slice(0, 16));
    } });
  const send = (kind: string, target?: { id?: string; ringId?: string; attempt?: number }, fields?: object, opId = `op-${ops++}`) => {
    const [result] = todos.apply({ sentAt: Date.now(), ops: [{ opId, at: Date.now(), kind, target, fields }] }, { actor: "you" });
    schedule.poke();
    return result!;
  };
  const create = (id: string, planTime: string, fields?: object, planDate = "2026-12-21") => send("create", { id }, { title: id, planDate, planTime, ...fields });
  /** Answers the ring of `id` that is on screen. */
  const answer = (kind: string, id: string, fields?: object, attempt?: number, opId?: string) => {
    const ring = ringing(id)[0]!;
    return send(kind, { id, ringId: ring.id, attempt: attempt ?? ring.attempt }, fields, opId);
  };
  return { alerts, todos, schedule, sounds, send, create, answer };
}
const until = (instant: number) => vi.advanceTimersByTimeAsync(instant - Date.now());
const utc = (instant: number) => new Date(instant).toISOString().slice(0, 16);

const zoneBefore = process.env.TZ;
beforeEach(() => {
  process.env.TZ = ZONE;
  vi.useFakeTimers({ now: NOW });
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

describe("todo ring answers", () => {
  it("sounds an insist todo five times a day until answered, and keeps a later close over an earlier one", async () => {
    const { schedule, sounds, create, answer, send } = setup();
    create("i", "20:00", { insist: true });
    schedule.start();
    const evening = [at(21, 20), at(21, 20, 10), at(21, 20, 30), at(21, 21), at(21, 22)];
    await until(at(21, 20, 11));
    const first = ringing("i")[0]!;
    expect(answer("close", "i").status).toBe("applied");
    expect(send("close", { id: "i", ringId: first.id, attempt: 1 }).status).toBe("already");
    expect(ringing("i")).toMatchObject([{ attempt: 2, closed_attempt: 2 }]);
    await until(at(22, 12));
    expect(sounds).toEqual(evening.map(utc));
    expect(ringing("i")).toMatchObject([{ attempt: 5 }]);
    sounds.length = 0;
    await until(at(22, 23));
    expect(sounds).toEqual(evening.map((instant) => utc(instant + 24 * 60 * MINUTE)));
    expect(ringing("i")).toMatchObject([{ wall: "2026-12-22T20:00" }]);
    expect(rings("i")[0]).toMatchObject({ state: "void", answer: "replaced" });
    schedule.stop();
  });

  it("shows a to-do with several reminders once, by its newest ring, also after two days asleep", async () => {
    const { schedule, create, answer } = setup();
    create("i", "20:00", { insist: true, reminders: [{ base: "plan", minutes: 0 }, { base: "plan", days: 0, time: "17:00" }, { base: "plan", days: 0, time: "21:00" }] });
    schedule.start();
    await until(at(21, 20, 1));
    expect(ringing("i")).toMatchObject([{ wall: "2026-12-21T20:00" }]);
    await until(at(21, 23));
    expect(ringing("i")).toMatchObject([{ wall: "2026-12-21T21:00", attempt: 1 }]);
    answer("snooze", "i", { minutes: 10 }, undefined, "snooze-i");
    await until(at(21, 23, 10));
    expect(ringing("i")).toMatchObject([{ id: "snooze-i" }]);
    vi.setSystemTime(at(23, 20, 5));
    await vi.advanceTimersByTimeAsync(MINUTE + 1);
    expect(ringing("i")).toMatchObject([{ wall: "2026-12-23T20:00" }]);
    schedule.stop();
  });

  it("snoozes to the second past a zone change, and collects a shown once todo only after its day", async () => {
    const { schedule, create, answer } = setup();
    create("a", "10:00", {}, "2026-12-22");
    create("o", "23:55", { once: true });
    create("unseen", "23:00", { once: true });
    schedule.start();
    await until(at(21, 23, 55));
    answer("shown", "o", { on: "desktop" });
    answer("snooze", "o", { minutes: 10 }, undefined, "snooze-o");
    expect(rings("o").at(-1)).toMatchObject({ id: "snooze-o", kind: "snooze", due_at: at(22, 0, 5), state: "waiting" });
    await until(at(22, 0, 1));
    expect(todoState("o")).toBe("open");
    expect(todoState("unseen")).toBe("open");
    await until(at(22, 0, 5));
    expect(ringing("o")).toMatchObject([{ id: "snooze-o" }]);
    answer("shown", "o", { on: "desktop" });

    await until(at(22, 10, 0, 45));
    answer("snooze", "a", { minutes: 10 }, undefined, "snooze-a");
    process.env.TZ = "Asia/Shanghai";
    schedule.poke();
    await until(at(22, 10, 10, 44));
    expect(ringing("a")).toEqual([]);
    await until(at(22, 10, 10, 45));
    expect(ringing("a")).toMatchObject([{ id: "snooze-a", due_at: at(22, 10, 10, 45) }]);
    process.env.TZ = ZONE;
    await until(at(23, 0, 1));
    expect(todoState("o")).toBe("dismissed");
    expect(ringing("o")).toEqual([]);
    expect(todoState("unseen")).toBe("open");
    expect(ringing("unseen")).toHaveLength(1);
    schedule.stop();
  });

  it("moves to tomorrow from the ring, and closes a plain one", async () => {
    const { schedule, create, answer } = setup();
    create("late", "23:50");
    create("plain", "15:00");
    schedule.start();
    await until(at(21, 15));
    expect(answer("close", "plain").status).toBe("applied");
    expect(rings("plain")).toMatchObject([{ state: "answered", answer: "close" }]);
    await until(at(22, 0, 30));
    answer("tomorrow", "late");
    expect(prepared("SELECT plan_date, plan_time FROM todos WHERE id = 'late'").get()).toEqual({ plan_date: "2026-12-22", plan_time: "23:50" });
    expect(rings("late")).toMatchObject([{ state: "answered", answer: "tomorrow" }, { state: "waiting", wall: "2026-12-22T23:50" }]);
    schedule.stop();
  });

  it("puts a snoozed ring back on screen when the snooze is undone, unless it has rung since", async () => {
    const { alerts, todos, schedule, create, answer } = setup();
    create("a", "15:00");
    schedule.start();
    await until(at(21, 15));
    const first = ringing("a")[0]!.id;
    const undo = (batchId: string) => {
      const [result] = todos.apply({ sentAt: Date.now(), ops: [{ opId: `undo-${ops++}`, at: Date.now(), kind: "undo", fields: { batchId } }] }, { actor: "you" });
      schedule.poke();
      return result!.status;
    };
    const batchOf = (opId: string) => (prepared("SELECT batch_id FROM todo_events WHERE op_id = ?").get(opId) as { batch_id: string }).batch_id;
    answer("snooze", "a", { minutes: 10 }, undefined, "s1");
    expect(alerts().alerts).toEqual([]);
    expect(undo(batchOf("s1"))).toBe("applied");
    expect(alerts().alerts).toMatchObject([{ id: first, attempt: 1 }]);
    await until(at(21, 15, 30));
    expect(rings("a").map((ring) => ring.state).sort()).toEqual(["ringing", "void"]);
    answer("snooze", "a", { minutes: 10 }, undefined, "s2");
    await until(at(21, 15, 41));
    expect(undo(batchOf("s2"))).toBe("already");
    expect(ringing("a").map((ring) => ring.id)).toEqual(["s2"]);
    schedule.stop();
  });

  it("counts what was missed by more than a day until that was seen, and not again", async () => {
    const { alerts, schedule, create, send } = setup();
    create("fri", "20:00");
    create("sat", "09:00", {}, "2026-12-22");
    vi.setSystemTime(at(24, 9));
    schedule.start();
    expect(alerts()).toMatchObject({ alerts: [], older: 2 });
    expect(send("older_seen").status).toBe("applied");
    expect(alerts()).toMatchObject({ alerts: [], older: 0 });
    expect(send("older_seen").status).toBe("already");
    expect(todoState("fri")).toBe("open");
    schedule.stop();
  });

  it("tells the page and the popup why nothing rings, and until when", async () => {
    const { alerts, todos, schedule, create, send } = setup();
    create("a", "15:00");
    create("daily", "20:00", { rule: { unit: "day", every: 1, basis: "schedule" } });
    create("plain", "15:00", { planTime: null });
    schedule.start();
    expect(todos.sync()).toMatchObject({ settings: {}, series: [{ rule: { unit: "day", every: 1 }, endedAt: null }] });
    expect(todos.sync().ringsHalted).toBeUndefined();
    send("meta_set", undefined, { ringsPausedUntil: "2026-12-23T00:00", hideContentUntil: "2026-12-22T00:00" });
    expect(todos.sync()).toMatchObject({ ringsHalted: { reason: "paused", until: "2026-12-23T00:00" }, settings: { ringsPausedUntil: "2026-12-23T00:00", hideContentUntil: "2026-12-22T00:00" } });
    send("meta_set", undefined, { ringsPausedUntil: null });
    prepared("INSERT INTO todo_meta(key, value) VALUES ('alerts_halted', 'true'), ('backup_at', '1797638400000')").run();
    expect(todos.sync().ringsHalted).toEqual({ reason: "restored" });
    expect(alerts()).toMatchObject({ alerts: [], halted: { count: 2, backupAt: 1_797_638_400_000 } });
    send("alerts_enable");
    expect(alerts().halted).toBeUndefined();
    schedule.stop();
  });

  it("always rings tomorrow when tomorrow was pressed, in a named zone and with reminders of its own", async () => {
    const { schedule, send, answer } = setup();
    send("create", { id: "shanghai" }, { title: "s", planDate: "2026-12-23", planTime: "09:00", planZone: "Asia/Shanghai" });
    send("create", { id: "fixed" }, { title: "f", reminders: [{ at: "2026-12-22T17:00" }] });
    send("create", { id: "due" }, { title: "d", dueDate: "2026-12-22", dueTime: "18:00", reminders: [{ base: "due", minutes: 60 }] });
    schedule.start();
    await until(at(22, 17, 1));
    for (const id of ["shanghai", "fixed", "due"]) answer("tomorrow", id);
    const waiting = (id: string) => rings(id).filter((ring) => ring.state === "waiting").map((ring) => ring.due_at);
    expect(waiting("shanghai")).toEqual([at(23, 17)]);
    expect(prepared("SELECT plan_date, plan_time, plan_zone FROM todos WHERE id = 'shanghai'").get()).toEqual({ plan_date: "2026-12-24", plan_time: "09:00", plan_zone: "Asia/Shanghai" });
    expect(waiting("fixed")).toEqual([at(23, 9)]);
    expect(waiting("due")).toEqual([at(23, 9)]);
    schedule.stop();
  });

  it("does not ring an answered one again when the zone moves its time ahead", async () => {
    const { schedule, sounds, create, answer } = setup();
    create("a", "15:00");
    schedule.start();
    await until(at(21, 15));
    answer("close", "a");
    process.env.TZ = "Pacific/Honolulu";
    schedule.poke();
    await until(at(22, 12));
    expect(sounds).toEqual([utc(at(21, 15))]);
    expect(rings("a")).toMatchObject([{ state: "answered" }]);
    schedule.stop();
  });

  it("holds rings while stopped without ringing them later, and lets hidden content expire", async () => {
    const { alerts, schedule, sounds, create, send } = setup();
    create("week", "20:00", { insist: true });
    create("mid", "09:00", {}, "2026-12-23");
    create("after", "08:00", {}, "2026-12-28");
    schedule.start();
    expect(send("meta_set", undefined, { ringsPausedUntil: "2026-12-28T00:00" }).status).toBe("applied");
    await until(at(28, 7));
    expect(sounds).toEqual([]);
    expect(rings("mid")).toMatchObject([{ state: "void", answer: "paused" }]);
    await until(at(28, 20));
    expect(sounds).toEqual([at(28, 8), at(28, 20)].map(utc));
    expect(ringing("week")).toMatchObject([{ wall: "2026-12-28T20:00" }]);

    create("tonight", "21:00", {}, "2026-12-28");
    create("morning", "08:00", {}, "2026-12-29");
    send("meta_set", undefined, { ringsPausedUntil: "2026-12-29T00:00" });
    expect(rings("tonight")).toMatchObject([{ state: "void", answer: "paused" }]);
    expect(ringing("week")).toEqual([]);
    send("meta_set", undefined, { hideContentUntil: "2026-12-29T00:00" });
    expect(alerts().hideContent).toBe(true);
    closeMessageDb();
    expect(setup().alerts().hideContent).toBe(true);
    sounds.length = 0;
    await until(at(29, 8));
    expect(sounds).toEqual([utc(at(29, 8))]);
    expect(alerts().hideContent).toBe(false);
    closeMessageDb();
    expect(setup().alerts().hideContent).toBe(false);
    schedule.stop();
  });

  it("takes the missed occurrence off the screen too while ringing is stopped", async () => {
    const { alerts, schedule, create, send } = setup();
    create("daily", "20:00", { rule: { unit: "day", every: 1, basis: "schedule" } });
    schedule.start();
    await until(at(22, 9));
    expect(alerts().alerts).toMatchObject([{ missed: true }]);
    send("meta_set", undefined, { ringsPausedUntil: "2026-12-23T00:00" });
    expect(alerts().alerts).toEqual([]);
    schedule.stop();
  });
});
