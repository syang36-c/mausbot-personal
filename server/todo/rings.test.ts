import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos } from "./apply.ts";
import { defaultRingTime, planRings } from "./rings.ts";
import type { TodoRow } from "./rows.ts";

const ZONE = "America/Los_Angeles";
/** `hour:minute` Pacific standard time on a day of December 2026. */
const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour + 8, minute);
const NOW = at(21, 10);
const rings = (id: string) => prepared("SELECT wall, state, due_at, def FROM todo_rings WHERE todo_id = ? ORDER BY due_at, wall").all(id) as Array<{ wall: string; state: string; due_at: number; def: string }>;
const live = (id: string) => rings(id).filter((ring) => ring.state === "waiting").map((ring) => ring.wall);

function setup() {
  let ops = 0;
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: () => NOW, newId: () => `new-${ops++}`, changed: () => {} });
  return (kind: string, id: string, fields: object) =>
    todos.apply({ sentAt: NOW, ops: [{ opId: `op-${ops++}`, at: NOW, kind, target: { id }, fields }] }, { actor: "you" })[0]!;
}

const row = (fields: Partial<TodoRow>): TodoRow => ({
  no: 1, id: "t", title: "t", note: "", state: "open", parentId: null, listId: null, sort: 0, planDate: null, planTime: null, planZone: null, timeAssumed: false,
  dueDate: null, dueTime: null, dueZone: null, reminders: null, loud: "full", insist: false, once: false, askFrom: null, seriesId: null, occurrenceDate: null,
  source: { kind: "page" }, sourceKey: null, links: [], rev: 1, createdAt: NOW, updatedAt: NOW, closedAt: null, deletedAt: null, ...fields,
});
const plan = (fields: Partial<TodoRow>, zone = ZONE) => planRings({ todos: [row(fields)], series: [], now: NOW, zone, haltedUntil: null });

const zoneBefore = process.env.TZ;
beforeEach(() => { process.env.TZ = ZONE; closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => { closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

describe("todo rings", () => {
  it("writes one ring for a timed plan, an hour early for a timed due, none for a bare date, and moves them with the date", () => {
    const send = setup();
    send("create", "a", { title: "a", planDate: "2026-12-22", planTime: "09:00" });
    expect(rings("a")).toMatchObject([{ wall: "2026-12-22T09:00", state: "waiting", due_at: at(22, 9) }]);
    send("create", "b", { title: "b", dueDate: "2026-12-21", dueTime: "17:00" });
    expect(live("b")).toEqual(["2026-12-21T16:00"]);
    send("create", "c", { title: "c", planDate: "2026-12-22" });
    expect(rings("c")).toEqual([]);
    send("create", "d", { title: "d", planDate: "2026-12-22", planTime: "09:00", reminders: [{ base: "plan", minutes: 60 }, { base: "plan", minutes: 0 }] });
    send("set", "d", { planDate: "2026-12-23", planTime: "14:00" });
    expect(live("d")).toEqual(["2026-12-23T13:00", "2026-12-23T14:00"]);
    expect(rings("d").filter((ring) => ring.state === "void").map((ring) => ring.wall)).toEqual(["2026-12-22T08:00", "2026-12-22T09:00"]);
    send("set", "d", { planDate: "2026-12-22", planTime: "09:00" });
    expect(live("d")).toEqual(["2026-12-22T08:00", "2026-12-22T09:00"]);
    send("done", "a", {});
    expect(rings("a")).toMatchObject([{ state: "void" }]);
  });

  it("moves a skipped time forward, takes the first of a repeated one, and picks a time when none was said", () => {
    expect(plan({ planDate: "2027-03-14", planTime: "02:30" }).map((ring) => ring.dueAt)).toEqual([Date.UTC(2027, 2, 14, 10, 30)]);
    expect(plan({ planDate: "2027-11-07", planTime: "01:30" }).map((ring) => ring.dueAt)).toEqual([Date.UTC(2027, 10, 7, 8, 30)]);
    expect(defaultRingTime("2026-12-21", at(21, 10, 20), ZONE, false)).toEqual({ date: "2026-12-21", time: "12:00", assumed: true });
    expect(defaultRingTime("2026-12-21", at(21, 22, 10), ZONE, false)).toEqual({ date: "2026-12-21", time: "22:40", assumed: true });
    expect(defaultRingTime("2026-12-21", at(21, 10, 20), ZONE, true)).toEqual({ date: "2026-12-21", time: "20:00", assumed: true });
  });

  it("lays out thirty daily rounds, and recomputes only the times that name no zone", () => {
    const send = setup();
    send("create", "i", { title: "i", planDate: "2026-12-21", planTime: "20:00", insist: true });
    const rounds = live("i");
    expect(rounds).toHaveLength(30);
    expect(rounds[0]).toBe("2026-12-21T20:00");
    expect(rounds[29]).toBe("2027-01-19T20:00");
    expect(new Set(rounds.map((wall) => wall.slice(11)))).toEqual(new Set(["20:00"]));

    const named = { planDate: "2026-12-23", planTime: "09:00", planZone: "Asia/Shanghai" };
    expect(plan(named)[0]!.dueAt).toBe(Date.UTC(2026, 11, 23, 1));
    expect(plan(named, "Europe/Paris")[0]!.dueAt).toBe(Date.UTC(2026, 11, 23, 1));
    const mine = { planDate: "2026-12-23", planTime: "09:00" };
    expect(plan(mine)[0]!.dueAt).toBe(at(23, 9));
    expect(plan(mine, "Europe/Paris")[0]!.dueAt).toBe(Date.UTC(2026, 11, 23, 8));
  });
});
