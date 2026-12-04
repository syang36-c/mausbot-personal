import type { KbPage } from "@/lib/kb";

/** The pages that link to `path`, by title. */
export const backlinks = (pages: readonly KbPage[], path: string): KbPage[] =>
  pages.filter((page) => page.links.includes(path)).sort((a, b) => a.title.localeCompare(b.title));
