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
});

