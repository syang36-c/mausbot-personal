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

  it("joins a path a table wrapped inside its cell, from either of its rows", () => {
    // Claude Code draws a markdown table with │ borders and wraps a long cell at the cell's own right edge.
    const table = [
      "│ A          │ projects/laojie_shiyizhan/episodes/ep01/scenes/S │ 92   │",
      "│ 小墨版（16 │ 01/previs/film.mp4                               │ 秒   │",
      "│ 刀）       │                                                  │      │",
    ].map(r);
    const whole = "projects/laojie_shiyizhan/episodes/ep01/scenes/S01/previs/film.mp4";
    for (const at of [0, 1]) {
      expect(guessWrappedTerminalFileLinks(table, at, 100)).toEqual([{ text: whole, start: { x: 16, row: 0 }, end: { x: 33, row: 1 } }]);
    }
  });

  it("leaves a path that ends short of its table cell's edge in its row", () => {
    const table = [
      "│ A │ see src/a/b       │",
      "│ B │ next.md           │",
    ].map(r);
    expect(guessWrappedTerminalFileLinks(table, 0, 100).map((l) => l.text)).toEqual(["src/a/b"]);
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

  it("takes the path out of the brackets, quotes, flags and prose around it", () => {
    const cases: Array<[string, string]> = [
      ["● Read(/tmp/claude-1000/s/1/scratchpad/portrait_small.jpg)", "/tmp/claude-1000/s/1/scratchpad/portrait_small.jpg"],
      ["● Update(src/components/herdr/HerdrTerminalPane.tsx)", "src/components/herdr/HerdrTerminalPane.tsx"],
      ["see [report](/tmp/a/report.md) now", "/tmp/a/report.md"],
      ["**/tmp/a/report.md**", "/tmp/a/report.md"],
      ["saved to “/tmp/a/report.md”", "/tmp/a/report.md"],
      ["--out=/tmp/a/report.md", "/tmp/a/report.md"],
      ["error at src/foo.ts:42:7: boom", "src/foo.ts:42:7"],
      ["/tmp/a/report.md…", "/tmp/a/report.md"],
      ["/tmp/a/report.md—done", "/tmp/a/report.md"],
      ["→/tmp/a/report.md", "/tmp/a/report.md"],
      ["保存到/tmp/a/report.md", "/tmp/a/report.md"],
      ["open ~/notes/todo.md.", "~/notes/todo.md"],
      ["wrote /srv/data/out.csv", "/srv/data/out.csv"],
    ];
    for (const [line, path] of cases) expect(extractTerminalFileLinks(line).map((m) => m.text), line).toEqual([path]);
    const line = "● Read(/tmp/a.png)";
    expect(extractTerminalFileLinks(line)[0]).toMatchObject({ startIndex: line.indexOf("/tmp"), endIndex: line.length - 1 });
  });

  it("leaves a Chinese folder name in a relative path, and words without a path, alone", () => {
    expect(extractTerminalFileLinks("见 文档/设计.md").map((m) => m.text)).toEqual(["文档/设计.md"]);
    expect(extractTerminalFileLinks("Read(file) and v0.1.181.").map((m) => m.text)).toEqual([]);
  });

  it("leaves a relative folder written with a trailing slash to the file system", () => {
    expect(extractTerminalFileLinks("文件在 todo/2026-12-03/knowledge-base/：plan.md").map((m) => m.text))
      .toEqual(["todo/2026-12-03/knowledge-base/", "plan.md"]);
  });

  it("links a path with a line range", () => {
    expect(extractTerminalFileLinks("see src/a/UniversalFilePreview.tsx:90-92 now")).toEqual([
      { text: "src/a/UniversalFilePreview.tsx:90-92", startIndex: 4, endIndex: 40 },
    ]);
    expect(extractTerminalFileLinks("FAILED tests/test_a.py::TestB::test_c - boom").map((m) => m.text))
      .toEqual(["tests/test_a.py::TestB::test_c"]);
  });

  it("takes what only the file system can tell from a branch, a slash command or a MIME type", () => {
    const line = "在 .agents/skills 和 /dev/shm 里, data/cloud.db 与 origin/main /mcp image/bmp";
    expect(extractTerminalFileLinks(line).map((m) => m.text)).toEqual([".agents/skills", "/dev/shm", "data/cloud.db", "origin/main", "/mcp", "image/bmp"]);
    expect(extractTerminalFileLinks("12/03/2026 // http://x.io/a ... a, b").map((m) => m.text)).toEqual([]);
  });
});
