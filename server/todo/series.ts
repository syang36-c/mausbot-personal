// Making, taking back and handing over the occurrences of a repeating todo.
import { z } from "zod";

import { nextDate, weekdayOf, type Rule } from "../../shared/todo-rule.ts";
import type { TodoOp } from "../../shared/todo.ts";
import { currentTimeZone } from "../time-zone.ts";
import { occurrenceId, parseRule, uuid5 } from "./recurrence.ts";
import { addDays, enters, localWall, nextOf, occurrenceFields } from "./rings.ts";
import { deleteTodo, insertSeries, readList, readLiveSeries, readOccurrences, readSteps, updateSeries, type SeriesRow, type TodoRow } from "./rows.ts";
import { addRow, checkHorizon, close, diff, record, Refused, today, type Tx } from "./tx.ts";

const MAX_SERIES = 100;
// Days a computer that was off records as missed.
const MAX_MISSED = 31;
const DAY_MS = 24 * 60 * 60 * 1000;

export const seriesFields = z.object({ endsOn: z.iso.date().nullable().optional(), leftCount: z.number().int().min(1).max(999).nullable().optional() });

/** Writes the series fields that differ, with what they were, against the occurrence the command was on. */
export function changeSeries(tx: Tx, op: TodoOp, series: SeriesRow, todoId: string, patch: Partial<SeriesRow>, undoes?: string): boolean {
  const changed = diff(series, patch);
  if (!changed) return false;
  Object.assign(series, changed.after, { rev: series.rev + 1, updatedAt: op.at });
  updateSeries(tx.db, series.id, { ...changed.after, rev: series.rev, updatedAt: op.at });
  record(tx, op, "series", todoId, changed.before, changed.after, undoes, series.id);
  return true;
}

export function templateOf(row: TodoRow): object {
  const { title, note, listId, planTime, planZone, timeAssumed, dueTime, dueZone, loud, insist, links, planDate, dueDate } = row;
  const leadDays = dueDate && planDate ? (Date.parse(dueDate) - Date.parse(planDate)) / DAY_MS : null;
  // A reminder at a set moment is for this occurrence alone; with no other, the next ones have the usual one.
  const lasting = row.reminders?.filter((reminder) => !("at" in reminder)) ?? null;
  const reminders = row.reminders?.length && !lasting?.length ? null : lasting;
  return { title, note, listId, planTime, planZone, timeAssumed, dueTime, dueZone, reminders, loud, insist, links, hasDue: !!dueDate, leadDays };
}

/** A rule keeps the day it started on, so that a short month or a moved date does not shift the ones after. */
export function ruleFrom(value: unknown, start: string): Rule {
  const rule = parseRule(value);
  if (!rule) throw new Refused("invalid");
  if (rule.basis === "done") return rule;
  if (rule.unit === "week") return { ...rule, weekdays: rule.weekdays ?? [weekdayOf(start)] };
  if ((rule.unit === "month" || rule.unit === "year") && !rule.nth) return { ...rule, day: rule.day ?? Number(start.slice(8)) };
  return rule;
}

/** A new series, and the dates its row moves to when the day it would start on has passed. */
export function newSeries(tx: Tx, id: string, rule: unknown, row: TodoRow, ends: z.infer<typeof seriesFields>): { series: SeriesRow; dates: Partial<Pick<TodoRow, "planDate" | "dueDate">> } {
  const start = row.dueDate ?? row.planDate;
  if (!start || row.parentId || (ends.endsOn && ends.leftCount) || readSteps(tx.db, row.id).some((step) => step.deletedAt === null && (step.planDate || step.dueDate))) throw new Refused("invalid");
  if (readLiveSeries(tx.db).length >= MAX_SERIES) throw new Refused("too_many_open");
  checkHorizon(tx, ends.endsOn);
  const parsed = ruleFrom(rule, start), now = today(tx);
  const next = row.state === "open" && start < now ? (parsed.basis === "done" ? now : nextDate(parsed, start, now)) : start;
  // Past the end date there is no day to move to.
  const startDate = ends.endsOn && next > ends.endsOn ? start : next;
  const shift = (date: string) => addDays(date, (Date.parse(startDate) - Date.parse(start)) / DAY_MS);
  const dates = startDate === start ? {} : { ...(row.dueDate && { dueDate: startDate }), ...(row.planDate && { planDate: shift(row.planDate) }) };
  const series: SeriesRow = { id, rule: parsed, startDate, template: templateOf({ ...row, ...dates }), endsOn: ends.endsOn ?? null, leftCount: ends.leftCount ?? null, endedAt: null, rev: 1, createdAt: tx.now, updatedAt: tx.now };
  insertSeries(tx.db, series);
  return { series, dates };
}

/** The occurrence of `date`, made from the template, with every step of `previous` to do again. */
function spawn(tx: Tx, op: TodoOp, series: SeriesRow, previous: TodoRow, date: string, state: "open" | "missed" = "open"): TodoRow {
  const id = occurrenceId(series.id, date);
  const fresh = { state, seriesId: series.id, sourceKey: null, rev: 1, createdAt: op.at, updatedAt: op.at, closedAt: state === "open" ? null : op.at, deletedAt: null };
  const { no: _, ...carried } = previous;
  const fields = occurrenceFields(series, date);
  // Its list may have been deleted since.
  const listId = fields.listId && readList(tx.db, fields.listId)?.deletedAt === null ? fields.listId : null;
  const row = addRow(tx, op, { ...carried, ...fields, ...fresh, listId, id, occurrenceDate: date });
  // A miss filled in after the fact has nothing left to do.
  for (const { no: _no, ...step } of state === "open" ? readSteps(tx.db, previous.id) : []) {
    if (step.deletedAt === null) addRow(tx, op, { ...step, ...fresh, seriesId: null, id: uuid5(id, step.id), parentId: id, state: "open", closedAt: null });
  }
  return row;
}

/** Once none of a series is open, makes the one after `row`; `from` puts it no earlier than a day. */
export function followUp(tx: Tx, op: TodoOp, series: SeriesRow, row: TodoRow, from?: string): void {
  const all = readOccurrences(tx.db, series.id);
  if (series.endedAt !== null || all.some((each) => each.state === "open" && each.deletedAt === null)) return;
  const rule = parseRule(series.rule)!;
  const anchor = rule.basis === "done" ? localWall(row.closedAt ?? op.at, currentTimeZone()).slice(0, 10) : row.occurrenceDate!;
  const taken = new Set(all.map((each) => each.occurrenceDate));
  // Counted from the day done, a jump lands on the very day asked for.
  let date = rule.basis === "done" && from ? from : nextDate(rule, anchor, from ?? today(tx));
  while (taken.has(date)) date = nextDate(rule, date, date);
  if (series.leftCount !== 0 && (!series.endsOn || date <= series.endsOn)) spawn(tx, op, series, row, date);
  else changeSeries(tx, op, series, row.id, { endedAt: op.at });
}

/** Takes back an occurrence nothing was done with, its whole row kept in the history so it can be made again. */
export function withdraw(tx: Tx, op: TodoOp, row: TodoRow, undoes?: string): void {
  for (const each of [...readSteps(tx.db, row.id), row]) {
    deleteTodo(tx.db, each.id);
    tx.db.prepare("UPDATE todo_rings SET state = 'void', answer = 'elsewhere', next_at = NULL, updated_at = ? WHERE todo_id = ? AND state IN ('waiting', 'ringing')").run(tx.now, each.id);
    record(tx, op, "withdrawn", each.id, each, null, undoes, each.seriesId ?? undefined);
  }
}

/** Whether another occurrence has to be taken back or left alone before `row` can be open again. */
export const followed = (tx: Tx, row: TodoRow) => readOccurrences(tx.db, row.seriesId!).some((each) => each.id !== row.id && (each.state === "open" || each.occurrenceDate! > row.occurrenceDate!));

/** The handover by the calendar: when the next one's day has come, the open one was missed. */
export function handOverSeries(tx: Tx, op: TodoOp, series: SeriesRow): void {
  const all = readOccurrences(tx.db, series.id);
  const current = all.find((each) => each.state === "open" && each.deletedAt === null);
  if (!current) {
    const last = all.at(-1);
    if (last && last.deletedAt === null) followUp(tx, op, series, last);
    return;
  }
  if (parseRule(series.rule)!.basis !== "schedule") return;
  const taken = new Set(all.map((each) => each.occurrenceDate));
  const due: string[] = [];
  for (let date = nextOf(series, current.occurrenceDate!, ""); date && enters(occurrenceFields(series, date)) <= today(tx); date = nextOf(series, date, "")) {
    if (!taken.has(date)) due.push(date);
  }
  if (!due.length) return;
  close(tx, op, current, "missed");
  // What is on screen stays, but sounds no more.
  tx.db.prepare("UPDATE todo_rings SET next_at = NULL WHERE todo_id = ? AND state = 'ringing'").run(current.id);
  const made = due.slice(-MAX_MISSED);
  made.forEach((date, index) => spawn(tx, op, series, current, date, index < made.length - 1 ? "missed" : "open"));
}

/** A new rule takes over from today: its first day nothing was closed on; the same day keeps this one. A later day the
 * person already moved this one to stands when the rule falls on it. */
export function restart(tx: Tx, op: TodoOp, series: SeriesRow, row: TodoRow, updated: TodoRow): void {
  const rule = series.rule as Rule;
  const taken = new Set(readOccurrences(tx.db, series.id).filter((each) => each.id !== row.id).map((each) => each.occurrenceDate));
  const firstFrom = (day: string) => nextDate({ ...rule, every: 1 }, addDays(day, -1), day);
  const own = updated.dueDate ?? updated.planDate, now = today(tx);
  let date = rule.basis === "done" ? row.occurrenceDate!
    : own && own < now ? nextDate({ ...rule, every: 1 }, own, now)
    : own && own > now && firstFrom(own) === own ? own : firstFrom(now);
  while (taken.has(date)) date = nextDate(rule, date, date);
  if (date === row.occurrenceDate) return;
  // Past the end date this one stays, as the last.
  if (series.endsOn && date > series.endsOn) {
    changeSeries(tx, op, series, row.id, { endedAt: op.at });
    return;
  }
  changeSeries(tx, op, series, row.id, { startDate: date });
  close(tx, op, updated, "cancelled");
  spawn(tx, op, series, updated, date);
}

/** Out of the trash once the next one's day has come: on to the first day from today, with nothing counted as missed. */
export function resume(tx: Tx, op: TodoOp, series: SeriesRow, row: TodoRow): void {
  if (series.endedAt !== null || parseRule(series.rule)!.basis !== "schedule") return;
  const next = nextOf(series, row.occurrenceDate!, "");
  if (next && enters(occurrenceFields(series, next)) > today(tx)) return;
  const date = nextOf(series, row.occurrenceDate!, today(tx));
  if (!date) {
    changeSeries(tx, op, series, row.id, { endedAt: op.at });
    return;
  }
  close(tx, op, row, "cancelled");
  spawn(tx, op, series, row, date);
}
