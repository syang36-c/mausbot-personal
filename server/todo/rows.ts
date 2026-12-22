// Todo rows on the connection of the transaction in progress. Columns are snake_case, everything outside is camelCase.
import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export interface TodoRow {
  no: number;
  id: string;
  title: string;
  note: string;
  state: "proposed" | "open" | "done" | "cancelled" | "missed" | "dismissed";
  parentId: string | null;
  listId: string | null;
  sort: number;
  planDate: string | null;
  planTime: string | null;
  planZone: string | null;
  timeAssumed: boolean;
  dueDate: string | null;
  dueTime: string | null;
  dueZone: string | null;
  reminders: object[] | null;
  loud: "full" | "banner" | "alarm";
  insist: boolean;
  once: boolean;
  askFrom: string | null;
  seriesId: string | null;
  occurrenceDate: string | null;
  source: { kind: string; bot_id?: string; bot_name?: string; thread_id?: string; message_id?: string; said?: string };
  sourceKey: string | null;
  links: Array<{ kind: string; ref: string; title: string }>;
  rev: number;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  deletedAt: number | null;
}

export interface TodoEvent {
  seq: number;
  opId: string;
  batchId: string;
  kind: string;
  todoId: string | null;
  at: number;
  receivedAt: number;
  actor: string;
  actorRef: object;
  before: object | null;
  after: object | null;
  undoes?: string;
}

const JSON_FIELDS = new Set(["reminders", "source", "links", "actorRef", "before", "after"]);
const FLAGS = new Set(["timeAssumed", "insist", "once"]);
const column = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const field = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

function encode(name: string, value: unknown): SQLInputValue {
  return value === null || value === undefined ? null : JSON_FIELDS.has(name) ? JSON.stringify(value) : FLAGS.has(name) ? Number(value) : value as SQLInputValue;
}

function insert(db: DatabaseSync, table: string, values: object): number {
  const entries = Object.entries(values);
  return Number(db.prepare(`INSERT INTO ${table}(${entries.map(([name]) => column(name)).join(", ")}) VALUES (${entries.map(() => "?").join(", ")})`)
    .run(...entries.map(([name, value]) => encode(name, value))).lastInsertRowid);
}

function decode<T>(row: object): T {
  return Object.fromEntries(Object.entries(row).map(([name, value]) => {
    const key = field(name);
    return [key, value === null ? null : JSON_FIELDS.has(key) ? JSON.parse(String(value)) : FLAGS.has(key) ? value === 1 : value];
  })) as T;
}

export function readTodo(db: DatabaseSync, id: string): TodoRow | null {
  const row = db.prepare("SELECT * FROM todos WHERE id = ?").get(id);
  return row ? decode<TodoRow>(row) : null;
}

export function readSteps(db: DatabaseSync, parentId: string): TodoRow[] {
  return db.prepare("SELECT * FROM todos WHERE parent_id = ? ORDER BY sort, no").all(parentId).map((row) => decode<TodoRow>(row));
}

/** The ones that can still ring. */
export function readOpenTodos(db: DatabaseSync): TodoRow[] {
  return db.prepare("SELECT * FROM todos WHERE state = 'open' AND deleted_at IS NULL").all().map((row) => decode<TodoRow>(row));
}

export function updateTodo(db: DatabaseSync, id: string, patch: Partial<TodoRow>): void {
  update(db, "todos", id, patch);
}

function update(db: DatabaseSync, table: string, id: string, patch: object): void {
  const entries = Object.entries(patch);
  db.prepare(`UPDATE ${table} SET ${entries.map(([name]) => `${column(name)} = ?`).join(", ")} WHERE id = ?`)
    .run(...entries.map(([name, value]) => encode(name, value)), id);
}

export function readMeta(db: DatabaseSync, key: string): unknown {
  const row = db.prepare("SELECT value FROM todo_meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : undefined;
}

export function initMeta(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare("INSERT OR IGNORE INTO todo_meta(key, value) VALUES (?, ?)").run(key, JSON.stringify(value));
}

export function writeMeta(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare("INSERT INTO todo_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
}

export interface RingRow {
  id: string;
  todoId: string;
  kind: string;
  def: string;
  wall: string;
  dueAt: number;
  state: "waiting" | "ringing" | "answered" | "void";
  attempt: number;
  closedAttempt: number | null;
  shownAt: number | null;
  shownOn: string | null;
  shownAttempt: number | null;
}

export function readRing(db: DatabaseSync, id: string): RingRow | null {
  const row = db.prepare("SELECT * FROM todo_rings WHERE id = ?").get(id);
  return row ? decode<RingRow>(row) : null;
}

export function updateRing(db: DatabaseSync, id: string, patch: object): void {
  update(db, "todo_rings", id, patch);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Never drawn on any screen, and due more than a day ago: only counted. */
export const missedLongAgo = (ring: { shownAt: number | null; dueAt: number }, now: number) => ring.shownAt === null && now - ring.dueAt > DAY_MS;

/** The person saw how many `missedLongAgo` there are; true when there were any. */
export function answerMissed(db: DatabaseSync, now: number, device: string | null): boolean {
  return db.prepare("UPDATE todo_rings SET state = 'answered', answer = 'older', answered_at = ?1, answered_by = ?2, next_at = NULL, updated_at = ?1 WHERE state = 'ringing' AND shown_at IS NULL AND due_at < ?3")
    .run(now, device, now - DAY_MS).changes > 0;
}

export function insertRing(db: DatabaseSync, row: object): void {
  insert(db, "todo_rings", row);
}

/** A snooze stands for the plan it was pressed on; it goes when that changes. */
export function voidSnoozes(db: DatabaseSync, todoId: string, answer: string, now: number): void {
  db.prepare("UPDATE todo_rings SET state = 'void', answer = ?, next_at = NULL, updated_at = ? WHERE todo_id = ? AND kind = 'snooze' AND state IN ('waiting', 'ringing')").run(answer, now, todoId);
}

/** Every row, or with `since` the ones a later history entry touched. */
export function readTodos(db: DatabaseSync, since: number | null): TodoRow[] {
  const rows = since === null
    ? db.prepare("SELECT * FROM todos ORDER BY no").all()
    : db.prepare("SELECT * FROM todos WHERE id IN (SELECT todo_id FROM todo_events WHERE seq > ?) ORDER BY no").all(since);
  return rows.map((row) => decode<TodoRow>(row));
}

export function readPurged(db: DatabaseSync, since: number | null): string[] {
  return db.prepare("SELECT todo_id FROM todo_events WHERE kind = 'purged' AND seq > ?").all(since ?? 0).map((row) => String(row.todo_id));
}

/** Done or trashed todos, latest first, starting after the cursor `[time, no]`. */
export function readPast(db: DatabaseSync, view: "done" | "trash", before: [number, number], limit: number): TodoRow[] {
  const at = view === "done" ? "closed_at" : "deleted_at";
  const where = view === "done" ? "state IN ('done', 'cancelled') AND deleted_at IS NULL" : "deleted_at IS NOT NULL";
  return db.prepare(`SELECT * FROM todos WHERE ${where} AND (${at}, no) < (?, ?) ORDER BY ${at} DESC, no DESC LIMIT ?`)
    .all(...before, limit).map((row) => decode<TodoRow>(row));
}

export function readHistory(db: DatabaseSync, todoId: string, before: number, limit: number): Array<Pick<TodoEvent, "seq" | "at" | "actor" | "kind" | "before" | "after" | "batchId">> {
  return db.prepare("SELECT seq, at, actor, kind, before, after, batch_id FROM todo_events WHERE todo_id = ? AND seq < ? AND kind <> 'ring' ORDER BY seq DESC LIMIT ?")
    .all(todoId, before, limit).map((row) => decode(row));
}

/** The changes a batch made, in order. */
export function readBatch(db: DatabaseSync, batchId: string): Array<TodoEvent & { todoId: string; after: object }> {
  return db.prepare("SELECT * FROM todo_events WHERE batch_id = ? AND todo_id IS NOT NULL AND after IS NOT NULL AND kind <> 'ignored' ORDER BY seq").all(batchId).map((row) => decode(row));
}

/** What `name` was right after `event`: its own value, else what the next change of it replaced, else what it still is. */
export function valueAfter(db: DatabaseSync, event: { seq: number; todoId: string; after: object }, name: string, row: TodoRow): unknown {
  if (name in event.after) return (event.after as Record<string, unknown>)[name];
  const next = db.prepare("SELECT before FROM todo_events WHERE todo_id = ? AND seq > ? AND kind <> 'ignored' AND json_type(after, ?) IS NOT NULL ORDER BY seq LIMIT 1").get(event.todoId, event.seq, `$.${name}`) as { before: string } | undefined;
  return next ? (JSON.parse(next.before) as Record<string, unknown>)[name] : row[name as keyof TodoRow];
}

/** Whether the latest change of `name` on a step came from the same command as one on its parent. */
export function changedWithParent(db: DatabaseSync, stepId: string, parentId: string, name: "state" | "deletedAt"): boolean {
  const last = db.prepare("SELECT op_id FROM todo_events WHERE todo_id = ? AND kind <> 'ignored' AND json_type(after, ?) IS NOT NULL ORDER BY seq DESC LIMIT 1").get(stepId, `$.${name}`) as { op_id: string } | undefined;
  return !!last && !!db.prepare("SELECT 1 FROM todo_events WHERE todo_id = ? AND op_id = ?").get(parentId, last.op_id);
}

/** Whether a command changed `name` with a press later than `at`. The system's own changes settle nothing. */
export function changedAfter(db: DatabaseSync, todoId: string, name: string, at: number): boolean {
  return !!db.prepare("SELECT 1 FROM todo_events WHERE todo_id = ? AND actor <> 'system' AND kind <> 'ignored' AND at > ? AND json_type(after, ?) IS NOT NULL").get(todoId, at, `$.${name}`);
}

/** Whether the person changed `name` after history entry `seq`. */
export function personChangedSince(db: DatabaseSync, todoId: string, name: string, seq: number): boolean {
  return !!db.prepare("SELECT 1 FROM todo_events WHERE todo_id = ? AND actor = 'you' AND kind <> 'ignored' AND seq > ? AND json_type(after, ?) IS NOT NULL").get(todoId, seq, `$.${name}`);
}

export function isPurged(db: DatabaseSync, id: string): boolean {
  return !!db.prepare("SELECT 1 FROM todo_events WHERE todo_id = ? AND kind = 'purged'").get(id);
}

/** The row goes; its history keeps no field of it, and no saved answer the words that may name it. */
export function eraseTodo(db: DatabaseSync, id: string): void {
  db.prepare("DELETE FROM todos WHERE id = ?").run(id);
  db.prepare("UPDATE todo_events SET before = NULL, after = NULL WHERE todo_id = ?").run(id);
  db.prepare("UPDATE command_receipts SET result = json_remove(result, '$.text') WHERE kind = 'todo.op' AND json_type(result, '$.text') IS NOT NULL").run();
}

export function insertTodo(db: DatabaseSync, row: Omit<TodoRow, "no">): TodoRow {
  return { no: insert(db, "todos", row), ...row };
}

/** Appends to the history and moves `todo_meta.seq` with it. */
export function insertEvent(db: DatabaseSync, event: Omit<TodoEvent, "seq">): number {
  const seq = insert(db, "todo_events", event);
  db.prepare("INSERT INTO todo_meta(key, value) VALUES ('seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(seq));
  return seq;
}
