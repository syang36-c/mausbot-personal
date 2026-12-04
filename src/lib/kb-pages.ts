import type { KbPage } from "@/lib/kb";

/** The pages that link to `path`, by title. */
export const backlinks = (pages: readonly KbPage[], path: string): KbPage[] =>
  pages.filter((page) => page.links.includes(path)).sort((a, b) => a.title.localeCompare(b.title));

/** Nodes and directed edges for the relation graph; repeated links, self links and links to missing pages are left out. */
export function graphData(pages: readonly KbPage[]) {
  const known = new Set(pages.map((page) => page.path));
  const edges = pages.flatMap((page) => [...new Set(page.links)].filter((to) => to !== page.path && known.has(to)).map((to) => ({ from: page.path, to })));
  const nodes = pages.map((page) => ({ id: page.path, title: page.title, degree: edges.filter((edge) => edge.from === page.path || edge.to === page.path).length }));
  return { nodes, edges };
}
