import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos, type TodoContext } from "./apply.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TEN = Date.UTC(2026, 11, 21, 18);
const you: TodoContext = { actor: "you" };
const todo = () => prepared("SELECT * FROM todos WHERE id = 'paper'").get() as Record<string, unknown>;

function setup() {
  let now = TEN;
  let ops = 0;
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: () => now, newId: () => `new-${ops++}`, changed: () => {} });
  /** Pressed at `at` and sent at `sent`, both on a device clock running `skew` ahead; arrives at `sent`. */
  const press = (kind: string, fields: object | undefined, { at = now, sent = at, skew = 0, context = you, id = "paper" }: { at?: number; sent?: number; skew?: number; context?: TodoContext; id?: string } = {}) => {
    now = sent;
    return todos.apply({ batchId: `batch-${ops}`, sentAt: sent + skew, ops: [{ opId: `op-${ops++}`, at: at + skew, kind, target: { id }, fields }] }, context)[0]!;
  };
  press("create", { title: "写论文", planDate: "2026-12-21" });
  return { press };
}

beforeEach(() => { closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true }); });
afterEach(() => closeMessageDb());

describe("todo merge", () => {
  it("keeps both of two different fields", () => {
    const { press } = setup();
    press("set", { title: "改论文" }, { at: TEN + 10 * MINUTE });
    press("set", { planDate: "2026-12-23" }, { at: TEN + 5 * MINUTE, sent: TEN + 20 * MINUTE });
    expect(todo()).toMatchObject({ title: "改论文", plan_date: "2026-12-23" });
  });

  it.each([0, 60 * MINUTE])("lets the later press win one field and keeps the other version in history (phone ahead by %i ms)", (skew) => {
    const { press } = setup();
    press("set", { planDate: "2026-12-24" }, { at: TEN + 10 * MINUTE });
    expect(press("set", { planDate: "2026-12-23" }, { at: TEN + 5 * MINUTE, sent: TEN + 20 * MINUTE, skew }).status).toBe("ignored");
    expect(todo().plan_date).toBe("2026-12-24");
    expect(prepared("SELECT count(*) AS n FROM todo_events WHERE after LIKE '%2026-12-23%'").get()).toEqual({ n: 1 });
  });

  it("sends a bot's stale change back and applies one to an untouched field", () => {
    const { press } = setup();
    const bot: TodoContext = { actor: "bot", botId: "bot", threadId: "thread", seenSeq: 1 };
    press("set", { planDate: "2026-12-24" });
    const stale = press("set", { planDate: "2026-12-22" }, { context: bot });
    expect(stale.status).toBe("stale");
    expect(stale.text).toBe("Not saved. The person just moved #1 to Thu 2026-12-24. Leave it unless they ask again.");
    expect(todo().plan_date).toBe("2026-12-24");
    expect(press("set", { note: "带上图" }, { context: bot }).status).toBe("applied");
    expect(todo().note).toBe("带上图");
  });

  it("keeps a todo done when an earlier offline reschedule arrives", () => {
    const { press } = setup();
    press("done", undefined, { at: TEN + 5 * MINUTE });
    expect(press("set", { planDate: "2026-12-23" }, { at: TEN + 3 * MINUTE, sent: TEN + 20 * MINUTE }).status).toBe("ignored");
    expect(todo()).toMatchObject({ state: "done", plan_date: "2026-12-21" });
  });

  it("keeps the later of two state presses", () => {
    const { press } = setup();
    press("cancel", undefined, { at: TEN + 7 * MINUTE });
    expect(press("done", undefined, { at: TEN + 5 * MINUTE, sent: TEN + 20 * MINUTE }).status).toBe("ignored");
    expect(todo().state).toBe("cancelled");
  });

  it.each([[61, "rejected"], [59, "applied"]])("answers a press %i days old with %s", (days, status) => {
    const { press } = setup();
    expect(press("set", { note: "离线写的" }, { at: TEN + 100 * DAY - days * DAY, sent: TEN + 100 * DAY })).toMatchObject({ status, ...(status === "rejected" ? { code: "too_old" } : {}) });
  });

  it.each([["the time set last keeps its date", "time"], ["the date cleared last takes its time along", "date"]])("never leaves a time without a date: %s", (_name, last) => {
    const { press } = setup();
    const time = () => press("set", { planTime: "10:00" }, { at: TEN + (last === "time" ? 10 : 5) * MINUTE, sent: TEN + (last === "time" ? 10 : 20) * MINUTE });
    const clear = () => press("set", { planDate: null }, { at: TEN + (last === "time" ? 5 : 10) * MINUTE, sent: TEN + (last === "time" ? 20 : 10) * MINUTE });
    if (last === "time") { time(); clear(); } else { clear(); time(); }
    expect(todo()).toMatchObject(last === "time" ? { plan_date: "2026-12-21", plan_time: "10:00" } : { plan_date: null, plan_time: null });
    expect(press("set", { title: "改论文" }, { at: TEN + 30 * MINUTE }).status).toBe("applied");
  });

  it("lets the later of a delete and a restore win", () => {
    const { press } = setup();
    press("delete", undefined, { at: TEN + MINUTE });
    press("restore", undefined, { at: TEN + 5 * MINUTE });
    expect(press("delete", undefined, { at: TEN + 2 * MINUTE, sent: TEN + 20 * MINUTE }).status).toBe("ignored");
    expect(todo().deleted_at).toBeNull();
  });

  it("renames a finished todo though its new date is ignored, and keeps what reached the trash in history", () => {
    const { press } = setup();
    press("done", undefined, { at: TEN + MINUTE });
    expect(press("set", { title: "改论文", planDate: "2026-12-23" }, { at: TEN + 2 * MINUTE }).status).toBe("applied");
    expect(todo()).toMatchObject({ title: "改论文", plan_date: "2026-12-21" });
    press("delete", undefined, { at: TEN + 3 * MINUTE });
    expect(press("set", { note: "离线写的" }, { at: TEN + 4 * MINUTE }).status).toBe("ignored");
    expect(prepared("SELECT count(*) AS n FROM todo_events WHERE kind = 'ignored' AND (after LIKE '%2026-12-23%' OR after LIKE '%离线写的%')").get()).toEqual({ n: 2 });
  });

  it("brings a step back with its todo though a late press on the step came to nothing", () => {
    const { press } = setup();
    const step = () => prepared("SELECT state FROM todos WHERE id = 'step'").get();
    press("create", { title: "列提纲", parentId: "paper" }, { id: "step" });
    press("done", undefined, { at: TEN + 5 * MINUTE });
    expect(press("done", undefined, { id: "step", at: TEN + 3 * MINUTE, sent: TEN + 20 * MINUTE }).status).toBe("ignored");
    press("reopen", undefined, { at: TEN + 30 * MINUTE });
    expect(step()).toEqual({ state: "open" });
  });
});
