// Chinese time phrases, shared by the page and the server: a table of words (LEXICON) read left to right, adjacent words
// grouped into phrases, then the rules of todo-system-design/2-capture.md §8. Anything it cannot state exactly is
// `ok: false`. The phone's Kotlin reader passes the same cases: packages/phone-protocol/fixtures/todo-time-cases.json.

import { nextDate, type Rule } from "./todo-rule.ts";

/** `plan` and `due` are local days (YYYY-MM-DD), `time` is the local HH:MM of `plan`, or of `due` when there is no
 * `plan`. `zone` is set only when the text names one. `assumed` marks a clock the person did not say outright.
 * `matched` are the UTF-16 ranges of `text` that were read as the time, in order. With `repeat`, `plan` is the first
 * day of it. */
export type TodoTime =
  | { ok: true; plan?: string; due?: string; time?: string; zone?: string; repeat?: Rule; assumed: boolean; matched: Array<{ start: number; end: number }> }
  | { ok: false };

const MINUTE = 60_000, DAY = 1440 * MINUTE;

type Part = "凌晨" | "早上" | "上午" | "中午" | "下午" | "傍晚" | "晚上" | "睡前" | "今晚";
export const DEFAULT_MINUTES: Record<Part, number | null> = { 凌晨: null, 早上: 540, 上午: 540, 中午: 720, 下午: 840, 傍晚: 1080, 晚上: 1200, 睡前: 1320, 今晚: 1200 };

interface Atom {
  /** A day, as UTC midnight of the local date. */
  day?: number;
  part?: Part;
  clock?: { hour: number; minute: number; literal: boolean; vague: boolean };
  /** With `day`, its first turn from today on. */
  repeat?: Rule;
  /** Minutes from now. */
  after?: number;
  /** "等会儿", "晚点": minutes from now, only with a reminder word. */
  soon?: number;
  zone?: boolean;
  due?: boolean;
  /** The day carries no ring even with a reminder word ("尽快"). */
  quiet?: boolean;
  /** Names a time that is not this to-do's: the whole phrase around it is left alone. */
  past?: boolean;
}

interface Context { today: number; early: boolean }

const DIGITS = "零一二三四五六七八九";
const NUM = "(?:\\d+|[零一二两三四五六七八九十]+)";
const WEEK = "(?:周|星期|礼拜)";
const WEEKDAY = "[一二三四五六日天]";

function numberOf(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const parts = text.replace("两", "二").replace(/^零(?=.)/, "").split("十");
  const digit = (part: string) => (part.length === 1 ? DIGITS.indexOf(part) : -1);
  if (parts.length === 1) return digit(parts[0]!) < 0 ? NaN : digit(parts[0]!);
  const tens = parts[0] ? digit(parts[0]) : 1, ones = parts[1] ? digit(parts[1]) : 0;
  return parts.length === 2 && tens > 0 && ones >= 0 ? tens * 10 + ones : NaN;
}

const iso = (day: number) => new Date(day).toISOString().slice(0, 10);
const mondayIndex = (day: number) => (new Date(day).getUTCDay() + 6) % 7;

function dateOf(year: number, month: number, date: number): number | null {
  const day = Date.UTC(year, month, date);
  return new Date(day).getUTCDate() === date ? day : null;
}

/** The first `date`th of a month, or `month`/`date` of a year, that has not passed. */
function upcoming(today: number, date: number, month?: number): number | null {
  const year = new Date(today).getUTCFullYear(), from = new Date(today).getUTCMonth();
  for (let step = 0; step < (month === undefined ? 3 : 2); step++) {
    const day = month === undefined ? dateOf(year, from + step, date) : month >= 0 && month < 12 ? dateOf(year + step, month, date) : null;
    if (day !== null && day >= today) return day;
  }
  return null;
}

type Word = [pattern: string, read: (match: RegExpExecArray, context: Context) => Atom | "unsure" | null];

const PARTS: Array<[string, Part]> = [["凌晨", "凌晨"], ["早上|早晨|清晨", "早上"], ["上午", "上午"], ["中午", "中午"], ["下午", "下午"], ["傍晚", "傍晚"], ["晚上|夜里", "晚上"], ["睡前", "睡前"]];
const ahead = (context: Context, days: number): number => context.today + (context.early && days > 0 ? days - 1 : days) * DAY;
const unsure: Word[1] = () => "unsure";

/** The first day of `rule` from today, or after today. */
const turn = (rule: Rule, today: number, after = false): number =>
  Date.parse(nextDate({ ...rule, every: 1 }, iso(today - (after ? 0 : DAY)), iso(today - (after ? 0 : DAY))));
const repeats = (context: Context, rule: Omit<Rule, "every" | "basis">, every = 1): Atom | "unsure" => {
  const repeat: Rule = { every, basis: "schedule", ...rule };
  return every >= 1 && every <= 99 ? { repeat, day: turn(repeat, context.today) } : "unsure";
};
const weekdaysOf = (text: string) => [...new Set([...text].map((char) => "一二三四五六日天".indexOf(char)).filter((index) => index >= 0).map((index) => Math.min(index, 6) + 1))].sort();
const EVERY = "每(?:一)?(?:个)?";

/** At each position the longest match wins; `null` means "these characters are not a time". */
const LEXICON: Word[] = [
  // Said, but not something a single to-do time can hold.
  ["每(?:个)?(?:周|星期|礼拜|月|年|次|两|隔|小时|分钟)|每[一二三四五六七八九十\\d]|隔[二两三四五六七八九十\\d]+天|早晚|早中晚|提前|前[一两]天", unsure],
  // Several times a day, and "whenever it is".
  [`每(?:一)?[天日](?:[两二三四五六七八九]|\\d+)[次顿遍趟]|每逢|逢(?=${WEEK}|[\\d一二三四五六七八九十]+[号日])`, unsure],
  // Days a week, and every other week: counts and weeks a rule cannot state.
  [`(?:每(?:一)?(?:个)?|[一两\\d]个?)${WEEK}[一二两三四五六七\\d]天(?![气亮黑])|隔(?:一)?(?:个)?${WEEK}的?|(?<![订账菜名清传买简孤接保])[单双]${WEEK}(?=${WEEK}?的?${WEEKDAY})`, unsure],
  ["农历|阴历|正月|腊月|初[一二三四五六七八九十]|除夕|春节|元旦|元宵|清明|端午|中秋|重阳|冬至|夏至|立春|国庆|年前|当地时间", unsure],
  [`${WEEK}${WEEKDAY}[、一二三四五六日](?![点十:月号日天个起下\\d])`, unsure],

  [`${WEEK}${WEEKDAY}[次遍趟]`, unsure],
  [`${NUM}\\s*个?月(?:之后|以后|后)`, unsure],

  ["(?:每(?:一)?天|每日|(?<![今明后昨前])天天)(?![都很])", (_, c) => repeats(c, { unit: "day" })],
  ["每(晚|早)上?", (m, c) => ({ ...repeats(c, { unit: "day" }) as Atom, part: m[1] === "晚" ? "晚上" : "早上" })],
  ["隔(?:一)?天", (_, c) => repeats(c, { unit: "day" }, 2)],
  [`每\\s*(${NUM})\\s*(天|个?月)`, (m, c) => repeats(c, m[2] === "天" ? { unit: "day" } : { unit: "month", day: new Date(c.today).getUTCDate() }, numberOf(m[1]!))],
  // "下个工作日" and "7个工作日" name one day or a span, not every workday.
  ["(?:每个?工作日|(?<![个非第一二两三四五六七八九十几\\d下这本上头末首]\\s*)工作日)(?![志报记程常期])", (_, c) => repeats(c, { unit: "week", weekdays: [1, 2, 3, 4, 5] })],
  [`${EVERY}周末`, (_, c) => repeats(c, { unit: "week", weekdays: [6, 7] })],
  [`(?:${EVERY}|每\\s*(${NUM})\\s*个?${WEEK}的?)${WEEK}(${WEEKDAY}(?:[、和]?(?:${WEEK}${WEEKDAY}|[一二三四五六日](?![起人楼个次些定下直共]))|[、和]天)*)(?![次遍趟点])`, (m, c) => repeats(c, { unit: "week", weekdays: weekdaysOf(m[2]!) }, m[1] ? numberOf(m[1]) : 1)],
  [`${EVERY}${WEEK}(${WEEKDAY})[到至]${WEEK}?(${WEEKDAY})`, (m, c) => {
    const [from, to] = [weekdaysOf(m[1]!)[0]!, weekdaysOf(m[2]!)[0]!];
    return from < to ? repeats(c, { unit: "week", weekdays: Array.from({ length: to - from + 1 }, (_, index) => from + index) }) : "unsure";
  }],
  [`${EVERY}月的?\\s*(${NUM})\\s*[号日]`, (m, c) => (numberOf(m[1]!) <= 31 ? repeats(c, { unit: "month", day: numberOf(m[1]!) }) : "unsure")],
  [`${EVERY}月(?:的?最后一天|底)`, (_, c) => repeats(c, { unit: "month", day: "last" })],
  [`${EVERY}月的?(?:第([一二三四])|最后一)个?${WEEK}(${WEEKDAY})`, (m, c) => repeats(c, { unit: "month", nth: { n: m[1] ? "一二三四".indexOf(m[1]) + 1 as 1 | 2 | 3 | 4 : -1, weekday: weekdaysOf(m[2]!)[0]! } })],
  [`每年的?\\s*(${NUM})\\s*月\\s*(${NUM})\\s*[号日]`, (m, c) => {
    const day = upcoming(c.today, numberOf(m[2]!), numberOf(m[1]!) - 1);
    return day === null ? "unsure" : { day, repeat: { unit: "year", every: 1, basis: "schedule", day: numberOf(m[2]!) } };
  }],

  ["大前天|前天|昨天|昨日|昨晚", () => ({ past: true })],
  [`上(?:上)?(?:个)?(?:${WEEK}(?:${WEEKDAY}|末)?|月(?:${NUM}[号日])?)`, () => ({ past: true })],

  [`(?:去年|前年)(?:${NUM}\\s*月(?:${NUM}\\s*[号日])?)?`, () => ({ past: true })],
  [`(\\d{4}|今|明|后)年\\s*(${NUM})\\s*月\\s*(${NUM})\\s*[号日]`, (m, c) => {
    const year = "今明后".includes(m[1]!) ? new Date(c.today).getUTCFullYear() + "今明后".indexOf(m[1]!) : Number(m[1]);
    const day = dateOf(year, numberOf(m[2]!) - 1, numberOf(m[3]!));
    return day === null ? "unsure" : day < c.today ? { past: true } : { day };
  }],

  ["大后天", (_, c) => ({ day: ahead(c, 3) })],
  ["(?<![以之然最])后天", (_, c) => ({ day: ahead(c, 2) })],
  ["明天|明日|明儿", (_, c) => ({ day: ahead(c, 1) })],
  ["今天|今日", (_, c) => ({ day: c.today })],
  ["明早", (_, c) => ({ day: ahead(c, 1), part: "早上" })],
  ["明晚", (_, c) => ({ day: ahead(c, 1), part: "晚上" })],
  ["今早", (_, c) => ({ day: c.today, part: "早上" })],
  ["今晚", (_, c) => ({ day: c.today, part: "今晚" })],
  [`(下下|下个?|这个?|本)?${WEEK}(${WEEKDAY})`, (m, c) => {
    const index = "一二三四五六日".indexOf(m[2] === "天" ? "日" : m[2]!), now = mondayIndex(c.today), prefix = m[1]?.[0];
    let days = prefix === "下" ? (m[1] === "下下" ? 14 : 7) - now + index : (index - now + 7) % 7;
    if (!prefix && days === 0 && !c.early) days = 7;
    return { day: c.today + days * DAY };
  }],
  [`(下下|下个?|这个?|本)?周末(之前|以前|前)?`, (m, c) => {
    const now = mondayIndex(c.today);
    let days = m[1]?.startsWith("下") ? (m[1] === "下下" ? 19 : 12) - now : (5 - now + 7) % 7;
    if (m[2]) days = days === 0 ? 6 : days - 1;
    return { day: c.today + days * DAY, due: !!m[2] };
  }],
  [`下(?:个)?${WEEK}(?:之内|以内|内)`, (_, c) => ({ day: c.today + (13 - mondayIndex(c.today)) * DAY, due: true })],
  [`下(?:个)?${WEEK}(?!几)`, (_, c) => ({ day: c.today + (7 - mondayIndex(c.today)) * DAY })],
  [`(?:本|这(?:个)?)${WEEK}(?:之内|以内|内)`, (_, c) => ({ day: c.today + (6 - mondayIndex(c.today)) * DAY, due: true })],
  [`(?:(${NUM})\\s*月|(下下|下)个?月)\\s*(${NUM})\\s*[号日]`, (m, c) => {
    const date = numberOf(m[3]!), now = new Date(c.today);
    const day = m[2] ? dateOf(now.getUTCFullYear(), now.getUTCMonth() + m[2].length, date) : upcoming(c.today, date, numberOf(m[1]!) - 1);
    return day === null ? "unsure" : { day };
  }],
  ["下(?:个)?月底(之前|以前|前)?", (m, c) => ({ day: Date.UTC(new Date(c.today).getUTCFullYear(), new Date(c.today).getUTCMonth() + 2, 0), due: !!m[1] })],
  ["下下(?:个)?月", unsure],
  ["下(?:个)?月", (_, c) => ({ day: Date.UTC(new Date(c.today).getUTCFullYear(), new Date(c.today).getUTCMonth() + 1, 1) })],
  [`(?<![\\d零一二两三四五六七八九十排第编型学]|工号|编号|尾号)(${NUM})\\s*号(?![楼线门桌房床机窗车院柜电字色座球站口厅馆快])`, (m, c) => {
    const day = upcoming(c.today, numberOf(m[1]!));
    return day === null ? "unsure" : { day };
  }],
  ["(?:本)?月底(?:之前|以前|前)", (_, c) => ({ day: Date.UTC(new Date(c.today).getUTCFullYear(), new Date(c.today).getUTCMonth() + 1, 0), due: true })],
  ["年底(?:之前|以前|前)", (_, c) => ({ day: Date.UTC(new Date(c.today).getUTCFullYear(), 11, 31), due: true })],
  [`(${NUM})\\s*个?${WEEK}(?:之内|以内|内)`, (m, c) => ({ day: c.today + numberOf(m[1]!) * 7 * DAY, due: true })],
  [`(${NUM})\\s*天(?:之内|以内|内)`, (m, c) => ({ day: c.today + numberOf(m[1]!) * DAY, due: true })],
  [`(${NUM})\\s*(天|个?${WEEK})(?:之后|以后|后)`, (m, c) => ({ day: c.today + numberOf(m[1]!) * (m[2] === "天" ? 1 : 7) * DAY })],
  ["过两天", (_, c) => ({ day: c.today + 2 * DAY, quiet: true })],
  ["尽快|这两天", (_, c) => ({ day: c.today, quiet: true })],

  ...["(?:之后|以后|后)", ""].map((after): Word => [`${after ? "" : "(?:再)?过"}(半个?|(?:${NUM})(?:个半|个)?)\\s*(分钟|小时|钟头)${after}`, (m) => {
    const half = m[1]!.endsWith("个半"), partial = m[1]!.startsWith("半"), count = partial ? 0.5 : numberOf(m[1]!.replace(/个半?$/, "")) + (half ? 0.5 : 0);
    return Number.isNaN(count) || (m[2] === "分钟" && (half || partial)) ? "unsure" : { after: count * (m[2] === "分钟" ? 1 : 60) };
  }]),
  ["等会儿?|等一会儿?|待会儿?|一会儿", () => ({ soon: 30 })],
  ["晚点|晚一点|晚些", () => ({ soon: 120 })],

  ...PARTS.map(([pattern, part]): Word => [`(?:${pattern})(?!好)`, () => ({ part })]),
  // "早8点", "晚9点": the one character is a part of day only right before a clock; "早一点" is "a bit earlier".
  ...([["早", "早上"], ["晚", "晚上"]] as const).map(([word, part]): Word => [`(?<![最提很太更较多这那么趁迟清傍早])${word}(?!一点(?![半钟]))(?=\\s*(?:${NUM}\\s*点|\\d{1,2}:\\d{2}))`, () => ({ part })]),
  [`(${NUM})\\s*点(?:(半)|(一刻)|(三刻)|(钟)|(\\d{1,2}|[二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九])分?|([一二两三四五六七八九])分)?`, (m) => {
    const rest = m.input.slice(m.index + m[0].length);
    if (/^(?:[零一二两三四五六七八九\d都也儿点水]|几|折|[:]|意见|建议|看法|要求|问题|想法|内容)/.test(rest)) return null;
    const hour = numberOf(m[1]!), minute = m[2] ? 30 : m[3] ? 15 : m[4] ? 45 : numberOf(m[6] ?? m[7] ?? "0");
    const vague = m[0] === "一点";
    return hour <= 24 && minute < 60 ? { clock: { hour, minute, literal: false, vague } } : null;
  }],
  ["(?<!\\d|比例|比分|福音)(\\d{1,2}):(\\d{2})(?!\\d)", (m) => {
    const hour = Number(m[1]), minute = Number(m[2]);
    return hour < 24 && minute < 60 ? { clock: { hour, minute, literal: m[1]!.startsWith("0"), vague: false } } : null;
  }],
];
const RULES = LEXICON.map(([pattern, read]) => [new RegExp(pattern, "y"), read] as const);

const ZONES: Record<string, string> = {
  北京: "Asia/Shanghai", 上海: "Asia/Shanghai", 中国: "Asia/Shanghai", 香港: "Asia/Hong_Kong", 东京: "Asia/Tokyo", 日本: "Asia/Tokyo",
  新加坡: "Asia/Singapore", 伦敦: "Europe/London", 巴黎: "Europe/Paris", 柏林: "Europe/Berlin", 悉尼: "Australia/Sydney",
  纽约: "America/New_York", 美东: "America/New_York", 洛杉矶: "America/Los_Angeles", 旧金山: "America/Los_Angeles", 硅谷: "America/Los_Angeles", 美西: "America/Los_Angeles",
};
const ZONE = new RegExp(`(${Object.keys(ZONES).join("|")})时间`);

const QUESTION = /[?？]|吗|呢[\s。！!]*$|是不是|有没有|什么时候|几点|哪天|几号/;
const REMINDER = /提醒|叫我|叫醒|别忘/;
/** "有一点", "快一点", "提三点": a count or a degree, not a clock. */
const NOT_A_CLOCK_AFTER = /[有这那快慢好多早差第提几讲]/;
/** What is done before noon, so "5 点" with it is not 17:00. */
const EARLY = /起床|早起|赶(?:飞机|火车|高铁|早班)|晨跑/;

interface Found extends Atom { start: number; end: number }

function lex(text: string, context: Context, zone: RegExpExecArray | null): Found[] | null {
  const found: Found[] = [];
  for (let at = 0; at < text.length;) {
    let best: { end: number; atom: Atom | "unsure" | null } | undefined;
    if (zone && at === zone.index) best = { end: at + zone[0].length, atom: { zone: true } };
    else for (const [pattern, read] of RULES) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match && (!best || pattern.lastIndex > best.end)) best = { end: pattern.lastIndex, atom: read(match, context) };
    }
    if (!best) { at++; continue; }
    if (best.atom === "unsure" || Number.isNaN(best.atom?.day)) return null;
    const counted = best.atom?.clock && found.at(-1)?.end !== at && (NOT_A_CLOCK_AFTER.test(text[at - 1] ?? "") || (text[at - 1] === "了" && best.end === text.length));
    if (best.atom && !counted) found.push({ ...best.atom, start: at, end: best.end });
    at = best.end;
  }
  return found;
}

/** `from` is where the clock's words begin, its part of day included. */
interface Phrase { day?: number; repeat?: Rule; part?: Part; clock?: Found & { from: number }; quiet?: boolean; due: boolean; start: number; end: number }

/** Adjacent words make one phrase, with the "截止…" before it or the "…前" after it. */
function phrases(text: string, atoms: Found[], reminder: boolean): Phrase[] | null {
  const groups: Found[][] = [];
  for (const atom of atoms) {
    const last = groups.at(-1);
    if (last && !text.slice(last.at(-1)!.end, atom.start).trim()) last.push(atom);
    else groups.push([atom]);
  }
  const result: Phrase[] = [];
  for (const group of groups) {
    let { start } = group[0]!, { end } = group.at(-1)!;
    const of = /^\s*的/.test(text.slice(end));
    // "每天的8点": dropping the repeat would leave its clock to be read as one time only.
    if (of && atoms.length > group.length && group.some((atom) => atom.repeat)) return null;
    if (of || group.some((atom) => atom.past)) continue;
    const phrase: Phrase = { due: group.some((atom) => atom.due), start, end };
    for (const atom of group) {
      if ((atom.day !== undefined && phrase.day !== undefined) || (atom.part && phrase.part) || (atom.clock && phrase.clock)) return null;
      if (atom.day !== undefined) phrase.day = atom.day;
      if (atom.part) phrase.part = atom.part;
      if (atom.clock) phrase.clock = { ...atom, from: group.find((word) => word.part && word.day === undefined)?.start ?? atom.start };
      if (atom.quiet) phrase.quiet = true;
      if (atom.repeat) phrase.repeat = atom.repeat;
    }
    // A lone "一点" is "a bit" far more often than one o'clock.
    if (phrase.clock?.clock!.vague && phrase.day === undefined && !phrase.part && (!reminder || end === text.length)) continue;
    const suffix = /^\s*(前后|左右|之后|以后|截止|下班前|之前|以前|之内|以内|前|内)/.exec(text.slice(end));
    if (suffix) {
      if (/后|左右/.test(suffix[1]!)) return null;
      phrase.due = true;
      phrase.end = end + suffix[0].length;
    }
    const prefix = /(?:截止(?:日期|时间)?|最晚|deadline)(?:到|是|:)?\s*$/i.exec(text.slice(0, start));
    if (prefix) {
      phrase.due = true;
      phrase.start = prefix.index;
    }
    result.push(phrase);
  }
  return result;
}

/** Minutes after the day's midnight; 1440 is the next day's 00:00. `null`: the words contradict each other. */
function minutesOf(clock: NonNullable<Atom["clock"]>, part: Part | undefined, bare: () => number): number | null {
  let { hour } = clock;
  if (!part) {
    if (!clock.literal && hour >= 1 && hour <= 12) hour = bare();
  } else if (part === "凌晨" || part === "早上" || part === "上午") {
    if (hour > 12 || (part !== "凌晨" && hour >= 1 && hour < 5)) return null;
    if (part === "凌晨") hour %= 12;
  } else if (part === "中午") {
    if (hour === 1 || hour === 2) hour += 12;
    else if (hour !== 11 && hour !== 12) return null;
  } else if (part === "下午" || part === "傍晚") {
    if (hour < 12) hour += 12;
  } else {
    if (hour === 12) hour = 24;
    else if (hour < 5) return null;
    else if (hour < 12) hour += 12;
  }
  return hour > 24 || (hour === 24 && clock.minute) ? null : hour * 60 + clock.minute;
}

function wallOf(now: number, zone: string): { day: number; minutes: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
    .formatToParts(now).map((part) => [part.type, Number(part.value)]));
  return { day: Date.UTC(parts.year!, parts.month! - 1, parts.day), minutes: (parts.hour! % 24) * 60 + parts.minute! };
}

const clockText = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** `now` is when the message was sent, in ms; `zone` is the person's IANA zone. */
export function best_effort_todo_time(text: string, now: number, zone: string): TodoTime {
  // Full-width digits and colon keep their length, so `matched` still indexes the original text.
  const plain = text.replace(/[０-９：]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    // A title names no time of its own.
    .replace(/《[^》]*》/g, (title) => "□".repeat(title.length));
  if (QUESTION.test(plain)) return { ok: false };
  const named = ZONE.exec(plain);
  const here = named ? ZONES[named[1]!]! : zone;
  const { day: today, minutes: nowMinutes } = wallOf(now, here);
  const reminder = REMINDER.test(plain);
  const atoms = lex(plain, { today, early: nowMinutes < 240 }, named);
  if (!atoms) return { ok: false };
  const read = phrases(plain, atoms.filter((atom) => atom.after === undefined && atom.soon === undefined), reminder);
  if (!read) return { ok: false };
  const span = ({ start, end }: { start: number; end: number }) => ({ start, end });
  const relative = (atom: Found, minutes: number, assumed: boolean): TodoTime => {
    const at = wallOf(now + minutes * MINUTE, here);
    return { ok: true, plan: iso(at.day), time: clockText(at.minutes), assumed, matched: [span(atom)] };
  };

  const after = atoms.filter((atom) => atom.after !== undefined);
  if (after.length) return after.length === 1 && !read.length && !named ? relative(after[0]!, after[0]!.after!, false) : { ok: false };
  if (!read.length) {
    const soon = atoms.find((atom) => atom.soon !== undefined);
    return soon && reminder && !named ? relative(soon, soon.soon!, true) : { ok: false };
  }

  // One plan phrase and one deadline, each at most one day, one part of day and one clock.
  const merged: Partial<Record<"plan" | "due", Phrase>> = {};
  for (const phrase of read) {
    const key = phrase.due ? "due" : "plan", into = merged[key];
    if (!into) { merged[key] = { ...phrase }; continue; }
    if (phrase.due || (phrase.day !== undefined && into.day !== undefined && phrase.day !== into.day) || (phrase.part && into.part) || (phrase.clock && into.clock) || (phrase.repeat && into.repeat)) return { ok: false };
    into.day ??= phrase.day;
    into.part ??= phrase.part;
    into.clock ??= phrase.clock;
    into.quiet ||= phrase.quiet;
    into.repeat ??= phrase.repeat;
  }
  const { plan, due } = merged;
  if (plan && due?.clock) return { ok: false };
  const timed = plan ?? due!;
  const { repeat } = timed;
  // A repeat has no deadline, and needs something to be repeated.
  if (repeat && (due || !read.reduceRight((rest, { start, end }) => rest.slice(0, start) + rest.slice(end), plain).trim())) return { ok: false };
  if (named && (!timed.clock || (timed.day !== undefined && !repeat))) return { ok: false };

  let day = timed.day, time: number | undefined, assumed = false, dropped: Phrase["clock"];
  if (timed.clock) {
    const clock = timed.clock.clock!;
    // Without a part of day: 1–6 is the afternoon; 7–12 is the morning of a named day, else the next one to come.
    const early = EARLY.test(plain), late = day === undefined && (nowMinutes >= 1320 || nowMinutes < 300);
    const guessed = !timed.part && !clock.literal && clock.hour >= 1 && clock.hour <= 6 && (early || late);
    const bare = () => clock.hour <= 6 ? clock.hour + (guessed && (early || (clock.hour * 60 + clock.minute - nowMinutes + DAY / MINUTE) % (DAY / MINUTE) <= 720) ? 0 : 12)
      : day !== undefined ? clock.hour
      : [clock.hour % 12, clock.hour % 12 + 12].find((hour) => hour * 60 + clock.minute > nowMinutes) ?? clock.hour % 12;
    const minutes = minutesOf(clock, timed.part, bare);
    if (minutes === null) return { ok: false };
    // Midnight at the end of a day is the next day, which the rule would not name.
    if (minutes === 1440 && repeat && (repeat.unit !== "day" || repeat.every !== 1)) return { ok: false };
    assumed = guessed || (repeat?.unit === "day" && !timed.part && !clock.literal && clock.hour <= 12);
    if (day === undefined) day = today + (minutes > nowMinutes ? 0 : DAY);
    time = minutes;
    if (minutes === 1440) day += DAY;
    else if (repeat && day === today && minutes <= nowMinutes) day = turn(repeat, today, true);
    // A time already gone is not saved: the day stays and the clock stays in the words.
    else if (day === today && minutes <= nowMinutes) { time = undefined; dropped = timed.clock; }
  } else if (plan && !plan.quiet && (reminder || plan.part === "今晚")) {
    const minutes = plan.part ? DEFAULT_MINUTES[plan.part] : 540;
    if (minutes !== null) {
      if (day === undefined) day = today + (minutes > nowMinutes ? 0 : DAY);
      if (repeat && day === today && minutes <= nowMinutes) day = turn(repeat, today, true);
      if (day !== today || minutes > nowMinutes) time = minutes;
      else if (!plan.part) {
        time = (Math.floor(nowMinutes / 60) + 2) * 60;
        if (time >= 1440) {
          const soon = wallOf(now + 30 * MINUTE, here);
          day = soon.day;
          time = soon.minutes;
        }
      }
      assumed = time !== undefined;
    }
  }
  day ??= today;

  const matched = read.flatMap((phrase) => {
    if (!dropped || phrase.start > dropped.from || phrase.end < dropped.end) return [span(phrase)];
    const end = phrase.start + plain.slice(phrase.start, dropped.from).trimEnd().length;
    return end > phrase.start ? [{ start: phrase.start, end }] : [];
  });
  return {
    ok: true,
    ...(plan ? { plan: iso(day) } : {}),
    ...(due ? { due: iso(plan ? due.day ?? today : day) } : {}),
    ...(time === undefined ? {} : { time: clockText(time) }),
    ...(named ? { zone: here } : {}),
    ...(repeat ? { repeat } : {}),
    assumed,
    matched,
  };
}
