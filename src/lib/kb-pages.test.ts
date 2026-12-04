import { describe, expect, it } from "vitest";

import type { KbPage } from "./kb";
import { backlinks, graphData, visiblePages } from "./kb-pages";

const page = (name: string, links: string[] = [], deadLinks: string[] = []): KbPage => ({ path: `wiki/${name}.md`, title: name, props: {}, links, deadLinks, mtimeMs: 1 });

describe("graphData", () => {
  it("drops repeated edges, self links and dead links", () => {
    const graph = graphData([page("a", ["wiki/b.md", "wiki/b.md", "wiki/a.md"], ["不存在"]), page("b", ["wiki/a.md"]), page("c")]);
    expect(graph.nodes.map((node) => node.id)).toEqual(["wiki/a.md", "wiki/b.md", "wiki/c.md"]);
    expect(graph.nodes.map((node) => node.degree)).toEqual([2, 2, 0]);
    expect(graph.edges).toEqual([{ from: "wiki/a.md", to: "wiki/b.md" }, { from: "wiki/b.md", to: "wiki/a.md" }]);
  });

  it("counts each edge once at both ends", () => {
    const graph = graphData([page("a", ["wiki/b.md", "wiki/c.md"]), page("b", ["wiki/c.md"]), page("c", ["wiki/a.md"]), page("d")]);
    expect(graph.nodes.map((node) => node.degree)).toEqual([3, 2, 3, 0]);
  });

  it("is empty without pages", () => {
    expect(graphData([])).toEqual({ nodes: [], edges: [] });
  });
});

describe("backlinks", () => {
  it("lists the pages that link to a page, by title", () => {
    const pages = [page("a"), page("装备", ["wiki/a.md"]), page("安全", ["wiki/a.md"])];
    expect(backlinks(pages, "wiki/a.md").map((p) => p.title)).toEqual(["安全", "装备"]);
    expect(backlinks(pages, "wiki/none.md")).toEqual([]);
  });
});

describe("visiblePages", () => {
  it("leaves out the pages that were superseded", () => {
    const current = page("guide");
    const old = { ...page("旧", [], []), path: "wiki/历史/guide.md", props: { status: "superseded" } };
    expect(visiblePages([current, old])).toEqual([current]);
  });
});
