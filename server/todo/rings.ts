// Which rings a todo should have (todo-system-design/1-model.md §2.4, §4.1, §6).
import type { DatabaseSync } from "node:sqlite";

import { zonedInstant } from "../host/check-back-time.ts";
import { nextDate } from "../../shared/todo-rule.ts";
import { occurrenceId, parseRule, uuid5 } from "./recurrence.ts";
import type { TodoRing } from "../../shared/todo.ts";
import { readLiveSeries, readMeta, readOpenTodos, readSteps, readTodo, type SeriesRow, type TodoRow } from "./rows.ts";

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
const HORIZON_DAYS = 30;
const MAX_PLANNED = 200;
/** Minutes after `dueAt` at which the main ring of an `insist` todo sounds. */
const INSIST_SOUNDS = [0, 10, 30, 60, 120];

export interface PlannedRing {
  id: string;
  todoId: string;
  seriesId: string | null;
  occurrenceDate: string | null;
  kind: "plan" | "due" | "fixed";
  def: string;
  wall: string;
  zone: string | null;
  dueAt: number;
}

type Reminder = { base?: "plan" | "due"; minutes?: number; days?: number; time?: string; at?: string };
type ReminderTime = Pick<PlannedRing, "kind" | "def" | "wall" | "zone">;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** `YYYY-MM-DDTHH:mm` as a clock in `zone` shows `ms`. */
export function localWall(ms: number, zone: string): string {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(zone, formatter);
  }
  return formatter.format(ms).replace(" ", "T");
}

export function wallInstant(wall: string, zone: string): number {
  const [year, month, day, hour, minute] = wall.split(/[-T:]/).map(Number);
  return zonedInstant({ year: year!, month: month!, day: day!, hour: hour!, minute: minute! }, zone);
}

// Calendar arithmetic on the wall clock itself, with no zone in it.
const asUtc = (wall: string) => Date.parse(`${wall}Z`);
export const addMinutes = (wall: string, minutes: number) => new Date(asUtc(wall) + minutes * MINUTE).toISOString().slice(0, 16);
export const addDays = (date: string, days: number) => addMinutes(`${date}T00:00`, days * 24 * 60).slice(0, 10);

function reminderTimes(todo: TodoRow): ReminderTime[] {
  const reminders = (todo.reminders as Reminder[] | null) ??
    (todo.planDate && todo.planTime ? [{ base: "plan" as const, minutes: 0 }] : todo.dueDate && todo.dueTime ? [{ base: "due" as const, minutes: 60 }] : []);
  return reminders.flatMap((reminder): ReminderTime[] => {
    if (reminder.at) return [{ kind: "fixed", def: "fixed", wall: reminder.at.slice(0, 16), zone: null }];
    const base = reminder.base!;
    const [date, time, zone] = base === "plan" ? [todo.planDate, todo.planTime, todo.planZone] : [todo.dueDate, todo.dueTime, todo.dueZone];
    if (!date) return [];
    if (reminder.days !== undefined) return [{ kind: base, def: `${base}-${reminder.days}d@${reminder.time}`, wall: `${addDays(date, -reminder.days)}T${reminder.time}`, zone }];
    return time ? [{ kind: base, def: `${base}-${reminder.minutes}m`, wall: addMinutes(`${date}T${time}`, -reminder.minutes!), zone }] : [];
  });
}

/** An `insist` todo's main ring, the one at the planned time or else the latest, sounds five times; every other once. */
export function soundsFor(todo: TodoRow, ring: { def: string; wall: string }): number[] {
  if (!todo.insist) return [0];
  if (ring.def.startsWith("snooze:")) return INSIST_SOUNDS;
  const times = reminderTimes(todo);
  const main = times.find((each) => each.def === "plan-0m") ?? times.sort((a, b) => a.wall.localeCompare(b.wall)).at(-1);
  return main && main.def === ring.def && main.wall.slice(11) === ring.wall.slice(11) ? INSIST_SOUNDS : [0];
}

/** What a series gives the occurrence of `date`: the rule sets the due date, or the plan date where there is none. */
export function occurrenceFields(series: SeriesRow, date: string) {
  const { hasDue, leadDays, ...fields } = series.template as Pick<TodoRow, "title" | "note" | "listId" | "planTime" | "planZone" | "timeAssumed" | "dueTime" | "dueZone" | "reminders" | "loud" | "insist" | "links"> & { hasDue: boolean; leadDays: number | null };
  return { ...fields, dueDate: hasDue ? date : null, planDate: !hasDue ? date : leadDays === null ? null : addDays(date, -leadDays) };
}

/** The day an occurrence comes into "today". */
export const enters = (todo: { planDate: string | null; dueDate: string | null }) => (todo.planDate ?? todo.dueDate)!;

/** The rule's next day after `date`, not before `today`; none once the series is over. */
export function nextOf(series: SeriesRow, date: string, today: string): string | null {
  const next = series.endedAt === null ? nextDate(parseRule(series.rule)!, date, today) : null;
  return next && (!series.endsOn || next <= series.endsOn) ? next : null;
}

interface Planned { todo: TodoRow; virtual?: boolean; /** No ring before this day. */ from?: string; /** The next one's day, where daily rounds stop. */ before?: string }

/** Each todo, and the occurrences not made yet of each series that goes by the calendar. */
function withComing(todos: TodoRow[], series: SeriesRow[], now: number, zone: string): Planned[] {
  const planned: Planned[] = todos.map((todo) => ({ todo }));
  const horizon = addDays(localWall(now, zone).slice(0, 10), HORIZON_DAYS);
  for (const each of series) {
    const current = planned.find(({ todo }) => todo.seriesId === each.id && todo.state === "open" && todo.deletedAt === null);
    if (!current || parseRule(each.rule)!.basis !== "schedule") continue;
    let last = current;
    for (let date = nextOf(each, current.todo.occurrenceDate!, ""); date; date = nextOf(each, date, "")) {
      const todo = { ...current.todo, ...occurrenceFields(each, date), id: occurrenceId(each.id, date), occurrenceDate: date };
      const from = enters(todo);
      last.before = from;
      if (from > horizon) break;
      // shortcut: a reminder ahead of the day a coming one enters "today" waits until it is made.
      planned.push(last = { todo, virtual: true, from });
    }
  }
  return planned;
}

/** The rings still to come: 30 days and 200 of them, plus each todo's next one. */
export function planRings({ todos, series, now, zone, haltedUntil }: { todos: TodoRow[]; series: SeriesRow[]; now: number; zone: string; haltedUntil: string | null }): PlannedRing[] {
  const until = haltedUntil ? wallInstant(haltedUntil, zone) : 0;
  const planned: PlannedRing[] = [];
  const next = new Set<PlannedRing>();
  for (const { todo, virtual, from, before } of withComing(todos, series, now, zone)) {
    if (todo.state !== "open" || todo.deletedAt !== null) continue;
    const daily = todo.insist && !todo.once;
    const own = new Map<number, PlannedRing>();
    for (const reminder of reminderTimes(todo)) {
      const at = reminder.zone ?? zone;
      const first = daily ? Math.max(0, (asUtc(`${localWall(Math.max(now, until), at).slice(0, 10)}T00:00`) - asUtc(`${reminder.wall.slice(0, 10)}T00:00`)) / DAY_MS - 1) : 0;
      for (let day = first; day <= first + (daily ? HORIZON_DAYS + 2 : 0); day++) {
        const wall = addMinutes(reminder.wall, day * 24 * 60);
        const dueAt = wallInstant(wall, at);
        if (dueAt <= now || dueAt < until || own.has(dueAt) || (from && wall.slice(0, 10) < from) || (daily && before && wall.slice(0, 10) >= before)) continue;
        own.set(dueAt, { ...reminder, id: uuid5(todo.id, `${reminder.def}|${wall}`), todoId: todo.id, seriesId: todo.seriesId, occurrenceDate: todo.occurrenceDate, wall, dueAt });
      }
    }
    const earliest = own.get(Math.min(...own.keys()));
    if (earliest && !virtual) next.add(earliest);
    planned.push(...own.values());
  }
  planned.sort((a, b) => a.dueAt - b.dueAt);
  return planned.filter((ring, index) => next.has(ring) || (index < MAX_PLANNED && ring.dueAt <= now + HORIZON_DAYS * DAY_MS));
}

/** What "tomorrow" on a ring means at `pressed`: the person's next day at the hour it is planned for on their clock, or
 * 09:00 with none. Before 4 a.m. it is the day about to start, and an hour already past there becomes 09:00. `time` is
 * that hour on their clock; `planDate` and `planTime` are in the todo's own zone. */
export function tomorrowSlot(todo: TodoRow, pressed: number, zone: string): { planDate: string; planTime: string; time: string; afterDawn: boolean } {
  const wall = localWall(pressed, zone), own = todo.planZone ?? zone;
  const afterDawn = Number(wall.slice(11, 13)) < 4;
  const date = afterDawn ? wall.slice(0, 10) : addDays(wall.slice(0, 10), 1);
  const planned = todo.planDate && todo.planTime ? (own === zone ? todo.planTime : localWall(wallInstant(`${todo.planDate}T${todo.planTime}`, own), zone).slice(11)) : "09:00";
  const time = wallInstant(`${date}T${planned}`, zone) <= pressed ? "09:00" : planned;
  const [planDate, planTime] = (own === zone ? `${date}T${time}` : localWall(wallInstant(`${date}T${time}`, zone), own)).split("T") as [string, string];
  return { planDate, planTime, time, afterDawn };
}

/** The local time ringing is stopped until, while that is still ahead. */
export function pausedUntil(db: DatabaseSync, key: "rings_paused_until" | "hide_content_until", now: number, zone: string): string | null {
  const wall = readMeta(db, key) as string | null | undefined;
  return wall && wallInstant(wall, zone) > now ? wall : null;
}

/** The rings that pausing until `wall` would hold, by to-do. */
export function ringsBefore(db: DatabaseSync, wall: string, zone: string): Array<{ todoId: string; rings: number }> {
  return db.prepare("SELECT todo_id AS todoId, count(*) AS rings FROM todo_rings WHERE state IN ('waiting', 'ringing') AND due_at < ? GROUP BY todo_id")
    .all(wallInstant(wall, zone)) as Array<{ todoId: string; rings: number }>;
}

/** The rings not yet rung, soonest first, as `TodoSync.rings`: a snooze by its instant, the others by their wall time. */
export function waitingRings(db: DatabaseSync): TodoRing[] {
  const series = new Map(readLiveSeries(db).map((each) => [each.id, each]));
  const found = db.prepare("SELECT id, todo_id, series_id, occurrence_date, kind, def, wall, zone, due_at FROM todo_rings WHERE state = 'waiting' ORDER BY next_at, id")
    .all() as unknown as Array<LiveRing & { occurrence_date: string | null }>;
  return found.flatMap((ring) => {
    const of = ring.series_id ? series.get(ring.series_id) : undefined;
    // An occurrence not made yet rings as its series has it.
    const todo = readTodo(db, ring.todo_id) ?? (of && ring.occurrence_date ? { ...occurrenceFields(of, ring.occurrence_date), once: false } as unknown as TodoRow : null);
    if (!todo) return [];
    const step = readSteps(db, ring.todo_id).find((each) => each.state === "open" && each.deletedAt === null)?.title;
    return [{
      id: ring.id, todoId: ring.todo_id, ...(ring.series_id ? { seriesId: ring.series_id, occurrenceDate: ring.occurrence_date! } : {}), kind: ring.kind, title: todo.title, ...(step ? { step } : {}),
      ...(ring.kind === "snooze" ? { dueAt: ring.due_at } : { wall: ring.wall, ...(ring.zone ? { zone: ring.zone } : {}) }),
      sounds: soundsFor(todo, ring), loud: todo.loud, insist: todo.insist, once: todo.once,
    }];
  });
}

interface LiveRing { id: string; todo_id: string; series_id: string | null; kind: string; def: string; wall: string; zone: string | null; due_at: number; state: string }

/** A reminder taken over from check_back keeps its seconds; a wall time has none. */
const onTheMinute = (dueAt: number, minute: number) => dueAt >= minute && dueAt - minute < MINUTE;

/** Brings `todo_rings` to what the todos now ask for, inside the caller's transaction. A ring that was answered stays
 * answered: the same todo, definition and wall time is never rung twice, whatever the zone says then. */
export function syncRings(db: DatabaseSync, now: number, zone: string): void {
  const todos = new Map(readOpenTodos(db).map((todo) => [todo.id, todo]));
  const haltedUntil = pausedUntil(db, "rings_paused_until", now, zone);
  const until = haltedUntil ? wallInstant(haltedUntil, zone) : 0;
  const silence = db.prepare("UPDATE todo_rings SET state = 'void', answer = ?, next_at = NULL, updated_at = ? WHERE id = ?");
  const upsert = db.prepare(`INSERT INTO todo_rings(id, todo_id, series_id, occurrence_date, kind, def, wall, zone, due_at, state, next_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'waiting', ?9, ?10, ?10)
    ON CONFLICT(todo_id, def, wall) DO UPDATE SET state = 'waiting', zone = ?8, due_at = ?9, next_at = ?9, updated_at = ?10,
      attempt = 0, closed_attempt = NULL, sent_at = NULL, shown_at = NULL, shown_on = NULL, shown_attempt = NULL, answered_at = NULL, answer = NULL, answered_by = NULL
    WHERE todo_rings.state = 'void' OR (todo_rings.state = 'waiting' AND todo_rings.due_at - ?9 NOT BETWEEN 0 AND ${MINUTE - 1})`);

  const planned = planRings({ todos: [...todos.values()], series: readLiveSeries(db), now, zone, haltedUntil });
  const wanted = new Set(planned.map((ring) => ring.id));
  const live = db.prepare("SELECT id, todo_id, series_id, kind, def, wall, zone, due_at, state FROM todo_rings WHERE state IN ('waiting', 'ringing')").all() as unknown as LiveRing[];
  for (const ring of live) {
    const todo = todos.get(ring.todo_id);
    if ((todo || ring.series_id) && until && (ring.state === "ringing" || ring.due_at < until)) { silence.run("paused", now, ring.id); continue; }
    if (todo && ring.kind === "snooze") continue;
    if (wanted.has(ring.id)) continue;
    if (!todo && ring.series_id) {
      const row = readTodo(db, ring.todo_id);
      // A missed occurrence keeps what has come due, and one the handover is about to make its rings.
      if (row ? row.state === "missed" && row.deletedAt === null && (ring.state === "ringing" || ring.due_at <= now || ring.kind === "snooze") : ring.state === "waiting" && ring.due_at <= now) continue;
    }
    // One already due is not in the plan of what is to come: ask again from just before it.
    const dueAt = wallInstant(ring.wall, ring.zone ?? zone);
    const before = Math.min(dueAt, ring.due_at) - 1;
    if (todo && before < now && planRings({ todos: [todo], series: [], now: before, zone, haltedUntil: null }).some((each) => each.id === ring.id)) {
      if (ring.state === "waiting" && !onTheMinute(ring.due_at, dueAt)) db.prepare("UPDATE todo_rings SET due_at = ?, next_at = ? WHERE id = ?").run(dueAt, dueAt, ring.id);
      continue;
    }
    silence.run("elsewhere", now, ring.id);
  }
  for (const ring of planned) {
    upsert.run(ring.id, ring.todoId, ring.seriesId, ring.occurrenceDate, ring.kind, ring.def, ring.wall, ring.zone, ring.dueAt, now);
  }
}
