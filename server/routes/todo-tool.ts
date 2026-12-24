// The person_todos tool's route: who may look and write, and what the bot is told (todo-system-design/2-capture.md §13).
import { z } from "zod";

import type { Rule } from "../../shared/todo-rule.ts";
import { countedTodos, groupTodos, todoRanges } from "../../shared/todo-views.ts";
import type { TodoOp } from "../../shared/todo.ts";
import { validZone } from "../host/check-back-time.ts";
import { durableTransaction } from "../message-db.ts";
import { redactSecretsInText } from "../redact.ts";
import type { createTodos, TodoContext } from "../todo/apply.ts";
import { best_effort_todo_time } from "../../shared/todo-time.ts";
import { checkWhen, dayName, DEFAULT_CLOCKS } from "../todo/check-when.ts";
import { best_effort_title_fragment, sameTitle } from "../todo/gate.ts";
import { parseRule, uuid5 } from "../todo/recurrence.ts";
import { ruleFrom } from "../todo/series.ts";
import { same } from "../todo/tx.ts";
import { addDays, localWall, ringsBefore } from "../todo/rings.ts";
import { readAllSeries, readLists, readTodos, type TodoRow } from "../todo/rows.ts";
import { PASS, type RouteHandler } from "./table.ts";

/** What the harness's own records say about the turn that calls. `view`: a check-back's wake, which may only look. */
export interface TodoTurn {
  mode: "write" | "view";
  botId: string;
  botName: string;
  threadId: string;
  turnId: string;
  /** The person's message this turn answers, and the first version of it when it was edited. */
  messageId?: string;
  headId?: string;
  said: string;
  input?: TodoContext["input"];
  reads: NonNullable<TodoContext["reads"]>;
  /** The list this turn was shown, by the person's last change in it. */
  seenSeq?: number;
  replied?: string[];
}

export interface TodoToolDeps {
  todos: Pick<ReturnType<typeof createTodos>, "apply">;
  /** Null when this turn has no business with the list. */
  turn(): TodoTurn | null;
  requireActive(): void;
  readBody(): Promise<unknown>;
  zone(): string;
  now?: () => number;
}

const NOT_YOURS = "Not saved. Only the person's own message can change their to-dos.";
const MAX_TURN_CREATES = 20;
const SHOWN = 40;

const itemSchema = z.strictObject({
  id: z.string().optional(), title: z.string().optional(), state: z.enum(["open", "done", "cancelled", "skipped"]).optional(),
  when: z.string().optional(), by: z.string().optional(), remind: z.array(z.string()).max(5).optional(), repeat: z.string().optional(),
  under: z.string().optional(), list: z.string().optional(), note: z.string().optional(), insist: z.boolean().optional(),
  once: z.boolean().optional(), loud: z.enum(["full", "banner", "alarm"]).optional(),
});
const bodySchema = z.strictObject({
  said: z.string().max(4000).optional(), items: z.array(itemSchema).min(1).max(20).optional(), takes_over: z.string().optional(),
  find: z.string().max(200).optional(), quiet: z.string().max(100).optional(), undo: z.boolean().optional(),
});
type Item = z.infer<typeof itemSchema>;

/** A sentence for the bot about why nothing was written. */
class NotSaved extends Error {}

type Moment = { date: string; time: string | null; zone: string | null };
/** Values sent back once for reading differently from the person's words, by turn: sent again, they are taken. */
const sentBack = new Set<string>();

/** `vouched`: another date of this call is the one the person's words read as, so this one is not held to them. */
function moment(value: string, now: number, zone: string, turnId = "", said = "", vouched = false, added = false): Moment {
  const key = `${turnId}\n${said}\n${value}`;
  const checked = checkWhen({ value, said, now, zone, resent: sentBack.has(key), vouched, added });
  if (checked.ok) return checked;
  if (checked.differs) {
    if (sentBack.size > 500) sentBack.clear();
    sentBack.add(key);
  }
  throw new NotSaved(checked.text);
}

function reminder(text: string, now: number, zone: string): object {
  const before = /^(by )?-(\d+)([mhd])(?: (\d{2}:\d{2}))?$/.exec(text.trim());
  if (before) {
    const [, by, count, unit, time] = before, base = by ? "due" : "plan";
    if (unit === "d") return { base, days: Number(count), time: time ?? "09:00" };
    return { base, minutes: Number(count) * (unit === "h" ? 60 : 1) };
  }
  if (/^\d{2}:\d{2}$/.test(text.trim())) return { base: "plan", days: 0, time: text.trim() };
  const at = moment(text, now, zone);
  if (!at.time) throw new NotSaved(`Not saved. A reminder needs a time: "${text}" has none.`);
  return { at: `${at.date}T${at.time}` };
}

const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const UNITS = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" } as const;

/** `"after 3 days"` counts from done; anything else is an RRULE. */
function rule(text: string): Rule {
  const after = /^after (\d+) (day|week|month|year)s?$/i.exec(text.trim());
  const parts = Object.fromEntries(text.replace(/^RRULE:/i, "").split(";").map((part) => part.split("=") as [string, string]));
  const numbered = /^(-?\d)?(MO|TU|WE|TH|FR|SA|SU)$/;
  const days = parts.BYDAY?.split(",").map((day) => numbered.exec(day));
  const nth = days?.length === 1 && days[0]?.[1] ? { n: Number(days[0][1]), weekday: WEEKDAYS.indexOf(days[0][2]!) + 1 } : undefined;
  const made = parseRule(after ? { unit: after[2]!.toLowerCase(), every: Number(after[1]), basis: "done" } : {
    unit: UNITS[parts.FREQ as keyof typeof UNITS], every: Number(parts.INTERVAL ?? 1), basis: "schedule",
    ...(nth ? { nth } : days ? { weekdays: days.map((day) => WEEKDAYS.indexOf(day?.[2] ?? "") + 1) } : {}),
    ...(parts.BYMONTHDAY ? { day: parts.BYMONTHDAY === "-1" ? "last" : Number(parts.BYMONTHDAY) } : {}),
  });
  const known = ["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY"];
  if (!made || (!after && Object.keys(parts).some((name) => !known.includes(name)))) throw new NotSaved(`Not saved. "${text}" is not a repeat rule this list can keep.`);
  return made;
}

/** Times apart enough to be two to-dos of one name. */
const slot = (time: string | null | undefined) => (!time ? "" : time < "12:00" ? "morning" : time < "18:00" ? "afternoon" : "evening");
const rowTime = (row: { planTime?: string | null; dueTime?: string | null }) => row.planTime ?? row.dueTime;
const GROUPS = ["today", "earlier", "late", "all"];
const STATE_OP = { done: "done", cancelled: "cancel", skipped: "skip", open: "reopen" } as const;

/** Whether two names may be one thing: a hint for the bot, never a match. */
function similar_todo_candidate(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 3 || short === long) return false;
  if (long.includes(short)) return true;
  let found = 0;
  for (const each of long) if (each === short[found]) found++;
  return found === short.length && /\p{Script=Han}/u.test(short);
}
const shown = (date: string | null, time: string | null) => (date ? `${dayName(date)}${time ? ` ${time}` : ""}` : "no date");
/** A guess at whether the words name a clock: the reader's answer, or for what it cannot read (two clocks, English) a
 * figure before 点, `h:mm`, am/pm or a span of minutes. */
function best_effort_said_clock(said: string, now: number, zone: string): boolean {
  const read = best_effort_todo_time(said, now, zone);
  if (read.ok && read.time) return !read.assumed;
  return /[0-9二两三四五六七八九十]\s*点|\d:\d{2}|\d\s*[ap]\.?m\b|\bat \d|分钟[后後]|小时[后後]|\bnoon\b|\bmidnight\b/i.test(said);
}


const label = (row: TodoRow) => (row.planDate ? shown(row.planDate, row.planTime) : row.dueDate ? `by ${shown(row.dueDate, row.dueTime)}` : "no date");
const named = (row: TodoRow) => `#${row.no} ${row.title} (${label(row)})`;
/** What the bot is told changed, beyond the date a label shows. */
const FIELD_WORDS = { rule: "repeat", reminders: "reminders", insist: "insist", once: "once", loud: "loud", note: "note", listId: "list", parentId: "under" };

export function createTodoToolRoutes(deps: TodoToolDeps): RouteHandler {
  const now = deps.now ?? Date.now;
  const rows = () => durableTransaction((db) => readTodos(db, null));

  const missing = (no: string, words: string, all: TodoRow[]) => {
    const open = all.filter((row) => row.state === "open" && row.deletedAt === null);
    const close = open.filter((row) => best_effort_title_fragment(words, row.title, row.no));
    const listed = (close.length ? close : open).slice(0, 5);
    return `Not saved. No to-do ${no}.${listed.length ? ` Open ones that match: ${listed.map(named).join("; ")}.` : ""}`;
  };

  /** The to-dos an `id` names: one by its number, or a group as the page draws it. */
  function targets(id: string, words: string, all: TodoRow[], zone: string): TodoRow[] {
    if (!GROUPS.includes(id)) {
      const no = /^#(\d+)$/.exec(id);
      const row = no && all.find((each) => each.no === Number(no[1]) && each.deletedAt === null);
      if (!row) throw new NotSaved(missing(id, words, all));
      return [row];
    }
    const found = countedTodos<TodoRow>(todoRanges(all, localWall(now(), zone).slice(0, 10))[id as "today" | "earlier" | "late" | "all"]);
    if (!found.length) throw new NotSaved("Not saved. There are no to-dos there.");
    return found;
  }

  /** The commands for a call's items, the to-dos that are there already and the repeating ones a group leaves alone.
   * Ids come from the turn and the words, so a call the engine sends twice writes once. */
  function plan(items: readonly Item[], turn: TodoTurn, zone: string, said: string) {
    const at = now(), all = rows(), lists = durableTransaction((db) => readLists(db)), allSeries = durableTransaction((db) => readAllSeries(db));
    const ops: TodoOp[] = [], there: TodoRow[] = [], left: TodoRow[] = [], sourceKeys: Record<string, string> = {}, made: Array<string | undefined> = [], newLists = new Map<string, string>();
    // A default clock the person did not say for that to-do is marked so on the card. With several in one call, only the
    // part of their words that names it counts.
    const assumed = (time: string, title: string, no: number) => {
      if (!DEFAULT_CLOCKS.has(time)) return false;
      const parts = items.length > 1 ? turn.said.split(/[,，。;；!！?？\n]+/).filter((part) => best_effort_title_fragment(part, title, no)) : [];
      return !best_effort_said_clock(parts.join("，") || turn.said, at, zone);
    };
    const vouched = items.some((item) => [item.when, item.by].some((value) => value && !/^in /i.test(value) && checkWhen({ value, said, now: at, zone, resent: false }).ok));
    const times = (item: Item) => {
      const read = (value: string | undefined) => (value ? moment(value, at, zone, turn.turnId, said, vouched, item.id === undefined) : null);
      if (item.state !== "done") return { planned: read(item.when), due: read(item.by) };
      // With `done`, the date is the day it was done, which moves nothing; a clock on it says nothing.
      const doneOn = read(item.when?.replace(/ \d{2}:\d{2}/, ""))?.date;
      if (doneOn && doneOn > localWall(at, zone).slice(0, 10)) throw new NotSaved("Not saved. A to-do cannot be done on a day still to come.");
      return { planned: null, due: null, doneOn };
    };
    const filed = (name: string, opId: string) => {
      const wanted = sameTitle(name);
      let listId = lists.find((list) => list.deletedAt === null && sameTitle(list.name) === wanted)?.id ?? newLists.get(wanted);
      if (!listId) {
        listId = uuid5(opId, "list");
        newLists.set(wanted, listId);
        ops.push({ opId: uuid5(opId, "list-op"), at, kind: "list_create", target: { id: listId }, fields: { name } });
      }
      return listId;
    };
    const extras = (item: Item, index: number, opId: string) => {
      const listId = item.list ? filed(item.list, opId) : item.list === "" && item.id ? null : undefined;
      let parentId: string | undefined;
      if (item.under) {
        const line = /^@(\d+)$/.exec(item.under), no = /^#(\d+)$/.exec(item.under);
        parentId = line && Number(line[1]) <= index ? made[Number(line[1]) - 1] : no ? all.find((row) => row.no === Number(no[1]) && row.deletedAt === null)?.id : undefined;
        if (!parentId) throw new NotSaved(`Not saved. No to-do ${item.under} to put it under.`);
      }
      return {
        ...(item.remind ? { reminders: item.remind.map((each) => reminder(each, at, zone)) } : {}),
        ...(item.repeat ? { rule: rule(item.repeat) } : {}),
        ...(parentId ? { parentId } : {}), ...(listId !== undefined ? { listId } : {}),
        ...(item.note ? { note: redactSecretsInText(item.note, turn.botId) } : {}),
        ...(item.insist !== undefined ? { insist: item.insist } : {}), ...(item.once !== undefined ? { once: item.once } : {}),
        ...(item.loud ? { loud: item.loud } : {}),
      };
    };
    const titleOf = (text: string) => redactSecretsInText(text, turn.botId).replace(/\s+/g, " ").trim();

    function change(item: Item, index: number): void {
      const group = GROUPS.includes(item.id!);
      if (group && (item.title !== undefined || item.repeat || item.under || item.state === "skipped")) throw new NotSaved("Not saved. A group of to-dos takes no title, repeat, under or skip.");
      const { planned, due, doneOn } = times(item);
      for (const row of targets(item.id!, `${said} ${item.title ?? ""}`, all, zone)) {
        made.push(row.id);
        const repeats = row.seriesId !== null;
        // Only "done" reaches a repeating to-do through a group.
        if (group && repeats && item.state !== "done") { left.push(row); continue; }
        if (item.state === "skipped" && !repeats) throw new NotSaved(`Not saved. #${row.no} does not repeat, so there is nothing to skip.`);
        const opId = uuid5(turn.threadId, `${turn.turnId}:${index}:${row.id}:${JSON.stringify(item)}`);
        const fields = {
          ...(item.title !== undefined ? { title: titleOf(item.title) } : {}),
          ...(item.when === "" ? { planDate: null, planTime: null, planZone: null } : planned ? { planDate: planned.date, ...(planned.time ? { planTime: planned.time, planZone: planned.zone, timeAssumed: assumed(planned.time, row.title, row.no) } : {}) } : {}),
          ...(item.by === "" ? { dueDate: null, dueTime: null, dueZone: null } : due ? { dueDate: due.date, ...(due.time ? { dueTime: due.time, dueZone: due.zone } : {}) } : {}),
          ...extras(item, index, opId),
        };
        if (Object.keys(fields).length) ops.push({ opId, at, kind: "set", target: { id: row.id }, fields });
        const state = item.state && !(item.state === "open" && row.state === "open") ? item.state : undefined;
        if (state) ops.push({ opId: uuid5(opId, "state"), at, kind: state === "cancelled" && repeats ? "stop" : STATE_OP[state], target: { id: row.id }, ...(state === "done" && doneOn ? { fields: { doneOn } } : {}) });
        else if (!Object.keys(fields).length) there.push(row);
      }
    }

    const parsed = items.map((item) => {
      if (item.id) return null;
      if (item.state && item.state !== "open") throw new NotSaved("Not saved. A new to-do can only be open.");
      const title = titleOf(item.title ?? "");
      if (!title) throw new NotSaved("Not saved. A new to-do needs a title.");
      const { planned, due } = times(item);
      const time = planned?.time ?? due?.time;
      return { item, title, planned, due, time, name: sameTitle(title), mine: slot(time) };
    });
    for (const [index, entry] of parsed.entries()) {
      if (!entry) { change(items[index]!, index); continue; }
      const { item, title, planned, due, time, name, mine } = entry;
      const dates = {
        ...(planned ? { planDate: planned.date, planTime: planned.time, planZone: planned.zone, ...(planned.time ? { timeAssumed: assumed(planned.time, title, 0) } : {}) } : {}),
        ...(due ? { dueDate: due.date, dueTime: due.time, dueZone: due.zone } : {}),
      };
      // Two of one name in one part of the day are told apart by the clock.
      const twin = parsed.some((other, each) => each !== index && other?.name === name && other.mine === mine && other.time !== time);
      const base = `${turn.headId ?? turn.messageId ?? turn.turnId}:${name}:`;
      const sourceKey = `${base}${mine}${twin ? `@${time ?? ""}` : ""}`;
      const alone = parsed.filter((other) => other?.name === name).length === 1;
      // The same message again, edited or resent, names the to-do it made before.
      const fromHere = all.filter((row) => row.sourceKey?.startsWith(base));
      let existing = all.find((row) => row.sourceKey === sourceKey) ?? (alone && fromHere.length === 1 ? fromHere[0] : undefined);
      const taken = existing?.deletedAt !== null && existing !== undefined;
      if (taken) existing = undefined;
      if (!existing) {
        const open = all.filter((row) => row.state === "open" && row.deletedAt === null && sameTitle(row.title) === name);
        const fits = twin ? open.filter((row) => (rowTime(row) ?? null) === (time ?? null)) : mine ? open.filter((row) => !rowTime(row) || slot(rowTime(row)) === mine) : open;
        if (!mine && new Set(fits.map((row) => slot(rowTime(row)))).size > 1) throw new NotSaved(`Not saved. Which one do they mean: ${fits.map(named).join(" or ")}? Ask them.`);
        existing = fits[0];
      }
      const opId = uuid5(turn.threadId, `${turn.turnId}:${index}:${JSON.stringify(item)}`);
      const id = existing?.id ?? uuid5(opId, "todo");
      made.push(id);
      const extra = extras(item, index, opId);
      if (existing) {
        const found = existing;
        const moved = Object.entries(dates).some(([field, value]) => value !== null && value !== found[field as keyof TodoRow]);
        const series = allSeries.find((each) => each.id === found.seriesId && each.endedAt === null);
        const day = dates.dueDate ?? dates.planDate ?? found.dueDate ?? found.planDate;
        const differs = Object.entries(extra).filter(([field, value]) => field === "rule"
          ? !(series && day && same(ruleFrom(value, day), series.rule))
          : !same(value, found[field as keyof TodoRow]));
        if ((moved || differs.length) && found.state === "open") ops.push({ opId, at, kind: "set", target: { id }, fields: { ...(moved ? dates : {}), ...Object.fromEntries(differs) } });
        else there.push(found);
        continue;
      }
      if (!taken) sourceKeys[opId] = sourceKey;
      ops.push({ opId, at, kind: "create", target: { id }, fields: { title, ...dates, ...extra } });
    }
    return { ops, there, left, sourceKeys, all };
  }

  /** The command for a `quiet` this stage takes, and what it holds. */
  function quiet(wish: string, turn: TodoTurn, zone: string, said: string) {
    const today = localWall(now(), zone).slice(0, 10), tomorrow = `${addDays(today, 1)}T00:00`;
    const until = /^rings until (.+)$/.exec(wish);
    const last = wish === "rings today" ? today : until ? moment(until[1]!, now(), zone, turn.turnId, said).date : undefined;
    if (last && last < today) throw new NotSaved(`Not saved. ${dayName(last)} has passed.`);
    const fields = last ? { ringsPausedUntil: `${addDays(last, 1)}T00:00` }
      : wish === "hide titles" ? { hideContentUntil: tomorrow }
        : wish === "resume" ? { ringsPausedUntil: null, hideContentUntil: null } : null;
    if (!fields) throw new NotSaved("Not saved. That setting is not available yet.");
    const op: TodoOp = { opId: uuid5(turn.threadId, `${turn.turnId}:quiet:${wish}`), at: now(), kind: "meta_set", fields };
    const held = last ? durableTransaction((db) => ringsBefore(db, `${addDays(last, 1)}T00:00`, zone)) : [];
    const numbers = rows().filter((row) => held.some((each) => each.todoId === row.id)).map((row) => `#${row.no}`);
    const rings = held.reduce((sum, each) => sum + each.rings, 0);
    const done = last
      ? `Saved. Rings held${numbers.length ? ` for ${numbers.join(", ")} (${rings} rings)` : ""} through ${dayName(last)}; they ring again from ${dayName(addDays(last, 1))}.`
      : wish === "resume" ? "Saved. Rings and titles are back." : "Saved. Only counts show until midnight, no titles.";
    return { op, done, held: numbers.length };
  }

  function find(words: string): string {
    const today = localWall(now(), deps.zone()).slice(0, 10), all = rows();
    const ranges = todoRanges(all, today), week = addDays(today, 7);
    const open = all.filter((row) => row.state === "open" && row.deletedAt === null);
    const day = (row: TodoRow) => row.planDate ?? row.dueDate ?? "";
    const list = durableTransaction((db) => readLists(db)).find((each) => each.name.toLowerCase() === words.toLowerCase());
    const found: TodoRow[] = words === "today" || words === "earlier" || words === "late" || words === "all" ? countedTodos<TodoRow>(ranges[words])
      : words === "week" ? countedTodos(open.filter((row) => day(row) && day(row) <= week))
        : words === "done" ? groupTodos(all, today).done
          : open.filter((row) => (list ? row.listId === list.id : row.title.toLowerCase().includes(words.toLowerCase())));
    if (!found.length) return "No to-dos found.";
    const lines = found.slice(0, SHOWN).map((row) => `#${row.no} ${row.title} | ${row.planDate ? `planned ${shown(row.planDate, row.planTime)}` : label(row)}`);
    return `${lines.join("\n")}${found.length > SHOWN ? `\n${found.length - SHOWN} more; narrow find.` : ""}`;
  }

  /** What the bot is told about the to-dos its changes by number or group reached. */
  function changed(ops: TodoOp[], results: ReadonlyArray<{ opId: string; status: string }>, before: TodoRow[], after: TodoRow[], group: string | undefined): string[] {
    const status = (op: TodoOp) => results.find((result) => result.opId === op.opId)?.status;
    const rowOf = (op: TodoOp) => after.find((row) => row.id === op.target?.id);
    const next = (row: TodoRow) => after.find((each) => row.seriesId && each.seriesId === row.seriesId && each.id !== row.id && each.state === "open" && each.deletedAt === null);
    const nextLabel = (row: TodoRow) => { const coming = next(row); return coming ? shown(coming.planDate ?? coming.dueDate, rowTime(coming) ?? null) : ""; };
    const applied = (kinds: string[]) => ops.filter((op) => kinds.includes(op.kind) && status(op) === "applied").flatMap((op) => rowOf(op) ?? []);
    const lines: string[] = [];
    const done = applied(["done"]);
    if (group && done.length) {
      const repeating = done.filter((row) => row.seriesId).map((row) => `${group === "today" ? "today's " : ""}#${row.no} ${row.title} included${nextLabel(row) ? ` (next ${nextLabel(row)})` : ""}`);
      lines.push(`Done ${[String(done.length), ...repeating].join(", ")}.`);
    } else for (const row of done) lines.push(`Done #${row.no} ${row.title}${nextLabel(row) ? ` (next ${nextLabel(row)})` : ""}.`);
    const dropped = applied(["cancel", "stop"]);
    if (dropped.length) lines.push(group ? `Cancelled ${dropped.length}.` : `Cancelled ${dropped.map((row) => `#${row.no} ${row.title}`).join("; ")}.`);
    for (const row of applied(["skip"])) lines.push(`#${row.no} ${row.title}: ${row.occurrenceDate === localWall(now(), deps.zone()).slice(0, 10) ? "today" : row.occurrenceDate} skipped${nextLabel(row) ? `, next ${nextLabel(row)}. Say the next time` : ""}.`);
    for (const row of applied(["reopen"])) lines.push(`Open again: #${row.no} ${row.title}.`);
    const moved = ops.flatMap((op) => {
      const row = rowOf(op), was = before.find((each) => each.id === op.target?.id);
      if (op.kind !== "set" || status(op) !== "applied" || !row || !was) return [];
      const changes = [
        label(was) !== label(row) ? `${label(was)} -> ${label(row)}` : was.dueDate !== row.dueDate || was.dueTime !== row.dueTime ? "deadline" : "",
        was.title !== row.title ? "title" : "",
        ...Object.entries(FIELD_WORDS).flatMap(([field, word]) => (field in op.fields! ? [word] : [])),
      ].filter(Boolean);
      return [`#${row.no} ${row.title}: ${changes.join(", ")}`];
    });
    if (moved.length) lines.push(`${moved.join("; ")}.`);
    return lines;
  }

  function write(body: z.infer<typeof bodySchema>, turn: TodoTurn): string {
    if (body.takes_over) return "Not saved. Moving an automation here is not available yet; it keeps running. Tell them.";
    const said = body.said?.trim();
    if (!said) return "Not saved. Give said: the person's exact words for it.";
    const zone = validZone(deps.zone()) ? deps.zone() : "UTC";
    let ops: TodoOp[] = [], there: TodoRow[] = [], left: TodoRow[] = [], sourceKeys: Record<string, string> = {}, before: TodoRow[] = [];
    let setting: ReturnType<typeof quiet> | undefined;
    if (body.undo) {
      // What this conversation wrote: the bot's own calls, and what the person confirmed on its cards.
      const last = durableTransaction((db) => db.prepare("SELECT batch_id FROM todo_events WHERE json_extract(actor_ref, '$.threadId') = ? AND kind NOT IN ('ring', 'undo') AND (todo_id IS NOT NULL OR list_id IS NOT NULL) AND batch_id NOT IN (SELECT undoes FROM todo_events WHERE undoes IS NOT NULL) AND batch_id NOT IN (SELECT batch_id FROM todo_events WHERE undoes IS NOT NULL) ORDER BY seq DESC LIMIT 1").get(turn.threadId) as { batch_id: string } | undefined);
      if (!last) return "Not saved. Nothing was changed here to undo.";
      ops = [{ opId: uuid5(turn.threadId, `${turn.turnId}:undo`), at: now(), kind: "undo", fields: { batchId: last.batch_id } }];
    } else {
      if (body.items) ({ ops, there, left, sourceKeys, all: before } = plan(body.items, turn, zone, said));
      if (body.quiet) {
        setting = quiet(body.quiet.trim(), turn, zone, said);
        ops.push(setting.op);
      }
    }
    const adds = ops.filter((op) => op.kind === "create").length;
    const added = durableTransaction((db) => (db.prepare("SELECT count(*) AS n FROM todo_events WHERE actor = 'bot' AND kind = 'create' AND json_extract(actor_ref, '$.turnId') = ?").get(turn.turnId) as { n: number }).n);
    if (adds + added > MAX_TURN_CREATES) return "Not saved. 20 new to-dos at most in one turn. Tell them how many there are and ask which.";
    const already = there.length ? `Already there: ${there.map((row) => named(row)).join("; ")}. Nothing added.` : "";
    const alone = left.length ? `Left alone, repeating: ${left.map((row) => `#${row.no} ${row.title}`).join(", ")}. Tell them.` : "";
    if (!ops.length) return [already, alone].filter(Boolean).join(" ");
    const batchId = uuid5(turn.threadId, ops.map((op) => op.opId).join());
    const results = deps.todos.apply({ batchId, sentAt: now(), ops }, {
      actor: "bot", botId: turn.botId, botName: turn.botName, threadId: turn.threadId, turnId: turn.turnId,
      messageId: turn.messageId, said: turn.said, quoted: said, input: turn.input, reads: turn.reads, seenSeq: turn.seenSeq, sourceKeys, replied: turn.replied,
      card: (_results, saved) => {
        // Only what is new is news for a card; a change is told in the reply.
        const made = saved.filter((row) => ops.some((op) => op.kind === "create" && op.target?.id === row.id));
        if (!made.length) return null;
        const listed = made.map((row) => ({ todoId: row.id, title: row.title, ...(row.planDate || row.dueDate ? { after: label(row) } : {}) }));
        const head = `已记下 ${listed.length} 件`;
        return { threadId: turn.threadId, card: { kind: "saved", batchId, items: listed }, text: [head, ...made.map((row) => `- ${row.title}`)].join("\n") };
      },
    });
    const refused = results.find((result) => result.status === "rejected" || result.status === "stale" || result.status === "confirm");
    if (refused?.status === "confirm" && setting && setting.held > 5) return `Not saved yet: this stops the rings of ${setting.held} to-dos, so a card asks the person to confirm. Say it counts only once they do.`;
    if (refused) return refused.text ?? `Not saved (${refused.code}). Tell them it was not saved.`;
    if (body.undo) return results[0]!.status === "already" ? "Nothing was undone: what that changed has been changed again since. Tell them." : "Saved. The last change here is undone.";
    const after = rows();
    const news = ops.flatMap((op) => (op.kind === "create" && results.find((result) => result.opId === op.opId)?.status === "applied" ? after.find((row) => row.id === op.target!.id) ?? [] : []));
    const open = after.filter((row) => row.state === "open" && row.deletedAt === null && !news.some((each) => each.id === row.id));
    const alike = open.filter((row) => news.some((each) => similar_todo_candidate(sameTitle(each.title), sameTitle(row.title))));
    const group = body.items?.find((item) => item.id && GROUPS.includes(item.id))?.id;
    const lines = changed(ops, results, before, after, group);
    return [
      news.length ? `Saved. Added ${news.map(named).join("; ")}. The card shows them; do not list them again.` : "",
      alike.length ? `Similar and still open: ${alike.map((row) => `#${row.no} ${row.title}`).join("; ")}. If it may be the same, ask in one short question.` : "",
      lines.length ? `Saved. ${lines.join(" ")}` : "",
      setting && results.find((result) => result.opId === setting.op.opId)?.status === "applied" ? setting.done : "",
      alone,
      already,
    ].filter(Boolean).join(" ") || "Already there. Nothing changed.";
  }

  return async ({ res, path, method, json }) => {
    if (path !== "/api/internal/todos") return PASS;
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    deps.requireActive();
    const parsed = bodySchema.safeParse(await deps.readBody());
    deps.requireActive();
    const turn = deps.turn();
    if (!turn) return json(res, 403, { error: NOT_YOURS });
    if (!parsed.success) return json(res, 400, { error: `Not saved. ${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}` });
    const body = parsed.data;
    if (body.items === undefined && body.takes_over === undefined && body.quiet === undefined && !body.undo) return json(res, 200, { text: find(body.find?.trim() || "today") });
    if (turn.mode !== "write") return json(res, 403, { error: NOT_YOURS });
    try {
      return json(res, 200, { text: write(body, turn) });
    } catch (error) {
      if (error instanceof NotSaved) return json(res, 200, { text: error.message });
      throw error;
    }
  };
}
