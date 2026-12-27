import { expect, it } from "vitest";

import type { ExternalAgentStep } from "../../../shared/external-agents.ts";
import { parseAgyTranscriptJsonl, stoppedOnScreen } from "./agy-transcript.ts";
import { parseClaudeTranscriptJsonl, parseCodexRolloutJsonl } from "./claude-codex-sessions.ts";

const lines = (...rows: object[]) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
const shape = (steps: readonly ExternalAgentStep[]) => steps.map(({ role, content, stopped }) => [role, content ?? "", ...(stopped ? ["stopped"] : [])]);
const timestamp = "2026-12-27T09:06:38.953Z";

it("reads Claude Code's note of a stop as the stop, not as words of the person", () => {
  const own = (content: unknown) => ({ type: "user", timestamp, message: { role: "user", content } });
  const { steps } = parseClaudeTranscriptJsonl(lines(
    own("count to 100"), own([{ type: "text", text: "[Request interrupted by user]" }]),
    own("run it"), own([{ type: "text", text: "[Request interrupted by user for tool use]" }]),
    own("what does [Request interrupted by user] mean?"),
  ));
  expect(shape(steps)).toEqual([
    ["user", "count to 100"], ["system", "", "stopped"], ["user", "run it"], ["system", "", "stopped"], ["user", "what does [Request interrupted by user] mean?"],
  ]);
  expect(steps[1]!.timestamp).toBe(timestamp);
});

it("reads the stop in a Codex rollout, and no other end of a turn", () => {
  const aborted = (reason: string) => ({ type: "event_msg", timestamp, payload: { type: "turn_aborted", turn_id: "t", reason } });
  const said = (role: string, text: string) => ({ type: "response_item", timestamp, payload: { type: "message", role, content: [{ type: "input_text", text }] } });
  const { steps } = parseCodexRolloutJsonl(lines(said("user", "count to 100"), said("assistant", "1, 2"), aborted("interrupted"), said("user", "go on"), aborted("replaced")));
  expect(shape(steps)).toEqual([["user", "count to 100"], ["assistant", "1, 2"], ["system", "", "stopped"], ["user", "go on"]]);
});

it("reads a cancelled Antigravity step as a stop, unless Antigravity went on after it", () => {
  const row = (step_index: number, type: string, status: string, content = "") =>
    ({ step_index, type, status, content, source: type === "USER_INPUT" ? "USER_EXPLICIT" : "MODEL", created_at: timestamp });
  const raw = [
    lines(row(0, "USER_INPUT", "DONE", "count to 100"), row(1, "PLANNER_RESPONSE", "CANCELED")),
    lines(row(2, "USER_INPUT", "DONE", "again"), row(3, "PLANNER_RESPONSE", "CANCELED", "1, 2")),
    lines(row(4, "USER_INPUT", "DONE", "run both"), row(5, "GENERIC", "CANCELED", "Step was canceled")),
    lines(row(6, "PLANNER_RESPONSE", "DONE", "The first was cancelled.")),
  ];
  expect(shape(parseAgyTranscriptJsonl(raw.join("")).steps)).toEqual([
    ["user", "count to 100"], ["system", "", "stopped"], ["user", "again"], ["assistant", "1, 2", "stopped"],
    ["user", "run both"], ["tool", "Step was canceled"], ["assistant", "The first was cancelled."],
  ]);
  expect(shape(parseAgyTranscriptJsonl(raw.slice(0, 3).join("")).steps).at(-1)).toEqual(["tool", "Step was canceled", "stopped"]);
});

it("tells a turn stopped before Antigravity recorded anything of it, by the message after it or by the screen", () => {
  const asked = (step_index: number, content: string) => ({ step_index, type: "USER_INPUT", status: "DONE", source: "USER_EXPLICIT", content });
  const { steps } = parseAgyTranscriptJsonl(lines(asked(0, "a story"), asked(1, "a poem"), asked(2, '<hc from="t5 a">done</hc>'), asked(3, '<hc from="t6 b">done</hc>')));
  expect(shape(steps).map(([, text, stopped]) => [text, stopped])).toEqual([["a story", "stopped"], ["a poem", undefined], ['<hc from="t5 a">done</hc>', undefined], ['<hc from="t6 b">done</hc>', undefined]]);

  const screen = (after: string) => `> a story\n  ⎿  Interrupted · What should Antigravity CLI do instead?\n────\n> a poem\n\n${after}────\n>\n────\n? for shortcuts`;
  const last = (text: string, of = steps.slice(0, 2)) => shape(stoppedOnScreen(of, text)).at(-1)!.at(-1);
  expect(last(screen("  ⎿  Interrupted · What should Antigravity CLI do instead?\n"))).toBe("stopped");
  expect(last(screen("⣯ Thinking\n"))).toBe("a poem");
  expect(last(screen("  ⎿  Interrupted · What should Antigravity CLI do instead?\n"), [...steps.slice(0, 2), { index: 9, role: "assistant", summary: "Roses", content: "Roses" }])).toBe("Roses");
});
