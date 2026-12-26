// What is ringing now, as every screen is to draw it (todo-system-design/1-model.md §13.2), and the sending of it.
import type { DatabaseSync } from "node:sqlite";
import type { TodoAlerts, TodoDesktopAsk } from "../../shared/todo.ts";
import { durableTransaction } from "../message-db.ts";
import { serverLine } from "../server-lines.ts";
import type { createTodos } from "./apply.ts";
import type { PendingCard } from "./gate.ts";
import { parseRule } from "./recurrence.ts";
import { addDays, localWall, nextOf, pausedUntil, tomorrowSlot } from "./rings.ts";
import { initMeta, missedLongAgo, readMeta, readSeries, readSteps, readTodo } from "./rows.ts";

export interface TodoAlertsDeps {
  todos: ReturnType<typeof createTodos>;
  now: () => number;
  zone: () => string;
  /** The owner's language, for the words on the buttons and times. */
  language?: () => string | undefined;
  /** The desktop app's private port; absent where there is no app. */
  desktop?: (message: TodoDesktopAsk | { type: "todo.alerts"; data: TodoAlerts }) => void;
  stream?: (frame: { kind: "todo.alerts"; data: TodoAlerts }) => void;
  /** A ring new to this run: phone apps that do not draw to-dos are told by a `reminder` notification. `threadId`: the
   * chat it was asked for in, if any. */
  remind?: (reminder: { threadId?: string; title: string; todoId: string; ringId: string; attempt: number }) => void;
  /** Rings that sound no more, for those same apps. */
  over?: (ringIds: string[]) => void;
}

const ASK_AHEAD_MS = 20_000;
const SHOWN_WAIT_MS = 15_000;
/** Ended rings a phone that was away is still told of. */
const KEEP_OVER = 50;

interface Ringing { id: string; todo_id: string; series_id: string | null; occurrence_date: string | null; due_at: number; attempt: number; shown_at: number | null; shown_attempt: number | null }

/** Cards still waiting past their earliest time; a screen shows each once, by its key. */
function confirmNotices(db: DatabaseSync): TodoAlerts["notices"] {
  const due = db.prepare("SELECT key, value FROM todo_meta WHERE key LIKE 'confirm:%' AND json_extract(value, '$.noticed') = 1 ORDER BY key").all() as Array<{ key: string; value: string }>;
  return due.map(({ key, value }) => {
    const card = JSON.parse(value) as PendingCard;
    const message = db.prepare("SELECT id FROM messages WHERE thread_id = ? AND json_extract(json, '$.todo.items[0].opId') = ?").get(card.threadId, key.slice("confirm:".length)) as { id: string } | undefined;
    return { kind: "confirm" as const, key, text: `还有 ${card.ops.filter((op) => op.kind !== "list_create").length} 条待办等你确认`, ...(message ? { messageId: message.id } : {}) };
  });
}

export function createTodoAlerts({ todos, now, zone, language, desktop, stream, remind, over }: TodoAlertsDeps) {
  const reminded = new Set<string>();
  /** The rings last sent as sounding. */
  let up = new Set<string>();
  /** Sounds sent and not yet reported shown, by `<id>-<attempt>`. */
  const awaiting = new Map<string, { at: number; resent: boolean; ringId: string; todoId: string }>();
  let asked = 0;

  function current(): TodoAlerts {
    return durableTransaction((db) => {
      initMeta(db, "epoch", crypto.randomUUID());
      const at = now(), mine = zone(), today = localWall(at, mine).slice(0, 10);
      const say = (key: Parameters<typeof serverLine>[1], params?: Record<string, string>) => serverLine(language?.(), key, params);
      const when = (dueAt: number) => {
        const [date, time] = localWall(dueAt, mine).split("T") as [string, string];
        if (date >= today) return time;
        return date === addDays(today, -1) ? say("server.todo.wasYesterday", { time }) : say("server.todo.was", { date: `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`, time });
      };
      const halted = readMeta(db, "alerts_halted") === true ? { reason: "restored" as const, count: Number(db.prepare("SELECT count(DISTINCT todos.id) AS n FROM todo_rings JOIN todos ON todos.id = todo_id WHERE todo_rings.state IN ('waiting', 'ringing')").get()!.n), backupAt: Number(readMeta(db, "backup_at")) } : undefined;
      const rows = halted ? [] : db.prepare(`SELECT id, todo_id, series_id, occurrence_date, due_at, attempt, shown_at, shown_attempt FROM todo_rings
        WHERE state = 'ringing' AND (closed_attempt IS NULL OR closed_attempt < attempt) ORDER BY due_at, id`).all() as unknown as Ringing[];
      let older = 0;
      const alerts = rows.flatMap((ring): TodoAlerts["alerts"] => {
        const todo = readTodo(db, ring.todo_id);
        const missed = todo?.state === "missed";
        if (!todo || (todo.state !== "open" && !missed) || todo.deletedAt !== null) return [];
        if (missedLongAgo({ shownAt: ring.shown_at, dueAt: ring.due_at }, at)) { older++; return []; }
        const step = readSteps(db, todo.id).find((each) => each.state === "open" && each.deletedAt === null)?.title;
        const slot = tomorrowSlot(todo, at, mine);
        // Where the next one comes by then, "tomorrow" would only run into it.
        const series = todo.seriesId ? readSeries(db, todo.seriesId) : null;
        const next = series && parseRule(series.rule)!.basis === "schedule" ? nextOf(series, todo.occurrenceDate!, today) : null;
        const messageId = todo.source.message_id;
        return [{
          id: ring.id, attempt: ring.attempt, todoId: todo.id,
          ...(ring.series_id ? { seriesId: ring.series_id } : {}), ...(ring.occurrence_date ? { occurrenceDate: ring.occurrence_date } : {}),
          title: todo.title, ...(step ? { step } : {}), dueAt: ring.due_at, when: when(ring.due_at), loud: todo.loud, insist: todo.insist, once: todo.once,
          shownBefore: (ring.shown_attempt ?? 0) >= ring.attempt, missed,
          buttons: missed ? [{ action: "backfill", label: say("server.todo.backfill") }, { action: "close", label: say("server.todo.close") }] : [
            { action: "done", label: say("server.todo.done") },
            { action: "snooze10", label: say("server.todo.snooze10") },
            { action: "snooze60", label: say("server.todo.snooze60") },
            next && slot.planDate >= next
              ? { action: "skip", label: say("server.todo.skip") }
              : { action: "tomorrow", label: say(slot.afterDawn ? "server.todo.afterDawn" : "server.todo.tomorrow", { time: slot.time }) },
            { action: "close", label: say("server.todo.close") },
          ],
          open: { ...(todo.source.thread_id ? { threadId: todo.source.thread_id } : {}), ...(messageId ? { messageId } : {}), todoId: todo.id },
        }];
      });
      return {
        kind: "todo.alerts", epoch: String(readMeta(db, "epoch")), seq: Number(readMeta(db, "seq") ?? 0),
        hideContent: !!pausedUntil(db, "hide_content_until", at, mine), older, zone: mine, ...(halted ? { halted } : {}), alerts, yields: [], notices: confirmNotices(db),
      };
    });
  }

  /** Sends the whole state to every screen. */
  function publish(): void {
    const data = current();
    desktop?.({ type: "todo.alerts", data });
    stream?.({ kind: "todo.alerts", data });
    const sounding = new Set(data.alerts.map((alert) => alert.id)), ended = [...up].filter((id) => !sounding.has(id));
    up = sounding;
    for (const id of ended) reminded.delete(id);
    if (ended.length) over?.(ended);
    const keys = new Set<string>();
    for (const alert of data.alerts) {
      const key = `${alert.id}-${alert.attempt}`;
      keys.add(key);
      if (!alert.shownBefore && !reminded.has(alert.id)) {
        reminded.add(alert.id);
        remind?.({ threadId: alert.open.threadId, title: data.hideContent ? "…" : alert.title, todoId: alert.todoId, ringId: alert.id, attempt: alert.attempt });
      }
      if (desktop && !alert.shownBefore && !awaiting.has(key)) awaiting.set(key, { at: now() + SHOWN_WAIT_MS, resent: false, ringId: alert.id, todoId: alert.todoId });
    }
    for (const key of awaiting.keys()) if (!keys.has(key)) awaiting.delete(key);
  }

  /** The next sound still to be asked about. */
  function upcoming(): number | null {
    return durableTransaction((db) => readMeta(db, "alerts_halted") === true ? null
      : (db.prepare("SELECT min(next_at) AS at FROM todo_rings WHERE state IN ('waiting', 'ringing') AND next_at > ?").get(Math.max(asked, now())) as { at: number | null }).at);
  }

  return {
    current,
    publish,
    /** The latest rings that sounded and no longer do, for a stream that may have missed it. */
    ended(): string[] {
      const sounding = new Set(current().alerts.map((alert) => alert.id));
      return durableTransaction((db) => db.prepare("SELECT id FROM todo_rings WHERE sent_at IS NOT NULL ORDER BY updated_at DESC, id LIMIT ?").all(KEEP_OVER + sounding.size) as Array<{ id: string }>)
        .map((ring) => ring.id).filter((id) => !sounding.has(id));
    },
    /** A read of the list carries the same state as the frames. */
    sync: (since?: number, epoch?: string) => ({ ...todos.sync(since, epoch), alerts: current() }),
    /** Asks the desktop what it can show just before a ring, and sends once more what no screen reported. */
    tick(): void {
      const next = upcoming();
      if (next !== null && next - ASK_AHEAD_MS <= now()) {
        asked = next;
        desktop?.({ type: "todo.desktop.ask" });
      }
      const late = [...awaiting].filter(([, each]) => each.at <= now());
      if (!late.length) return;
      const unshown = new Set(current().alerts.filter((alert) => !alert.shownBefore).map((alert) => `${alert.id}-${alert.attempt}`));
      let again = false;
      for (const [key, each] of late) {
        if (!unshown.has(key)) each.at = Infinity;
        else if (!each.resent) {
          Object.assign(each, { resent: true, at: now() + SHOWN_WAIT_MS });
          again = true;
        } else {
          each.at = Infinity;
          durableTransaction((db) => db.prepare("INSERT INTO todo_log(at, code, todo_id, ring_id) VALUES (?, 'unconfirmed', ?, ?)").run(now(), each.todoId, each.ringId));
        }
      }
      if (again) publish();
    },
    nextDueAt(): number | null {
      const next = upcoming();
      const due = [next === null ? null : next - ASK_AHEAD_MS, ...[...awaiting.values()].map((each) => each.at)].filter((at): at is number => at !== null && at !== Infinity);
      return due.length ? Math.min(...due) : null;
    },
  };
}
