// The checks a script can make over the page list; contradictions and meaning-level duplicates are left to the nightly steward.
import type { KbPage } from "./kb-index.ts";

export type KbLintItem = {
  kind: "dead-link" | "orphan" | "missing-props" | "index-missing" | "duplicate-candidate" | "stale";
  path: string;
  detail?: string;
};

const DAY = 86_400_000;
const REQUIRED = ["type", "source", "created"];
const STALE_SCORE = 0.35;
const STALE_DAYS = 180;
const squash = (title: string) => title.replace(/\s+/g, "").toLowerCase();

/** `indexLinks` are the pages the root `index.md` links to; `score` is the heat of a page. */
export function lintKb(pages: readonly KbPage[], { indexLinks, score, now }: { indexLinks: readonly string[]; score: (path: string, mtimeMs: number) => number; now: number }): KbLintItem[] {
  const listed = new Set(indexLinks);
  const linked = new Set(pages.flatMap((page) => page.links.filter((to) => to !== page.path)));
  const byTitle = new Map<string, KbPage[]>();
  for (const page of pages) byTitle.set(squash(page.title), [...(byTitle.get(squash(page.title)) ?? []), page]);
  const items: KbLintItem[] = [];
  for (const page of pages) {
    for (const dead of page.deadLinks) items.push({ kind: "dead-link", path: page.path, detail: dead });
    for (const key of REQUIRED) if (page.props[key] == null || page.props[key] === "") items.push({ kind: "missing-props", path: page.path, detail: key });
    if (!listed.has(page.path)) {
      if (!linked.has(page.path)) items.push({ kind: "orphan", path: page.path });
      items.push({ kind: "index-missing", path: page.path });
    }
    for (const other of byTitle.get(squash(page.title))!) if (other !== page) items.push({ kind: "duplicate-candidate", path: page.path, detail: other.path });
    if (score(page.path, page.mtimeMs) < STALE_SCORE && now - page.mtimeMs > STALE_DAYS * DAY) items.push({ kind: "stale", path: page.path });
  }
  return items;
}
