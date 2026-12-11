// Holdout for server/kb-practice.ts (AC5, AC6). Target path: server/kb-practice.holdout.test.ts
import { describe, expect, it } from "vitest";

import { readPractice, writePractice } from "./kb-practice.ts";

const HEAD = "| 页面 | 绑定项目 | 首个动作（≤15 分钟） | 验收问题 | 状态 | 证据 | 更新 |\n|---|---|---|---|---|---|---|\n";

describe("practice ledger, holdout", () => {
  it("reads a ./ prefix, a percent-encoded link and an escaped pipe in another cell", () => {
    const text = `# 实践台账\n\n${HEAD}| [露营](./wiki/%E9%9C%B2%E8%90%A5.md) | a \\| b | x | y | adopted | | 2026-12-01 |\n`;
    expect(Object.fromEntries(readPractice(text))).toEqual({ "wiki/露营.md": "adopted" });
  });

  it("keeps the first of two rows for one page and writes only that one", () => {
    const text = `${HEAD}| [a](wiki/a.md) | one | | | read | | 2026-12-01 |\n| [a](wiki/a.md) | two | | | dropped | | 2026-12-02 |\n`;
    expect(readPractice(text).get("wiki/a.md")).toBe("read");
    const next = writePractice(text, "wiki/a.md", "tried", "2026-12-11");
    const lines = next.split("\n");
    expect(lines[2]).toContain("one");
    expect(lines[2]).toContain("tried");
    expect(lines[2]).toContain("2026-12-11");
    expect(lines[3]).toBe("| [a](wiki/a.md) | two | | | dropped | | 2026-12-02 |");
  });

  it("finds the columns by header name whatever their order, and writes a table with no 更新 column", () => {
    const text = "| 状态 | 页面 |\n|---|---|\n| unread | [a](wiki/a.md) |\n";
    expect(readPractice(text).get("wiki/a.md")).toBe("unread");
    const next = writePractice(text, "wiki/a.md", "adopted", "2026-12-11");
    expect(next).toBe("| 状态 | 页面 |\n|---|---|\n| adopted | [a](wiki/a.md) |\n");
  });

  it("ignores rows whose page is not a wiki page and leaves text after the table untouched", () => {
    const tail = "\n## 备注\n\n保留这一段。\n";
    const text = `${HEAD}| [外链](https://example.com/wiki/x.md) | | | | read | | |\n| [raw](raw/x.md) | | | | read | | |\n${tail}`;
    expect(readPractice(text).size).toBe(0);
    const next = writePractice(text, "wiki/b.md", "read", "2026-12-11");
    expect(next.endsWith(tail)).toBe(true);
    expect(readPractice(next).get("wiki/b.md")).toBe("read");
  });

  it("keeps CRLF line endings when it appends a row", () => {
    const text = `${HEAD}| [a](wiki/a.md) | | | | read | | 2026-12-01 |\n`.replaceAll("\n", "\r\n");
    const next = writePractice(text, "wiki/b.md", "tried", "2026-12-11");
    expect(next.replaceAll("\r\n", "")).not.toContain("\n");
    expect(readPractice(next).get("wiki/b.md")).toBe("tried");
    expect(readPractice(next).get("wiki/a.md")).toBe("read");
  });
});
