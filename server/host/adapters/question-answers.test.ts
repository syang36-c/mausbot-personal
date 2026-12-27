import { describe, expect, it } from "vitest";
import { stepSpeaker } from "../../../shared/external-agents.ts";
import { parseAgyTranscriptJsonl } from "./agy-transcript.ts";
import { parseClaudeTranscriptJsonl } from "./claude-codex-sessions.ts";

const lines = (...rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const said = (steps: readonly { role: string; content?: string; summary: string }[]) => steps.filter((step) => step.role === "user" && stepSpeaker(step).by === "person").map((step) => step.content);

describe("what the person answered to a question", () => {
  it("stays in Claude Code's conversation as theirs", () => {
    const asks = { type: "assistant", message: { content: [{ type: "tool_use", id: "q1", name: "AskUserQuestion", input: {} }] } };
    const result = (content: string, toolUseResult?: object) => ({ type: "user", ...(toolUseResult ? { toolUseResult } : {}), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "q1", content }] } });
    const { steps } = parseClaudeTranscriptJsonl(lines(asks,
      result('The user answered: "店名用哪个？"="叫“花开小铺”", "栏目？"="相册, 地图". Read the answers carefully', { questions: [], answers: { "店名用哪个？": "叫“花开小铺”", "栏目？": "相册, 地图" } }),
      result("file contents", { status: "ok" }), result("The user doesn't want to proceed with this tool use.")));
    expect(said(steps)).toEqual(["店名用哪个？ → 叫“花开小铺”\n栏目？ → 相册, 地图"]);
    expect(steps.filter((step) => step.role === "tool")).toHaveLength(2);
  });

  it("stays in Antigravity's, also when the answer is read later than the question", () => {
    const ask = (questions: string[]) => ({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", tool_calls: [{ name: "ask_question", args: { questions: questions.map((question) => ({ question, options: ["a"] })) } }] });
    const result = (content: string) => ({ step_index: 2, source: "MODEL", type: "GENERIC", content });
    const first = lines(ask(["Which fruit do you want?"])), all = first + lines(result("Duration: 3m17s\nA1: Mango please"));
    expect(said(parseAgyTranscriptJsonl(all).steps)).toEqual(["Which fruit do you want? → Mango please"]);
    expect(said(parseAgyTranscriptJsonl(lines(ask(["Fruit?", "Colors?"]), result("Duration: 3s\nA1: Apple\nA2: Red, Blue"))).steps)).toEqual(["Apple\nRed, Blue"]);
    expect(said(parseAgyTranscriptJsonl(lines(ask(["Fruit?"]), result("The user skipped the question"))).steps)).toEqual([]);
    expect(said(parseAgyTranscriptJsonl(lines({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command", args: {} }] }, result("A1: not an answer"))).steps)).toEqual([]);
  });
});
