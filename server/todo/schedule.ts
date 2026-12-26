// The one scheduler of the todo list (todo-system-design/6-reliability.md §5). A ring is committed as `ringing` before
// anything is sent, so a crash in between shows it again.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { startDueTimer, type DueTimer } from "../due-timer.ts";
import { durableTransaction, prepared } from "../message-db.ts";
import type { createTodos } from "./apply.ts";
import { addDays, localWall, soundsFor, wallInstant } from "./rings.ts";
import { insertEvent, readOpenTodos, readTodo, updateTodo } from "./rows.ts";

export interface TodoScheduleDeps {
  todos: ReturnType<typeof createTodos>;
  now: () => number;
  zone: () => string;
  /** Send what is ringing now; called after it is stored. */
  onChange: () => void;
  log: (line: string) => void;
  daily?: { tick(): void; nextDueAt(): number | null };
}

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
const PAGE = 200;
const MAX_FAILURES = 5;
const DAWN = "04:00";
const KEEP_TRASH_MS = 30 * DAY_MS;
const KEEP_HISTORY_MS = 90 * DAY_MS;

interface DueRing { id: string; todo_id: string; def: string; wall: string; due_at: number; state: string; attempt: number; next_at: number }

const halted = () => !!prepared("SELECT 1 FROM todo_meta WHERE key = 'alerts_halted' AND value = 'true'").get();

function ringEvent(db: DatabaseSync, todoId: string, ringId: string, now: number): void {
  insertEvent(db, { opId: randomUUID(), batchId: ringId, kind: "ring", todoId, at: now, receivedAt: now, actor: "system", actorRef: {}, before: null, after: null });
}

/** Moves one due row on; true when what is ringing changed. */
function ringOne(db: DatabaseSync, ring: DueRing, now: number): boolean {
  const todo = readTodo(db, ring.todo_id);
  if (!todo || (todo.state !== "open" && todo.state !== "missed") || todo.deletedAt !== null) {
    db.prepare("UPDATE todo_rings SET state = 'void', answer = 'elsewhere', next_at = NULL, updated_at = ? WHERE id = ?").run(now, ring.id);
    ringEvent(db, ring.todo_id, ring.id, now);
    return true;
  }
  // A newer ring of the same to-do, read in the same page, has taken its place.
  if (ring.state === "ringing" && !db.prepare("SELECT 1 FROM todo_rings WHERE id = ? AND state = 'ringing'").get(ring.id)) return false;
  // Sounds slept through are one sound.
  const sounds = todo.state === "missed" ? [0] : soundsFor(todo, ring);
  const attempt = sounds.filter((minutes) => ring.due_at + minutes * MINUTE <= now).length;
  const later = sounds[attempt];
  const next = later === undefined ? null : ring.due_at + later * MINUTE;
  if (ring.state === "ringing" && attempt <= ring.attempt) {
    db.prepare("UPDATE todo_rings SET next_at = ? WHERE id = ?").run(next, ring.id);
    return false;
  }
  db.prepare("UPDATE todo_rings SET state = 'ringing', attempt = ?, next_at = ?, sent_at = ?, updated_at = ? WHERE id = ?").run(attempt, next, now, now, ring.id);
  // One to-do rings as one row: its newest ring takes the place of whichever was still up.
  db.prepare("UPDATE todo_rings SET state = 'void', answer = 'replaced', next_at = NULL, updated_at = ? WHERE todo_id = ? AND state = 'ringing' AND id <> ? AND due_at <= ?").run(now, ring.todo_id, ring.id, ring.due_at);
  // Of a series' missed occurrences only the latest stays on screen, and the next ring takes its place.
  if (todo.seriesId) {
    db.prepare(`UPDATE todo_rings SET state = 'void', answer = 'replaced', next_at = NULL, updated_at = ? WHERE state = 'ringing' AND due_at < ?
      AND todo_id IN (SELECT id FROM todos WHERE series_id = ? AND state = 'missed')`).run(now, ring.due_at, todo.seriesId);
  }
  ringEvent(db, ring.todo_id, ring.id, now);
  return true;
}

/** "Remind me" todos that were shown and whose day is over are put away. One never shown stays, to be shown late. */
function collectOnce(at: number, zone: string): boolean {
  return durableTransaction((db) => {
    const today = localWall(at, zone).slice(0, 10);
    let changed = false;
    for (const todo of readOpenTodos(db).filter((each) => each.once)) {
      if (db.prepare("SELECT 1 FROM todo_rings WHERE todo_id = ? AND state = 'waiting'").get(todo.id)) continue;
      const last = db.prepare("SELECT shown_at FROM todo_rings WHERE todo_id = ? AND state IN ('ringing', 'answered') ORDER BY due_at DESC LIMIT 1").get(todo.id) as { shown_at: number | null } | undefined;
      if (!last?.shown_at || localWall(last.shown_at, zone).slice(0, 10) >= today) continue;
      updateTodo(db, todo.id, { state: "dismissed", closedAt: at, updatedAt: at, rev: todo.rev + 1 });
      db.prepare("UPDATE todo_rings SET state = 'void', answer = 'expired', next_at = NULL, updated_at = ? WHERE todo_id = ? AND state = 'ringing'").run(at, todo.id);
      insertEvent(db, { opId: randomUUID(), batchId: todo.id, kind: "dismissed", todoId: todo.id, at, receivedAt: at, actor: "system", actorRef: {}, before: { state: todo.state, closedAt: null }, after: { state: "dismissed", closedAt: at } });
      changed = true;
    }
    return changed;
  });
}

export function createTodoSchedule({ todos, now, zone, onChange, log, daily }: TodoScheduleDeps) {
  let timer: DueTimer | null = null;
  let ticking = false;
  /** The day and whether its small hours are over, as the words on what rings were last sent for. */
  let worded = "";
  let plannedDate = "", plannedZone = "";
  const failures = new Map<string, number>();
  const wording = () => { const wall = localWall(now(), zone()); return `${wall.slice(0, 10)} ${zone()} ${wall.slice(11) >= DAWN}`; };
  const isRinging = () => !halted() && !!prepared("SELECT 1 FROM todo_rings WHERE state = 'ringing'").get();
  const today = () => localWall(now(), zone()).slice(0, 10);

  /** Turns due rows to `ringing`, a page a transaction, walking by position so that a failing row cannot hold it. */
  function ringDue(at: number): boolean {
    if (halted()) return false;
    let changed = false;
    let after: [number, string] = [Number.MIN_SAFE_INTEGER, ""];
    for (;;) {
      const page = durableTransaction((db) => {
        const due = db.prepare("SELECT id, todo_id, def, wall, due_at, state, attempt, next_at FROM todo_rings WHERE state IN ('waiting', 'ringing') AND next_at <= ? AND (next_at, id) > (?, ?) ORDER BY next_at, id LIMIT ?")
          .all(at, ...after, PAGE) as unknown as DueRing[];
        for (const ring of due) {
          db.exec("SAVEPOINT ring");
          try {
            changed = ringOne(db, ring, at) || changed;
            failures.delete(ring.id);
          } catch (error) {
            db.exec("ROLLBACK TO ring");
            const failed = (failures.get(ring.id) ?? 0) + 1;
            failures.set(ring.id, failed);
            db.prepare("UPDATE todo_rings SET next_at = ? WHERE id = ?").run(failed < MAX_FAILURES ? at + MINUTE : null, ring.id);
            if (failed >= MAX_FAILURES) log(`todo ring ${ring.id} failed ${failed} times and is left alone: ${String(error)}`);
          }
          db.exec("RELEASE ring");
        }
        return due;
      });
      if (page.length < PAGE) return changed;
      after = [page.at(-1)!.next_at, page.at(-1)!.id];
    }
  }

  /** True when a card stopped being pressable, which every screen has to hear of. */
  function cleanup(at: number): boolean {
    const expired = prepared("SELECT id FROM todos WHERE deleted_at <= ?").all(at - KEEP_TRASH_MS).map((row) => String(row.id));
    for (let start = 0; start < expired.length; start += 50) {
      const ops = expired.slice(start, start + 50).map((id) => ({ opId: randomUUID(), at, kind: "purge", target: { id } }));
      todos.apply({ batchId: randomUUID(), sentAt: at, ops }, { actor: "system" });
    }
    prepared("DELETE FROM command_receipts WHERE kind = 'todo.op' AND at <= ?").run(at - KEEP_HISTORY_MS);
    prepared("DELETE FROM todo_rings WHERE state IN ('answered', 'void') AND updated_at <= ?").run(at - KEEP_HISTORY_MS);
    prepared("DELETE FROM todo_log WHERE at <= ?").run(at - KEEP_HISTORY_MS);
    return todos.expireCards(at);
  }

  function run(): void {
    ticking = true;
    try {
      const at = now();
      let changed = false;
      // At start, at each new day and in a new zone: the daily cleanup, and the rows laid out again.
      if (today() !== plannedDate || zone() !== plannedZone) {
        const date = today(), mine = zone();
        try {
          changed = cleanup(at);
          changed = collectOnce(at, mine) || changed;
          changed = todos.handOver(mine) || changed;
          changed = todos.replan(mine, plannedZone !== "" && mine !== plannedZone) || changed;
          plannedDate = date;
          plannedZone = mine;
        } catch (error) {
          log(`todo daily upkeep failed: ${String(error)}`);
        }
      }
      changed = ringDue(at) || changed;
      // A card nobody pressed by its earliest time raises one banner; it still writes nothing.
      changed = prepared("UPDATE todo_meta SET value = json_set(value, '$.noticed', json('true')) WHERE key LIKE 'confirm:%' AND json_extract(value, '$.noticed') IS NULL AND json_extract(value, '$.dueAt') <= ?").run(at).changes > 0 || changed;
      daily?.tick();
      // What rang before a restart is sent again, and so is what rings when "yesterday" or "tomorrow" on it means another day.
      if (wording() !== worded) {
        worded = wording();
        changed ||= isRinging();
      }
      if (changed) onChange();
    } finally {
      ticking = false;
    }
  }

  /** When the next ring or daily card is due, for whoever must wake the computer for it. */
  function nextDueAt(): number | null {
    const ring = halted() ? null : (prepared("SELECT min(next_at) AS at FROM todo_rings WHERE state IN ('waiting', 'ringing')").get() as { at: number | null }).at;
    const card = (prepared("SELECT min(json_extract(value, '$.dueAt')) AS at FROM todo_meta WHERE key LIKE 'confirm:%' AND json_extract(value, '$.noticed') IS NULL").get() as { at: number | null }).at;
    const due = [ring, card, daily?.nextDueAt() ?? null].filter((at): at is number => at !== null);
    return due.length ? Math.min(...due) : null;
  }

  return {
    start(): void {
      if (timer) return;
      worded = "";
      plannedDate = "";
      timer = startDueTimer({
        run,
        now,
        next: () => {
          if (today() !== plannedDate || zone() !== plannedZone) return now();
          const dawn = wallInstant(`${plannedDate}T${DAWN}`, plannedZone);
          return Math.min(nextDueAt() ?? Infinity, dawn > now() ? dawn : wallInstant(`${addDays(plannedDate, 1)}T00:00`, plannedZone));
        },
        onError: (error) => log(`todo schedule failed: ${String(error)}`),
      });
    },
    stop(): void {
      timer?.stop();
      timer = null;
    },
    poke: (): void => timer?.poke(),
    nextDueAt,
    get isTicking() { return ticking; },
  };
}
