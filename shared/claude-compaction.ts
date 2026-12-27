/** What Claude Code 2.1 draws between its spinner and its box: a tip under the spinner, and the conversation's size. */
const UNDER_SPINNER = /^(?:⎿|\d+ tokens$)/;

/** Whether a Claude Code screen shows it compacting its conversation now. */
export function bestEffortClaudeCompaction(screen: string): boolean {
  const lines = screen.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const last = lines.at(-1);
  const prompt = lines.findLastIndex((line, i) => line.startsWith("❯") && lines[i - 1]?.startsWith("──"));
  let at = last?.includes("esc to interrupt") || last?.startsWith("──") ? prompt - 2 : lines.length - 1;
  while (at > 0 && UNDER_SPINNER.test(lines[at]!)) at--;
  return /^[·✢✳✶✻✽*] Compacting conversation…(?: \([^)]*\))?$/.test(lines[at] ?? "");
}
