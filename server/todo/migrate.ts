// Reminders set under the old check_back tool, and popups it left unanswered, become to-dos. The old rows stay in
// `check-backs.json`, which only createCheckBacks writes, until their to-do is handled, so an older version still rings them.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";

import { CHECK_BACK_FILE } from "../host/check-backs.ts";
import { validZone } from "../host/check-back-time.ts";
import { readListFile } from "../list-file.ts";
import { durableTransaction } from "../message-db.ts";
import type { createTodos } from "./apply.ts";
import { localWall, planRings } from "./rings.ts";
import { insertRing, readMeta, readTodo, writeMeta, type TodoRow } from "./rows.ts";

const id = z.string().min(1).max(200);
const reminderRow = z.object({ id, botId: id, threadId: id, remind: z.literal(true), note: z.string().min(1), dueAt: z.number(), zone: z.string().optional(), lineMessageId: id.optional() });
const popup = z.object({ id, title: z.string(), body: z.string(), botId: id, threadId: id });
const MINUTE = 60_000;

export interface TodoMigrationDeps {
  dataDir: string;
  todos: Pick<ReturnType<typeof createTodos>, "apply">;
  now: () => number;
  zone: () => string;
  botName?: (botId: string) => string | undefined;
  /** Takes handled rows out of `check-backs.json`. */
  forget(ids: ReadonlySet<string>): void;
  /** The reminder a chat line promised is this to-do now. */
  moved?(threadId: string, messageId: string, todoId: string): void;
  /** Rings or hints changed outside a command. */
  changed(): void;
  log?: (line: string) => void;
}

interface Reminder { key: string; botId: string; threadId: string; text: string; dueAt: number; zone: string }
interface Kept { todoId: string; plan: string }

/** The first 200 UTF-16 units, the most a title holds, cut between characters as a person sees them. */
function titleOf(text: string): string {
  let title = "";
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (title.length + segment.length > 200) break;
    title += segment;
  }
  return title.trim();
}

const planOf = (todo: Pick<TodoRow, "planDate" | "planTime" | "planZone">) => `${todo.planDate} ${todo.planTime} ${todo.planZone}`;

export function migrateReminders(deps: TodoMigrationDeps) {
  /** Rows of the old file that have a to-do and are not handled yet, by their old id. */
  const pending = new Map<string, Kept>();

  /** Stores one reminder as a to-do with its ring; null when it is not safely stored. Safe to repeat. */
  function keep(reminder: Reminder): Kept | null {
    try {
      return take(reminder);
    } catch (error) {
      deps.log?.(`todo: could not take over reminder ${reminder.key}: ${String(error)}`);
      return null;
    }
  }

  function take(reminder: Reminder): Kept | null {
    const mine = deps.zone(), zone = validZone(reminder.zone) && reminder.zone !== mine ? reminder.zone : null;
    const [planDate, planTime] = localWall(reminder.dueAt, zone ?? mine).split("T") as [string, string];
    const title = titleOf(reminder.text.replace(/\s*[\r\n]+\s*/g, " ").trim());
    const opId = `legacy:${reminder.key}`, at = deps.now();
    const [result] = deps.todos.apply(
      { sentAt: at, ops: [{ opId, at, kind: "create", target: { id: randomUUID() }, fields: { title, note: title === reminder.text ? "" : reminder.text, planDate, planTime, planZone: zone } }] },
      { actor: "system", botId: reminder.botId, botName: deps.botName?.(reminder.botId), threadId: reminder.threadId, sourceKeys: { [opId]: reminder.key } },
    );
    if (!result?.todoId || (result.status !== "applied" && result.status !== "already")) {
      deps.log?.(`todo: could not take over reminder ${reminder.key}: ${result?.code ?? result?.status}`);
      return null;
    }
    ensureRing(result.todoId, reminder.dueAt);
    return { todoId: result.todoId, plan: `${planDate} ${planTime} ${zone}` };
  }

  /** The command lays out only rings still to come, on the minute: the old instant is put back, and a past one rings. */
  function ensureRing(todoId: string, dueAt: number): void {
    durableTransaction((db) => {
      const todo = readTodo(db, todoId), at = deps.now();
      if (!todo || todo.state !== "open" || todo.deletedAt !== null) return;
      if (db.prepare("SELECT 1 FROM todo_rings WHERE todo_id = ?").get(todoId)) {
        db.prepare("UPDATE todo_rings SET due_at = ?1, next_at = ?1 WHERE todo_id = ?2 AND state = 'waiting' AND ?1 - due_at BETWEEN 1 AND ?3").run(dueAt, todoId, MINUTE - 1);
        return;
      }
      const [ring] = planRings({ todos: [todo], series: [], now: Math.floor(dueAt / MINUTE) * MINUTE - 1, zone: deps.zone(), haltedUntil: null });
      if (ring) insertRing(db, { id: ring.id, todoId, seriesId: null, occurrenceDate: null, kind: ring.kind, def: ring.def, wall: ring.wall, zone: ring.zone, dueAt, state: "waiting", nextAt: dueAt, createdAt: at, updatedAt: at });
    });
  }

  function hint(kind: "migrated" | "legacy_unread", count: number): void {
    durableTransaction((db) => {
      const before = readMeta(db, `hint:${kind}`) as { dismissed?: boolean } | undefined;
      writeMeta(db, `hint:${kind}`, { ...before, count });
    });
  }

  /** Shown, moved, finished, cancelled or deleted: the old version must not ring it again. */
  function settle(): void {
    if (!pending.size) return;
    try {
      const done = durableTransaction((db) => [...pending].filter(([, kept]) => {
        const todo = readTodo(db, kept.todoId);
        return !todo || todo.state !== "open" || todo.deletedAt !== null || planOf(todo) !== kept.plan
          || db.prepare("SELECT 1 FROM todo_rings WHERE todo_id = ? AND (shown_at IS NOT NULL OR state = 'answered')").get(todo.id) !== undefined;
      }).map(([key]) => key));
      if (!done.length) return;
      deps.forget(new Set(done));
      for (const key of done) pending.delete(key);
    } catch (error) {
      deps.log?.(`todo: could not drop handled reminders: ${String(error)}`);
    }
  }

  /** Never throws: the schedulers start after it. */
  function run(): void {
    try {
      takeOver();
    } catch (error) {
      deps.log?.(`todo: could not take over the old reminders: ${String(error)}`);
    }
  }

  function takeOver(): void {
    const read = readListFile(join(deps.dataDir, CHECK_BACK_FILE), "checkBacks");
    if (read === "unreadable") {
      hint("legacy_unread", 1);
      return deps.changed();
    }
    let left = 0;
    for (const candidate of read.rows) {
      const row = reminderRow.safeParse(candidate);
      if (!row.success) {
        if ((candidate as { remind?: unknown } | null)?.remind === true) left++;
        continue;
      }
      const { id: old, botId, threadId, note, dueAt, zone, lineMessageId } = row.data;
      const kept = keep({ key: `check-back:${old}`, botId, threadId, text: note, dueAt, zone: zone ?? deps.zone() });
      if (!kept) { left++; continue; }
      pending.set(old, kept);
      if (lineMessageId) deps.moved?.(threadId, lineMessageId, kept.todoId);
    }
    if (left) hint("legacy_unread", left);
    else durableTransaction((db) => db.prepare("DELETE FROM todo_meta WHERE key = 'hint:legacy_unread'").run());
    const taken = durableTransaction((db) => Number(db.prepare("SELECT count(*) AS n FROM todos WHERE source_key LIKE 'check-back:%'").get()!.n));
    if (taken) hint("migrated", taken);
    settle();
    deps.changed();
  }

  /** Popups the desktop still holds. Returns the ids now stored, which are the ones it may forget. */
  function popups(given: unknown): string[] {
    run();
    const ids = (Array.isArray(given) ? given : []).flatMap((candidate) => {
      const parsed = popup.safeParse(candidate);
      if (!parsed.success) return [];
      const { id: old, title, body, botId, threadId } = parsed.data, text = body.trim() ? body : title;
      try {
        // Only the occurrence that already came due and still waits is the one this popup shows.
        const merged = durableTransaction((db) => db.prepare(`SELECT 1 FROM todos t JOIN todo_rings r ON r.todo_id = t.id
          WHERE t.source_key LIKE 'check-back:%' AND t.state = 'open' AND t.deleted_at IS NULL AND r.state IN ('waiting', 'ringing') AND r.due_at <= ?
          AND json_extract(t.source, '$.thread_id') = ? AND CASE WHEN t.note = '' THEN t.title ELSE t.note END = ?`).get(deps.now(), threadId, text) !== undefined);
        return merged || keep({ key: `legacy-popup:${old}`, botId, threadId, text, dueAt: deps.now(), zone: deps.zone() }) ? [old] : [];
      } catch (error) {
        deps.log?.(`todo: could not take over popup ${old}: ${String(error)}`);
        return [];
      }
    });
    if (ids.length) deps.changed();
    return ids;
  }

  return { run, popups, settle };
}
