// A date a bot gives, held against its weekday and against how the person's own words read (todo-system-design/
// 2-capture.md §8.3, §13.3).
import { z } from "zod";

import { best_effort_todo_time, DEFAULT_MINUTES } from "../../shared/todo-time.ts";
import { validZone } from "../host/check-back-time.ts";
import { addDays, localWall } from "./rings.ts";

export type CheckedWhen = { ok: true; date: string; time: string | null; zone: string | null } | { ok: false; text: string; differs?: true };

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekday = (date: string) => new Date(`${date}T00:00Z`).getUTCDay();
export const dayName = (date: string) => `${SHORT[weekday(date)]} ${date}`;
/** The clocks a reminder gets when none is said. */
export const DEFAULT_CLOCKS = new Set(Object.values(DEFAULT_MINUTES).flatMap((minutes) => (minutes === null ? [] : [new Date(minutes * 60_000).toISOString().slice(11, 16)])));
// Words that name a day; a clock alone ("10 点") leaves the day to the reader, so it contradicts none.
const DAY_WORDS = /[天周月号日末底今明]|星期|礼拜|\d[./-]\d/;

/** `"Tue 2026-12-22 09:00 Asia/Tokyo"` or `"in 20 minutes"`. `resent`: this very value was sent back in this turn for
 * reading differently from `said`, so it is taken now. A wrong weekday never is. `vouched`: another date of the call is the
 * one `said` reads as. `added`: a new to-do, which has no clock of its own to keep. */
export function checkWhen({ value, said, now, zone, resent, vouched = false, added = false }: { value: string; said: string; now: number; zone: string; resent: boolean; vouched?: boolean; added?: boolean }): CheckedWhen {
  const ahead = /^in (\d+) (minute|hour|day)s?$/i.exec(value.trim());
  if (ahead) {
    const unit = { minute: 60_000, hour: 3_600_000, day: 86_400_000 }[ahead[2]!.toLowerCase() as "minute" | "hour" | "day"];
    const [date, time] = localWall(now + Number(ahead[1]) * unit, zone).split("T") as [string, string];
    return { ok: true, date, time: ahead[2]!.toLowerCase() === "day" ? null : time.slice(0, 5), zone: null };
  }
  const given = /^(?:([A-Za-z]{3,9}),? )?(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?(?: ([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*))?$/.exec(value.trim());
  const [, named, date, time = null, theirs = null] = given ?? [];
  if (!date || !z.iso.date().safeParse(date).success || (theirs && !validZone(theirs))) return { ok: false, text: `Not saved. "${value}" is not a date: use "Tue 2026-12-22" or "Tue 2026-12-22 09:00".` };
  const [today, clock] = localWall(now, zone).split("T") as [string, string];
  if (named && ![SHORT[weekday(date)]!, LONG[weekday(date)]!].some((each) => each.toLowerCase() === named.toLowerCase())) {
    const wanted = LONG.find((each) => each.toLowerCase().startsWith(named.toLowerCase())) ?? named;
    const next = Array.from({ length: 7 }, (_, n) => dayName(addDays(today, n))).map((each) => each.replace(/ \d{4}-/, " "));
    return { ok: false, text: `Not saved. ${date} is a ${LONG[weekday(date)]}, not ${wanted}. Next days: ${next.join(", ")}.` };
  }
  const read = best_effort_todo_time(said, now, zone);
  if (!resent && read.ok && read.matched.some(({ start, end }) => DAY_WORDS.test(said.slice(start, end)))) {
    const days = [read.plan, read.due].filter((each) => each !== undefined);
    if (added && time && DEFAULT_CLOCKS.has(time) && days.length && !read.time) return { ok: false, differs: true, text: `Not saved. "${said}" gives no clock, so it is not to ring. Send the date only; send the same again only if you are sure.` };
    if (!vouched && days.length && !days.includes(date)) return { ok: false, differs: true, text: `Not saved. "${said}" reads as ${dayName(days[0]!)}, you gave ${dayName(date)}. Send the right one; send the same again only if you are sure.` };
  }
  if (time && !theirs && date === today && time <= clock.slice(0, 5)) return { ok: false, text: `Not saved. ${time} today has passed. Save it with the date only and ask for a time.` };
  return { ok: true, date, time, zone: time ? theirs : null };
}
