import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { createTerminalWaits } from "./terminal-waits.ts";

let dataDir = "", connected = true, frames: Array<Record<string, unknown>> = [];
beforeEach(() => { vi.useFakeTimers(); dataDir = mkdtempSync(join(tmpdir(), "omb-terminal-waits-")); connected = true; frames = []; });
afterEach(() => { vi.useRealTimers(); rmSync(dataDir, { recursive: true, force: true }); });

const terminal = (id: string, attention: string, more: Partial<ExternalAgentRecord> = {}) => ({ id, title: `title ${id}`, attention, ...more }) as ExternalAgentRecord;
const start = () => createTerminalWaits({ dataDir, connected: () => connected, send: (frame) => frames.push(frame) });
const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);

it("says nothing for an answer within 59 seconds, says it once at 60, and takes it back by the same id", () => {
  const waits = start();
  waits.changed({ agents: [terminal("a", "blocked")] });
  pass(59);
  waits.changed({ agents: [terminal("a", "working")] });
  pass(120);
  expect(frames).toEqual([]);

  waits.changed({ agents: [terminal("a", "blocked")] });
  pass(30);
  waits.changed({ agents: [terminal("a", "blocked"), terminal("b", "working")] });
  pass(30);
  expect(frames).toEqual([{ kind: "terminal.waits", id: expect.any(String), agentId: "a", title: "title a" }]);
  pass(600);
  expect(frames).toHaveLength(1);
  waits.changed({ agents: [terminal("a", "working")] });
  expect(frames.at(-1)).toEqual({ kind: "notifications.read", threadId: "a", ids: [frames[0]!.id] });

  waits.changed({ agents: [terminal("a", "blocked", { title: "renamed" })] });
  pass(60);
  expect(frames).toHaveLength(3);
  expect(frames[2]).toMatchObject({ kind: "terminal.waits", agentId: "a", title: "renamed" });
  expect(frames[2]!.id).not.toBe(frames[0]!.id);
});

it("starts the minute again after a moment's break, as an engine that reports a wait while it starts", () => {
  const waits = start();
  for (let i = 0; i < 5; i++) {
    waits.changed({ agents: [terminal("a", "blocked", { blockedKind: "auth" })] });
    pass(40);
    waits.changed({ agents: [terminal("a", "idle")] });
  }
  expect(frames).toEqual([]);
});

it("never speaks for a terminal another one started", () => {
  const waits = start();
  waits.changed({ agents: [terminal("lead", "working"), terminal("a", "blocked", { parent: "lead" })] });
  pass(300);
  expect(frames).toEqual([]);
});

it("takes it back when the terminal is closed", () => {
  const waits = start();
  waits.changed({ agents: [terminal("a", "blocked"), terminal("b", "blocked")] });
  pass(60);
  waits.changed({ agents: [terminal("b", "blocked")], removedId: "a" });
  waits.changed({ agents: [], changed: terminal("b", "finished") });
  expect(frames.slice(2)).toEqual([{ kind: "notifications.read", threadId: "a", ids: [frames[0]!.id] }, { kind: "notifications.read", threadId: "b", ids: [frames[1]!.id] }]);
});

it("does not speak on old news while the terminals cannot be reached, and does once they can", () => {
  const waits = start();
  waits.changed({ agents: [terminal("a", "blocked")] });
  connected = false;
  pass(60);
  expect(frames).toEqual([]);
  connected = true;
  waits.changed({ agents: [terminal("a", "blocked")] });
  expect(frames).toEqual([]);
  pass(60);
  expect(frames).toHaveLength(1);
});

it("neither says a wait again after a restart nor forgets to take it back", () => {
  start().changed({ agents: [terminal("a", "blocked"), terminal("b", "blocked"), terminal("c", "blocked"), terminal("d", "working")] });
  pass(60);
  const [a, b, c] = frames.map((frame) => frame.id);
  frames = [];
  vi.clearAllTimers();

  const again = start();
  expect(again.ended()).toEqual([]);
  // Another machine's terminals may come a little after the first list.
  again.changed({ agents: [terminal("a", "blocked"), terminal("b", "working")] });
  expect(frames).toEqual([{ kind: "notifications.read", threadId: "b", ids: [b] }]);
  pass(30);
  again.changed({ agents: [terminal("a", "blocked"), terminal("b", "working"), terminal("c", "blocked")] });
  pass(600);
  expect(frames).toHaveLength(1);
  // A phone that comes back after the restart is told what ended.
  expect(again.ended()).toEqual([b]);

  frames = [];
  vi.clearAllTimers();
  const third = start();
  expect(third.ended()).toEqual([b]);
  third.changed({ agents: [terminal("a", "blocked")] });
  pass(60);
  expect(frames).toEqual([{ kind: "notifications.read", threadId: "c", ids: [c] }]);
  third.changed({ agents: [terminal("a", "done")] });
  expect(third.ended()).toEqual([b, c, a]);
});

it("starts fresh from a file it cannot read", () => {
  writeFileSync(join(dataDir, "terminal-waits.json"), "{ not json");
  const waits = start();
  waits.changed({ agents: [terminal("a", "blocked")] });
  pass(60);
  expect(frames).toHaveLength(1);
});
