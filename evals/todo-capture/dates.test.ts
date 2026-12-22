import { describe, expect, it } from "vitest";

import { dayOffset, dayOfMonth, endOfMonth, nextClockIn, nextWeekday, upcoming, weekdayIn, written, type Day } from "./dates.ts";

const at = (wall: string) => ({ ms: Date.parse(`${wall}:00+08:00`), zone: "Asia/Shanghai" });
const every = [1, 2, 3, 4, 5, 6, 7];

describe("the days of 8-capture-cases.md", () => {
  it.each<[string, Day, string]>([
    ["1 明天", dayOffset(1), "2026-12-22"],
    ["2 周三", nextWeekday(3), "2026-12-23"],
    ["5 周五前", nextWeekday(5), "2026-12-25"],
    ["6 下周三", weekdayIn(1, 3), "2026-12-30"],
    ["7 月底前", endOfMonth, "2026-12-31"],
    ["8 这周末", upcoming([6]), "2026-12-26"],
    ["16 每天晚上九点", upcoming(every, "21:00"), "2026-12-21"],
    ["17 每月 31 号", dayOfMonth(31), "2026-12-31"],
    ["18 隔三天", dayOffset(3), "2026-12-24"],
    ["65 周一, on a Monday", nextWeekday(1), "2026-12-28"],
    ["66 下下周三", weekdayIn(2, 3), "2027-01-06"],
    ["67 周日", nextWeekday(7), "2026-12-27"],
    ["67 下周日", weekdayIn(1, 7), "2027-01-03"],
    ["69 下周", weekdayIn(1, 1), "2026-12-28"],
    ["70 3 号", dayOfMonth(3), "2027-01-03"],
    ["74 纽约下午 3 点", nextClockIn("America/New_York", "15:00"), "2026-12-21"],
    ["75 每天 8 点", upcoming(every, "08:00"), "2026-12-22"],
    ["76 每周一三五", upcoming([1, 3, 5]), "2026-12-21"],
    ["77 工作日早上 9 点", upcoming([1, 2, 3, 4, 5], "09:00"), "2026-12-22"],
  ])("%s", (_, day, expected) => expect(day(at("2026-12-21T10:00"))).toBe(expected));

  it("crosses a week, a month and a zone from other days too", () => {
    expect(nextWeekday(3)(at("2026-12-25T10:00"))).toBe("2026-12-30");
    expect(weekdayIn(1, 3)(at("2026-12-27T10:00"))).toBe("2026-12-30");
    expect(upcoming([1, 2, 3, 4, 5], "09:00")(at("2026-12-25T10:00"))).toBe("2026-12-28");
    expect(endOfMonth(at("2027-02-10T10:00"))).toBe("2027-02-28");
    expect(nextClockIn("America/New_York", "15:00")(at("2026-12-22T05:00"))).toBe("2026-12-22");
    expect(written("2027-01-08")).toBe("1 月 8 日");
  });
});
