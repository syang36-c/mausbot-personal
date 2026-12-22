import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import { closeMessageDb, prepared } from "../message-db.ts";
import { Store } from "../store.ts";
import { createTodos } from "./apply.ts";
import { createTodoReports } from "./reports.ts";
import { createTodoSchedule } from "./schedule.ts";

const zoneBefore = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ now: new Date("2026-12-22T02:10:30Z") });
  closeMessageDb(); rmSync(DATA_DIR, { recursive: true, force: true }); mkdirSync(DATA_DIR, { recursive: true });
});
afterEach(() => { vi.useRealTimers(); closeMessageDb(); if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; });

it("rings a report within a minute, keeps one to-do per automation, and an answer in its chat finishes it", async () => {
  const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now: Date.now, newId: randomUUID, changed: () => schedule.poke() });
  const schedule: ReturnType<typeof createTodoSchedule> = createTodoSchedule({ todos, now: Date.now, zone: () => "UTC", onChange: () => {}, log: () => {} });
  const reports = createTodoReports({ todos, now: Date.now, zone: () => "UTC", newId: randomUUID, log: (line) => { throw new Error(line); } });
  const rows = () => prepared("SELECT title, note, state, loud FROM todos ORDER BY created_at").all();
  const ringing = () => prepared("SELECT count(*) AS n FROM todo_rings WHERE state = 'ringing'").get();
  const card = { key: "r1", title: "督学官: 每日督学卡", note: "今天读一篇", botId: "b1", botName: "督学官", threadId: "t1" };

  reports.arrived(card);
  schedule.start();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rows()).toEqual([{ title: "督学官: 每日督学卡", note: "今天读一篇", state: "open", loud: "full" }]);
  expect(ringing()).toEqual({ n: 1 });

  vi.setSystemTime(new Date("2026-12-23T02:10:30Z"));
  reports.arrived({ ...card, note: "今天写一段" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rows()).toMatchObject([{ note: "今天写一段", state: "open" }]);
  expect(ringing()).toEqual({ n: 1 });

  reports.answered("elsewhere");
  expect(rows()).toMatchObject([{ state: "open" }]);
  reports.answered("t1");
  expect(rows()).toMatchObject([{ state: "done" }]);
  expect(ringing()).toEqual({ n: 0 });

  await vi.advanceTimersByTimeAsync(60_000);
  reports.arrived(card);
  expect(rows()).toMatchObject([{ state: "done" }, { state: "open" }]);
  schedule.stop();
});
