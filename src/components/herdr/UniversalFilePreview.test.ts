import { describe, expect, it } from "vitest";
import { extractTerminalFileLinks, guessWrappedTerminalFileLinks, type TerminalRowText } from "./UniversalFilePreview";

/** A row as xterm lays it out: a CJK character takes two cells. */
const r = (text: string): TerminalRowText => {
  const cells: number[] = [];
  let x = 0;
  for (const ch of text) { cells.push(x); x += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1; }
  return { text, cells };
};

// Claude Code's reply as the pane showed it: a row broken mid-path at the pane's edge, carried on at the list indent.
const head = "  - /tmp/claude-1000/-home-yangshuo-project-StoraGent/9236e761-b3b1-403f-9c9d/scratc";
const rows = ["  两份完整报告在：", head, "    hpad/libtv/codex.md", "  done"].map(r);
const cols = head.length + 1;

describe("guessWrappedTerminalFileLinks", () => {
  it("joins a path a CLI broke at the right edge, from either of its rows", () => {
    const whole = "/tmp/claude-1000/-home-yangshuo-project-StoraGent/9236e761-b3b1-403f-9c9d/scratchpad/libtv/codex.md";
    for (const at of [1, 2]) {
      expect(guessWrappedTerminalFileLinks(rows, at, cols)).toEqual([{ text: whole, start: { x: 5, row: 1 }, end: { x: 23, row: 2 } }]);
    }
  });

  it("leaves a path that ends short of the edge, or already ends in an extension, on its row", () => {
    expect(guessWrappedTerminalFileLinks([r("see /tmp/a/b"), r("  next.md")], 0, 80).map((l) => l.text)).toEqual(["/tmp/a/b"]);
    const full = "see /tmp/a/report.md";
    expect(guessWrappedTerminalFileLinks([r(full), r("  and more")], 0, full.length + 1).map((l) => l.text)).toEqual(["/tmp/a/report.md"]);
  });

  it("places the link on the cells a path sits in after wide CJK characters", () => {
    const line = "已把 D:\\agy 复制到 /home/yangshuo/project/agy，大小约 4.0G。";
    const [, home] = guessWrappedTerminalFileLinks([r(line)], 0, 120);
    // 已把 and 复制到 take two cells each, so the path starts 5 cells right of its string index.
    expect(home).toEqual({ text: "/home/yangshuo/project/agy", start: { x: line.indexOf("/home") + 6, row: 0 }, end: { x: line.indexOf("/home") + 31, row: 0 } });
  });

  it("finds nothing on an empty or path-free row", () => {
    expect(guessWrappedTerminalFileLinks([], 0, 80)).toEqual([]);
    expect(guessWrappedTerminalFileLinks([r("just words here")], 0, 80)).toEqual([]);
  });
});

describe("extractTerminalFileLinks", () => {
  it("ends a path at full-width punctuation, as Chinese prose follows it without a space", () => {
    const line = "已把 D:\\agy 复制到 /home/yangshuo/project/agy，大小约 4.0G。见 /tmp/a/report.md：完成";
    expect(extractTerminalFileLinks(line).map((m) => m.text)).toEqual(["D:\\agy", "/home/yangshuo/project/agy", "/tmp/a/report.md"]);
    const at = line.indexOf("/home");
    expect(extractTerminalFileLinks(line)[1]).toEqual({ text: "/home/yangshuo/project/agy", startIndex: at, endIndex: at + 26 });
  });
});
