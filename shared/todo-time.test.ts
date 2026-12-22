import { describe, expect, it } from "vitest";

import cases from "../packages/phone-protocol/fixtures/todo-time-cases.json";
import { best_effort_todo_time } from "./todo-time.ts";

const read = (text: string, now: string, zone: string) => {
  const result = best_effort_todo_time(text, Date.parse(now), zone);
  return result.ok ? { ...result, matched: result.matched.map(({ start, end }) => text.slice(start, end)) } : result;
};

describe("best_effort_todo_time", () => {
  it("has at least ten shared cases of each kind", () => {
    for (const rows of [cases.positive, cases.negative, cases.partial]) expect(rows.length).toBeGreaterThanOrEqual(10);
  });

  it.each([...cases.positive, ...cases.negative, ...cases.partial])("$text", ({ text, now, zone, expect: expected }) => {
    expect(read(text, now, zone)).toEqual(expected ? { ok: true, ...expected } : { ok: false });
  });
});
