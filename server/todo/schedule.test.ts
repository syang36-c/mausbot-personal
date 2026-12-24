import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos } from "./apply.ts";
import { createTodoSchedule } from "./schedule.ts";

const ZONE = "America/Los_Angeles";
const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour + 8, minute);
const NOW = at(21, 10);
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const CHILD = fileURLToPath(new URL("../testing/todo-crash-child.ts", import.meta.url));
const rings = () => prepared("SELECT id, state, next_at, attempt FROM todo_rings ORDER BY next_at, id").all() as Array<{ id: string; state: string; next_at: number | null; attempt: number }>;
const count = (sql: string) => (prepared(sql).get() as { n: number }).n;

let ops = 0;
function setup(zone: () => string = () => ZONE) {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: () => `new-${ops++}`, changed: () => {} });
  const onChange = vi.fn();
  const log = vi.fn();
  const schedule = createTodoSchedule({ todos, now: Date.now, zone, onChange, log });
  const send = (list: Array<{ kind: string; id?: string; fields?: object }>) =>
    todos.apply({ sentAt: Date.now(), ops: list.map(({ kind, id, fields }) => ({ opId: `op-${ops++}`, at: Date.now(), kind, target: id ? { id } : undefined, fields })) }, { actor: "you" });
  return { todos, schedule, onChange, log, send };
}
const create = (id: string, planDate = "2026-12-21", planTime = "20:00") => ({ kind: "create", id, fields: { title: id, planDate, planTime } });
const sleepUntil = async (instant: number) => { vi.setSystemTime(instant); await vi.advanceTimersByTimeAsync(MINUTE + 1); };

const zoneBefore = process.env.TZ;
beforeEach(() => {
  process.env.TZ = ZONE;
  vi.useFakeTimers({ now: NOW });
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

describe("todo schedule", () => {
  it("rings once what came due while the machine slept", async () => {
    const { schedule, onChange, send } = setup();
    send([create("a")]);
    schedule.start();
    expect(schedule.nextDueAt()).toBe(at(21, 20));
    await sleepUntil(at(22, 9));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(rings()).toMatchObject([{ state: "ringing", attempt: 1, next_at: null }]);
    expect(onChange).toHaveBeenCalledTimes(1);
    schedule.stop();
  });

  it("rings the rest when one row keeps failing, retries it each minute and gives up after five", async () => {
    const { schedule, log, send } = setup();
    for (let batch = 0; batch < 9; batch++) send(Array.from({ length: 50 }, (_, n) => create(`t-${batch}-${n}`)));
    const bad = rings()[2]!.id;
    prepared(`CREATE TRIGGER refuse BEFORE UPDATE ON todo_rings WHEN NEW.id = '${bad}' AND NEW.state = 'ringing' BEGIN SELECT RAISE(ABORT, 'refused'); END`).run();
    schedule.start();
    await vi.advanceTimersByTimeAsync(at(21, 20) - NOW);
    expect(count("SELECT count(*) AS n FROM todo_rings WHERE state = 'ringing'")).toBe(449);
    const failing = () => rings().find((ring) => ring.id === bad)!;
    expect(failing()).toMatchObject({ state: "waiting", next_at: at(21, 20, 1) });
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(failing().next_at).toBe(at(21, 20, 4));
    expect(log).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(failing()).toMatchObject({ state: "waiting", next_at: null });
    expect(log.mock.calls).toEqual([[expect.stringContaining(bad)]]);
    schedule.stop();
  });

  it("moves the sequence on when a new day brings a ring, and when the zone changes", async () => {
    let zone = ZONE;
    const { todos, schedule, onChange, send } = setup(() => zone);
    send([{ kind: "create", id: "d", fields: { title: "d", planDate: "2026-12-21", planTime: "20:00", rule: { unit: "day", every: 1, basis: "schedule" } } }]);
    schedule.start();
    await vi.advanceTimersByTimeAsync(MINUTE);
    const first = todos.sync().seq;
    await sleepUntil(at(22, 0, 30));
    expect(todos.sync().seq).toBeGreaterThan(first);
    onChange.mockClear();
    const second = todos.sync().seq;
    zone = "Asia/Tokyo";
    schedule.poke();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(todos.sync().seq).toBeGreaterThan(second);
    expect(onChange).toHaveBeenCalled();
    schedule.stop();
  });

  it("sends again what was stored but not sent when the process died", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const first = setup();
    first.send([create("a")]);
    closeMessageDb();
    const child = spawnSync(process.execPath, ["--experimental-strip-types", CHILD, String(at(21, 20))], { env: { ...process.env }, encoding: "utf8", timeout: 60_000 });
    expect(child.stdout).not.toContain("not killed");
    expect(process.platform === "win32" ? child.status !== 0 : child.signal === "SIGKILL").toBe(true);
    expect(rings()).toMatchObject([{ state: "ringing" }]);
    vi.setSystemTime(at(21, 20, 1));
    const second = setup();
    second.schedule.start();
    expect(second.onChange).toHaveBeenCalledTimes(1);
    second.schedule.stop();
  });

  it("catches up after a stop, and holds every ring until alerts are turned on", async () => {
    const { schedule, onChange, send } = setup();
    send([create("a"), create("b")]);
    schedule.start();
    schedule.stop();
    await sleepUntil(at(21, 21));
    expect(onChange).not.toHaveBeenCalled();
    prepared("INSERT INTO todo_meta(key, value) VALUES ('alerts_halted', 'true')").run();
    schedule.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(rings().map((ring) => ring.state)).toEqual(["waiting", "waiting"]);
    expect(onChange).not.toHaveBeenCalled();
    send([{ kind: "alerts_enable" }]);
    schedule.poke();
    await vi.advanceTimersByTimeAsync(1);
    expect(rings().map((ring) => ring.state)).toEqual(["ringing", "ringing"]);
    expect(onChange).toHaveBeenCalledTimes(1);
    schedule.stop();
    schedule.start();
    expect(onChange).toHaveBeenCalledTimes(2);
    schedule.stop();
  });

  it("sends what rings again when the words on it change, at midnight and at 4", async () => {
    const { schedule, onChange, send } = setup();
    send([create("a", "2026-12-21", "23:50")]);
    schedule.start();
    await vi.advanceTimersByTimeAsync(at(21, 23, 51) - NOW);
    expect(onChange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(onChange).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4 * 60 * MINUTE);
    expect(onChange).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(6 * 60 * MINUTE);
    expect(onChange).toHaveBeenCalledTimes(3);
    schedule.stop();
  });

  it("does the daily upkeep again soon after it failed", async () => {
    const { schedule, log, send } = setup();
    send([create("a", "2026-12-22")]);
    send([{ kind: "delete", id: "a" }]);
    prepared("CREATE TRIGGER refuse BEFORE DELETE ON todos BEGIN SELECT RAISE(ABORT, 'refused'); END").run();
    prepared("CREATE TRIGGER refuse_log BEFORE DELETE ON todo_rings BEGIN SELECT RAISE(ABORT, 'refused'); END").run();
    prepared("UPDATE todo_rings SET state = 'void', updated_at = 0").run();
    schedule.start();
    expect(log).toHaveBeenCalled();
    prepared("DROP TRIGGER refuse").run();
    prepared("DROP TRIGGER refuse_log").run();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rings()).toEqual([]);
    schedule.stop();
  });

  it("empties the trash after 30 days and drops receipts after 90", async () => {
    const { schedule, send } = setup();
    send([create("a", "2026-12-22")]);
    send([{ kind: "delete", id: "a" }]);
    const receipts = () => count("SELECT count(*) AS n FROM command_receipts WHERE kind = 'todo.op' AND at = " + NOW);
    const kept = () => count("SELECT count(*) AS n FROM todos");
    schedule.start();
    await sleepUntil(NOW + 29 * DAY);
    expect(kept()).toBe(1);
    await sleepUntil(NOW + 30 * DAY);
    expect(kept()).toBe(0);
    await sleepUntil(NOW + 89 * DAY);
    expect(receipts()).toBe(2);
    await sleepUntil(NOW + 91 * DAY);
    expect(receipts()).toBe(0);
    schedule.stop();
  });
});
