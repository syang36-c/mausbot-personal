// What a bot may write at once and what waits on a card for the person's press (todo-system-design/6-reliability.md §9).
// The commands a card stands for stay in `todo_meta` as `confirm:<first opId>`; the message holds only the card.
import type { DatabaseSync } from "node:sqlite";

import type { TodoCard, TodoOp, TodoOpResult } from "../../shared/todo.ts";
import type { TodoContext } from "./apply.ts";
import { currentTimeZone } from "../time-zone.ts";
import { ringsBefore, wallInstant } from "./rings.ts";
import { readBatch, readTodo, writeMeta, type TodoRow } from "./rows.ts";

export type Decision = { kind: "run" } | { kind: "confirm"; reason: "outside" | "said" | "bulk" | "silences" };

const MAX_AT_ONCE = 5;
const KEEP_CARD_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_AFTER: Record<string, TodoRow["state"]> = { done: "done", cancel: "cancelled", skip: "cancelled", skip_to: "cancelled", stop: "cancelled", reopen: "open", unmark: "missed" };
const SILENCING = new Set(["done", "cancel", "skip", "skip_to", "stop", "tomorrow", "undo"]);
const RESCHEDULING = ["planDate", "planTime", "dueDate", "dueTime", "reminders"];
export const TIMES = new Set(["planDate", "planTime", "planZone", "dueDate", "dueTime", "dueZone"]);
// Words that name no particular todo.
const GENERIC = /提醒|待办|remind(er)?s?|todos?|tasks?|\b(the|and|for|with)\b/giu;

/** A title or a quote with case, spaces and marks taken out. */
export const sameTitle = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");

/** Whether the words name the todo: its number, two characters of its title in a row, or a whole word of it. A guess:
 * when in doubt it says no, and a card asks. */
export function best_effort_title_fragment(said: string, title: string, no: number): boolean {
  if (new RegExp(`#${no}(?!\\d)`).test(said)) return true;
  const words = said.toLowerCase();
  return title.toLowerCase().replace(GENERIC, " ").split(/[^\p{L}\p{N}]+/u).some((part) => {
    if (!/\p{Script=Han}/u.test(part)) return part.length >= 3 && new RegExp(`(?<![\\p{L}\\p{N}])${part}(?![\\p{L}\\p{N}])`, "u").test(words);
    const characters = [...part];
    return characters.slice(1).some((each, at) => words.includes(characters[at]! + each));
  });
}

const fieldsOf = (op: TodoOp) => (op.fields ?? {}) as Record<string, unknown>;

/** Whether a press may give this row a date or a time. */
const takesTimes = (op: TodoOp) => op.kind === "create" || (op.kind === "set" && Object.keys(fieldsOf(op)).some((name) => TIMES.has(name)));
const datesOf = (row: TodoRow | null | undefined) => Object.fromEntries((["planDate", "planTime", "dueDate", "dueTime"] as const).flatMap((name) => (row?.[name] ? [[name, row[name]]] : [])));

/** The todos a command would change, leaving out what is already so. A new one is no change. */
function changedBy(db: DatabaseSync, op: TodoOp): TodoRow[] {
  if (op.kind === "create") return [];
  if (op.kind === "meta_set") {
    const until = fieldsOf(op).ringsPausedUntil;
    return typeof until === "string" ? ringsBefore(db, until, currentTimeZone()).flatMap(({ todoId }) => readTodo(db, todoId) ?? []) : [];
  }
  if (op.kind === "undo") {
    const events = readBatch(db, String(fieldsOf(op).batchId));
    return [...new Set(events.map((event) => event.todoId))].flatMap((id) => readTodo(db, id) ?? []);
  }
  const row = op.target?.id ? readTodo(db, op.target.id) : null;
  if (!row || row.state === STATE_AFTER[op.kind]) return [];
  if (op.kind === "set" && Object.entries(fieldsOf(op)).every(([name, value]) => JSON.stringify(value) === JSON.stringify(row[name as keyof TodoRow]))) return [];
  return [row];
}

/** Whether a command can make something stop ringing that the person did not name. */
function silences(db: DatabaseSync, op: TodoOp, words: string, replied: readonly string[] = []): boolean {
  // Pausing every ring or hiding every title names no todo.
  if (op.kind === "meta_set") return Object.values(fieldsOf(op)).some((value) => value !== null);
  const given = fieldsOf(op);
  const row = op.target?.id ? readTodo(db, op.target.id) : null;
  const quiets = SILENCING.has(op.kind) || (op.kind === "set" && (given.insist === false || given.loud === "banner"
    || RESCHEDULING.some((name) => name in given && JSON.stringify(given[name]) !== JSON.stringify(row?.[name as keyof TodoRow]))));
  if (!quiets) return false;
  const rows = changedBy(db, op);
  // A reply to a card that holds one to-do names it.
  return rows.some((each) => !(replied.length === 1 && replied[0] === each.id) && !best_effort_title_fragment(words, each.title, each.no));
}

/** How many todos this turn has changed already, counting each once. */
function changedThisTurn(db: DatabaseSync, turnId: string | undefined): string[] {
  if (!turnId) return [];
  const ids = db.prepare("SELECT DISTINCT todo_id AS id FROM todo_events WHERE actor = 'bot' AND json_extract(actor_ref, '$.turnId') = ? AND todo_id IS NOT NULL AND kind NOT IN ('create', 'spawned', 'ring', 'ignored', 'series')")
    .all(turnId).map((row) => String(row.id));
  // A step that ended with its todo is not counted beside it.
  return ids.filter((id) => !ids.includes(readTodo(db, id)?.parentId ?? ""));
}

export function decide(db: DatabaseSync, ops: TodoOp[], context: TodoContext): Decision {
  const confirm = (reason: Extract<Decision, { kind: "confirm" }>["reason"]): Decision => ({ kind: "confirm", reason });
  const { via = "typed", admitted = false } = context.input ?? {};
  const adds = ops.every((op) => op.kind === "create" || op.kind === "list_create");
  if (via !== "typed" && !(admitted && adds && via !== "file" && via !== "forwarded")) return confirm("said");
  // What an admitted paste or picture brought is what the person handed over, so its additions need no quoting.
  const handedOver = via !== "typed";
  if (context.reads?.outsideNow && !(handedOver && via !== "voice")) return confirm("outside");
  const words = context.said ?? "";
  const quoted = context.quoted === undefined ? undefined : sameTitle(context.quoted);
  if (!handedOver && quoted !== undefined && !(quoted && sameTitle(words).includes(quoted))) return confirm("said");
  const changed = new Set([...changedThisTurn(db, context.turnId), ...ops.flatMap((op) => changedBy(db, op).map((row) => row.id))]);
  if (!adds && changed.size > MAX_AT_ONCE) return confirm("bulk");
  // A reply to a saved card is about what is on it: another to-do has to be named, and of several, which one.
  const onCard = context.replied?.length ?? 0;
  if (ops.some((op) => (context.reads?.silencesGuarded || onCard > 1 || (onCard === 1 && op.kind !== "meta_set")) && silences(db, op, words, context.replied))) return confirm("silences");
  return { kind: "run" };
}

/** A card as `todo_meta` keeps it until it is pressed. */
export interface PendingCard {
  threadId: string;
  botId?: string;
  botName?: string;
  messageId?: string;
  said?: string;
  sourceKeys?: Record<string, string>;
  reason: Extract<Decision, { kind: "confirm" }>["reason"];
  ops: TodoOp[];
  /** Each todo's `rev` when the card was shown. */
  revs: Record<string, number>;
  createdAt: number;
  /** The earliest time on the card; `noticed` once its banner was raised. */
  dueAt?: number;
  noticed?: true;
}

export const cardKey = (opId: string) => `confirm:${opId}`;

const whenOf = (row: TodoRow | null | undefined) => (row?.planDate ? [row.planDate, row.planTime] as const : [row?.dueDate, row?.dueTime] as const);
const when = (row: TodoRow | null | undefined) => {
  const [date, time] = whenOf(row);
  return date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8))}${time ? ` ${time}` : ""}` : undefined;
};

/** The command a card is stored under: its first row's. A list made for a row has none of its own. */
export const cardOpId = (ops: TodoOp[]) => ops.find((op) => op.kind !== "list_create")!.opId;

/** Stores the commands and returns the card the person is shown for them. `after` holds each command's row as it would be. */
export function holdCard(db: DatabaseSync, ops: TodoOp[], context: TodoContext, reason: PendingCard["reason"], after: Array<TodoRow | null>, now: number, zone: string): { card: TodoCard; text: string } {
  const revs: Record<string, number> = {};
  const times: number[] = [];
  const items = ops.flatMap((op, at) => {
    if (op.kind === "list_create") return [];
    const before = op.kind === "create" || !op.target?.id ? null : readTodo(db, op.target.id);
    const row = after[at] ?? before;
    if (before) revs[before.id] = before.rev;
    const [date, time] = whenOf(row);
    if (date && time && row!.state === "open") times.push(wallInstant(`${date}T${time}`, zone));
    return [{
      opId: op.opId, ...(before ? { todoId: before.id } : {}), title: row?.title ?? (op.kind === "undo" ? "撤销刚才的改动" : "提醒设置"),
      ...(before && when(before) ? { before: when(before)! } : {}),
      ...(before && row && row.state !== before.state ? { after: row.state === "done" ? "完成" : row.state === "cancelled" ? "不做了" : "重新打开" } : when(row) ? { after: when(row)! } : {}),
      ...(context.quoted ? { basis: context.quoted } : {}),
      ...(takesTimes(op) ? { when: datesOf(row) } : {}),
    }];
  });
  const due = times.filter((at) => at > now);
  writeMeta(db, cardKey(cardOpId(ops)), {
    threadId: context.threadId!, botId: context.botId, botName: context.botName, messageId: context.messageId, said: context.said, sourceKeys: context.sourceKeys, reason,
    ops, revs, createdAt: now, ...(due.length ? { dueAt: Math.min(...due) } : {}),
  } satisfies PendingCard);
  const via = context.input?.via;
  const card: TodoCard = { kind: "confirm", source: reason === "said" && (via === "pasted" || via === "image") ? via : reason, items };
  return { card, text: ["还没记下，请先看一眼", ...items.map((item) => `- ${item.title}${item.after ? `（${item.after}）` : ""}`)].join("\n") };
}

/** The cards that can still be pressed, each named by its first row's command. */
export function openCards(db: DatabaseSync, now: number): string[] {
  return db.prepare("SELECT substr(key, 9) AS id FROM todo_meta WHERE key LIKE 'confirm:%' AND json_extract(value, '$.createdAt') >= ? ORDER BY json_extract(value, '$.createdAt'), key")
    .all(now - KEEP_CARD_MS).map((row) => String(row.id));
}

/** The card a message shows, while it can still be pressed. */
export function pendingCard(db: DatabaseSync, messageId: string, now: number): { key: string; card: PendingCard } | null {
  const found = db.prepare("SELECT thread_id, json_extract(json, '$.todo.items[0].opId') AS opId FROM messages WHERE id = ?").get(messageId) as { thread_id: string; opId: string | null } | undefined;
  if (!found?.opId) return null;
  const stored = db.prepare("SELECT value FROM todo_meta WHERE key = ?").get(cardKey(found.opId)) as { value: string } | undefined;
  if (!stored) return null;
  const card = JSON.parse(stored.value) as PendingCard;
  return card.threadId === found.thread_id && now - card.createdAt <= KEEP_CARD_MS ? { key: cardKey(found.opId), card } : null;
}

/** The rows a press keeps, as the card holds them with the person's times over them; null when the press names a row
 * the card lacks, or changes more than a time. */
export function keptRows(card: PendingCard, rows: unknown): TodoOp[] | null {
  if (!Array.isArray(rows)) return null;
  const kept: TodoOp[] = [];
  for (const row of rows as Array<{ opId?: unknown; fields?: object } | null>) {
    const op = card.ops.find((each) => each.opId === row?.opId);
    if (!op || kept.some((each) => each.opId === op.opId)) return null;
    const given = Object.keys(row!.fields ?? {});
    if (given.length && (!takesTimes(op) || given.some((name) => !TIMES.has(name)))) return null;
    kept.push(given.length ? { ...op, fields: { ...op.fields, ...(given.includes("planTime") ? { timeAssumed: false } : {}), ...row!.fields } } : op);
  }
  return kept;
}

/** The cards past their seven days, each by its conversation and first row's command. */
export function oldCards(db: DatabaseSync, now: number): Array<{ threadId: string; opId: string }> {
  return db.prepare("SELECT json_extract(value, '$.threadId') AS threadId, substr(key, 9) AS opId FROM todo_meta WHERE key LIKE 'confirm:%' AND json_extract(value, '$.createdAt') < ?")
    .all(now - KEEP_CARD_MS) as Array<{ threadId: string; opId: string }>;
}

/** Held results for commands that are on a card. */
export function held(db: DatabaseSync, ops: TodoOp[], reason: PendingCard["reason"]): TodoOpResult[] {
  const rows = ops.filter((op) => op.kind !== "list_create").length;
  const items = `${rows} item${rows === 1 ? "" : "s"}`;
  const numbers = ops.flatMap((op) => (op.kind !== "create" && op.target?.id ? readTodo(db, op.target.id) ?? [] : [])).map((row) => `#${row.no}`).join(", ");
  const text = {
    outside: `Not saved yet: this came from outside content, so a card asks the person to confirm ${items}. Say it counts only once they confirm.`,
    said: `Not saved yet: it does not match what they typed, so a card asks them to confirm ${items}. Say it counts only once they confirm.`,
    bulk: `Not saved yet: this changes ${items}, so a card asks the person to confirm.`,
    silences: `Not saved yet: ${numbers || "a setting"} would stop ringing and the person did not name it, so a card asks them to confirm.`,
  }[reason];
  return ops.map((op) => ({ opId: op.opId, status: "confirm", text }));
}
