import { describe, expect, it } from "vitest";
import { guessWrappedTerminalFileLinks } from "./UniversalFilePreview";

// Claude Code's reply as the pane showed it: a row broken mid-path at the pane's edge, carried on at the list indent.
const head = "  - /tmp/claude-1000/-home-yangshuo-project-StoraGent/9236e761-b3b1-403f-9c9d/scratc";
const rows = ["  两份完整报告在：", head, "    hpad/libtv/codex.md", "  done"];
const cols = head.length + 1;

describe("guessWrappedTerminalFileLinks", () => {
  it("joins a path a CLI broke at the right edge, from either of its rows", () => {
    const whole = "/tmp/claude-1000/-home-yangshuo-project-StoraGent/9236e761-b3b1-403f-9c9d/scratchpad/libtv/codex.md";
    for (const at of [1, 2]) {
      expect(guessWrappedTerminalFileLinks(rows, at, cols)).toEqual([{ text: whole, start: { x: 5, row: 1 }, end: { x: 23, row: 2 } }]);
    }
  });

  it("leaves a path that ends short of the edge, or already ends in an extension, on its row", () => {
    expect(guessWrappedTerminalFileLinks(["see /tmp/a/b", "  next.md"], 0, 80).map((l) => l.text)).toEqual(["/tmp/a/b"]);
    const full = "see /tmp/a/report.md";
    expect(guessWrappedTerminalFileLinks([full, "  and more"], 0, full.length + 1).map((l) => l.text)).toEqual(["/tmp/a/report.md"]);
  });

  it("finds nothing on an empty or path-free row", () => {
    expect(guessWrappedTerminalFileLinks([], 0, 80)).toEqual([]);
    expect(guessWrappedTerminalFileLinks(["just words here"], 0, 80)).toEqual([]);
  });
});
