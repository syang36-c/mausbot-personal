import { describe, expect, it } from "vitest";

import type { KbPage } from "./kb";
import { tableGroups } from "./kb-table";

const page = (title: string, props: Record<string, unknown> = {}): KbPage => ({ path: `wiki/${title}.md`, title, props, links: [], deadLinks: [], mtimeMs: 1 });
const titles = (rows: KbPage[]) => rows.map((row) => row.title);

describe("tableGroups", () => {
  const pages = [
    page("a", { platform: "xiaohongshu", created: "2026-11-01" }),
    page("b", { platform: "xiaohongshu", created: "2026-12-01" }),
    page("c", { platform: "web", created: "2026-11-15" }),
  ];

  it("filters, sorts and groups by title as the page shows it, even when no property names it", () => {
    const shown = [page("B"), page("A")];
    expect(titles(tableGroups(shown, { filters: { title: "A" } })[0]!.rows)).toEqual(["A"]);
    expect(titles(tableGroups(shown, { sort: { prop: "title", dir: "asc" } })[0]!.rows)).toEqual(["A", "B"]);
    expect(tableGroups(shown, { groupBy: "title" }).map((group) => group.key)).toEqual(["B", "A"]);
  });

  it("filters by property and sorts the rows", () => {
    const groups = tableGroups(pages, { filters: { platform: "xiaohongshu" }, sort: { prop: "created", dir: "desc" } });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.key).toBe("");
    expect(titles(groups[0]!.rows)).toEqual(["b", "a"]);
  });

  it("puts a page in every group of its array property and a page without it in the empty group last", () => {
    const groups = tableGroups([page("a", { tags: ["户外", "清单"] }), page("b", { tags: ["户外"] }), page("c")], { groupBy: "tags" });
    expect(groups.map((group) => group.key)).toEqual(["户外", "清单", ""]);
    expect(titles(groups[0]!.rows)).toEqual(["a", "b"]);
    expect(titles(groups[1]!.rows)).toEqual(["a"]);
    expect(titles(groups[2]!.rows)).toEqual(["c"]);
  });

  it("keeps a filter on an array property as containment", () => {
    expect(titles(tableGroups([page("a", { tags: ["x", "y"] }), page("b", { tags: ["z"] })], { filters: { tags: "y" } })[0]!.rows)).toEqual(["a"]);
  });

  it("sorts a page without the property last, in either direction", () => {
    const rows = [page("none"), ...pages];
    expect(titles(tableGroups(rows, { sort: { prop: "created", dir: "asc" } })[0]!.rows)).toEqual(["a", "c", "b", "none"]);
    expect(titles(tableGroups(rows, { sort: { prop: "created", dir: "desc" } })[0]!.rows)).toEqual(["b", "c", "a", "none"]);
  });
});
