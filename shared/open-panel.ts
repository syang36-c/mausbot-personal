/** Claude Code 2.1, Codex 0.180 and Antigravity 1.6 end a panel with how Esc leaves it; a narrow screen wraps that line, and
 * Antigravity puts its status line below. */
const LEAVES = /\besc\b (?:to )?(?:go )?(?:close|back|cancel|exit)\b/i;
/** The line across the screen that a program draws over a panel, or around its message box. */
export const ACROSS = /^[─▔]{20}/;
/** Codex's line over a panel while it works: "• Working (1m 03s)". */
const BUSY = /^\s*[•◦] .*\((?:\d+[hm] )*\d+s\b/;
const BLANK_ABOVE = 5;
const MOST_LINES = 40;

const HINTED: readonly [RegExp, readonly string[]][] = [[/←\/→/, ["Left", "Right"]], [/↑\/↓/, ["Up", "Down"]], [/\benter\b/i, ["Enter"]]];

/** The programs whose panels are known here. */
export const PANEL_PROGRAMS: ReadonlySet<string> = new Set(["claude", "codex", "antigravity"]);

const OPENS: Readonly<Record<string, readonly string[]>> = {
  claude: ["/model", "/effort", "/usage"], codex: ["/model", "/status", "/review"], antigravity: ["/model", "/effort", "/usage", "/context"],
};
/** Whether `text` is a command that opens a panel in `program`; with a word after it, it does its work without one. */
export const opensPanel = (program: string, text: string): boolean => Boolean(OPENS[program]?.includes(text.trim()));

export interface OpenPanel {
  /** The panel without its key hints. */
  text: string;
  /** The keys its hints name besides Esc. */
  keys: string[];
}

/** Claude Code 2.1 draws `▔` over a panel alone, and cuts one taller than the screen at its bottom, key hints first. */
function cutOffPanel(lines: readonly string[]): OpenPanel | null {
  const edge = lines.findLastIndex((line) => /^▔{20}/.test(line));
  if (edge < 0 || lines.slice(edge + 1).some((line) => ACROSS.test(line))) return null;
  const text = lines.slice(edge + 1).join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  return text ? { text, keys: ["Up", "Down"] } : null;
}

/** What a program shows over its message box, such as `/model` or `/usage`; null when the box is in reach.
 * Until Esc closes it, it takes whatever is typed. */
export function bestEffortOpenPanel(screenText: string): OpenPanel | null {
  const lines = screenText.split("\n").map((line) => line.trimEnd());
  const filled = lines.flatMap((line, index) => (line.trim() ? [index] : []));
  const bottom = filled.slice(-3);
  if (!LEAVES.test(bottom.map((index) => lines[index]!.trim()).join(" "))) return cutOffPanel(lines);
  const hinted = bottom.find((index) => /\besc\b|\benter\b|[←→↑↓]/i.test(lines[index]!))!;
  const above = lines.slice(0, hinted);
  const edge = above.findLastIndex((line) => ACROSS.test(line) || BUSY.test(line));
  const gap = filled.findLast((index, at) => index < hinted && index - (filled[at - 1] ?? -1) > BLANK_ABOVE);
  const panel = above.slice(Math.max(edge + 1, gap ?? 0)).slice(-MOST_LINES);
  const text = panel.join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  // Antigravity's "esc to cancel" also stands right under its message box while it works, and under the commands it completes.
  if (!text.trim() || text.startsWith("> /")) return null;
  const hints = lines.slice(hinted).join(" ");
  return {
    text,
    keys: HINTED.flatMap(([hint, keys]) => (hint.test(hints) ? keys : [])),
  };
}
