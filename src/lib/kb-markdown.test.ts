import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";

import { docTitle, remarkWikilinks, resolveKbHref, splitFrontmatter } from "./kb-markdown";

describe("splitFrontmatter", () => {
  it("reads the property block and leaves the body", () => {
    expect(splitFrontmatter("---\ntitle: A\ntags: [x, y]\n---\n# H\n")).toEqual({ props: { title: "A", tags: ["x", "y"] }, body: "# H\n" });
    expect(splitFrontmatter("\uFEFF---\r\nstatus: superseded\r\n---\r\nB\r\n")).toEqual({ props: { status: "superseded" }, body: "B\r\n" });
    expect(splitFrontmatter("# H\n")).toEqual({ props: {}, body: "# H\n" });
  });

  it("closes an empty block on its own second line, not on a later divider", () => {
    expect(splitFrontmatter("---\n---\n# T\n甲\n\n---\n尾段\n")).toEqual({ props: {}, body: "# T\n甲\n\n---\n尾段\n" });
  });

  it("returns an unclosed block as it is, and drops a block that is closed but not YAML", () => {
    expect(splitFrontmatter("---\ntitle: A\n# H\n")).toEqual({ props: {}, body: "---\ntitle: A\n# H\n" });
    expect(splitFrontmatter("---\ntitle: [\n---\n# H\n")).toEqual({ props: {}, body: "# H\n" });
  });
});

describe("resolveKbHref", () => {
  const from = "wiki/sub/a.md";
  it("resolves relative to the page's folder by kind", () => {
    expect(resolveKbHref(from, "../../raw/assets/1.png")).toEqual({ kind: "raw", path: "raw/assets/1.png" });
    expect(resolveKbHref(from, "../../raw/r.pdf#page=3")).toEqual({ kind: "pdf", path: "raw/r.pdf", page: 3 });
    expect(resolveKbHref(from, "../../raw/r.pdf")).toEqual({ kind: "pdf", path: "raw/r.pdf", page: 1 });
    expect(resolveKbHref(from, "b.md#小节")).toEqual({ kind: "page", path: "wiki/sub/b.md", anchor: "小节" });
    expect(resolveKbHref(from, "b%20c.md#%E5%B0%8F%E8%8A%82")).toEqual({ kind: "page", path: "wiki/sub/b c.md", anchor: "小节" });
    expect(resolveKbHref(from, "https://x.com/a")).toEqual({ kind: "external", url: "https://x.com/a" });
  });

  it("refuses what leaves the root or is not a web link", () => {
    for (const href of ["../../../etc/passwd", "javascript:alert(1)", "file:///etc/passwd", "//x.com/a", "%E0%A4"]) expect(resolveKbHref(from, href), href).toEqual({ kind: "invalid" });
  });
});

describe("remarkWikilinks", () => {
  it("turns [[name|alias]] into a link and leaves code alone", () => {
    const tree = fromMarkdown("见 [[露营清单|清单]] 和 `[[代码]]` ");
    remarkWikilinks()(tree);
    const paragraph = tree.children[0] as { children: { type: string; url?: string; value?: string; children?: { value: string }[] }[] };
    const links = paragraph.children.filter((node) => node.type === "link");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ url: "#kb:露营清单", children: [{ value: "清单" }] });
    expect(paragraph.children.find((node) => node.type === "inlineCode")?.value).toBe("[[代码]]");
  });
});

describe("docTitle", () => {
  it("takes the title property, then the first level-1 heading outside code, then the file name", () => {
    expect(docTitle("wiki/a.md", "---\ntitle: 甲\n---\n# 乙\n")).toBe("甲");
    expect(docTitle("wiki/a.md", "```\n# 代码\n```\n\n# 篷布 *Tarpaulin*\n正文")).toBe("篷布 Tarpaulin");
    expect(docTitle("raw/clips/20261204-4e.md", "正文")).toBe("20261204-4e");
    expect(docTitle("raw/a.b.png", "")).toBe("a.b");
  });
});
