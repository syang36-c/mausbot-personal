import { extractBlockedPrompt } from "./prompt-options.ts";
import { linesAboveOptions } from "./startup-question.ts";

export interface PermissionRequest {
  /** The tool, or the question when it names no tool. */
  title: string;
  /** The command, file or address with its reason and warnings, as the screen lays it out. */
  body: string;
  /** The screen itself leaves a part of it out. */
  cut: boolean;
}

const RULE = /^\s{0,2}─{20}/;
/** Claude Code draws this above a plan, and a rule between the plan and its question. */
const PLAN_TOP = /^▔{20}/;
/** Codex 0.180 draws no line above its request. */
const CODEX_ASKS = /^\s{0,2}(?:Would you like to|Do you want to|Allow )\b/;
const LEFT_OUT = /\blines? hidden\b|[…⋯].*\bmore lines?\b|\+\d+ (?:more )?lines?\b/i;

/** What Claude Code 2.1, Codex 0.180 or Antigravity 1.6 asks permission for. Null when the screen does not show where it begins. */
export function bestEffortPermissionRequest(program: string, screenText: string): PermissionRequest | null {
  const above = linesAboveOptions(screenText, extractBlockedPrompt(screenText).options);
  if (!above) return null;
  return program === "codex" ? readFrom(program, above, CODEX_ASKS) : readFrom(program, above, RULE) ?? readFrom(program, above, PLAN_TOP);
}

function readFrom(program: string, above: string[], begins: RegExp): PermissionRequest | null {
  const from = above.findLastIndex((line) => begins.test(line));
  if (from < 0) return null;
  // Antigravity names the tool above its line, Claude Code under it.
  const start = program === "codex" ? from : above[from - 1]?.trim() && program === "antigravity" ? from - 1 : from + 1;
  const said = above.slice(start).filter((line) => !RULE.test(line)).map((line) => (/^\s{0,2}╌{20}/.test(line) ? "" : line.replace(/^(\s*)│ /, "$1")));
  const title = said.findIndex((line) => line.trim());
  const body = said.slice(title + 1);
  const indent = Math.min(...body.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  const text = body.map((line) => line.slice(indent)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (title < 0 || !text) return null;
  return { title: said[title]!.trim().split(/ {4,}/)[0]!, body: text, cut: LEFT_OUT.test(text) };
}
