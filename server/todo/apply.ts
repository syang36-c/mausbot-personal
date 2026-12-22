// The one writer of todos: a command's rows, history, receipt and card commit together or not at all.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type { TodoCard, TodoOp, TodoOpsRequest, TodoOpResult, TodoSync } from "../../shared/todo.ts";
import { validZone } from "../host/check-back-time.ts";
import { durableTransaction, withCommandReceipt } from "../message-db.ts";
import type { Store } from "../store.ts";
import { currentTimeZone } from "../time-zone.ts";
import { addDays, localWall, planRings, syncRings, tomorrowSlot } from "./rings.ts";
import { answerMissed, changedAfter, changedWithParent, eraseTodo, initMeta, insertEvent, insertTodo, isPurged, personChangedSince, readBatch, readHistory, readMeta, readPast, readPurged, readTodos, readSteps, readTodo, insertRing, readRing, updateRing, updateTodo, voidSnoozes, valueAfter, writeMeta, type RingRow, type TodoRow } from "./rows.ts";

/** Filled in by the server only, never from the request. */
export interface TodoContext {
  actor: "you" | "bot" | "system";
  device?: string;
  botId?: string;
  /** The bot's display name at the time, kept after the bot is gone. */
  botName?: string;
  threadId?: string;
  /** The person's message that said it. */
  messageId?: string;
  turnId?: string;
  seenSeq?: number;
  /** The person's own words this turn, compared with `quoted`, the line the bot cites. */
  said?: string;
  quoted?: string;
  input?: { via: "typed" | "voice" | "pasted" | "image" | "file" | "forwarded"; admitted: boolean };
  reads?: { outsideNow: boolean; silencesGuarded: boolean };
  card?: (results: TodoOpResult[], rows: TodoRow[]) => { threadId: string; card: TodoCard; text: string } | null;
}

// todo-system-design/1-model.md §9
const MAX_OPS = 50;
const MAX_OPEN_FOR_BOT = 2000;
const MAX_BOT_CREATES = 20;
const MAX_BOT_NOTE = 1000;
const MAX_STEPS = 50;
const PAGE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNDO_WINDOW_MS = 30 * DAY_MS;
// An offline press older than its receipt is kept could be replayed.
const OFFLINE_WINDOW_MS = 60 * DAY_MS;

const date = z.iso.date().nullable();
const time = z.iso.time({ precision: -1 }).nullable();
const zone = z.string().refine(validZone).nullable();
const base = z.enum(["plan", "due"]);
const reminder = z.union([
  z.object({ base, minutes: z.number().int().min(0).max(1440) }),
  z.object({ base, days: z.number().int().min(0).max(30), time: z.iso.time({ precision: -1 }) }),
  z.object({ at: z.iso.datetime({ local: true }) }),
]);
const todoFields = z.object({
  title: z.string().transform((title) => title.replace(/\s*[\r\n]+\s*/g, " ").trim()).pipe(z.string().min(1).max(200)),
  note: z.string().max(4000).default(""),
  parentId: z.string().nullable().default(null),
  listId: z.string().nullable().default(null),
  sort: z.number().optional(),
  planDate: date.default(null),
  planTime: time.default(null),
  planZone: zone.default(null),
  timeAssumed: z.boolean().default(false),
  dueDate: date.default(null),
  dueTime: time.default(null),
  dueZone: zone.default(null),
  reminders: z.array(reminder).max(5).nullable().default(null),
  loud: z.enum(["full", "banner", "alarm"]).default("full"),
  insist: z.boolean().default(false),
  once: z.boolean().default(false),
  askFrom: date.default(null),
  links: z.array(z.object({ kind: z.enum(["url", "kb", "event", "thread", "mail", "file"]), ref: z.string(), title: z.string() })).default([]),
}).refine((todo) => (todo.planDate || !todo.planTime) && (todo.dueDate || !todo.dueTime))
  .refine((todo) => (todo.planTime || !todo.planZone) && (todo.dueTime || !todo.dueZone));

/** Each surface has its own words for these. */
type RefusalCode = "invalid" | "empty_title" | "too_long" | "too_far" | "too_old" | "too_many_open" | "too_many_at_once" | "too_many_steps" | "too_many_reminders" | "not_found" | "not_allowed" | "not_in_trash" | "undo_expired" | "stale" | "unsupported";

/** Thrown inside the transaction, so nothing of the batch it belongs to stays. */
class Refused extends Error {
  readonly code: RefusalCode;
  /** Set when one op is the reason and has its own answer. */
  readonly result: TodoOpResult | undefined;
  constructor(code: RefusalCode, result?: TodoOpResult) {
    super(code);
    this.code = code;
    this.result = result;
  }
}

const PERSON_ONLY = new Set(["delete", "restore", "purge"]);
// Commands on the list as a whole, with no todo of their own.
const GLOBAL = new Set(["alerts_enable", "meta_set", "older_seen"]);
// Answers to a ring, which leave the todo itself as it is.
const RING_ANSWERS = new Set(["snooze", "close", "shown"]);
const wall = z.iso.datetime({ local: true, precision: -1 }).nullable().optional();
const settings = z.strictObject({ ringsPausedUntil: wall, hideContentUntil: wall });
const SETTING_KEYS = { ringsPausedUntil: "rings_paused_until", hideContentUntil: "hide_content_until" } as const;
const snoozeFields = z.object({ minutes: z.number().int().min(1).max(1440) });
const shownFields = z.object({ on: z.enum(["desktop", "web", "phone"]) });
// Fields that only make sense together: an undo puts back all of a group or none of it.
const PLAN = ["planDate", "planTime", "planZone", "timeAssumed"], DUE = ["dueDate", "dueTime", "dueZone"];
const RESCHEDULES = [...PLAN, ...DUE];
const GROUPS = [PLAN, DUE, ["state", "closedAt"]];
// A field and the one it cannot stand without; the zone comes twice because losing the date also loses the time.
const NEEDS = [["planZone", "planTime"], ["planTime", "planDate"], ["planZone", "planTime"], ["dueZone", "dueTime"], ["dueTime", "dueDate"], ["dueZone", "dueTime"]] as const;
// The state each command leads to, and from where (1-model.md §3).
const MOVES = {
  done: { to: "done", from: ["open", "missed", "cancelled"] },
  cancel: { to: "cancelled", from: ["open"] },
  reopen: { to: "open", from: ["done", "cancelled", "dismissed"] },
} as const;

/** One transaction's work: its history's latest `seq` and the rows it left, for the card. */
interface Tx { db: DatabaseSync; batchId: string; context: TodoContext; now: number; rows: Map<string, TodoRow>; seq?: number }

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function record(tx: Tx, op: TodoOp, kind: string, todoId: string | null, before: object | null, after: object | null, undoes?: string): void {
  const { device, botId, threadId, turnId } = tx.context;
  tx.seq = insertEvent(tx.db, {
    opId: op.opId, batchId: tx.batchId, kind, todoId, at: op.at, receivedAt: tx.now, actor: tx.context.actor,
    actorRef: { device, botId, threadId, turnId }, before, after, undoes,
  });
}

/** Writes the fields that differ, with what they were. */
function change(tx: Tx, op: TodoOp, row: TodoRow, patch: Partial<TodoRow>, undoes?: string): boolean {
  const names = (Object.keys(patch) as Array<keyof TodoRow>).filter((name) => !same(row[name], patch[name]));
  if (!names.length) return false;
  const pick = (from: Partial<TodoRow>) => Object.fromEntries(names.map((name) => [name, from[name] ?? null]));
  const stamped = { ...pick(patch), rev: row.rev + 1, updatedAt: op.at } as Partial<TodoRow>;
  updateTodo(tx.db, row.id, stamped);
  if (names.some((name) => RESCHEDULES.includes(name) || name === "insist" || name === "once" || name === "reminders")) voidSnoozes(tx.db, row.id, "elsewhere", tx.now);
  tx.rows.set(row.id, { ...row, ...stamped });
  record(tx, op, op.kind, row.id, pick(row), pick(patch), undoes);
  return true;
}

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

function checkHorizon(tx: Tx, ...dates: Array<string | null | undefined>): void {
  const horizon = new Date(tx.now);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 10);
  const last = horizon.toISOString().slice(0, 10);
  if (dates.some((date) => (date ?? "") > last)) throw new Refused("too_far");
}

function checkSteps(tx: Tx, parentId: string): void {
  if (readSteps(tx.db, parentId).filter((step) => step.deletedAt === null).length >= MAX_STEPS) throw new Refused("too_many_steps");
}

function refuseUnbuilt(given: object): void {
  if (["rule", "endsOn", "leftCount", "steps", "scope"].some((name) => name in given)) throw new Refused("unsupported");
}

function parsed(given: object): z.infer<typeof todoFields> {
  const result = todoFields.safeParse(given);
  if (result.success) return result.data;
  const { path: [name], code } = result.error.issues[0]!;
  throw new Refused(name === "title" && code === "too_small" ? "empty_title" : name === "reminders" && code === "too_big" ? "too_many_reminders" : code === "too_big" ? "too_long" : "invalid");
}

function create(tx: Tx, op: TodoOp, id: string): TodoOpResult {
  const given = op.fields ?? {};
  refuseUnbuilt(given);
  const fields = parsed(given);
  if (readTodo(tx.db, id)) return { opId: op.opId, status: "already", todoId: id };

  checkHorizon(tx, fields.planDate, fields.dueDate);
  if (tx.context.actor === "bot") {
    const open = tx.db.prepare("SELECT count(*) AS n FROM todos WHERE state = 'open' AND deleted_at IS NULL").get() as { n: number };
    if (open.n >= MAX_OPEN_FOR_BOT) throw new Refused("too_many_open");
    if (fields.note.length > MAX_BOT_NOTE) throw new Refused("too_long");
  }
  if (fields.parentId) checkSteps(tx, fields.parentId);

  const row = insertTodo(tx.db, {
    ...fields,
    id,
    state: "open",
    sort: fields.sort ?? op.at,
    seriesId: null,
    occurrenceDate: null,
    source: { kind: tx.context.threadId ? "chat" : "page", bot_id: tx.context.botId, bot_name: tx.context.botName, thread_id: tx.context.threadId, message_id: tx.context.messageId, said: tx.context.said },
    sourceKey: null,
    rev: 1,
    createdAt: op.at,
    updatedAt: op.at,
    closedAt: null,
    deletedAt: null,
  });
  tx.rows.set(id, row);
  const after = Object.fromEntries(Object.entries({ ...fields, state: row.state, sort: row.sort }).filter(([, value]) => value !== null));
  record(tx, op, op.kind, id, null, after);
  return { opId: op.opId, status: "applied", todoId: id };
}

function set(tx: Tx, op: TodoOp, row: TodoRow): TodoOpResult["status"] {
  const given: Record<string, unknown> = { ...op.fields };
  refuseUnbuilt(given);
  // A time goes with its date, and one the person chose is no longer the default.
  if (given.planDate === null) Object.assign(given, { planTime: null });
  if (given.dueDate === null) Object.assign(given, { dueTime: null });
  if (given.planTime === null) Object.assign(given, { planZone: null });
  if (given.dueTime === null) Object.assign(given, { dueZone: null });
  if ("planTime" in given) given.timeAssumed ??= false;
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
  if (patch.parentId) {
    if (patch.parentId === row.id) throw new Refused("invalid");
    checkSteps(tx, patch.parentId);
  }
  return change(tx, op, row, patch) ? "applied" : "already";
}

function move(tx: Tx, op: TodoOp, row: TodoRow, kind: keyof typeof MOVES): TodoOpResult["status"] {
  const { to, from } = MOVES[kind];
  if (row.state === to) return "already";
  if (!(from as readonly string[]).includes(row.state) || (row.state === "dismissed" && !row.once)) return "ignored";
  checkStale(tx, op, row, ["state"]);
  if (changedAfter(tx.db, row.id, "state", op.at)) {
    record(tx, op, "ignored", row.id, null, { state: to });
    return "ignored";
  }
  change(tx, op, row, { state: to, closedAt: to === "open" ? null : op.at });
  // Unfinished steps end with their todo, and only those come back with it.
  for (const step of readSteps(tx.db, row.id)) {
    if (step.deletedAt !== null) continue;
    if (to !== "open" && step.state === "open") change(tx, op, step, { state: "cancelled", closedAt: op.at });
    if (to === "open" && step.state === "cancelled" && changedWithParent(tx.db, step.id, row.id, "state")) change(tx, op, step, { state: "open", closedAt: null });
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
  change(tx, op, row, { deletedAt });
  for (const step of readSteps(tx.db, row.id)) {
    if (restore ? step.deletedAt !== null && changedWithParent(tx.db, step.id, row.id, "deletedAt") : step.deletedAt === null) {
      change(tx, op, step, { deletedAt });
    }
  }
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

  const all = new Set<string>();
  const kept = new Map<string, string>();
  let changed = false;
  for (const event of events.reverse()) {
    const row = readTodo(tx.db, event.todoId);
    if (!row) continue;
    all.add(row.id);
    if (event.kind === "ring") {
      changed = unsnooze(tx, op, row, event, batchId) || changed;
      continue;
    }
    const untouched = (name: string) => same(row[name as keyof TodoRow], valueAfter(tx.db, event, name, row));
    const names = event.before ? Object.keys(event.after) : [...Object.keys(todoFields.shape), "state"];
    const restorable = names.filter((name) => (GROUPS.find((group) => group.includes(name)) ?? [name]).every(untouched));
    const edited = restorable.length < names.length;
    if (edited) kept.set(row.id, row.title);
    if (!event.before) {
      // Undoing a create is a delete, steps and all, unless something was added to it since.
      if (!edited && row.deletedAt === null) {
        for (const step of readSteps(tx.db, row.id)) if (step.deletedAt === null) changed = change(tx, op, step, { deletedAt: op.at }, batchId) || changed;
        changed = change(tx, op, row, { deletedAt: op.at }, batchId) || changed;
      }
      continue;
    }
    const before = event.before as Record<string, unknown>;
    const patch = Object.fromEntries(restorable.map((name) => [name, before[name]])) as Partial<TodoRow>;
    changed = change(tx, op, row, patch, batchId) || changed;
  }
  const text = kept.size ? `${all.size} 件恢复 ${all.size - kept.size} 件，${[...kept.values()].map((title) => `「${title}」`).join("")}后来又改过` : undefined;
  return { opId: op.opId, status: changed ? "applied" : "already", text };
}

function global(tx: Tx, op: TodoOp): TodoOpResult {
  if (op.kind === "meta_set") {
    const given = settings.safeParse(op.fields ?? {});
    if (!given.success) throw new Refused("unsupported");
    for (const [name, value] of Object.entries(given.data)) writeMeta(tx.db, SETTING_KEYS[name as keyof typeof SETTING_KEYS], value);
  } else if (tx.context.actor === "bot") {
    throw new Refused("not_allowed");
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
  if (row.state !== "open" || row.deletedAt !== null || ring.state === "void") return "ignored";
  if (ring.state === "answered") return "already";
  if (op.kind === "close") {
    if (!row.insist) answerRing(tx, ring, "close");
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
function tomorrow(tx: Tx, op: TodoOp, row: TodoRow, ring: RingRow | null): TodoOpResult["status"] {
  if (row.state !== "open" || (ring && !live(ring))) return "ignored";
  const zone = currentTimeZone();
  if (!ring) return set(tx, { ...op, fields: { planDate: addDays(localWall(op.at, zone).slice(0, 10), 1) } }, row);
  const { planDate, planTime } = tomorrowSlot(row, op.at, zone);
  // Reminders of its own that name no moment on the new day would leave it silent.
  const rings = planRings({ todos: [{ ...row, planDate, planTime }], series: [], now: tx.now, zone, haltedUntil: null }).some((each) => each.kind === "plan");
  answerRing(tx, ring, "tomorrow");
  record(tx, op, "ring", row.id, null, null);
  set(tx, { ...op, fields: { planDate, planTime, timeAssumed: row.timeAssumed, ...(rings ? {} : { reminders: [...(row.reminders ?? []), { base: "plan", minutes: 0 }] }) } }, row);
  return "applied";
}

function run(tx: Tx, op: TodoOp, newId: () => string): TodoOpResult {
  if (op.at < tx.now - OFFLINE_WINDOW_MS) throw new Refused("too_old");
  if (tx.context.actor === "bot" && PERSON_ONLY.has(op.kind)) throw new Refused("not_allowed");
  if (op.kind === "undo") return undo(tx, op);
  if (GLOBAL.has(op.kind)) return global(tx, op);
  if (op.kind !== "create" && op.kind !== "set" && op.kind !== "tomorrow" && !(op.kind in MOVES) && !PERSON_ONLY.has(op.kind) && !RING_ANSWERS.has(op.kind)) throw new Refused("unsupported");
  const ring = op.target?.ringId ? readRing(tx.db, op.target.ringId) : null;
  if (op.target?.ringId && !ring) throw new Refused("not_found");
  if (RING_ANSWERS.has(op.kind) && !ring) throw new Refused("invalid");
  const id = ring?.todoId ?? op.target?.id ?? (op.kind === "create" ? newId() : undefined);
  if (!id) throw new Refused("invalid");
  if (isPurged(tx.db, id)) return { opId: op.opId, status: "gone", todoId: id };
  if (op.kind === "create") return create(tx, op, id);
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
  if (op.kind === "set") return result(set(tx, op, row));
  if (op.kind === "tomorrow") return result(tomorrow(tx, op, row, ring));
  if (op.kind === "done" && ring && live(ring)) answerRing(tx, ring, "done");
  return result(move(tx, op, row, op.kind as keyof typeof MOVES));
}

export function createTodos({ store, now, newId, changed }: { store: Store; now: () => number; newId: () => string; changed: (todoSeq: number) => void }) {
  /** One receipt per `opId`: a resend answers with the first result and writes nothing. */
  const once = (tx: Tx, op: TodoOp) =>
    JSON.parse(withCommandReceipt("todo.op", op.opId, () => JSON.stringify(run(tx, op, newId)), tx.now).result) as TodoOpResult;

  function commit(ops: TodoOp[], batchId: string, context: TodoContext): TodoOpResult[] {
    let seq: number | undefined;
    let results: TodoOpResult[];
    try {
      results = store.commitWithMessages(context.threadId && context.card ? [context.threadId] : [], (db) => {
        if (context.actor === "bot" && ops.filter((op) => op.kind === "create").length > MAX_BOT_CREATES) throw new Refused("too_many_at_once");
        const tx: Tx = { db, batchId, context, now: now(), rows: new Map() };
        const result = ops.map((op) => once(tx, op));
        seq = tx.seq;
        if (seq !== undefined) syncRings(db, tx.now, currentTimeZone());
        const card = tx.rows.size ? context.card?.(result, [...tx.rows.values()]) : null;
        return { result, messages: card ? [{ threadId: card.threadId, message: { role: "bot" as const, kind: "todo" as const, text: card.text, todo: card.card } }] : [] };
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return ops.map((op) => (op.opId === error.result?.opId ? error.result : { opId: op.opId, status: "rejected", code: error.code }));
    }
    if (seq !== undefined) changed(seq);
    return results;
  }

  return {
    /** Lays the ring rows out again: a new day brings new rounds in range, a new zone new instants. */
    replan(zone: string): void {
      durableTransaction((db) => syncRings(db, now(), zone));
    },

    apply(request: TodoOpsRequest, context: TodoContext): TodoOpResult[] {
      if (request.ops.length > MAX_OPS) return request.ops.map((op) => ({ opId: op.opId, status: "rejected", code: "too_many_at_once" }));
      // The sender's clock may be off: `sentAt` says by how much, and no press lands in the future.
      const arrived = now();
      const ops = request.ops.map((op) => ({ ...op, at: Math.min(op.at + (arrived - request.sentAt), arrived) }));
      // A batch stands or falls as one; without a batch id each op is its own.
      if (request.batchId) return commit(ops, request.batchId, context);
      return ops.flatMap((op) => commit([op], newId(), context));
    },

    /** Everything, unless `since` is a point of this `epoch` that the history still reaches. */
    sync(since?: number, epoch?: string): Omit<TodoSync, "alerts"> {
      return durableTransaction((db) => {
        initMeta(db, "epoch", newId());
        const current = String(readMeta(db, "epoch"));
        const seq = Number(readMeta(db, "seq") ?? 0);
        const from = since !== undefined && epoch === current && since <= seq ? since : null;
        return {
          epoch: current, seq, full: from === null, personZone: currentTimeZone(), serverNow: now(),
          todos: readTodos(db, from), series: [], lists: [], deleted: readPurged(db, from),
          rings: [], ringsThrough: "",
          settings: {}, stuck: [], daily: { morningStopped: false, wrapupQuiet: false }, phones: [], hints: [],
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
