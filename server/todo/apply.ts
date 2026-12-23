// The one writer of todos: a command's rows, history, receipt and card commit together or not at all.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type { TodoCard, TodoCardOutcome, TodoOp, TodoOpsRequest, TodoOpResult, TodoSync } from "../../shared/todo.ts";
import { durableTransaction, prepared, withCommandReceipt } from "../message-db.ts";
import type { Store } from "../store.ts";
import { currentTimeZone } from "../time-zone.ts";
import { cardKey, cardOpId, decide, held, holdCard, keptRows, oldCards, TIMES, pendingCard, sameTitle, type PendingCard } from "./gate.ts";
import { parseRule } from "./recurrence.ts";
import { addDays, localWall, nextOf, pausedUntil, planRings, syncRings, tomorrowSlot, waitingRings, wallInstant } from "./rings.ts";
import { answerMissed, changedAfter, changedWithParent, endedWith, eraseTodo, initMeta, insertEvent, insertTodo, isPurged, personChangedSince, readBatch, readHistory, readMeta, readPast, readPurged, readTodos, readSteps, readTodo, insertRing, readRing, updateRing, updateTodo, voidSnoozes, valueAfter, writeMeta, readLiveSeries, readOccurrences, readAllSeries, readSeries, insertList, readFiled, readList, readLists, updateList, type ListRow, type RingRow, type SeriesRow, type TodoRow, sourceMessage } from "./rows.ts";
import { changeSeries, followed, followUp, handOverSeries, newSeries, restart, resume, ruleFrom, seriesFields, templateOf, withdraw } from "./series.ts";
import { addRow, change, checkHorizon, close, diff, DUE, PLAN, record, Refused, RESCHEDULES, same, today, todoFields, type TodoContext, type Tx } from "./tx.ts";

export type { TodoContext };

// todo-system-design/1-model.md §9
const MAX_OPS = 50;
const MAX_OPEN_FOR_BOT = 2000;
const MAX_BOT_CREATES = 20;
const MAX_BOT_NOTE = 1000;
const MAX_STEPS = 50;
const MAX_LISTS = 50;
const PAGE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNDO_WINDOW_MS = 30 * DAY_MS;
// An offline press older than its receipt is kept could be replayed.
const OFFLINE_WINDOW_MS = 60 * DAY_MS;

const PERSON_ONLY = new Set(["delete", "restore", "purge"]);
// Changed on one occurrence, these carry to the ones after it unless it says "this"; dates and times do not.
const LASTING = ["title", "note", "listId", "loud", "insist", "links"] as const;
// Commands on the list as a whole, with no todo of their own.
const GLOBAL = new Set(["alerts_enable", "meta_set", "older_seen", "hint_dismiss"]);
// Answers to a ring, which leave the todo itself as it is.
const RING_ANSWERS = new Set(["snooze", "close", "shown"]);
const wall = z.iso.datetime({ local: true, precision: -1 }).nullable().optional();
const settings = z.strictObject({ ringsPausedUntil: wall, hideContentUntil: wall });
const SETTING_KEYS = { ringsPausedUntil: "rings_paused_until", hideContentUntil: "hide_content_until" } as const;
const snoozeFields = z.object({ minutes: z.number().int().min(1).max(1440) });
const shownFields = z.object({ on: z.enum(["desktop", "web", "phone"]) });
// Fields that only make sense together: an undo puts back all of a group or none of it.
const GROUPS = [PLAN, DUE, ["state", "closedAt"]];
// A field and the one it cannot stand without; the zone comes twice because losing the date also loses the time.
const NEEDS = [["planZone", "planTime"], ["planTime", "planDate"], ["planZone", "planTime"], ["dueZone", "dueTime"], ["dueTime", "dueDate"], ["dueZone", "dueTime"]] as const;
// The state each command leads to, and from where (1-model.md §3).
const MOVES = {
  done: { to: "done", from: ["open", "missed", "cancelled"] },
  cancel: { to: "cancelled", from: ["open"] },
  reopen: { to: "open", from: ["done", "cancelled", "dismissed"] },
  skip: { to: "cancelled", from: ["open"] },
  skip_to: { to: "cancelled", from: ["open"] },
  stop: { to: "cancelled", from: ["open"] },
  unmark: { to: "missed", from: ["done"] },
} as const;
const OF_A_SERIES = new Set(["skip", "skip_to", "stop", "unmark"]);

/** A bot works from the list it was shown: what the person changed since goes back to it, not over theirs. */
function checkStale(tx: Tx, op: TodoOp, row: TodoRow, names: string[]): void {
  const seen = tx.context.seenSeq;
  if (tx.context.actor !== "bot" || seen === undefined) return;
  const moved = names.filter((name) => personChangedSince(tx.db, row.id, name, seen));
  if (!moved.length) return;
  let what = `changed #${row.no}`;
  if (moved.includes("planDate") || moved.includes("planTime")) {
    const day = row.planDate && new Date(`${row.planDate}T00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
    what = day ? `moved #${row.no} to ${[day, row.planDate, row.planTime].filter(Boolean).join(" ")}` : `cleared the date of #${row.no}`;
  }
  throw new Refused("stale", { opId: op.opId, status: "stale", todoId: row.id, text: `Not saved. The person just ${what}. Leave it unless they ask again.` });
}

function checkSteps(tx: Tx, parentId: string): void {
  if (readSteps(tx.db, parentId).filter((step) => step.deletedAt === null).length >= MAX_STEPS) throw new Refused("too_many_steps");
}

function refuseUnbuilt(given: object): void {
  if (["steps"].some((name) => name in given)) throw new Refused("unsupported");
}

function parsed(given: object): z.infer<typeof todoFields> {
  const result = todoFields.safeParse(given);
  if (result.success) return result.data;
  const { path: [name], code } = result.error.issues[0]!;
  throw new Refused(name === "title" && code === "too_small" ? "empty_title" : name === "reminders" && code === "too_big" ? "too_many_reminders" : code === "too_big" ? "too_long" : "invalid");
}

/** One level only, and nothing that repeats or has steps of its own goes under another. */
function checkParent(tx: Tx, parentId: string, row?: TodoRow): void {
  const parent = readTodo(tx.db, parentId);
  if (!parent || parent.deletedAt !== null) throw new Refused("not_found");
  if (parent.parentId || (row && (row.id === parentId || row.seriesId || readSteps(tx.db, row.id).some((step) => step.deletedAt === null)))) throw new Refused("invalid");
  checkSteps(tx, parentId);
}

/** A repeating todo's steps are copied to each occurrence, so they have no date of their own. */
function checkStepDates(tx: Tx, parentId: string, step: { planDate: string | null; dueDate: string | null }): void {
  if ((step.planDate || step.dueDate) && readTodo(tx.db, parentId)?.seriesId) throw new Refused("invalid");
}

function checkList(tx: Tx, listId: string): void {
  const list = readList(tx.db, listId);
  if (!list || list.deletedAt !== null) throw new Refused("not_found");
}

/** Writes the list fields that differ, with what they were. */
function changeList(tx: Tx, op: TodoOp, list: ListRow, patch: Partial<ListRow>, undoes?: string): boolean {
  const changed = diff(list, patch);
  if (!changed) return false;
  updateList(tx.db, list.id, { ...changed.after, rev: list.rev + 1, updatedAt: op.at });
  record(tx, op, op.kind, null, changed.before, changed.after, undoes, undefined, list.id);
  return true;
}

const listKey = (name: string) => name.normalize("NFKC").toLowerCase();

/** `list_create`, `list_rename` and `list_delete`; `target.id` is the list. */
function listCommand(tx: Tx, op: TodoOp, id: string): TodoOpResult {
  const result = (status: TodoOpResult["status"], todoId = id) => ({ opId: op.opId, status, todoId });
  const list = readList(tx.db, id);
  if (op.kind === "list_delete") {
    if (!list) throw new Refused("not_found");
    if (list.deletedAt !== null) return result("already");
    for (const row of readFiled(tx.db, id)) change(tx, op, row, { listId: null });
    changeList(tx, op, list, { deletedAt: op.at });
    return result("applied");
  }
  if (op.kind !== "list_create" && op.kind !== "list_rename") throw new Refused("unsupported");
  const given = (op.fields as { name?: unknown } | undefined)?.name;
  const name = typeof given === "string" ? given.replace(/\s+/g, " ").trim() : "";
  if (!name) throw new Refused("empty_title");
  if (name.length > 40) throw new Refused("too_long");
  const lists = readLists(tx.db);
  const named = lists.find((each) => each.id !== id && listKey(each.name) === listKey(name));
  if (op.kind === "list_rename") {
    if (!list || list.deletedAt !== null) throw new Refused("not_found");
    if (named) throw new Refused("invalid");
    return result(changeList(tx, op, list, { name }) ? "applied" : "already");
  }
  if (list) return result("already");
  if (named) return result("already", named.id);
  if (lists.length >= MAX_LISTS) throw new Refused("too_many_open");
  insertList(tx.db, { id, name, sort: op.at, rev: 1, createdAt: op.at, updatedAt: op.at, deletedAt: null });
  record(tx, op, op.kind, null, null, { name }, undefined, undefined, id);
  return result("applied");
}

function create(tx: Tx, op: TodoOp, id: string, newId: () => string): TodoOpResult {
  const given: { rule?: unknown } = op.fields ?? {};
  refuseUnbuilt(given);
  const fields = parsed(given);
  if (readTodo(tx.db, id)) return { opId: op.opId, status: "already", todoId: id };
  const sourceKey = tx.context.sourceKeys?.[op.opId] ?? null;
  const made = sourceKey === null ? undefined : tx.db.prepare("SELECT id FROM todos WHERE source_key = ?").get(sourceKey);
  if (made) return { opId: op.opId, status: "already", todoId: String(made.id) };

  checkHorizon(tx, fields.planDate, fields.dueDate);
  if (tx.context.actor === "bot") {
    const open = tx.db.prepare("SELECT count(*) AS n FROM todos WHERE state = 'open' AND deleted_at IS NULL").get() as { n: number };
    if (open.n >= MAX_OPEN_FOR_BOT) throw new Refused("too_many_open");
    if (fields.note.length > MAX_BOT_NOTE) throw new Refused("too_long");
  }
  if (fields.parentId) {
    checkParent(tx, fields.parentId);
    checkStepDates(tx, fields.parentId, fields);
    // A step is filed where its todo is.
    fields.listId = null;
  }
  if (fields.listId) checkList(tx, fields.listId);

  let row = insertTodo(tx.db, {
    ...fields,
    id,
    state: "open",
    sort: fields.sort ?? op.at,
    seriesId: null,
    occurrenceDate: null,
    source: { kind: tx.context.threadId ? "chat" : "page", bot_id: tx.context.botId, bot_name: tx.context.botName, thread_id: tx.context.threadId, message_id: tx.context.messageId, said: tx.context.said },
    sourceKey,
    rev: 1,
    createdAt: op.at,
    updatedAt: op.at,
    closedAt: null,
    deletedAt: null,
  });
  if (given.rule) {
    const ends = seriesFields.safeParse(given);
    if (!ends.success) throw new Refused("invalid");
    const { series, dates } = newSeries(tx, newId(), given.rule, row, ends.data);
    const link = { seriesId: series.id, occurrenceDate: series.startDate, ...dates };
    updateTodo(tx.db, id, link);
    row = { ...row, ...link };
    Object.assign(fields, dates);
  }
  tx.rows.set(id, row);
  const after = Object.fromEntries(Object.entries({ ...fields, state: row.state, sort: row.sort }).filter(([, value]) => value !== null));
  record(tx, op, op.kind, id, null, after);
  return { opId: op.opId, status: "applied", todoId: id };
}

function set(tx: Tx, op: TodoOp, row: TodoRow, newId: () => string): TodoOpResult["status"] {
  const { rule, endsOn, leftCount, scope, ...given } = { ...op.fields } as Record<string, unknown>;
  refuseUnbuilt(given);
  const ends = seriesFields.safeParse({ endsOn, leftCount });
  if (!ends.success) throw new Refused("invalid");
  // A time goes with its date, and one the person chose is no longer the default.
  if (given.planDate === null) Object.assign(given, { planTime: null });
  if (given.dueDate === null) Object.assign(given, { dueTime: null });
  if (given.planTime === null) Object.assign(given, { planZone: null });
  if (given.dueTime === null) Object.assign(given, { dueZone: null });
  if ("planTime" in given) given.timeAssumed ??= false;
  if (given.parentId || ("listId" in given && row.parentId && given.parentId !== null)) given.listId = null;
  const merged: Record<string, unknown> = parsed({ ...row, ...given });
  const patch = Object.fromEntries(Object.keys(given).filter((name) => name in merged && !same(merged[name], row[name as keyof TodoRow])).map((name) => [name, merged[name]])) as Partial<TodoRow>;

  checkStale(tx, op, row, Object.keys(patch));
  // Each field goes to the later press, and a closed todo keeps its dates; the other version stays in the history.
  const lost = new Set(Object.keys(patch).filter((name) => changedAfter(tx.db, row.id, name, op.at) || (row.state !== "open" && RESCHEDULES.includes(name))));
  const fields = patch as Record<string, unknown>;
  const after = (name: keyof TodoRow) => (name in patch && !lost.has(name) ? patch[name] : row[name]);
  for (const [name, need] of NEEDS) if (after(name) !== null && after(need) === null) lost.add(name in patch && !lost.has(name) ? name : need);
  if (lost.has("planTime")) lost.add("timeAssumed");
  const beaten = Object.fromEntries(Object.entries(patch).filter(([name]) => lost.has(name)));
  if (Object.keys(beaten).length) {
    record(tx, op, "ignored", row.id, null, beaten);
    for (const name of Object.keys(beaten)) delete fields[name];
    if (!Object.keys(patch).length) return "ignored";
  }
  checkHorizon(tx, patch.planDate, patch.dueDate);
  if (tx.context.actor === "bot" && (patch.note?.length ?? 0) > MAX_BOT_NOTE) throw new Refused("too_long");
  if (patch.parentId) checkParent(tx, patch.parentId, row);
  const parentId = "parentId" in patch ? patch.parentId : row.parentId;
  if (parentId && ["parentId", "planDate", "dueDate"].some((name) => name in patch)) checkStepDates(tx, parentId, { ...row, ...patch });
  if (patch.listId) checkList(tx, patch.listId);
  let series = row.seriesId ? readSeries(tx.db, row.seriesId) : null;
  const moved = [patch.planDate, patch.dueDate].filter((date): date is string => !!date);
  if (series && scope !== "all" && moved.length && parseRule(series.rule)!.basis === "schedule") {
    // This one cannot be moved onto the next: that is what skipping it is for.
    const next = nextOf(series, row.occurrenceDate!, today(tx));
    if (next && moved.some((date) => date >= next)) throw new Refused("not_allowed");
  }
  let applied = change(tx, op, row, patch);
  const updated = readTodo(tx.db, row.id)!;
  // One that was stopped repeats anew, as it is now.
  if (!series || (rule && series.endedAt !== null && updated.state === "open")) {
    if (!rule) return applied ? "applied" : "already";
    const made = newSeries(tx, newId(), rule, updated, ends.data);
    change(tx, op, updated, { seriesId: made.series.id, occurrenceDate: made.series.startDate, ...made.dates });
    return "applied";
  }
  // "All" goes by what was asked for, changed or not; a field that lost to a later press is not carried.
  const asked = Object.keys(given).filter((name) => !(name in beaten));
  if (asked.includes("planDate") || asked.includes("dueDate")) asked.push("hasDue", "leadDays");
  const pick = (from: object, names: readonly string[]) => Object.fromEntries(Object.entries(from).filter(([name]) => names.includes(name)));
  const lasting = scope === "this" ? series.template
    : { ...series.template, ...(scope === "all" ? pick(templateOf(updated), asked) : pick(updated, LASTING.filter((name) => name in patch))) };
  const next: Partial<SeriesRow> = { template: lasting };
  if (ends.data.endsOn !== undefined) { checkHorizon(tx, ends.data.endsOn); next.endsOn = ends.data.endsOn; }
  if (ends.data.leftCount !== undefined) next.leftCount = ends.data.leftCount;
  if (rule === null) next.endedAt = op.at;
  if (rule) {
    next.rule = ruleFrom(rule, updated.dueDate ?? updated.planDate ?? today(tx));
    next.endedAt = null;
  }
  const ended = { ...series, ...next };
  if (ended.endsOn && ended.leftCount !== null) throw new Refused("invalid");
  const changedRule = !!rule && !same(next.rule, series.rule);
  applied = changeSeries(tx, op, series, row.id, next) || applied;
  if (changedRule && updated.state === "open") restart(tx, op, series, row, updated);
  return applied ? "applied" : "already";
}

function move(tx: Tx, op: TodoOp, row: TodoRow, kind: keyof typeof MOVES): TodoOpResult["status"] {
  const { to, from } = MOVES[kind];
  const series = row.seriesId ? readSeries(tx.db, row.seriesId) : null;
  // A repeating todo is skipped or stopped, never just cancelled.
  if (series ? kind === "cancel" : OF_A_SERIES.has(kind)) throw new Refused("invalid");
  const skipTo = kind === "skip_to" ? z.object({ date: z.iso.date() }).safeParse(op.fields).data?.date : undefined;
  if (kind === "skip_to" && !(skipTo && skipTo > row.occurrenceDate!)) throw new Refused("invalid");
  // The day it was done, when that is not today.
  const doneOn = kind === "done" ? z.object({ doneOn: z.iso.date() }).safeParse(op.fields).data?.doneOn : undefined;
  if (doneOn && doneOn > today(tx)) throw new Refused("invalid");
  const closedAt = doneOn && doneOn < today(tx) ? wallInstant(`${doneOn}T12:00`, currentTimeZone()) : op.at;
  if (row.state === to) return "already";
  if (!(from as readonly string[]).includes(row.state) || (row.state === "dismissed" && !row.once)) return "ignored";
  checkStale(tx, op, row, ["state"]);
  if (changedAfter(tx.db, row.id, "state", op.at)) {
    record(tx, op, "ignored", row.id, null, { state: to });
    return "ignored";
  }
  if (series && to === "open") {
    const later = readOccurrences(tx.db, series.id).filter((each) => each.occurrenceDate! > row.occurrenceDate!);
    if (later.some((each) => each.state !== "open")) return "ignored";
    for (const each of later) withdraw(tx, op, each);
    if (followed(tx, row)) return "ignored";
  }
  // Read before this command writes its own: only an end the closing wrote is taken back.
  const revives = !!series && to === "open" && endedWith(tx.db, series.id, row.id, "state");
  if (to !== "open") close(tx, op, row, to, closedAt);
  else {
    change(tx, op, row, { state: to, closedAt: null });
    // Only the steps that ended with their todo come back with it.
    for (const step of readSteps(tx.db, row.id)) {
      if (step.deletedAt === null && step.state === "cancelled" && changedWithParent(tx.db, step.id, row.id, "state")) change(tx, op, step, { state: "open", closedAt: null });
    }
  }
  if (series) {
    // Only what is done counts down.
    const counted = Number(row.state === "done") - Number(to === "done");
    if (series.leftCount !== null && counted) changeSeries(tx, op, series, row.id, { leftCount: Math.max(0, series.leftCount + counted) });
    if (to === "open") {
      if (revives) changeSeries(tx, op, series, row.id, { endedAt: null });
      handOverSeries(tx, op, series);
    } else if (kind === "stop") changeSeries(tx, op, series, row.id, { endedAt: op.at });
    else if (kind !== "unmark") followUp(tx, op, series, { ...row, state: to, closedAt }, skipTo);
  }
  return "applied";
}

function trash(tx: Tx, op: TodoOp, row: TodoRow): TodoOpResult["status"] {
  if (op.kind === "purge") {
    if (row.deletedAt === null) throw new Refused("not_in_trash");
    const steps = readSteps(tx.db, row.id);
    // One taken back out of the trash stands on its own.
    for (const step of steps) if (step.deletedAt === null) change(tx, op, step, { parentId: null });
    for (const each of [row, ...steps.filter((step) => step.deletedAt !== null)]) {
      eraseTodo(tx.db, each.id);
      record(tx, op, "purged", each.id, null, null);
    }
    return "applied";
  }
  const restore = op.kind === "restore";
  if ((row.deletedAt === null) === restore) return "already";
  const deletedAt = restore ? null : op.at;
  if (changedAfter(tx.db, row.id, "deletedAt", op.at)) {
    record(tx, op, "ignored", row.id, null, { deletedAt });
    return "ignored";
  }
  // Deleting the open one stops the series; taking it back starts it again, from today.
  const series = row.seriesId && row.state === "open" ? readSeries(tx.db, row.seriesId) : null;
  const revives = !!series && restore && endedWith(tx.db, series.id, row.id, "deletedAt");
  change(tx, op, row, { deletedAt });
  if (series && (restore ? revives : series.endedAt === null)) changeSeries(tx, op, series, row.id, { endedAt: restore ? null : op.at });
  for (const step of readSteps(tx.db, row.id)) {
    if (restore ? step.deletedAt !== null && changedWithParent(tx.db, step.id, row.id, "deletedAt") : step.deletedAt === null) {
      change(tx, op, step, { deletedAt });
    }
  }
  if (series && restore) resume(tx, op, series, readTodo(tx.db, row.id)!);
  return "applied";
}

/** Takes a snooze back, and the ring it was pressed on returns. One that has rung or been answered since stays. */
function unsnooze(tx: Tx, op: TodoOp, row: TodoRow, event: { before: object | null; after: object }, batchId: string): boolean {
  const snooze = readRing(tx.db, (event.after as { snoozeId: string }).snoozeId), ring = readRing(tx.db, (event.before as { ringId: string }).ringId);
  if (snooze?.state !== "waiting" || !ring || row.state !== "open" || row.deletedAt !== null) return false;
  updateRing(tx.db, snooze.id, { state: "void", answer: "undone", nextAt: null, updatedAt: tx.now });
  updateRing(tx.db, ring.id, { state: "ringing", answer: null, answeredAt: null, answeredBy: null, nextAt: tx.now, updatedAt: tx.now });
  record(tx, op, "ring", row.id, null, null, batchId);
  return true;
}

/** A new batch that puts back each field nothing has changed since; undoing it redoes. */
function undo(tx: Tx, op: TodoOp): TodoOpResult {
  const batchId = (op.fields as { batchId?: unknown } | undefined)?.batchId;
  if (typeof batchId !== "string") throw new Refused("invalid");
  const events = readBatch(tx.db, batchId);
  if (!events.length) throw new Refused("not_found");
  if (events.some((event) => tx.now - event.receivedAt > UNDO_WINDOW_MS)) throw new Refused("undo_expired");
  if (tx.context.actor === "bot" && events.some((event) => (event.actorRef as { threadId?: string }).threadId !== tx.context.threadId)) throw new Refused("not_allowed");

  const kept = new Map<string, string>();
  let changed = false;
  // Occurrences this leaves closed, and the ones it brings back from done or from the trash.
  const held = new Set<string>(), reopened = new Set<string>(), untrashed = new Set<string>();
  events.reverse();
  // A series goes last: its count follows whether the occurrence itself could be put back.
  for (const event of [...events.filter((each) => each.kind !== "series"), ...events.filter((each) => each.kind === "series")]) {
    if (event.kind === "withdrawn") {
      const { no: _no, ...gone } = event.before as TodoRow;
      if (!readTodo(tx.db, gone.id)) {
        addRow(tx, op, gone, batchId);
        changed = true;
      }
      continue;
    }
    if (event.listId) {
      const list = readList(tx.db, event.listId)!;
      const after = event.after as Record<string, unknown>;
      // Undoing a create deletes the list, unless something else was filed in it since.
      const patch = event.before
        ? Object.fromEntries(Object.entries(event.before).filter(([name]) => same(list[name as keyof ListRow], after[name])))
        : list.deletedAt === null && !readFiled(tx.db, list.id).length ? { deletedAt: op.at } : {};
      changed = changeList(tx, op, list, patch, batchId) || changed;
      continue;
    }
    const row = readTodo(tx.db, event.todoId);
    if (!row) continue;
    if (event.kind === "series") {
      const series = readSeries(tx.db, event.seriesId!)!;
      const patch = Object.fromEntries(Object.entries(event.before!).filter(([name]) => same(series[name as keyof SeriesRow], (event.after as Record<string, unknown>)[name])));
      if (held.has(row.id)) delete (patch as Partial<SeriesRow>).leftCount;
      changed = changeSeries(tx, op, series, row.id, patch, batchId) || changed;
      continue;
    }
    if (event.kind === "spawned") {
      // One done or skipped since stays, and so does what it came from.
      if (row.state === "open") {
        withdraw(tx, op, row, batchId);
        changed = true;
      } else kept.set(row.id, row.title);
      continue;
    }
    if (event.kind === "ring") {
      changed = unsnooze(tx, op, row, event, batchId) || changed;
      continue;
    }
    const untouched = (name: string) => same(row[name as keyof TodoRow], valueAfter(tx.db, event, name, row));
    const names = event.before ? Object.keys(event.after) : [...Object.keys(todoFields.shape), "state"];
    const stuck = !!row.seriesId && (event.before as { state?: string } | null)?.state === "open" && followed(tx, row);
    const restorable = names.filter((name) => (GROUPS.find((group) => group.includes(name)) ?? [name]).every(untouched) && !(stuck && (name === "state" || name === "closedAt")));
    const was = event.before as Record<string, unknown> | null;
    const edited = names.some((name) => !restorable.includes(name) && !(was && same(row[name as keyof TodoRow], was[name])));
    if (edited) kept.set(row.id, row.title);
    if (names.includes("state") && !restorable.includes("state")) held.add(row.id);
    if (!event.before) {
      // Undoing a create is a delete, steps and all, unless something was added to it since.
      if (!edited && row.deletedAt === null) {
        for (const step of readSteps(tx.db, row.id)) if (step.deletedAt === null) changed = change(tx, op, step, { deletedAt: op.at }, batchId) || changed;
        changed = change(tx, op, row, { deletedAt: op.at }, batchId) || changed;
        const series = row.seriesId ? readSeries(tx.db, row.seriesId) : null;
        if (series) changeSeries(tx, op, series, row.id, { endedAt: op.at }, batchId);
      }
      continue;
    }
    const patch = Object.fromEntries(restorable.map((name) => [name, was![name]])) as Partial<TodoRow>;
    changed = change(tx, op, row, patch, batchId) || changed;
    if (patch.state === "open") reopened.add(row.id);
    if (patch.deletedAt === null) untrashed.add(row.id);
  }
  // Days may have passed since: the series catches up now, not at midnight.
  for (const id of new Set([...reopened, ...untrashed])) {
    const row = readTodo(tx.db, id);
    if (!row?.seriesId || row.state !== "open" || row.deletedAt !== null) continue;
    const series = readSeries(tx.db, row.seriesId)!;
    if (untrashed.has(id)) resume(tx, op, series, row);
    else handOverSeries(tx, op, series);
  }
  const left = kept.size ? { kept: [...kept.values()].slice(0, 5), keptCount: kept.size } : {};
  return { opId: op.opId, status: changed ? "applied" : "already", ...left };
}

function global(tx: Tx, op: TodoOp): TodoOpResult {
  if (op.kind === "meta_set") {
    const given = settings.safeParse(op.fields ?? {});
    if (!given.success) throw new Refused("unsupported");
    for (const [name, value] of Object.entries(given.data)) writeMeta(tx.db, SETTING_KEYS[name as keyof typeof SETTING_KEYS], value);
  } else if (tx.context.actor === "bot") {
    throw new Refused("not_allowed");
  } else if (op.kind === "hint_dismiss") {
    const given = z.object({ key: z.enum(["legacy_unread", "migrated"]) }).safeParse(op.fields);
    if (!given.success) throw new Refused("unsupported");
    const hint = readMeta(tx.db, `hint:${given.data.key}`) as object | undefined;
    if (!hint) return { opId: op.opId, status: "already" };
    writeMeta(tx.db, `hint:${given.data.key}`, { ...hint, dismissed: true });
  } else if (op.kind === "older_seen") {
    if (!answerMissed(tx.db, tx.now, tx.context.device ?? null)) return { opId: op.opId, status: "already" };
  } else {
    if (readMeta(tx.db, "alerts_halted") !== true) return { opId: op.opId, status: "already" };
    writeMeta(tx.db, "alerts_halted", false);
  }
  record(tx, op, op.kind, null, null, null);
  return { opId: op.opId, status: "applied" };
}

const live = (ring: RingRow) => ring.state === "waiting" || ring.state === "ringing";

function answerRing(tx: Tx, ring: RingRow, answer: string): void {
  updateRing(tx.db, ring.id, { state: "answered", answer, answeredAt: tx.now, answeredBy: tx.context.device ?? null, nextAt: null, updatedAt: tx.now });
}

/** Snooze, close and shown: what the person or a screen did with one ring. */
function ringAnswer(tx: Tx, op: TodoOp, row: TodoRow, ring: RingRow): TodoOpResult["status"] {
  const attempt = op.target?.attempt ?? Math.max(ring.attempt, 1);
  if (op.kind === "shown") {
    // Shown changes nothing anyone has to redraw, so it moves no history.
    const given = shownFields.safeParse(op.fields);
    if (!given.success) throw new Refused("invalid");
    updateRing(tx.db, ring.id, { shownAt: ring.shownAt ?? op.at, shownOn: ring.shownOn ?? given.data.on, shownAttempt: Math.max(ring.shownAttempt ?? 0, attempt) });
    return "applied";
  }
  const missed = row.state === "missed";
  if ((row.state !== "open" && !(missed && op.kind === "close")) || row.deletedAt !== null || ring.state === "void") return "ignored";
  if (ring.state === "answered") return "already";
  if (op.kind === "close") {
    if (!row.insist || missed) answerRing(tx, ring, "close");
    else {
      // Only ever upwards: a late close of an earlier sound leaves the later one closed or ringing as it was.
      const closed = Math.min(attempt, ring.attempt);
      if (closed <= (ring.closedAttempt ?? 0)) return "already";
      updateRing(tx.db, ring.id, { closedAttempt: closed, updatedAt: tx.now });
    }
  } else {
    const given = snoozeFields.safeParse(op.fields);
    if (!given.success) throw new Refused("invalid");
    const dueAt = op.at + given.data.minutes * 60_000;
    answerRing(tx, ring, `snooze${given.data.minutes}`);
    voidSnoozes(tx.db, row.id, "replaced", tx.now);
    insertRing(tx.db, {
      id: op.opId, todoId: row.id, seriesId: row.seriesId, occurrenceDate: row.occurrenceDate, kind: "snooze", def: `snooze:${op.opId}`,
      wall: localWall(dueAt, currentTimeZone()), dueAt, state: "waiting", nextAt: dueAt, createdAt: tx.now, updatedAt: tx.now,
    });
  }
  const undoable = op.kind === "snooze";
  record(tx, op, "ring", row.id, undoable ? { ringId: ring.id } : null, undoable ? { snoozeId: op.opId } : null);
  return "applied";
}

/** "Tomorrow": from a ring it takes a time with it, from a list only the date moves. */
function tomorrow(tx: Tx, op: TodoOp, row: TodoRow, ring: RingRow | null, newId: () => string): TodoOpResult["status"] {
  if (row.state !== "open" || (ring && !live(ring))) return "ignored";
  const zone = currentTimeZone();
  if (!ring) return set(tx, { ...op, fields: { planDate: addDays(localWall(op.at, zone).slice(0, 10), 1), scope: "this" } }, row, newId);
  const { planDate, planTime } = tomorrowSlot(row, op.at, zone);
  // Reminders of its own that name no moment on the new day would leave it silent.
  const rings = planRings({ todos: [{ ...row, planDate, planTime }], series: [], now: tx.now, zone, haltedUntil: null }).some((each) => each.kind === "plan");
  answerRing(tx, ring, "tomorrow");
  record(tx, op, "ring", row.id, null, null);
  set(tx, { ...op, fields: { scope: "this", planDate, planTime, timeAssumed: row.timeAssumed, ...(rings ? {} : { reminders: [...(row.reminders ?? []), { base: "plan", minutes: 0 }] }) } }, row, newId);
  return "applied";
}

type Given = { title?: string; parentId?: string | null; listId?: string | null; planDate?: string | null; planTime?: string | null; dueDate?: string | null; dueTime?: string | null };

/** The open todo that already is what a card's new row would be. */
function sameOpen(tx: Tx, given: Given): TodoRow | undefined {
  const name = sameTitle(given.title ?? "");
  return readTodos(tx.db, null).find((row) => row.state === "open" && row.deletedAt === null && sameTitle(row.title) === name
    && (["parentId", "planDate", "planTime", "dueDate", "dueTime"] as const).every((field) => (row[field] ?? null) === (given[field] ?? null)));
}

/** What a card's new row says differently from the to-do its message made before; null when nothing. The times go
 * together, and a row that names none leaves them. */
function laterCard(made: TodoRow, fields: Given): Record<string, unknown> | null {
  const rest = Object.entries(fields).filter(([name, value]) => name !== "title" && !same(value, made[name as keyof TodoRow]));
  const moved = rest.some(([name, value]) => TIMES.has(name) && value !== null);
  const change = rest.filter(([name]) => moved || !TIMES.has(name));
  return change.length ? Object.fromEntries(change) : null;
}

/** A card's rows as the person kept them, each with the list and the todo above it that it needs. */
function runKept(tx: Tx, card: PendingCard, kept: TodoOp[], at: number, once: (tx: Tx, op: TodoOp) => TodoOpResult[]): { results: TodoOpResult[]; outcome: TodoCardOutcome } {
  const results: TodoOpResult[] = [];
  const titles = new Map<string, string>();
  // An id a card's command makes, and the one that stands for it when that was there already.
  const standsFor = new Map<string, string>();
  const missing = new Map(card.ops.flatMap((op) => (op.kind === "create" && !kept.some((each) => each.opId === op.opId) ? [[op.target!.id!, (op.fields as Given).title ?? ""] as const] : [])));
  for (const each of card.ops.flatMap((op) => kept.filter((other) => other.opId === op.opId))) {
    const id = each.kind === "create" ? undefined : each.target?.id;
    const row = id ? readTodo(tx.db, id) : null;
    const fields = { ...each.fields } as Given;
    const title = fields.title ?? row?.title ?? "";
    titles.set(each.opId, title);
    const skip = (code: "changed" | "parent" | "gone", text: string) => {
      results.push({ opId: each.opId, status: "ignored", code, ...(row ? { todoId: row.id } : {}), text });
      if (each.kind === "create") missing.set(each.target!.id!, title);
    };
    if (row && row.rev !== card.revs[row.id]) { skip(row.deletedAt === null ? "changed" : "gone", `「${row.title}」后来改过，这一条跳过了`); continue; }
    if (fields.parentId) {
      const above = missing.get(fields.parentId);
      if (above !== undefined) { skip("parent", `「${title}」是「${above}」的步骤，那件没记，这一步也跳过了`); continue; }
      fields.parentId = standsFor.get(fields.parentId) ?? fields.parentId;
    }
    if (fields.listId) {
      const list = card.ops.find((op) => op.kind === "list_create" && op.target?.id === fields.listId);
      if (list && !standsFor.has(fields.listId)) {
        const made = once(tx, { ...list, at });
        results.push(...made);
        standsFor.set(fields.listId, made[0]!.todoId!);
      }
      fields.listId = standsFor.get(fields.listId) ?? fields.listId;
    }
    if (each.kind === "create") {
      // An earlier card of the same message made it: what this card says differently moves that to-do.
      const key = card.sourceKeys?.[each.opId];
      const made = key === undefined ? undefined : readTodos(tx.db, null).find((each) => each.sourceKey === key && each.state === "open" && each.deletedAt === null);
      if (made) {
        const change = laterCard(made, fields);
        standsFor.set(each.target!.id!, made.id);
        results.push(...(change ? once(tx, { ...each, kind: "set", target: { id: made.id }, at, fields: change }) : [{ opId: each.opId, status: "already" as const, todoId: made.id }]));
        continue;
      }
      const there = sameOpen(tx, fields);
      if (there) {
        standsFor.set(each.target!.id!, there.id);
        results.push({ opId: each.opId, status: "already", todoId: there.id });
        continue;
      }
    }
    results.push(...once(tx, { ...each, at, ...(each.fields ? { fields } : {}) }));
  }
  const rows = results.filter((result) => titles.has(result.opId));
  const left = rows.filter((result) => result.status !== "applied").map((result) => ({ title: titles.get(result.opId)!,
    code: result.status === "already" ? "done" as const : result.status === "gone" ? "gone" as const : (result.code ?? "changed") as "changed" | "parent" | "gone" }));
  return { results, outcome: { kind: "applied", count: rows.length - left.length, batchId: tx.batchId, ...(left.length ? { kept: left.slice(0, 5) } : {}) } };
}

/** `confirm` and `reject`: the person's press on a card. It settles the whole card, once; a later press is told what the
 * first one did. A confirm's own result comes first, then one for each row it ran. */
function press(tx: Tx, op: TodoOp, once: (tx: Tx, op: TodoOp) => TodoOpResult[]): TodoOpResult[] {
  if (tx.context.actor !== "you") throw new Refused("not_allowed");
  const { messageId, rows } = (op.fields ?? {}) as { messageId?: unknown; rows?: unknown };
  if (typeof messageId !== "string") throw new Refused("invalid");
  let first = false;
  const settled = JSON.parse(withCommandReceipt("todo.card", messageId, () => {
    first = true;
    const found = pendingCard(tx.db, messageId, tx.now);
    if (!found) {
      // Past its seven days, or its commands did not come back with a restore.
      if (!tx.db.prepare("SELECT 1 FROM messages WHERE id = ? AND json_extract(json, '$.todo.kind') = 'confirm'").get(messageId)) throw new Refused("not_found");
      tx.settled.push({ messageId, outcome: { kind: "expired", count: 0 } });
      return "null";
    }
    const { key, card } = found;
    const kept = op.kind === "reject" ? [] : keptRows(card, rows);
    if (!kept) throw new Refused("invalid");
    const as: Tx = { ...tx, context: { actor: "you", device: tx.context.device, botId: card.botId, botName: card.botName, threadId: card.threadId, messageId: card.messageId, said: card.said, sourceKeys: card.sourceKeys } };
    const { results, outcome } = runKept(as, card, kept, op.at, once);
    tx.seq = as.seq;
    tx.db.prepare("DELETE FROM todo_meta WHERE key = ?").run(key);
    tx.settled.push({ messageId, outcome: op.kind === "reject" ? { kind: "rejected", count: 0 } : outcome });
    return JSON.stringify(results);
  }, tx.now).result) as TodoOpResult[] | null;
  if (!settled) return [{ opId: op.opId, status: "rejected", code: "gone", text: "这张卡已经过期" }];
  return [{ opId: op.opId, status: first ? "applied" : "already" }, ...settled];
}

function run(tx: Tx, op: TodoOp, newId: () => string): TodoOpResult {
  if (op.at < tx.now - OFFLINE_WINDOW_MS) throw new Refused("too_old");
  if (tx.context.actor === "bot" && (PERSON_ONLY.has(op.kind) || op.kind === "unmark")) throw new Refused("not_allowed");
  if (op.kind === "undo") return undo(tx, op);
  if (GLOBAL.has(op.kind)) return global(tx, op);
  if (op.kind.startsWith("list_")) {
    if (!op.target?.id) throw new Refused("invalid");
    return listCommand(tx, op, op.target.id);
  }
  if (op.kind !== "create" && op.kind !== "set" && op.kind !== "tomorrow" && !(op.kind in MOVES) && !PERSON_ONLY.has(op.kind) && !RING_ANSWERS.has(op.kind)) throw new Refused("unsupported");
  const ring = op.target?.ringId ? readRing(tx.db, op.target.ringId) : null;
  if (op.target?.ringId && !ring) throw new Refused("not_found");
  if (RING_ANSWERS.has(op.kind) && !ring) throw new Refused("invalid");
  const id = ring?.todoId ?? op.target?.id ?? (op.kind === "create" ? newId() : undefined);
  if (!id) throw new Refused("invalid");
  if (isPurged(tx.db, id)) return { opId: op.opId, status: "gone", todoId: id };
  if (op.kind === "create") return create(tx, op, id, newId);
  const row = readTodo(tx.db, id);
  if (!row) throw new Refused("not_found");
  const result = (status: TodoOpResult["status"]) => ({ opId: op.opId, status, todoId: id });
  if (PERSON_ONLY.has(op.kind)) return result(trash(tx, op, row));
  if (RING_ANSWERS.has(op.kind)) return result(ringAnswer(tx, op, row, ring!));
  // Nothing done to a todo in the trash brings it back.
  if (row.deletedAt !== null) {
    record(tx, op, "ignored", id, null, op.kind === "set" ? op.fields ?? {} : op.kind in MOVES ? { state: MOVES[op.kind as keyof typeof MOVES].to } : {});
    return result("ignored");
  }
  if (op.kind === "set") return result(set(tx, op, row, newId));
  if (op.kind === "tomorrow") return result(tomorrow(tx, op, row, ring, newId));
  if (op.kind === "done" && ring && live(ring)) answerRing(tx, ring, "done");
  return result(move(tx, op, row, op.kind as keyof typeof MOVES));
}

/** What the upgrade has to say, until the person dismisses it. */
function hints(db: DatabaseSync): TodoSync["hints"] {
  return (["legacy_unread", "migrated"] as const).flatMap((kind) => {
    const hint = readMeta(db, `hint:${kind}`) as { count: number; dismissed?: boolean } | undefined;
    return hint && !hint.dismissed ? [{ kind, key: kind, count: hint.count }] : [];
  });
}

export function createTodos({ store, now, newId, changed, applied }: { store: Store; now: () => number; newId: () => string; changed: (todoSeq: number) => void;
  /** After every command, also one that changed nothing anyone has to redraw. */
  applied?: () => void }) {
  /** One receipt per `opId`: a resend answers with the first result and writes nothing. */
  const once = (tx: Tx, op: TodoOp): TodoOpResult[] =>
    [JSON.parse(withCommandReceipt("todo.op", op.opId, () => JSON.stringify(op.kind === "confirm" || op.kind === "reject" ? press(tx, op, once) : run(tx, op, newId)), tx.now).result)].flat() as TodoOpResult[];

  /** A bot's command that has to be asked about is run and taken back, so a bad one is refused and the card shows what
   * would be; then only the card is written. */
  function gate(tx: Tx, ops: TodoOp[]): { result: TodoOpResult[]; card?: ReturnType<typeof holdCard> } | null {
    const done = prepared("SELECT 1 FROM command_receipts WHERE kind = 'todo.op' AND key = ?");
    if (tx.context.actor !== "bot" || ops.every((op) => done.get(op.opId))) return null;
    // The engine sent the same call again.
    const waiting = tx.db.prepare("SELECT value FROM todo_meta WHERE key = ?").get(cardKey(cardOpId(ops))) as { value: string } | undefined;
    if (waiting) return { result: held(tx.db, ops, (JSON.parse(waiting.value) as PendingCard).reason) };
    const decision = decide(tx.db, ops, tx.context);
    if (decision.kind === "run") return null;
    if (!tx.context.threadId) throw new Refused("not_allowed");
    const trial: Tx = { ...tx, rows: new Map() };
    let after: Array<TodoRow | null>;
    tx.db.exec("SAVEPOINT gate");
    try {
      after = ops.flatMap((op) => once(trial, op)).map((result) => (result.todoId ? trial.rows.get(result.todoId) ?? null : null));
    } finally {
      tx.db.exec("ROLLBACK TO gate");
      tx.db.exec("RELEASE gate");
    }
    const card = holdCard(tx.db, ops, tx.context, decision.reason, after, tx.now, currentTimeZone());
    return { result: held(tx.db, ops, decision.reason), card };
  }

  const conversationOf = (messageId: string) => (prepared("SELECT thread_id FROM messages WHERE id = ?").get(messageId) as { thread_id: string } | undefined)?.thread_id;

  /** The message patch that writes an outcome on a card that has none yet. */
  function outcomes(settled: Tx["settled"]) {
    return settled.flatMap(({ messageId, outcome }) => {
      const threadId = conversationOf(messageId);
      const found = threadId ? store.messagesFor(threadId).find((each) => each.id === messageId) : undefined;
      if (!found?.todo || found.todo.outcome) return [];
      return [{ threadId: threadId!, patchId: messageId, message: { role: found.role, kind: found.kind, text: found.text, todo: { ...found.todo, outcome } } }];
    });
  }

  /** Screens and the schedule hear of a change, a new card or a settled one. */
  const announce = (seq: number | undefined) => changed(seq ?? durableTransaction((db) => Number(readMeta(db, "seq") ?? 0)));

  function commit(ops: TodoOp[], batchId: string, context: TodoContext): TodoOpResult[] {
    let seq: number | undefined, carded = false;
    let results: TodoOpResult[];
    try {
      // A press posts no card of its own; it writes on the one already in the chat.
      const pressed = ops.flatMap((op) => {
        const { messageId } = (op.fields ?? {}) as { messageId?: unknown };
        return (op.kind === "confirm" || op.kind === "reject") && typeof messageId === "string" ? conversationOf(messageId) ?? [] : [];
      });
      results = store.commitWithMessages([...pressed, ...(context.threadId && (context.card || context.actor === "bot") ? [context.threadId] : [])], (db) => {
        if (context.actor === "bot" && ops.filter((op) => op.kind === "create").length > MAX_BOT_CREATES) throw new Refused("too_many_at_once");
        const tx: Tx = { db, batchId, context, now: now(), rows: new Map(), settled: [] };
        const message = (card: { threadId: string; text: string; card: TodoCard }) => ({ threadId: card.threadId, message: { role: "bot" as const, kind: "todo" as const, text: card.text, todo: card.card } });
        const stopped = gate(tx, ops);
        if (stopped) seq = tx.seq;
        carded = Boolean(stopped?.card);
        if (stopped) return { result: stopped.result, messages: stopped.card ? [message({ threadId: context.threadId!, ...stopped.card })] : [] };
        const result = ops.flatMap((op) => once(tx, op));
        seq = tx.seq;
        if (seq !== undefined) syncRings(db, tx.now, currentTimeZone());
        const card = tx.rows.size ? context.card?.(result, [...tx.rows.values()]) : null;
        const patches = outcomes(tx.settled);
        carded = patches.length > 0;
        return { result, messages: [...(card ? [message(card)] : []), ...patches] };
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return ops.map((op) => (op.opId === error.result?.opId ? error.result : { opId: op.opId, status: "rejected", code: error.code }));
    }
    if (seq !== undefined || carded) announce(seq);
    return results;
  }

  return {
    /** At a new day: each series whose next one is due gets it, and what was still open counts as missed. */
    handOver(zone: string): boolean {
      let seq: number | undefined;
      store.commitWithMessages([], (db) => {
        const at = now();
        const tx: Tx = { db, batchId: newId(), context: { actor: "system" }, now: at, rows: new Map(), settled: [] };
        for (const series of readLiveSeries(db)) handOverSeries(tx, { opId: newId(), at, kind: "missed" }, series);
        seq = tx.seq;
        if (seq !== undefined) syncRings(db, at, zone);
        return { result: null, messages: [] };
      });
      if (seq !== undefined) changed(seq);
      return seq !== undefined;
    },

    /** Cards past their seven days lose what they would have written; true when there were any. */
    expireCards(at: number): boolean {
      const old = durableTransaction((db) => oldCards(db, at));
      if (!old.length) return false;
      const messageOf = prepared("SELECT id FROM messages WHERE thread_id = ? AND json_extract(json, '$.todo.items[0].opId') = ?");
      const settled = old.flatMap(({ threadId, opId }) => messageOf.all(threadId, opId).map((row) => ({ messageId: String(row.id), outcome: { kind: "expired" as const, count: 0 } })));
      store.commitWithMessages(old.map((each) => each.threadId), (db) => {
        for (const { opId } of old) db.prepare("DELETE FROM todo_meta WHERE key = ?").run(cardKey(opId));
        return { result: null, messages: outcomes(settled) };
      });
      return true;
    },

    /** Lays the ring rows out again: a new day brings new rounds in range, a new zone new instants. */
    /** True, with the sequence moved on, when a ring came into range or left it, or the zone `moved`. */
    replan(zone: string, moved: boolean): boolean {
      return durableTransaction((db) => {
        const laid = () => JSON.stringify(waitingRings(db)), before = laid();
        syncRings(db, now(), zone);
        if (!moved && laid() === before) return false;
        insertEvent(db, { opId: newId(), batchId: newId(), kind: "replan", todoId: null, at: now(), receivedAt: now(), actor: "system", actorRef: {}, before: null, after: null });
        return true;
      });
    },

    apply(request: TodoOpsRequest, context: TodoContext): TodoOpResult[] {
      if (request.ops.length > MAX_OPS) return request.ops.map((op) => ({ opId: op.opId, status: "rejected", code: "too_many_at_once" }));
      // The sender's clock may be off: `sentAt` says by how much, and no press lands in the future.
      const arrived = now();
      const ops = request.ops.map((op) => ({ ...op, at: Math.min(op.at + (arrived - request.sentAt), arrived) }));
      // A batch stands or falls as one; without a batch id each op is its own.
      const results = request.batchId ? commit(ops, request.batchId, context) : ops.flatMap((op) => commit([op], newId(), context));
      applied?.();
      return results;
    },

    /** Everything, unless `since` is a point of this `epoch` that the history still reaches. */
    sync(since?: number, epoch?: string): Omit<TodoSync, "alerts"> {
      return durableTransaction((db) => {
        initMeta(db, "epoch", newId());
        const current = String(readMeta(db, "epoch"));
        const seq = Number(readMeta(db, "seq") ?? 0);
        const from = since !== undefined && epoch === current && since <= seq ? since : null;
        const until = (key: "rings_paused_until" | "hide_content_until") => pausedUntil(db, key, now(), currentTimeZone()) ?? undefined;
        const ringsPausedUntil = until("rings_paused_until"), halted = readMeta(db, "alerts_halted") === true;
        return {
          epoch: current, seq, full: from === null, personZone: currentTimeZone(), serverNow: now(),
          todos: readTodos(db, from).map((row) => (row.state === "open" && row.sourceKey ? { ...row, source: { ...row.source, message_id: sourceMessage(db, row) } } : row)), series: readAllSeries(db), lists: readLists(db), deleted: readPurged(db, from),
          rings: halted ? [] : waitingRings(db), ringsThrough: "",
          ...(halted ? { ringsHalted: { reason: "restored" as const } } : ringsPausedUntil ? { ringsHalted: { reason: "paused" as const, until: ringsPausedUntil } } : {}),
          settings: { ringsPausedUntil, hideContentUntil: until("hide_content_until") }, stuck: [], daily: { morningStopped: false, wrapupQuiet: false }, phones: [], hints: hints(db),
        };
      });
    },

    /** One page, latest first. `before` is the previous page's `next`. */
    history(view: "done" | "trash" | "item", todoId: string, before?: string): { items: object[]; next: string | null } {
      const cursor = before?.split(":").map(Number);
      const page = <T extends object>(rows: T[], next: (last: T) => string) =>
        ({ items: rows.slice(0, PAGE), next: rows.length > PAGE ? next(rows[PAGE - 1]!) : null });
      return durableTransaction((db) => {
        if (view === "item") return page(readHistory(db, todoId, cursor?.[0] ?? Number.MAX_SAFE_INTEGER, PAGE + 1), (last) => String(last.seq));
        const [at, no] = cursor ?? [Number.MAX_SAFE_INTEGER, 0];
        return page(readPast(db, view, [at!, no!], PAGE + 1), (last) => `${view === "done" ? last.closedAt : last.deletedAt}:${last.no}`);
      });
    },
  };
}
