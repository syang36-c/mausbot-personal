import type { KbPage } from "./kb";

/** A property's value as text, the same in the property bar and in the table; nothing shows as blank. */
export const propText = (value: unknown) => (Array.isArray(value) ? value.join(", ") : value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

export type TableOptions = {
  /** Property equals the value; an array property holds it. */
  filters?: Record<string, string>;
  sort?: { prop: string; dir: "asc" | "desc" };
  /** An array property puts a page in each of its groups; a page without it goes to the group with key "". */
  groupBy?: string;
};

const values = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((item) => item !== undefined && item !== null && item !== "").map(String);
// The title is the one the index worked out (property, first heading or file name), as the row shows it.
const valuesOf = (page: KbPage, prop: string) => values(prop === "title" ? page.title : page.props[prop]);

export function tableGroups(pages: readonly KbPage[], { filters = {}, sort, groupBy }: TableOptions = {}): { key: string; rows: KbPage[] }[] {
  let rows = pages.filter((page) => Object.entries(filters).every(([prop, wanted]) => valuesOf(page, prop).includes(wanted)));
  if (sort) {
    const { prop, dir } = sort;
    const key = (page: KbPage) => valuesOf(page, prop)[0];
    rows = [...rows].sort((a, b) => {
      const [left, right] = [key(a), key(b)];
      if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);
      return left.localeCompare(right, undefined, { numeric: true }) * (dir === "asc" ? 1 : -1);
    });
  }
  if (!groupBy) return [{ key: "", rows }];
  const groups = new Map<string, KbPage[]>();
  for (const page of rows) {
    const keys = valuesOf(page, groupBy);
    for (const key of keys.length ? keys : [""]) groups.set(key, [...groups.get(key) ?? [], page]);
  }
  return [...groups].map(([key, rows]) => ({ key, rows })).sort((a, b) => Number(a.key === "") - Number(b.key === ""));
}
