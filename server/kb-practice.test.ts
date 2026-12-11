import { describe, expect, it } from "vitest";

import { KbStoreError } from "./kb-store.ts";
import { readPractice, writePractice } from "./kb-practice.ts";

const HEADER = "| 页面 | 绑定项目 | 首个动作（≤15 分钟） | 验收问题 | 状态 | 证据 | 更新 |\n|---|---|---|---|---|---|---|\n";
const TABLE = `# 实践台账\n\n${HEADER}`
  + "| [pstack](wiki/pstack.md) | StoraGent | 跑一次 | 哪一步？ | unread | | 2026-12-10 |\n"
  + "| [SAG-Wiki](wiki/sag-wiki.md) | kb | 读 | 替得掉？ | Tried | 见 todo | 2026-12-09 |\n";
const status = (text: string) => Object.fromEntries(readPractice(text));

describe("readPractice", () => {
  it("reads each wiki page's status from the ledger table and skips a row whose status is not one of the five", () => {
    expect(status(TABLE)).toEqual({ "wiki/pstack.md": "unread", "wiki/sag-wiki.md": "tried" });
    expect(status(`${TABLE}| [x](wiki/x.md) | | | | maybe | | |\n`)).toEqual({ "wiki/pstack.md": "unread", "wiki/sag-wiki.md": "tried" });
  });
});

describe("writePractice", () => {
  it("changes only the status and date of an existing row, and appends a row for a page the table lacks", () => {
    expect(writePractice(TABLE, "wiki/pstack.md", "tried", "2026-12-11"))
      .toBe(TABLE.replace("unread | | 2026-12-10", "tried | | 2026-12-11"));

    const added = writePractice(TABLE, "wiki/露营 清单.md", "read", "2026-12-11");
    expect(added.startsWith(TABLE)).toBe(true);
    expect(added.slice(TABLE.length)).toMatch(/^\| \[露营 清单\]\(wiki\/%E9%9C%B2%E8%90%A5%20%E6%B8%85%E5%8D%95\.md\) \|.*\| read \|.*\| 2026-12-11 \|\n$/);
    expect(status(added)).toEqual({ "wiki/pstack.md": "unread", "wiki/sag-wiki.md": "tried", "wiki/露营 清单.md": "read" });

    const crlf = writePractice(TABLE.replaceAll("\n", "\r\n"), "wiki/a.md", "read", "2026-12-11");
    expect(crlf.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("starts the ledger when there is none, and refuses a file without a ledger table", () => {
    const created = writePractice(null, "wiki/a.md", "read", "2026-12-10");
    expect(created.startsWith("# 实践台账")).toBe(true);
    expect(created).toContain(HEADER);
    expect(created.trimEnd().split("\n").at(-1)).toMatch(/^\| \[a\]\(wiki\/a\.md\) \|.*\| read \|.*\| 2026-12-10 \|$/);
    expect(status(created)).toEqual({ "wiki/a.md": "read" });

    let error: unknown;
    try { writePractice("# 空\n", "wiki/a.md", "read", "2026-12-10"); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(KbStoreError);
    expect((error as KbStoreError).code).toBe("conflict");
  });

  it("escapes a pipe in a new row's page name, so the row keeps its cells", () => {
    expect(status(writePractice(TABLE, "wiki/a|b.md", "read", "2026-12-11"))).toEqual({ "wiki/pstack.md": "unread", "wiki/sag-wiki.md": "tried", "wiki/a|b.md": "read" });
  });

  it("refuses a row too short to hold a status rather than answering as if it saved", () => {
    let error: unknown;
    try { writePractice(`${TABLE}| [a](wiki/a.md) | p |\n`, "wiki/a.md", "tried", "2026-12-11"); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(KbStoreError);
    expect((error as KbStoreError).code).toBe("conflict");
  });
});
