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
  seriesId?: string | null;
  listId?: string | null;
}

const JSON_FIELDS = new Set(["reminders", "source", "links", "actorRef", "before", "after", "rule", "template"]);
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

export interface SeriesRow {
  id: string;
  rule: object;
  startDate: string;
  template: object;
  endsOn: string | null;
  /** How many more times it is to be done. */
  leftCount: number | null;
  endedAt: number | null;
  rev: number;
  createdAt: number;
  updatedAt: number;
}

export function readSeries(db: DatabaseSync, id: string): SeriesRow | null {
  const row = db.prepare("SELECT * FROM todo_series WHERE id = ?").get(id);
  return row ? decode<SeriesRow>(row) : null;
}

/** Every repeat, ended ones too: their past todos still name them. */
export function readAllSeries(db: DatabaseSync): SeriesRow[] {
  return db.prepare("SELECT * FROM todo_series").all().map((row) => decode<SeriesRow>(row));
}

export function readLiveSeries(db: DatabaseSync): SeriesRow[] {
  return db.prepare("SELECT * FROM todo_series WHERE ended_at IS NULL").all().map((row) => decode<SeriesRow>(row));
}

export function insertSeries(db: DatabaseSync, row: SeriesRow): void {
  insert(db, "todo_series", row);
}

export function updateSeries(db: DatabaseSync, id: string, patch: Partial<SeriesRow>): void {
  update(db, "todo_series", id, patch);
}

/** By the day the rule set, earliest first. */
export function readOccurrences(db: DatabaseSync, seriesId: string): TodoRow[] {
  return db.prepare("SELECT * FROM todos WHERE series_id = ? ORDER BY occurrence_date").all(seriesId).map((row) => decode<TodoRow>(row));
}

export function deleteTodo(db: DatabaseSync, id: string): void {
  db.prepare("DELETE FROM todos WHERE id = ?").run(id);
}

export interface ListRow { id: string; name: string; sort: number; rev: number; createdAt: number; updatedAt: number; deletedAt: number | null }

export function readList(db: DatabaseSync, id: string): ListRow | null {
  const row = db.prepare("SELECT * FROM todo_lists WHERE id = ?").get(id);
  return row ? decode<ListRow>(row) : null;
}

/** The ones not deleted, in order. */
export function readLists(db: DatabaseSync): ListRow[] {
  return db.prepare("SELECT * FROM todo_lists WHERE deleted_at IS NULL ORDER BY sort, id").all().map((row) => decode<ListRow>(row));
}

export function insertList(db: DatabaseSync, row: ListRow): void {
  insert(db, "todo_lists", row);
}

export function updateList(db: DatabaseSync, id: string, patch: Partial<ListRow>): void {
  update(db, "todo_lists", id, patch);
}

export function readFiled(db: DatabaseSync, listId: string): TodoRow[] {
  return db.prepare("SELECT * FROM todos WHERE list_id = ?").all(listId).map((row) => decode<TodoRow>(row));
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

/** The message a to-do came from: for an automation's report or a brief, the newest one in the chat. */
export function sourceMessage(db: DatabaseSync, { source, sourceKey }: Pick<TodoRow, "source" | "sourceKey">): string | undefined {
  const key = sourceKey?.match(/^report:(.+):[^:]+$/)?.[1];
  if (!source.thread_id || !key) return source.message_id;
  const newest = (where: string, ...values: string[]) => (db.prepare(`SELECT id FROM messages WHERE thread_id = ? AND ${where} ORDER BY at DESC LIMIT 1`).get(source.thread_id!, ...values) as { id: string } | undefined)?.id;
  return key === "brief" ? newest("kind = 'widget' AND json_extract(json, '$.serverCard') IS NOT NULL") : newest("json_extract(json, '$.automation.routineId') = ?", key);
}

export function readPurged(db: DatabaseSync, since: number | null): string[] {
  // One withdrawn may have been made again since.
  return db.prepare("SELECT DISTINCT todo_id FROM todo_events WHERE kind IN ('purged', 'withdrawn') AND seq > ? AND todo_id NOT IN (SELECT id FROM todos)").all(since ?? 0).map((row) => String(row.todo_id));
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
  return db.prepare("SELECT * FROM todo_events WHERE batch_id = ? AND (todo_id IS NOT NULL OR list_id IS NOT NULL) AND (after IS NOT NULL OR kind = 'withdrawn') AND kind <> 'ignored' ORDER BY seq").all(batchId).map((row) => decode(row));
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

/** Whether `seriesId` was last ended by the very command that last changed `name` on `todoId`, one other than `stop`. */
export function endedWith(db: DatabaseSync, seriesId: string, todoId: string, name: "state" | "deletedAt"): boolean {
  type Own = { op_id: string; kind: string; undoes: string | null };
  const own = db.prepare("SELECT op_id, kind, undoes FROM todo_events WHERE todo_id = ? AND kind <> 'ignored' AND json_type(after, ?) IS NOT NULL ORDER BY seq DESC LIMIT 1").get(todoId, `$.${name}`) as Own | undefined;
  // An undone and redone command is still the command it was.
  let first = own;
  while (first?.undoes) first = db.prepare("SELECT op_id, kind, undoes FROM todo_events WHERE todo_id = ? AND batch_id = ? AND kind <> 'series' LIMIT 1").get(todoId, first.undoes) as Own | undefined;
  const end = db.prepare("SELECT op_id FROM todo_events WHERE series_id = ? AND kind = 'series' AND json_type(after, '$.endedAt') = 'integer' ORDER BY seq DESC LIMIT 1").get(seriesId) as { op_id: string } | undefined;
  return !!own && first?.kind !== "stop" && own.op_id === end?.op_id;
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
  db.prepare("UPDATE command_receipts SET result = json_remove(result, '$.text', '$.kept') WHERE kind = 'todo.op' AND (json_type(result, '$.text') IS NOT NULL OR json_type(result, '$.kept') IS NOT NULL)").run();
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
