import type { ExternalAgentRecord } from "./external-agents.ts";
import { bestEffortPermissionRequest } from "./permission-request.ts";
import { extractBlockedPrompt, type ExternalAgentPromptOption } from "./prompt-options.ts";
import { bestEffortStartupQuestion, linesAboveOptions } from "./startup-question.ts";

/** The row of a question that takes typed text: Claude Code 2.1's, and Antigravity 1.6's, which opens its box with Enter first. */
export const TYPING_ROW_RE = /\btype something\b|\bwrite-in\b/i;
export const OPENS_BOX_RE = /\bwrite-in\b/i;

export interface PromptCardOption extends ExternalAgentPromptOption {
  /** What the program says under the option. */
  note?: string;
  /** Set on an option of a question that takes several. */
  checked?: boolean;
  /** The program ends, or goes elsewhere, when this is picked. */
  leaves?: boolean;
  /** Not an answer: it goes to the next question, or hands the answers in. */
  moves?: "next" | "submit";
}

export interface PromptCard {
  kind: "startup" | "permission" | "question";
  /** Absent when the program only shows the answers to hand in. */
  title?: string;
  body: string;
  options: PromptCardOption[];
  /** The option to offer first. A question's answers are equal. */
  primary?: string;
  /** Esc leaves the prompt without ending the program. */
  esc: boolean;
  /** It takes an answer in the person's own words. */
  typing: boolean;
  /** The screen itself leaves a part out. */
  cut: boolean;
}

const RULE = /^\s{0,2}─{20}/;
/** Claude Code's row of tabs over a question. */
const TABS = /^\s*Ask(?: ·|  )/;
const CHECKBOX = /^\[(.)\]\s+/;

function cardOption(option: ExternalAgentPromptOption, note?: string): PromptCardOption {
  const text = option.label.replace(/^\d+\.\s+/, ""), box = CHECKBOX.exec(text)?.[1];
  const label = text.replace(CHECKBOX, "").replace(/ \((?:[a-z]|esc)\)$/, "");
  const moves = /^next$/i.test(label) ? "next" : /^submit(?: answers)?$/i.test(label) ? "submit" : undefined;
  return { ...option, label, ...(note && note !== label ? { note } : {}), ...(box === undefined ? {} : { checked: box.trim() !== "" }), ...(moves ? { moves } : {}) };
}

/** What a program that waits for the person asks, from its screen. Null when that cannot be read: a pick would be a blind one. */
export function bestEffortPromptCard({ program, starting, blockedKind }: Pick<ExternalAgentRecord, "program" | "starting" | "blockedKind">, screenText: string): PromptCard | null {
  if (starting) {
    const asked = bestEffortStartupQuestion(screenText);
    return asked && { kind: "startup", title: asked.title, body: asked.detail, options: asked.options.map((option) => ({ ...cardOption(option), leaves: option.leaves })), primary: asked.suggested, esc: asked.skips, typing: false, cut: false };
  }
  const { question, options } = extractBlockedPrompt(screenText);
  if (blockedKind === "permission") {
    const asked = bestEffortPermissionRequest(program, screenText);
    return asked && { kind: "permission", ...asked, options: options.map((option) => cardOption(option)), primary: options[0]!.id, esc: true, typing: false };
  }
  if (!options.length) return null;
  const above = linesAboveOptions(screenText, options);
  const rule = above?.findLastIndex((line) => RULE.test(line)) ?? -1;
  const said = above && rule >= 0 ? above.slice(rule + 1).filter((line) => !TABS.test(line)).map((line) => line.trim()).filter(Boolean) : [];
  const listed = withNotes(screenText, options, above?.length ?? 0);
  const answers = listed.filter((option) => !TYPING_ROW_RE.test(option.label));
  const handsIn = answers[0]?.moves === "submit";
  return {
    kind: "question", ...(handsIn ? {} : { title: said.join(" ").replace(/^Question \d+\/\d+: /, "") || question }), body: handsIn ? said.join("\n") : "",
    options: answers, primary: answers.find((option) => option.moves)?.id, esc: true, typing: answers.length < listed.length, cut: false,
  };
}

function withNotes(screenText: string, options: ExternalAgentPromptOption[], from: number): PromptCardOption[] {
  const lines = screenText.split("\n").slice(from).map((line) => line.trimEnd());
  const rows = options.map((option) => lines.findIndex((line) => line.endsWith(option.label)));
  return options.map((option, index) => {
    const row = rows[index]!, next = rows[index + 1] ?? -1;
    return cardOption(option, row >= 0 && next > row ? lines.slice(row + 1, next).map((line) => line.trim()).filter(Boolean).join(" ") : undefined);
  });
}
