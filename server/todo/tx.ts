// What every writer of todos shares inside one transaction.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type { TodoCard, TodoCardOutcome, TodoOp, TodoOpResult } from "../../shared/todo.ts";
import { validZone } from "../host/check-back-time.ts";
import { currentTimeZone } from "../time-zone.ts";
import { localWall } from "./rings.ts";
import { insertEvent, insertTodo, readSteps, updateTodo, voidSnoozes, type TodoRow } from "./rows.ts";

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
  /** `source_key` for each new row, by the op that makes it. */
  sourceKeys?: Record<string, string>;
  input?: { via: "typed" | "voice" | "pasted" | "image" | "file" | "forwarded"; admitted: boolean };
  reads?: { outsideNow: boolean; silencesGuarded: boolean };
  /** The to-dos of the saved card the person replied to. */
  replied?: string[];
  card?: (results: TodoOpResult[], rows: TodoRow[]) => { threadId: string; card: TodoCard; text: string } | null;
}

const date = z.iso.date().nullable();
const time = z.iso.time({ precision: -1 }).nullable();
const zone = z.string().refine(validZone).nullable();
const base = z.enum(["plan", "due"]);
const reminder = z.union([
  z.object({ base, minutes: z.number().int().min(0).max(1440) }),
  z.object({ base, days: z.number().int().min(0).max(30), time: z.iso.time({ precision: -1 }) }),
  z.object({ at: z.iso.datetime({ local: true }) }),
]);
export const todoFields = z.object({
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
export class Refused extends Error {
  readonly code: RefusalCode;
  /** Set when one op is the reason and has its own answer. */
  readonly result: TodoOpResult | undefined;
  constructor(code: RefusalCode, result?: TodoOpResult) {
    super(code);
    this.code = code;
    this.result = result;
  }
}

// Fields of a plan and of a due date; changing either is a reschedule.
export const PLAN = ["planDate", "planTime", "planZone", "timeAssumed"];
export const DUE = ["dueDate", "dueTime", "dueZone"];
export const RESCHEDULES = [...PLAN, ...DUE];

/** One transaction's work: its history's latest `seq` and the rows it left, for the card. */
export interface Tx { db: DatabaseSync; batchId: string; context: TodoContext; now: number; rows: Map<string, TodoRow>; seq?: number;
  /** Cards this transaction settled, each to be written onto its message. */
  settled: Array<{ messageId: string; outcome: TodoCardOutcome }> }

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function record(tx: Tx, op: TodoOp, kind: string, todoId: string | null, before: object | null, after: object | null, undoes?: string, seriesId?: string, listId?: string): void {
  const { device, botId, threadId, turnId } = tx.context;
  tx.seq = insertEvent(tx.db, {
    opId: op.opId, batchId: tx.batchId, kind, todoId, at: op.at, receivedAt: tx.now, actor: tx.context.actor,
    actorRef: { device, botId, threadId, turnId }, before, after, undoes, seriesId, listId,
  });
}

/** The fields `patch` would change, as they were and as they will be; nothing when it changes none. */
export function diff<T extends object>(row: T, patch: Partial<T>): { before: Partial<T>; after: Partial<T> } | null {
  const names = (Object.keys(patch) as Array<keyof T>).filter((name) => !same(row[name], patch[name]));
  const pick = (from: Partial<T>) => Object.fromEntries(names.map((name) => [name, from[name] ?? null])) as Partial<T>;
  return names.length ? { before: pick(row), after: pick(patch) } : null;
}

/** Writes the fields that differ, with what they were. */
export function change(tx: Tx, op: TodoOp, row: TodoRow, patch: Partial<TodoRow>, undoes?: string): boolean {
  const changed = diff(row, patch);
  if (!changed) return false;
  const stamped = { ...changed.after, rev: row.rev + 1, updatedAt: op.at };
  updateTodo(tx.db, row.id, stamped);
  if (Object.keys(changed.after).some((name) => RESCHEDULES.includes(name) || name === "insist" || name === "once" || name === "reminders")) voidSnoozes(tx.db, row.id, "elsewhere", tx.now);
  tx.rows.set(row.id, { ...row, ...stamped });
  record(tx, op, op.kind, row.id, changed.before, changed.after, undoes);
  return true;
}

/** Closes a todo; its unfinished steps end with it. */
export function close(tx: Tx, op: TodoOp, row: TodoRow, state: TodoRow["state"], closedAt = op.at): void {
  change(tx, op, row, { state, closedAt });
  for (const step of readSteps(tx.db, row.id)) {
    if (step.deletedAt === null && step.state === "open") change(tx, op, step, { state: "cancelled", closedAt: op.at });
  }
}

export function checkHorizon(tx: Tx, ...dates: Array<string | null | undefined>): void {
  const horizon = new Date(tx.now);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + 10);
  const last = horizon.toISOString().slice(0, 10);
  if (dates.some((date) => (date ?? "") > last)) throw new Refused("too_far");
}

export const today = (tx: Tx) => localWall(tx.now, currentTimeZone()).slice(0, 10);

/** The row and its place in the history, for one made here or brought back. */
export function addRow(tx: Tx, op: TodoOp, row: Omit<TodoRow, "no">, undoes?: string): TodoRow {
  const made = insertTodo(tx.db, row);
  tx.rows.set(made.id, made);
  const after = Object.fromEntries(Object.entries(made).filter(([name, value]) => value !== null && (name in todoFields.shape || name === "state")));
  record(tx, op, "spawned", made.id, null, after, undoes, made.seriesId ?? undefined);
  return made;
}
