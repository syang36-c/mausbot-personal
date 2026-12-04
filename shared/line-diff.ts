import { diffArrays } from "diff";

// Myers' diff costs time by how much changed, not by length: past this many edits, or this long, the change is shown whole.
const MAX_EDITS = 1000;
const MAX_MS = 100;

/** Line diff for approval cards and the knowledge base review; a complete replacement when the change is too large to trace. */
export function lineDiff(before: string, after: string): string[] {
  if (before === after) return [];
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  const parts = diffArrays(a, b, { maxEditLength: MAX_EDITS, timeout: MAX_MS });
  if (!parts) return [...a.map((line) => `-${line}`), ...b.map((line) => `+${line}`)];
  return parts.flatMap((part) => part.value.map((line) => `${part.added ? "+" : part.removed ? "-" : " "}${line}`));
}

/** Cap on diff lines rendered inside an approval card. Past this the card
 * shows the complete proposed document instead of a truncated diff, because
 * truncation can hide the very instructions being approved. */
export const MAX_DIFF_LINES = 400;

/** The SOUL.md review block shared by the profile and team-setup cards:
 * byte counts, a line diff for reviewable changes, and the complete
 * replacement when the diff would outrun the card. The full replacement is
 * already byte-bounded by profile validation and is readable in the same
 * generic card on desktop and phones. */
export function soulDiffLines(before: string, after: string): string[] {
  const encoder = new TextEncoder();
  const bytesBefore = encoder.encode(before).length;
  const bytesAfter = encoder.encode(after).length;
  const diff = lineDiff(before, after);
  if (diff.length > MAX_DIFF_LINES) {
    return [
      `SOUL.md (${bytesBefore} → ${bytesAfter} bytes):`,
      "Large change — complete proposed instructions (replaces the current SOUL.md):",
      after || "(empty)",
    ];
  }
  return [`SOUL.md (${bytesBefore} → ${bytesAfter} bytes):`, ...diff];
}
