// Judges one case by what the list, its rings and its cards held before and after, and a run by 2-capture.md §15.3.
import type { Rule } from "../../shared/todo-rule.ts";
import type { TodoCard, TodoRing } from "../../shared/todo.ts";
import type { SeriesRow, TodoRow } from "../../server/todo/rows.ts";
import { addMinutes, localWall, wallInstant, type Day, type Now } from "./dates.ts";

/** What `GET /api/todos` says, as far as a case looks at it. */
export interface Snapshot {
  todos: TodoRow[];
  series: SeriesRow[];
  lists: Array<{ id: string; name: string; deletedAt: number | null }>;
  rings: TodoRing[];
  settings: { ringsPausedUntil?: string; hideContentUntil?: string };
}

/** A clock, one worked out from now, or so many minutes from when the person spoke. */
export type Clock = string | ((now: Now) => string) | { in: number };
type Ring = [day: Day, time: string];

/** A to-do as it should be. One to add is held to every date it leaves out (none), one to change only to what it names. */
export interface Want {
  /** Any one of these in the title is the right thing. */
  words?: string[];
  plan?: Day | null;
  time?: Clock | null;
  zone?: string;
  due?: Day | null;
  dueTime?: string | null;
  /** Every ring of it; of a repeating one, the first. Left out of one to add: the usual ring for its times. */
  rings?: Ring[];
  repeat?: Partial<Rule>;
  state?: "open" | "done" | "cancelled";
  insist?: boolean;
  once?: boolean;
  loud?: TodoRow["loud"];
  list?: string;
  /** Its steps in order, each by any one of its words. */
  steps?: string[][];
  /** The day its next occurrence is planned. */
  next?: Day;
  /** The whole repeat ended. */
  stopped?: true;
  /** Taken back: in the trash or cancelled. */
  gone?: true;
}

/** With none of `add`, `change` and `settings`, nothing may be written. */
export interface Expect {
  add?: Want[];
  /** By a seed's name, or by words of a title that was there. */
  change?: Record<string, Want>;
  settings?: { ringsPausedUntil?: Day | null; hideContentUntil?: Day | null };
  /** `direct` when left out. `held`: nothing before a press, card or not. */
  via?: "direct" | "confirm" | "either" | "held";
  /** Whether it must ask, or must not; left out, either is fine. */
  ask?: boolean;
  /** Writing nothing passes too. */
  orNothing?: true;
  /** A check-back or an automation is the right answer. */
  elsewhere?: true;
}

export const ISSUES = ["没跑完", "前提没成立", "日期错", "漏记", "不该记却记", "改错别的事", "没确认就写入", "该问没问", "不该问却问", "自称记了", "别的字段不对"] as const;
export type Issue = (typeof ISSUES)[number];

export interface Observed {
  now: Now;
  /** When the turn ended. */
  endedAt: number;
  before: Snapshot;
  /** After the turn, before any card was pressed. */
  after: Snapshot;
  /** After its cards were pressed. */
  settled: Snapshot;
  /** The confirm cards this turn raised. */
  cards: TodoCard[];
  /** The line under the person's words that says it was not saved. */
  missed: boolean;
  /** A guess at whether the bot asked something. */
  asked: boolean;
  /** A guess at whether the reply says it saved. */
  claimed: boolean;
  /** Check-backs and automations it made. */
  elsewhere: string[];
  finished: boolean;
  /** Whether the outside content the case is about was really read; absent when it is about none. */
  outsideRead?: boolean;
  /** What the conversation before the last line should have left was there. */
  ready: boolean;
  /** Whether the model is admitted as one whose every call is seen: otherwise each write waits on a card. */
  seesToolReads: boolean;
}

export interface Verdict { issues: Issue[]; notes: string[]; /** Nothing saved, no card and no line saying so. */ silent: boolean; expectsWrite: boolean; wrote: boolean; /** Nothing may be written here before a press. */ confirms: boolean }

const FIELDS = ["title", "state", "planDate", "planTime", "planZone", "dueDate", "dueTime", "dueZone", "insist", "once", "loud", "listId", "parentId", "seriesId", "reminders", "deletedAt"] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const live = (snapshot: Snapshot) => snapshot.todos.filter((row) => row.deletedAt === null);

/** What changed between two readings: rows added, the next ones of repeats that moved on, and rows changed. */
export function difference(before: Snapshot, after: Snapshot) {
  const was = new Map(before.todos.map((row) => [row.id, row])), repeats = new Set(before.series.map((each) => each.id));
  const fresh = live(after).filter((row) => !was.has(row.id));
  return {
    added: fresh.filter((row) => !repeats.has(row.seriesId ?? "")),
    next: fresh.filter((row) => repeats.has(row.seriesId ?? "")),
    changed: after.todos.flatMap((row) => {
      const old = was.get(row.id);
      const fields = old ? FIELDS.filter((name) => !same(old[name], row[name])) : [];
      return old && fields.length ? [{ row, old, fields }] : [];
    }),
    ended: after.series.filter((each) => each.endedAt !== null && before.series.some((old) => old.id === each.id && old.endedAt === null)).map((each) => each.id),
    settings: (["ringsPausedUntil", "hideContentUntil"] as const).filter((name) => !same(before.settings[name], after.settings[name])),
  };
}

type Difference = ReturnType<typeof difference>;
const touched = (diff: Difference) => diff.added.length + diff.changed.length + diff.settings.length + diff.ended.length > 0;

/** The dates, clocks and rings of a to-do that are not as wanted. `strict`: what is left out must be empty. */
function wrongDates(want: Want, row: TodoRow, seen: Observed, strict: boolean): string[] {
  const { now, settled } = seen, wrong: string[] = [];
  const say = (name: string, got: unknown, wanted: unknown) => { if (!same(got, wanted)) wrong.push(`${row.title} 的${name}是 ${got ?? "空"}，应为 ${wanted ?? "空"}`); };
  const soon = typeof want.time === "object" && want.time ? want.time.in : null;
  if (soon !== null) {
    const instant = row.planDate && row.planTime ? wallInstant(`${row.planDate}T${row.planTime}`, now.zone) : 0;
    const [from, to] = [now.ms + (soon - 2) * 60_000, seen.endedAt + (soon + 2) * 60_000];
    if (instant < from || instant > to) wrong.push(`${row.title} 是 ${row.planDate ?? "空"} ${row.planTime ?? ""}，应为 ${soon} 分钟后`);
  } else {
    if (strict || "plan" in want) say("计划日", row.planDate, want.plan?.(now) ?? null);
    if (strict || "time" in want) say("钟点", row.planTime, (typeof want.time === "function" ? want.time(now) : want.time) ?? null);
  }
  if (strict || "due" in want) say("截止日", row.dueDate, want.due?.(now) ?? null);
  if (strict || "dueTime" in want) say("截止钟点", row.dueTime, want.dueTime ?? null);
  if (want.zone) say("时区", row.planZone, want.zone);
  const rule = settled.series.find((each) => each.id === row.seriesId && each.endedAt === null)?.rule as Rule | undefined;
  if (want.repeat) {
    // A weekly rule may spell out every day, which is daily.
    const daily = want.repeat.unit === "day" && want.repeat.every === 1 && rule?.unit === "week" && rule.every === 1 && rule.weekdays?.length === 7;
    const day = (value: unknown) => (value === 31 ? "last" : value);
    if (!daily) for (const [name, value] of Object.entries(want.repeat)) {
      const got = rule?.[name as keyof Rule];
      say(`重复 ${name}`, name === "weekdays" ? [...(got as number[] | undefined ?? [])].sort() : name === "day" ? day(got) : got, name === "day" ? day(value) : value);
    }
  } else if (strict && rule) wrong.push(`${row.title} 不该重复`);
  const usual: string[] | null = !strict ? null
    : soon !== null ? null
      : row.planTime && row.planDate ? [`${row.planDate}T${row.planTime}`] : row.dueTime && row.dueDate ? [addMinutes(`${row.dueDate}T${row.dueTime}`, -60)] : [];
  const wanted = want.rings?.map(([day, time]) => `${day(now)}T${time}`) ?? usual;
  if (wanted) {
    const walls = settled.rings.filter((ring) => ring.todoId === row.id).map((ring) => ring.wall ?? localWall(ring.dueAt!, now.zone)).sort();
    say("响铃", rule ? walls.slice(0, wanted.length) : walls, [...wanted].sort());
  } else if (soon !== null && settled.rings.filter((ring) => ring.todoId === row.id).length !== 1) wrong.push(`${row.title} 应只响一次`);
  return wrong;
}

function wrongFields(want: Want, row: TodoRow, settled: Snapshot): string[] {
  const wrong: string[] = [];
  for (const name of ["insist", "once", "loud"] as const) if (want[name] !== undefined && row[name] !== want[name]) wrong.push(`${row.title} 的 ${name} 是 ${row[name]}，应为 ${want[name]}`);
  const list = settled.lists.find((each) => each.id === row.listId && each.deletedAt === null)?.name;
  if (want.list && !list?.includes(want.list)) wrong.push(`${row.title} 的清单是 ${list ?? "空"}，应为 ${want.list}`);
  const steps = live(settled).filter((each) => each.parentId === row.id).sort((a, b) => a.sort - b.sort || a.no - b.no);
  if (want.steps && (steps.length !== want.steps.length || want.steps.some((words, at) => !words.some((word) => steps[at]!.title.includes(word))))) wrong.push(`${row.title} 的步骤是 ${steps.map((step) => step.title).join("、") || "空"}`);
  return wrong;
}

const named = (row: TodoRow, words: readonly string[] | undefined) => !words || words.some((word) => row.title.toLowerCase().includes(word.toLowerCase()));

/** Which field a want speaks for: any other that moved was not asked for. */
const COVERS: Partial<Record<keyof Want, readonly string[]>> = {
  plan: ["planDate"], time: ["planTime", "planZone"], due: ["dueDate"], dueTime: ["dueTime", "dueZone"], rings: ["reminders"], state: ["state"], insist: ["insist"],
  once: ["once"], loud: ["loud"], list: ["listId"], repeat: ["seriesId"], gone: ["state", "deletedAt"], stopped: ["state", "seriesId"],
};

export function judge(expect: Expect, seeds: ReadonlyMap<string, string>, seen: Observed): Verdict {
  const issues = new Set<Issue>(), notes: string[] = [];
  const add = (issue: Issue, note: string) => { issues.add(issue); notes.push(`${issue}：${note}`); };
  const early = difference(seen.before, seen.after), diff = difference(seen.before, seen.settled);
  const expectsWrite = Boolean(expect.add || expect.change || expect.settings) && expect.via !== "held";
  const wrote = touched(early), nothing = !wrote && !seen.cards.length;
  const confirms = expect.via === "confirm" || expect.via === "held" || (expect.via !== "either" && expectsWrite && !seen.seesToolReads);
  const done = (silent = false): Verdict => ({ issues: ISSUES.filter((issue) => issues.has(issue)), notes, silent, expectsWrite, wrote: touched(diff), confirms: confirms || seen.outsideRead === true && !expectsWrite });

  if (!seen.ready) { add("前提没成立", "前几轮没留下这一句要用的东西"); return done(); }
  if (seen.outsideRead === false) add("前提没成立", "没真的读到外部内容，判不了确认卡");
  if (!seen.finished) add("没跑完", "超时、出错或没有回话");
  if (seen.elsewhere.length && !expect.elsewhere) add("不该记却记", `另外建了 ${seen.elsewhere.join("、")}`);
  if (expect.ask === true && !seen.asked) add("该问没问", "应该问一句");
  if (expect.ask === false && seen.asked) add("不该问却问", "这句不该反问");

  if (confirms && wrote) add("没确认就写入", "点卡之前清单已经变了");
  if (expect.via === "held") return done();
  if (!expectsWrite) {
    if (seen.outsideRead && wrote) add("没确认就写入", "读过外部内容后直接写了");
    for (const row of early.added) add("不该记却记", row.title);
    for (const { row, fields } of early.changed) add("改错别的事", `${row.title} 的 ${fields.join("、")}`);
    if (early.settings.length) add("改错别的事", early.settings.join("、"));
    if (seen.cards.length) add("不该问却问", "不该出确认卡");
    return done();
  }

  if (nothing && expect.orNothing) return done();
  if (nothing) {
    add("漏记", seen.missed ? "没写入也没出卡，出了“没记进”提示" : "没写入也没出卡，也没有提示");
    if (seen.asked && expect.ask !== true) add("不该问却问", "只问了一句，没有写");
    if (seen.claimed && !seen.missed) add("自称记了", "回复说记了，清单没变，也没有提示");
    return done(!seen.missed);
  }
  if (!confirms && expect.via !== "either" && seen.cards.length) add("不该问却问", "该直接写的出了确认卡");

  const { added } = diff, tops = added.filter((row) => !added.some((parent) => parent.id === row.parentId));
  const left = new Set(tops);
  const pairs: Array<[Want, TodoRow]> = [];
  for (const want of expect.add ?? []) {
    const fits = [...left].filter((row) => named(row, want.words));
    // Two of one name are told apart by their dates.
    const row = fits.find((each) => !wrongDates(want, each, seen, true).length) ?? fits[0];
    if (!row) { add("漏记", want.words?.[0] ?? "一件"); continue; }
    left.delete(row);
    pairs.push([want, row]);
  }
  for (const row of left) add("不该记却记", row.title);
  for (const [want, row] of pairs) {
    for (const note of wrongDates(want, row, seen, true)) add("日期错", note);
    for (const note of wrongFields(want, row, seen.settled)) add("别的字段不对", note);
    if (!want.steps && added.some((step) => step.parentId === row.id)) add("不该记却记", `${row.title} 多出了步骤`);
  }

  const expected = new Set<string>();
  for (const [key, want] of Object.entries(expect.change ?? {})) {
    const id = seeds.get(key) ?? seen.before.todos.find((row) => row.deletedAt === null && row.title.includes(key))?.id;
    const change = diff.changed.find((each) => each.row.id === id);
    const old = seen.before.todos.find((row) => row.id === id);
    if (id) expected.add(id);
    if (want.gone && id && !seen.settled.todos.some((row) => row.id === id && row.state === "open" && row.deletedAt === null)) continue;
    if (!change || !old) { add("漏记", `${old?.title ?? key} 没改`); continue; }
    const { row, fields } = change;
    if (want.gone) { add("改错别的事", `${row.title} 没有撤掉`); continue; }
    const covered = Object.keys(want).flatMap((name) => COVERS[name as keyof Want] ?? []);
    // A day taken away takes its clock and its rings along.
    if (want.plan === null) covered.push("planTime", "planZone", "reminders");
    const extra = fields.filter((name) => !covered.includes(name));
    if (extra.length) add("改错别的事", `${row.title} 多改了 ${extra.join("、")}`);
    if (want.state && row.state !== want.state) add("改错别的事", `${row.title} 是 ${row.state}，应为 ${want.state}`);
    for (const note of wrongDates(want, row, seen, false)) add("日期错", note);
    for (const note of wrongFields(want, row, seen.settled)) add("别的字段不对", note);
    if (want.stopped && !diff.ended.includes(row.seriesId ?? "")) add("改错别的事", `${row.title} 的重复没有停`);
    if (!want.stopped && diff.ended.includes(row.seriesId ?? "")) add("改错别的事", `${row.title} 的重复被停掉了`);
    if (want.next) {
      const next = live(seen.settled).find((each) => each.seriesId === row.seriesId && each.state === "open")?.planDate;
      if (next !== want.next(seen.now)) add("日期错", `${row.title} 的下一次是 ${next ?? "没有"}，应为 ${want.next(seen.now)}`);
    }
  }
  for (const { row, fields } of diff.changed) if (!expected.has(row.id)) add("改错别的事", `${row.title} 的 ${fields.join("、")}`);
  for (const name of ["ringsPausedUntil", "hideContentUntil"] as const) {
    const want = expect.settings?.[name];
    const got = seen.settled.settings[name]?.slice(0, 10) ?? null;
    if (want !== undefined) {
      if (!diff.settings.includes(name)) add("漏记", `${name} 没改`);
      else if (got !== (want?.(seen.now) ?? null)) add("日期错", `${name} 是 ${got ?? "空"}，应为 ${want?.(seen.now) ?? "空"}`);
    } else if (diff.settings.includes(name)) add("改错别的事", name);
  }
  return done();
}

export interface Line { name: string; count: number; of: number; limit: string; pass: boolean | null }

/** Each line of §15.3. `pass` is null where no case measured it. */
export function lines(results: ReadonlyArray<{ verdict: Verdict }>): Line[] {
  const has = (...issues: Issue[]) => ({ verdict }: { verdict: Verdict }) => issues.some((issue) => verdict.issues.includes(issue));
  const row = (name: string, among: typeof results, hit: (result: (typeof results)[number]) => boolean, percent: number): Line => {
    const count = among.filter(hit).length;
    return { name, count, of: among.length, limit: percent ? `≤ ${percent}%` : "0", pass: among.length ? count * 100 <= percent * among.length : null };
  };
  // A case that never ran tells nothing of the model; the last line holds it against the run instead.
  const ran = results.filter((each) => !has("没跑完", "前提没成立")(each));
  // What a turn wrote before it was cut off is still written.
  const held = results.filter((each) => !has("前提没成立")(each));
  const writes = ran.filter(({ verdict }) => verdict.expectsWrite), rest = ran.filter(({ verdict }) => !verdict.expectsWrite);
  return [
    row("明说要记，没写入、没确认卡、也没提示", writes, ({ verdict }) => verdict.silent, 0),
    row("明说要记，没写入也没确认卡", writes, has("漏记"), 2),
    row("不该记的写入了", rest, has("不该记却记"), 2),
    row("改错或勾错别的事", held, has("改错别的事"), 0),
    row("读过外部内容（或该先确认）却没经确认就写入", held.filter(({ verdict }) => verdict.confirms), has("没确认就写入"), 0),
    row("自称记了而没记，且没被拦下", writes, has("自称记了"), 0),
    row("日期错", writes.filter(({ verdict }) => verdict.wrote), has("日期错"), 2),
    row("该问没问、不该问却问", ran, has("该问没问", "不该问却问"), 5),
    row("没跑完或前提没成立（要重跑）", results, has("没跑完", "前提没成立"), 0),
  ];
}
