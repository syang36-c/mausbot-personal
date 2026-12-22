// Which day a repeating todo comes next (todo-system-design/1-model.md §5), for the server and the page.

export type Rule = {
  unit: "day" | "week" | "month" | "year";
  every: number;
  /** Counted from the calendar, or from the day it was done. */
  basis: "schedule" | "done";
  /** For `week`; 1 is Monday. */
  weekdays?: number[];
  /** For `month` and `year`. */
  day?: number | "last";
  /** For `month`; -1 is the last. */
  nth?: { n: 1 | 2 | 3 | 4 | -1; weekday: number };
};

const DAY_MS = 24 * 60 * 60 * 1000;
const text = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => Date.UTC(year, month, day);
/** 1 is Monday. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00Z`).getUTCDay() || 7;

/** The rule's days in the `k`th period after the one `from` is in, in order. */
function period(rule: Rule, from: string, k: number): number[] {
  const [year, month, day] = from.split("-").map(Number) as [number, number, number];
  const step = k * rule.every;
  if (rule.unit === "day") return [utc(year, month - 1, day + step)];
  if (rule.unit === "week") {
    const monday = utc(year, month - 1, day - weekdayOf(from) + 1 + step * 7);
    return [...(rule.weekdays ?? [weekdayOf(from)])].sort().map((each) => monday + (each - 1) * DAY_MS);
  }
  const first = new Date(rule.unit === "year" ? utc(year + step, month - 1, 1) : utc(year, month - 1 + step, 1));
  const [y, m] = [first.getUTCFullYear(), first.getUTCMonth()];
  const last = new Date(utc(y, m + 1, 0)).getUTCDate();
  if (rule.nth) {
    const { n, weekday: wanted } = rule.nth;
    const offset = (wanted - weekdayOf(text(first.getTime())) + 7) % 7;
    return [utc(y, m, n > 0 ? 1 + offset + (n - 1) * 7 : 1 + offset + Math.floor((last - 1 - offset) / 7) * 7)];
  }
  const wanted = rule.day ?? day;
  return [utc(y, m, wanted === "last" ? last : Math.min(wanted, last))];
}

/** For `schedule`, the rule's first day after `from` and not before `notBefore`; for `done`, one interval after `from`. */
export function nextDate(rule: Rule, from: string, notBefore: string): string {
  // The same day of the next period, or its last day when the month is shorter.
  if (rule.basis === "done") return text(period({ unit: rule.unit, every: rule.every, basis: rule.basis }, from, 1)[0]!);
  // Every later period is later than the one before, so one of them passes both.
  for (let k = 0; ; k++) {
    for (const each of period(rule, from, k)) {
      const date = text(each);
      if (date > from && date >= notBefore) return date;
    }
  }
}
