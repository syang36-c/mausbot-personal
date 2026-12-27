/** Extracts structured quick-reply options from blocked CLI/TUI terminal screens. */
import { ACROSS } from "./open-panel.ts";

export type ExternalAgentPromptAction =
  | { type: "keys"; keys: string[] }
  | { type: "send"; text: string };

export interface ExternalAgentPromptOption {
  id: string;
  label: string;
  action: ExternalAgentPromptAction;
}

export interface ExtractedBlockedPrompt {
  question?: string;
  options: ExternalAgentPromptOption[];
}

const ANSI_ESCAPE_RE =
  // oxlint-disable-next-line no-control-regex
  /\u001B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\))/g;

const HORIZONTAL_BORDER_RE =
  /^[\s╭╮╯╰┌┐┘└├┤┬┴┼─━═╌╍┄┅┈┉▀▄█▌▐·•=-]+$/;

const OUTER_BOX_LEFT_RE = /^\s*[│┃║▏▎▍]\s?/;
const OUTER_BOX_RIGHT_RE = /\s*[│┃║▕▊▋]\s*$/;

const FOOTER_HINT_RE =
  /^(?:esc(?:ape)?\b.*?\b(?:cancel|back|exit|dismiss)|enter\b.*?\b(?:confirm|select|submit|continue)|space\b.*?\b(?:select|toggle)|tab\b.*?\b(?:switch|cycle|toggle)|use\s+arrow\s+keys|[↑↓←→jk/]+\s*(?:to\s+)?(?:navigate|move|select).*|\?\s+for\s+shortcuts|ctrl\+[a-z]\b.*|shift\+tab\b.*|⏵+\s*bypass\s+permissions.*|[>❯›]\s*)$/i;

const ACTIVE_NUMBERED_RE =
  /^\s*(?:[❯›▸▶→>●◉◈]|\[\*\]|\([x*]\))\s*(\d{1,2})[.)]\s+(.+?)\s*$/i;
const INACTIVE_NUMBERED_RE =
  /^\s*(?:[○◯◦]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;

/** Claude Code 2.1 ends a multi-select question with an unnumbered row that moves on. */
const MULTI_SELECT_END_RE = /^\s*([❯›>])?\s+(Submit|Next)\s*$/;

const ACTIVE_CURSOR_RE =
  /^(\s*)(?:([❯›▸▶→>●◉◈])|\[\*\]|\([x*]\))\s+(.+?)\s*$/i;
const INACTIVE_RADIO_RE =
  /^(\s*)(?:[○◯◦]|\[\s\]|\(\s\))\s+(.+?)\s*$/;

const PROMPT_TRAILER_RE =
  /^(?:(?:select|choose|enter|pick|type)\b.*(?::|\?|\[\d+-\d+\]|\(\d+-\d+\))\s*|choice\s*[:?]\s*|\[\d+\/\d+\]\s*)$/i;

const YES_NO_TOKEN_RE =
  /(\[y\/n\]|\(y\/n\)|\[yes\/no\]|\(yes\/no\))\s*:?\s*$/i;

function stripAnsiAndBorders(rawLine: string): string {
  const noAnsi = rawLine.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
  if (HORIZONTAL_BORDER_RE.test(noAnsi)) return "";
  const unboxed = noAnsi.replace(OUTER_BOX_LEFT_RE, "").replace(OUTER_BOX_RIGHT_RE, "");
  if (HORIZONTAL_BORDER_RE.test(unboxed)) return "";
  return unboxed.trimEnd();
}

function cleanQuestionLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:[?◇◆◈●•!]\s*)+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPrecedingQuestion(lines: string[], startIndex: number): string | undefined {
  const collected: string[] = [];
  for (let i = startIndex - 1; i >= 0 && collected.length < 2; i -= 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (!trimmed) break;
    if (FOOTER_HINT_RE.test(trimmed)) continue;
    if (/^(?:❯|›|>|\$)\s+\S/.test(trimmed) && collected.length > 0) break;
    const cleaned = cleanQuestionLine(trimmed);
    if (!cleaned) continue;
    collected.unshift(cleaned);
    if (/[?:：？]$/.test(cleaned) && collected.length === 1) {
      // Include at most one short context line directly above a trailing question line if it isn't a command echo.
      const prev = (lines[i - 1] ?? "").trim();
      if (prev && !/[.!;]$/.test(prev) && !/^(?:❯|›|>|\$|●\s+\w+\()/.test(prev) && prev.length <= 90) {
        const prevClean = cleanQuestionLine(prev);
        if (prevClean) collected.unshift(prevClean);
      }
      break;
    }
  }
  return collected.length > 0 ? collected.join(" ") : undefined;
}

function buildRelativeKeys(activeIndex: number, targetIndex: number): string[] {
  const delta = targetIndex - activeIndex;
  if (delta === 0) return ["Enter"];
  const stepKey = delta > 0 ? "Down" : "Up";
  const count = Math.abs(delta);
  const keys: string[] = [];
  for (let i = 0; i < count; i += 1) keys.push(stepKey);
  keys.push("Enter");
  return keys;
}

interface ParsedRow {
  lineIndex: number;
  num?: number;
  label: string;
  active: boolean;
}

function tryExtractNumberedMenu(lines: string[]): ExtractedBlockedPrompt | null {
  let end = lines.length - 1;
  while (end >= 0 && PROMPT_TRAILER_RE.test(lines[end]!.trim())) {
    end -= 1;
  }
  if (end < 1) return null;

  // Scan from the bottom-most numbered item within the last 5 lines so stale scrollback lists are ignored.
  let anchor = -1;
  for (let i = end; i >= Math.max(0, end - 4); i -= 1) {
    const line = lines[i]!;
    if (ACTIVE_NUMBERED_RE.test(line) || INACTIVE_NUMBERED_RE.test(line)) {
      anchor = i;
      break;
    }
  }
  if (anchor < 0) return null;

  const rows: ParsedRow[] = [];
  let i = anchor;
  let skippedDesc = 0;
  while (i >= 0) {
    const line = lines[i]!;
    const activeMatch = ACTIVE_NUMBERED_RE.exec(line);
    const inactiveMatch = activeMatch ? null : INACTIVE_NUMBERED_RE.exec(line);
    const match = activeMatch ?? inactiveMatch;
    if (match) {
      const num = Number.parseInt(match[1]!, 10);
      const text = match[2]!.trim();
      if (rows.length > 0 && rows[0]!.num !== num + 1) break;
      rows.unshift({
        lineIndex: i,
        num,
        label: `${num}. ${text}`,
        active: Boolean(activeMatch),
      });
      skippedDesc = 0;
      i -= 1;
      continue;
    }
    // Allow up to 4 indented description lines, as a narrow screen wraps them, beneath an option inside multi-line TUI menus.
    if (rows.length > 0 && skippedDesc < 4 && /^\s{3,}\S/.test(line)) {
      skippedDesc += 1;
      i -= 1;
      continue;
    }
    break;
  }

  if (rows.length < 2 || rows[0]!.num !== 1) return null;

  const trailing = MULTI_SELECT_END_RE.exec(lines[anchor + 1] ?? "");
  if (trailing) rows.push({ lineIndex: anchor + 1, label: trailing[2]!, active: Boolean(trailing[1]) });

  const activeIndex = rows.findIndex((row) => row.active);
  const question = extractPrecedingQuestion(lines, rows[0]!.lineIndex);

  if (activeIndex >= 0) {
    return {
      ...(question ? { question } : {}),
      options: rows.map((row, idx) => ({
        id: `opt-${row.num ?? idx + 1}`,
        label: row.label,
        action: {
          type: "keys",
          keys: buildRelativeKeys(activeIndex, idx),
        },
      })),
    };
  }

  return {
    ...(question ? { question } : {}),
    options: rows.map((row, idx) => {
      const numStr = String(row.num ?? idx + 1);
      return {
        id: `opt-${numStr}`,
        label: row.label,
        action: {
          type: "send",
          text: numStr,
        },
      };
    }),
  };
}

function isUnnumberedSibling(line: string, activeIndent: number): string | null {
  const radioMatch = INACTIVE_RADIO_RE.exec(line);
  if (radioMatch) return radioMatch[2]!.trim();
  const indentMatch = /^(\s+)(\S.+?)\s*$/.exec(line);
  if (!indentMatch) return null;
  const indentLen = indentMatch[1]!.length;
  const text = indentMatch[2]!;
  if (indentLen < Math.max(1, activeIndent + 1) || indentLen > activeIndent + 6) return null;
  if (FOOTER_HINT_RE.test(text) || PROMPT_TRAILER_RE.test(text)) return null;
  if (/^[?:]/.test(text)) return null;
  return text;
}

function tryExtractUnnumberedCursorMenu(lines: string[]): ExtractedBlockedPrompt | null {
  let activeLineIdx = -1;
  let activeIndent = 0;
  let activeLabel = "";

  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i -= 1) {
    const match = ACTIVE_CURSOR_RE.exec(lines[i]!);
    if (!match) continue;
    const candidateLabel = match[3]!.trim();
    if (!candidateLabel || FOOTER_HINT_RE.test(candidateLabel)) continue;
    activeLineIdx = i;
    activeIndent = match[1]!.length;
    activeLabel = candidateLabel;
    break;
  }
  if (activeLineIdx < 0) return null;

  const rows: ParsedRow[] = [
    { lineIndex: activeLineIdx, label: activeLabel, active: true },
  ];

  for (let i = activeLineIdx - 1; i >= 0; i -= 1) {
    const sibling = isUnnumberedSibling(lines[i]!, activeIndent);
    if (!sibling) break;
    rows.unshift({ lineIndex: i, label: sibling, active: false });
  }
  for (let i = activeLineIdx + 1; i < lines.length; i += 1) {
    const sibling = isUnnumberedSibling(lines[i]!, activeIndent);
    if (!sibling) break;
    rows.push({ lineIndex: i, label: sibling, active: false });
  }

  if (rows.length < 2) return null;
  if (rows[rows.length - 1]!.lineIndex < lines.length - 4) return null;

  const activeIndex = rows.findIndex((row) => row.active);
  const question = extractPrecedingQuestion(lines, rows[0]!.lineIndex);

  return {
    ...(question ? { question } : {}),
    options: rows.map((row, idx) => ({
      id: `opt-${idx + 1}`,
      label: row.label,
      action: {
        type: "keys",
        keys: buildRelativeKeys(activeIndex, idx),
      },
    })),
  };
}

function tryExtractYesNoPrompt(lines: string[]): ExtractedBlockedPrompt | null {
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i -= 1) {
    const line = lines[i]!.trim();
    const match = YES_NO_TOKEN_RE.exec(line);
    if (!match) continue;
    const inlineQuestion = cleanQuestionLine(line.slice(0, match.index));
    const aboveQuestion = extractPrecedingQuestion(lines, i);
    const question =
      inlineQuestion && aboveQuestion && inlineQuestion.length < 24
        ? `${aboveQuestion} ${inlineQuestion}`
        : inlineQuestion || aboveQuestion;
    return {
      ...(question ? { question } : {}),
      options: [
        { id: "yes", label: "Yes (y)", action: { type: "send", text: "y" } },
        { id: "no", label: "No (n)", action: { type: "send", text: "n" } },
      ],
    };
  }
  return null;
}

/** Antigravity 1.6 ticks the options of a question with Space, and Enter sends all of its answers from any row. */
const SUBMITS_ALL_RE = /\bspace toggle\b.*\benter submit\b/i;

function severalAtOnce(menu: ExtractedBlockedPrompt): ExtractedBlockedPrompt {
  const options = menu.options.map((option) => option.action.type === "keys" && /^\d+\. \[.\] /.test(option.label)
    ? { ...option, action: { type: "keys" as const, keys: [...option.action.keys.slice(0, -1), "Space"] } } : option);
  return { ...menu, options: [...options, { id: "submit", label: "Submit", action: { type: "keys", keys: ["Enter"] } }] };
}

/** The options of a menu left open in a terminal, such as `/model`. Its key hints name both Enter and Esc on the last lines of the
 * screen: Claude Code 2.1 and Codex 0.180 end with them, Antigravity 1.6 puts its status line below, and a narrow screen wraps them. */
export function extractOpenMenu(screenText: string): ExternalAgentPromptOption[] {
  const shown = screenText.split("\n");
  const lines = shown.slice(shown.findLastIndex((line) => ACROSS.test(line)) + 1).map(stripAnsiAndBorders);
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  const bottom = lines.flatMap((line, index) => (line.trim() ? [index] : [])).slice(-3);
  if (![/\benter\b/i, /\besc\b/i].every((key) => bottom.some((index) => key.test(lines[index]!)))) return [];
  const hints = bottom.find((index) => /\b(?:enter|esc)\b/i.test(lines[index]!))!;
  const paragraphs: string[][] = [[]];
  for (const line of lines.slice(0, hints)) {
    if (line.trim()) paragraphs.at(-1)!.push(line);
    else if (paragraphs.at(-1)!.length) paragraphs.push([]);
  }
  for (const paragraph of paragraphs.filter((part) => part.length).slice(-3).reverse()) {
    const menu = tryExtractNumberedMenu(paragraph) ?? tryExtractUnnumberedCursorMenu(paragraph);
    if (menu) return menu.options;
  }
  return [];
}

export function extractBlockedPrompt(screenText: string): ExtractedBlockedPrompt {
  if (!screenText || !screenText.trim()) return { options: [] };

  const nonEmptyLines = screenText
    .split("\n")
    .map(stripAnsiAndBorders)
    .filter((line) => line.trim().length > 0)
    .slice(-30);

  let submitsAll = false;
  while (
    nonEmptyLines.length > 0 &&
    FOOTER_HINT_RE.test(nonEmptyLines[nonEmptyLines.length - 1]!.trim())
  ) {
    submitsAll ||= SUBMITS_ALL_RE.test(nonEmptyLines.pop()!);
  }

  if (nonEmptyLines.length === 0) return { options: [] };
  const several = submitsAll ? tryExtractNumberedMenu(nonEmptyLines) : null;
  if (several) return severalAtOnce(several);

  return (
    tryExtractNumberedMenu(nonEmptyLines) ??
    tryExtractUnnumberedCursorMenu(nonEmptyLines) ??
    tryExtractYesNoPrompt(nonEmptyLines) ?? { options: [] }
  );
}
