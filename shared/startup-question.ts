import { extractBlockedPrompt, type ExternalAgentPromptOption } from "./prompt-options.ts";

export interface StartupOption extends ExternalAgentPromptOption {
  /** The program ends, or goes elsewhere, when this is picked. */
  leaves: boolean;
}

export interface StartupQuestion {
  title: string;
  /** The rest of what it says, one paragraph a line. */
  detail: string;
  options: StartupOption[];
  /** The option to offer first: the one the program has highlighted, or another when that one leaves. */
  suggested?: string;
  /** Esc goes on without an answer. */
  skips: boolean;
}

/** A line across the screen, or a line of a logo: a question stands under it. */
const ABOVE_QUESTION = /^\s?[─▔]{20}|[▀-▟░-▓⠀-⣿]/;
/** Claude Code shows a sample under its list of themes. */
const SAMPLE = /\n\s?╌{20}/;
/** A first line too short to have been wrapped, with more right under it. */
const HEADING = /^(.{1,40})\n(?!\s*\n)/;
const EXITS = /\b(?:exit|quit)\b|^(?:\d+\. )?back to\b/i;
/** Codex 0.180 updates, then ends and has to be started again. */
const UPDATES = /^(?:\d+\. )?update now\b/i;

export function linesAboveOptions(screenText: string, options: ExternalAgentPromptOption[]): string[] | null {
  const lines = screenText.split("\n").map((line) => line.trimEnd());
  const first = options.length ? lines.findLastIndex((line) => line.endsWith(options[0]!.label)) : -1;
  return first < 0 ? null : lines.slice(0, first);
}

/** What Claude Code 2.1, Codex 0.180 or Antigravity 1.6 asks before it takes messages: to trust the folder, sign in, update,
 * allow hooks or an MCP server. Null when the screen shows no list to pick from. */
export function bestEffortStartupQuestion(screenText: string): StartupQuestion | null {
  const screen = screenText.split(SAMPLE)[0]!;
  const { options } = extractBlockedPrompt(screen);
  if (!options.length || options.some((option) => option.action.type !== "keys")) return null;

  const above = linesAboveOptions(screen, options);
  if (!above) return null;
  const said = above.slice(above.findLastIndex((line) => ABOVE_QUESTION.test(line)) + 1).join("\n");
  const paragraphs = said.trim().replace(HEADING, "$1\n\n").split(/\n\s*\n/).map((part) => part.trim().replace(/\s*\n\s*/g, " ")).filter(Boolean);
  const title = paragraphs.find((part) => part.endsWith("?")) ?? paragraphs[0];
  if (!title) return null;

  const listed = options.map((option) => ({ ...option, leaves: EXITS.test(option.label) || UPDATES.test(option.label) }));
  const stays = listed.filter((option) => !option.leaves);
  const suggested = stays.find((option) => option.action.type === "keys" && option.action.keys.length === 1) ?? stays[0];
  return {
    title, options: listed, ...(suggested ? { suggested: suggested.id } : {}),
    detail: paragraphs.filter((part) => part !== title).join("\n"),
    skips: !options.some((option) => EXITS.test(option.label)) && /\besc\b/i.test(screen.split("\n").slice(above.length).join("\n")),
  };
}

/** The message box of Claude Code 2.1 and Antigravity 1.6, between two rules, and of Codex 0.180, over its model and folder. */
const MESSAGE_BOX = /^─{20,}\n[❯>](?:\s.*)?\n─{20}|^›\s.*\n\s*\n {2}\S.* · (?:[~/]|[A-Z]:)/m;

/** Whether a program shows its message box and asks nothing. */
export function guessTakesMessages(screenText: string): boolean {
  return MESSAGE_BOX.test(screenText.split("\n").map((line) => line.trimEnd()).join("\n")) && !bestEffortStartupQuestion(screenText);
}

/** The keys that go on with a startup question: Enter alone exits Claude Code when it asks to trust a folder. */
export function suggestedKeys(screenText = ""): string[] {
  const question = bestEffortStartupQuestion(screenText);
  const action = question?.options.find((option) => option.id === question.suggested)?.action;
  return action?.type === "keys" ? action.keys : ["Enter"];
}
