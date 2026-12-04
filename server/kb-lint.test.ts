import { describe, expect, it } from "vitest";

import type { KbPage } from "./kb-index.ts";
import { lintKb } from "./kb-lint.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-03T00:00:00Z");
const FULL = { type: "note", source: "https://example.com", created: "2026-11-01" };
const page = (name: string, extra: Partial<KbPage> = {}): KbPage => ({ path: `wiki/${name}.md`, title: name, props: FULL, links: [], deadLinks: [], mtimeMs: NOW, ...extra });
const lint = (pages: KbPage[], indexLinks: string[] = [], score: (path: string) => number = () => 1) => lintKb(pages, { indexLinks, score, now: NOW });

describe("lintKb", () => {
  it("reports dead links, missing properties, orphans, pages missing from the index and duplicate titles", () => {
    const a = page("a", { deadLinks: ["不存在"], props: { type: "note", created: "2026-11-01" }, links: ["wiki/b.md"] });
    const b = page("b");
    const c = page("c", { title: "露营 清单" });
    const d = page("d", { title: "露营清单" });
    const items = lint([a, b, c, d], [a.path, c.path, d.path]);
    expect(items).toContainEqual({ kind: "dead-link", path: a.path, detail: "不存在" });
    expect(items).toContainEqual({ kind: "missing-props", path: a.path, detail: "source" });
    expect(items).not.toContainEqual(expect.objectContaining({ kind: "missing-props", path: b.path }));
    expect(items).toContainEqual({ kind: "duplicate-candidate", path: c.path, detail: d.path });
    expect(items).toContainEqual({ kind: "duplicate-candidate", path: d.path, detail: c.path });
    expect(items.filter((item) => item.kind === "duplicate-candidate")).toHaveLength(2);
    const orphan = lint([b, c], []);
    expect(orphan).toContainEqual({ kind: "orphan", path: b.path });
    expect(orphan).toContainEqual({ kind: "index-missing", path: b.path });
  });

  it("calls a page that others link to but the index lacks index-missing only", () => {
    const x = page("x", { links: ["wiki/y.md"] });
    const y = page("y", { links: ["wiki/x.md"] });
    const items = lint([x, y], [x.path]);
    expect(items).toEqual([{ kind: "index-missing", path: y.path }]);
  });

  it("calls a page stale only when its score is below 0.35 and it was last changed more than 180 days ago", () => {
    const e = page("e", { mtimeMs: NOW - 200 * DAY });
    const f = page("f", { mtimeMs: NOW - 100 * DAY });
    const g = page("g", { mtimeMs: NOW - 300 * DAY });
    const scores: Record<string, number> = { [e.path]: 0.31, [f.path]: 0.31, [g.path]: 0.5 };
    const stale = lint([e, f, g], [e.path, f.path, g.path], (path) => scores[path]!).filter((item) => item.kind === "stale");
    expect(stale.map((item) => item.path)).toEqual([e.path]);
  });

  it("finds nothing in pages that are complete, linked to each other and in the index", () => {
    const one = page("one", { links: ["wiki/two.md"] });
    const two = page("two", { links: ["wiki/one.md"] });
    expect(lint([one, two], [one.path, two.path])).toEqual([]);
  });
});
