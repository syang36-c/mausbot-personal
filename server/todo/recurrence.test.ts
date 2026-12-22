import { describe, expect, it } from "vitest";

import { nextDate } from "../../shared/todo-rule.ts";
import { parseRule } from "./recurrence.ts";

/** The next `count` days, each worked out from the one before. */
function run(value: object, from: string, count: number): string[] {
  const rule = parseRule({ every: 1, basis: "schedule", ...value })!;
  const days: string[] = [];
  for (let day = from; days.length < count; days.push(day)) day = nextDate(rule, day, day)!;
  return days;
}

describe("todo recurrence", () => {
  it("counts days, weeks and weekdays", () => {
    expect(run({ unit: "day", every: 3 }, "2026-12-21", 4)).toEqual(["2026-12-24", "2026-12-27", "2026-12-30", "2027-01-02"]);
    expect(run({ unit: "week", every: 2, weekdays: [2, 4] }, "2026-12-22", 4)).toEqual(["2026-12-24", "2027-01-05", "2027-01-07", "2027-01-19"]);
    expect(run({ unit: "week", weekdays: [1, 2, 3, 4, 5] }, "2026-12-25", 1)).toEqual(["2026-12-28"]);
  });

  it("keeps the rule's own day of the month through short months", () => {
    expect(run({ unit: "month", day: 31 }, "2026-12-31", 4)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(run({ unit: "month", day: 30 }, "2026-12-30", 3)).toEqual(["2027-01-30", "2027-02-28", "2027-03-30"]);
    expect(run({ unit: "month", day: "last" }, "2027-01-31", 2)).toEqual(["2027-02-28", "2027-03-31"]);
    expect(run({ unit: "month", nth: { n: 1, weekday: 3 } }, "2026-12-21", 2)).toEqual(["2027-01-06", "2027-02-03"]);
    expect(run({ unit: "month", nth: { n: -1, weekday: 5 } }, "2026-12-25", 2)).toEqual(["2027-01-29", "2027-02-26"]);
    expect(run({ unit: "year", day: 29 }, "2028-02-29", 4)).toEqual(["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  it("counts from the day it was done, starts no earlier than asked, and refuses what is not a rule", () => {
    expect(run({ unit: "month", basis: "done" }, "2027-01-31", 1)).toEqual(["2027-02-28"]);
    expect(nextDate(parseRule({ unit: "week", every: 1, basis: "schedule", weekdays: [1] })!, "2026-12-21", "2027-01-05")).toBe("2027-01-11");
    for (const value of [{ unit: "day", every: 0 }, { unit: "day", every: 100 }, { unit: "week", every: 1, weekdays: [8] }, { unit: "hour", every: 1 }]) {
      expect(parseRule({ basis: "schedule", ...value })).toBeNull();
    }
  });
});
