// The days a case names, worked out for the day it runs on (todo-system-design/2-capture.md §8.2). Proven on 2026-12-21.
import { weekdayOf } from "../../shared/todo-rule.ts";
import { addDays, addMinutes, localWall, wallInstant } from "../../server/todo/rings.ts";

export interface Now { ms: number; zone: string }
export type Day = (now: Now) => string;

const today = ({ ms, zone }: Now) => localWall(ms, zone).slice(0, 10);
export const clock = ({ ms, zone }: Now) => localWall(ms, zone).slice(11, 16);

export const dayOffset = (days: number): Day => (now) => addDays(today(now), days);

/** "周三": the nearest one after today; 1 is Monday. */
export const nextWeekday = (weekday: number): Day => (now) => addDays(today(now), (weekday - weekdayOf(today(now)) + 6) % 7 + 1);

/** "下周三" is `weeks` 1, "下下周三" 2: calendar weeks, from Monday. */
export const weekdayIn = (weeks: number, weekday: number): Day => (now) => addDays(today(now), weeks * 7 + weekday - weekdayOf(today(now)));

/** The first of `weekdays`, today included unless its clock `at` has passed. */
export const upcoming = (weekdays: readonly number[], at = "24:00"): Day => (now) => {
  const from = clock(now) < at ? 0 : 1;
  return addDays(today(now), [0, 1, 2, 3, 4, 5, 6].map((days) => days + from).find((days) => weekdays.includes(weekdayOf(addDays(today(now), days))))!);
};

export const endOfMonth: Day = (now) => {
  const [year, month] = today(now).split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

/** "3 号": the nearest day of that number, today included. */
export const dayOfMonth = (number: number): Day => (now) => {
  let day = today(now);
  while (Number(day.slice(8)) !== number) day = addDays(day, 1);
  return day;
};

/** The day in another zone on which its clock next shows `at`. */
export const nextClockIn = (zone: string, at: string): Day => ({ ms }) => {
  const day = localWall(ms, zone).slice(0, 10);
  return wallInstant(`${day}T${at}`, zone) > ms ? day : addDays(day, 1);
};

/** "12 月 25 日", as a page or a person writes a day. */
export const written = (day: string) => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8))} 日`;

export { addMinutes, localWall, wallInstant };
