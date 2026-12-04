import type { KbPage } from "@/lib/kb";

/** The pages a person browses: tree, table, graph and backlinks leave out the ones that were superseded; wiki links still resolve against all of them. */
export const visiblePages = (pages: readonly KbPage[]): KbPage[] => pages.filter((page) => page.props.status !== "superseded");

/** The pages that link to `path`, by title. */
export const backlinks = (pages: readonly KbPage[], path: string): KbPage[] =>
  pages.filter((page) => page.links.includes(path)).sort((a, b) => a.title.localeCompare(b.title));

/** Nodes and directed edges for the relation graph; repeated links, self links and links to missing pages are left out. */
export function graphData(pages: readonly KbPage[]) {
  const known = new Set(pages.map((page) => page.path));
  const edges = pages.flatMap((page) => [...new Set(page.links)].filter((to) => to !== page.path && known.has(to)).map((to) => ({ from: page.path, to })));
  const degree = new Map<string, number>();
  for (const { from, to } of edges) for (const end of [from, to]) degree.set(end, (degree.get(end) ?? 0) + 1);
  const nodes = pages.map((page) => ({ id: page.path, title: page.title, degree: degree.get(page.path) ?? 0 }));
  return { nodes, edges };
}
