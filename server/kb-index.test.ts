import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createKbIndex } from "./kb-index.ts";
import { createKbStore } from "./kb-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
/** An index over a temporary base holding `files` (path -> text). */
function indexOf(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "omb-kbi-"));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return createKbIndex(createKbStore(root));
}
const page = (index: ReturnType<typeof indexOf>, path: string) => index.pages().find((p) => p.path === path)!;

describe("kb index pages", () => {
  it("lists a page named in decomposed form, as a Mac copies it", () => {
    const index = indexOf({ "wiki/Cafe\u0301.md": "# 咖啡\n", "wiki/ok.md": "# 好\n" });
    expect(index.pages().map((p) => p.title)).toEqual(["咖啡", "好"]);
  });

  it.skipIf(process.platform === "win32")("leaves out a file whose name Windows cannot hold, and still lists the others", () => {
    const index = indexOf({ "wiki/路线对比?.md": "# 对比\n", "wiki/ok.md": "# 好\n" });
    expect(index.pages().map((p) => p.path)).toEqual(["wiki/ok.md"]);
  });

  it("reads the properties of a page saved with a byte order mark", () => {
    const index = indexOf({ "wiki/old.md": "\uFEFF---\r\nstatus: superseded\r\ntitle: 旧页\r\n---\r\n正文\r\n" });
    expect(index.pages()).toEqual([]);
    expect(index.pages({ includeSuperseded: true })[0]).toMatchObject({ title: "旧页", props: { status: "superseded" } });
  });

  it("finds a first heading that differs from the title property, and not one that repeats it", () => {
    const index = indexOf({ "wiki/a.md": "---\ntitle: 文章总览\n---\n# 珠峰路线\n正文\n", "wiki/b.md": "# 南坡\n正文\n" });
    expect(index.search("珠峰路线").map((hit) => hit.snippets.length)).toEqual([1]);
    expect(index.search("南坡")).toMatchObject([{ path: "wiki/b.md", snippets: [] }]);
  });

  it("reads properties, title, links and dead links", () => {
    const index = indexOf({
      "wiki/露营.md": "---\ntitle: 露营清单\ntags: [户外, 清单]\nplatform: xiaohongshu\n---\n见 [[户外]]、[[户外|别名]]、[[不存在]] 和 [装备](装备.md)\n",
      "wiki/户外.md": "# 户外\n",
      "wiki/装备.md": "# 装备\n",
    });
    expect(page(index, "wiki/露营.md")).toMatchObject({
      title: "露营清单",
      props: { title: "露营清单", tags: ["户外", "清单"], platform: "xiaohongshu" },
      links: ["wiki/户外.md", "wiki/装备.md"],
      deadLinks: ["不存在"],
    });
  });

  it("records a relative link to a missing page as a dead link", () => {
    const index = indexOf({ "wiki/a.md": "见 [旧](missing/guide.md) 与 [在](b.md)\n", "wiki/b.md": "# B\n" });
    expect(page(index, "wiki/a.md")).toMatchObject({ links: ["wiki/b.md"], deadLinks: ["missing/guide.md"] });
  });

  it("ignores links in code and matches names without regard to case", () => {
    const index = indexOf({
      "wiki/a.md": "```\n[[户外]]\n```\n\n行内 `[[装备]]`\n",
      "wiki/b.md": "[[HUWAI]] 与 [[huwai#小节]]\n",
      "wiki/户外.md": "",
      "wiki/装备.md": "",
      "wiki/huwai.md": "",
    });
    expect(page(index, "wiki/a.md")).toMatchObject({ links: [], deadLinks: [] });
    expect(page(index, "wiki/b.md").links).toEqual(["wiki/huwai.md"]);
  });

  it("accepts trailing spaces after the opening dashes", () => {
    const index = indexOf({ "wiki/尾.md": "---  \ntitle: A\n---\n正文\n" });
    expect(page(index, "wiki/尾.md")).toMatchObject({ title: "A", props: { title: "A" } });
  });

  it("does not close an empty property block on a later divider", () => {
    const index = indexOf({ "wiki/空.md": "---\n---\n# T\n甲\n\n---\n尾段\n" });
    expect(page(index, "wiki/空.md")).toMatchObject({ title: "T", props: {} });
    expect(index.search("甲").map((h) => h.path)).toEqual(["wiki/空.md"]);
  });

  it("keeps a page with broken properties, titled by heading or file name", () => {
    const index = indexOf({
      "wiki/坏.md": "---\ntitle: [未闭合\n---\n# 标题一\n",
      "wiki/无题.md": "---\ntitle: [未闭合\n---\n正文\n",
    });
    expect(page(index, "wiki/坏.md")).toMatchObject({ title: "标题一", props: {}, propsError: true });
    expect(page(index, "wiki/无题.md")).toMatchObject({ title: "无题", props: {}, propsError: true });
  });
});

describe("kb index search", () => {
  const camp = {
    "wiki/a.md": "---\ntitle: 露营清单\nplatform: xiaohongshu\ntags: [户外]\n---\n周末去露营要带天幕。露营灯也要带。\n",
    "wiki/b.md": "---\ntitle: 天幕选购\nplatform: web\n---\n露营用的天幕\n",
  };

  it("finds Chinese keywords, scores title and body hits, and points at the match", () => {
    const hits = indexOf(camp).search("露营");
    expect(hits.map((h) => h.path)).toEqual(["wiki/a.md", "wiki/b.md"]);
    expect(hits.map((h) => h.score)).toEqual([12, 1]);
    const first = hits[0].snippets[0];
    expect(first.text.slice(first.start, first.end)).toBe("露营");
  });

  it("searches the visible text, without Markdown marks", () => {
    const index = indexOf({ "wiki/篷.md": "# 篷布\n\n篷布是**防水**的布。\n" });
    expect(index.search("防水")[0].snippets[0]).toEqual({ text: "篷布是防水的布。", start: 3, end: 5 });
    expect(index.search("篷布")[0].snippets[0]).toEqual({ text: "篷布是防水的布。", start: 0, end: 2 });
    expect(index.search("篷布")[0].title).toBe("篷布");
  });

  it("matches without regard to case and finds nothing for an absent word", () => {
    const index = indexOf({ "wiki/t.md": "Roof tent\n" });
    expect(index.search("ROOF").map((h) => h.path)).toEqual(["wiki/t.md"]);
    expect(index.search("帐篷")).toEqual([]);
  });

  it("filters by property, tags by containment, and returns nothing for an empty query without filters", () => {
    const index = indexOf(camp);
    expect(index.search("露营", { filters: { platform: "web" } }).map((h) => h.path)).toEqual(["wiki/b.md"]);
    expect(index.search("", { filters: { tags: "户外" } }).map((h) => h.path)).toEqual(["wiki/a.md"]);
    expect(index.search("")).toEqual([]);
  });

  it("shows a table as cells and wiki links as their alias or page name in snippets", () => {
    const index = indexOf({
      "wiki/水.md": "# 水\n\n| 指标 | 值 |\n| --- | --- |\n| 硬度 | 50 |\n",
      "wiki/豆.md": "# 豆\n\n先看[[grinder-choice]]，再看[[water|冲煮用水]]与[[tent#搭法]]。\n",
    });
    const table = index.search("硬度")[0].snippets[0].text;
    expect(table).not.toContain("|");
    expect(table).toContain("硬度 50");
    expect(index.search("先看")[0].snippets[0].text).toBe("先看grinder-choice，再看冲煮用水与tent › 搭法。");
  });
});

describe("kb index superseded pages", () => {
  const files = {
    "wiki/旧.md": "---\ntitle: 旧\nstatus: superseded\nsuperseded_by: wiki/新.md\n---\n天幕\n",
    "wiki/新.md": "---\ntitle: 新\nstatus: current\n---\n天幕\n",
    "wiki/无.md": "---\ntitle: 无\n---\n帐篷\n",
  };

  it("hides them from pages and search unless asked for", () => {
    const index = indexOf(files);
    expect(index.pages().map((p) => p.title)).toEqual(["新", "无"]);
    expect(index.pages({ includeSuperseded: true }).map((p) => p.title).sort()).toEqual(["旧", "新", "无"].sort());
    expect(index.search("天幕").map((h) => h.title)).toEqual(["新"]);
    expect(index.search("天幕", { includeSuperseded: true }).map((h) => h.title).sort()).toEqual(["旧", "新"].sort());
    expect(index.search("", { filters: { title: "旧" } })).toEqual([]);
  });
});
