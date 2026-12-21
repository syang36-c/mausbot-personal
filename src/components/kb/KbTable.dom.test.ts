// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import { en, type LocaleKey } from "@/locales";
import { KbTable } from "./KbTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const pages = [{ path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("makes each row's title a button that opens the page, inside a table that scrolls sideways", async () => {
  host.dir = "rtl";
  const onOpen = vi.fn();
  await act(async () => root.render(createElement(KbTable, { pages, onOpen })));
  const title = host.querySelector<HTMLButtonElement>('[data-kb-row="wiki/a.md"] button');
  expect(title?.textContent).toBe("A");
  expect(title?.title).toBe("A");
  expect(title?.classList.contains("text-ink")).toBe(true);
  expect(title?.querySelector('[dir="auto"].truncate')?.textContent).toBe("A");
  expect(host.querySelector("[data-kb-count]")?.getAttribute("dir")).toBe("auto");
  expect(host.querySelector("[data-kb-count]")?.textContent).toBe(t("kb.table.countOne"));
  await act(async () => title!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/a.md");
  expect(host.querySelector("[data-kb-table-scroll]")?.className).toContain("overflow-auto");
});

it("keeps the toolbar outside the one scroll area, and cuts a cell's text inside its own element", async () => {
  const list = [{ path: "wiki/a.md", title: "A", props: { platform: "web", tags: ["x", "y"] }, links: [], deadLinks: [], mtimeMs: 1 }];
  await act(async () => root.render(createElement(KbTable, { pages: list as never, onOpen: () => {} })));
  const table = host.querySelector("[data-kb-table]")!;
  const scrolls = table.querySelectorAll("[data-kb-table-scroll]");
  expect(scrolls).toHaveLength(1);
  const scroll = scrolls[0]!;
  expect(scroll.className).toContain("overflow-auto");
  expect(scroll.querySelector("table")).not.toBeNull();
  expect(scroll.querySelector("[data-kb-columns], [data-kb-count], select")).toBeNull();
  expect(table.className).not.toContain("overflow-auto");
  expect(scroll.querySelector("table")!.className).toContain("w-full");
  expect(scroll.querySelector("thead th")!.className).toContain("w-full");
  expect(scroll.querySelector("thead th")!.className).toContain("sticky");
  for (const select of table.querySelectorAll("select")) expect(select.parentElement!.className).not.toContain("flex-1");
  const tags = [...table.querySelectorAll('[data-kb-row="wiki/a.md"] td')].at(-1)!;
  expect(tags.children).toHaveLength(1);
  expect(tags.children[0]!.className).toContain("truncate");
  expect(tags.children[0]!.getAttribute("title")).toBe(tags.textContent);
  expect([...tags.querySelectorAll(".ui-chip")].map((chip) => chip.textContent)).toEqual(["x", "y"]);
});

it("draws the row lines on the cells so a sticky first column carries its own separators", async () => {
  const list = [
    { path: "wiki/a.md", title: "A", props: { tags: ["x"] }, links: [], deadLinks: [], mtimeMs: 1 },
    { path: "wiki/b.md", title: "B", props: { tags: ["y"] }, links: [], deadLinks: [], mtimeMs: 1 },
  ];
  await act(async () => root.render(createElement(KbTable, { pages: list as never, onOpen: () => {} })));
  const table = host.querySelector("table")!;
  expect(table.className).toContain("border-separate");
  expect(table.className).toContain("border-spacing-0");
  expect(table.className).not.toContain("border-collapse");
  const rows = [...host.querySelectorAll("[data-kb-row]")];
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.className).not.toContain("border-b");
    for (const td of row.querySelectorAll("td")) expect(td.className).toContain("border-b");
  }
  const first = rows[0]!.querySelector("td")!.className;
  expect(first).toContain("border-e");
  expect(first).toContain("sticky");
});

const page = (path: string, props: Record<string, unknown>) => ({ path, title: path.slice(5, -3), props, links: [], deadLinks: [], mtimeMs: 1 });
const full = { title: "T", type: "note", category: "", tags: ["x"], platform: "web", evidence: "", updated: "2026-01-01", source: "s", created: "2026-01-02", status: "ok", superseded_by: "" };
const heads = () => [...host.querySelectorAll("[data-kb-table] thead th")].map((th) => th.textContent);
const label = (name: string) => en[`kb.prop.${name}` as LocaleKey] ?? name;
const render = async (list: unknown[]) => { await act(async () => root.render(createElement(KbTable, { pages: list as typeof pages, onOpen: () => {} }))); };
const pick = async (label: string, value: string) => {
  const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
const menuRow = (name: string) => host.querySelector<HTMLElement>(`[data-kb-columns] [data-kb-column="${name}"]`)!;
const filterValue = async (value: string) => {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

it("shows a fixed set of columns, adding only what is in use or ticked, and remembers the ticks", async () => {
  localStorage.removeItem("kb.table.columns");
  const list = [page("wiki/a.md", full), page("wiki/b.md", { ...full, evidence: "" })];
  await render(list);
  expect(heads()).toEqual(["Title", ...["type", "platform", "evidence", "updated", "tags"].map(label)]);
  await render([page("wiki/a.md", { ...full, category: "c" })]);
  expect(heads()).toEqual(["Title", ...["type", "category", "platform", "evidence", "updated", "tags"].map(label)]);
  await render(list);
  await pick("Filter by", "platform");
  await filterValue("nothing");
  expect(heads()).toEqual(["Title", ...["type", "platform", "evidence", "updated", "tags"].map(label)]);
  await act(async () => host.querySelector<HTMLElement>("[data-kb-columns] button")!.click());
  expect(menuRow("superseded_by").textContent).toBe(t("kb.prop.superseded_by"));
  expect(host.querySelector('[data-kb-column="title"]')).toBeNull();
  await act(async () => menuRow("source").click());
  expect(heads()).toContain(label("source"));
  await act(async () => root.unmount());
  root = createRoot(host);
  await render(list);
  expect(heads()).toContain(label("source"));
  expect(JSON.parse(localStorage.getItem("kb.table.columns")!)).toEqual(["source"]);
  await act(async () => host.querySelector<HTMLElement>("[data-kb-columns] button")!.click());
  await act(async () => menuRow("source").click());
  expect(heads()).not.toContain(label("source"));
  localStorage.removeItem("kb.table.columns");
});

it("shows the sorted property as a column only while it sorts, and never a title column", async () => {
  localStorage.removeItem("kb.table.columns");
  await render([page("wiki/a.md", full)]);
  await pick("Sort by", "created");
  expect(heads()).toContain(label("created"));
  await pick("Sort by", "");
  expect(heads()).not.toContain(label("created"));
  await pick("Sort by", "title");
  expect(heads().filter((name) => name === "Title")).toHaveLength(1);
  expect(heads()).not.toContain("title");
});

it("keeps header sorting, direction marks and the sort controls in sync", async () => {
  await render([page("wiki/b.md", { platform: "a" }), page("wiki/a.md", { platform: "z" })]);
  const rows = () => [...host.querySelectorAll("[data-kb-row] button")].map((button) => button.textContent);
  const sort = host.querySelector<HTMLSelectElement>('select[aria-label="Sort by"]')!;
  const title = host.querySelector<HTMLButtonElement>('thead button[aria-label="Sort by Title"]')!;
  await act(async () => title.click());
  expect(rows()).toEqual(["a", "b"]);
  expect(sort.value).toBe("title");
  expect(title.closest("th")!.getAttribute("aria-sort")).toBe("ascending");
  expect(title.querySelector(".lucide-arrow-up")).not.toBeNull();
  await act(async () => title.click());
  expect(rows()).toEqual(["b", "a"]);
  expect(title.closest("th")!.getAttribute("aria-sort")).toBe("descending");
  expect(title.querySelector(".lucide-arrow-down")).not.toBeNull();
  await pick("Sort by", "platform");
  expect(host.querySelector("th[aria-sort]")?.textContent).toBe(label("platform"));
  expect(rows()).toEqual(["a", "b"]);
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Descending"]')!.click());
  expect(rows()).toEqual(["b", "a"]);
  expect(host.querySelector('th[aria-sort="ascending"]')?.textContent).toBe(label("platform"));
  await act(async () => host.querySelectorAll<HTMLButtonElement>("thead button")[1]!.click());
  expect(sort.value).toBe("type");
  await pick("Sort by", "");
  expect(host.querySelector("th[aria-sort]")).toBeNull();
});

it("uses property labels throughout while keeping custom keys and keyboard column selection", async () => {
  await render([page("wiki/a.md", { ...full, author: "Ada", trip_date: "Sunday" })]);
  const updated = host.querySelector('[data-kb-row] [title="2026-01-01"]')!;
  expect(updated.className).toContain("tabular-nums");
  expect(updated.className).toContain("text-ink-tertiary");
  const columns = host.querySelector<HTMLButtonElement>("[data-kb-columns] button")!;
  await act(async () => columns.click());
  for (const name of ["type", "category", "platform", "evidence", "updated", "created", "tags", "status", "source", "author", "superseded_by", "trip_date"]) {
    expect(menuRow(name).textContent).toBe(label(name));
    expect(host.querySelector(`option[value="${name}"]`)?.textContent).toBe(label(name));
  }
  expect(document.activeElement).toBe(menuRow("author"));
  const press = async (key: string) => {
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  };
  await press("End");
  expect(document.activeElement).toBe(menuRow("trip_date"));
  await press("Enter");
  expect(heads()).toContain("trip_date");
  await press("Enter");
  await press("ArrowUp");
  expect(document.activeElement).toBe(menuRow("superseded_by"));
  await press("Enter");
  expect(heads()).toContain(t("kb.prop.superseded_by"));
  expect(host.textContent).not.toContain("kb.prop.");
  await press("Enter");
  await press("Escape");
  expect(document.activeElement).toBe(columns);
  expect(host.querySelector('[role="menu"]')).toBeNull();
  localStorage.removeItem("kb.table.columns");
});

it("distinguishes an empty library from no matches and restores filtered rows", async () => {
  await render([]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t("kb.table.empty"));
  const columns = host.querySelector<HTMLButtonElement>("[data-kb-columns] button")!;
  expect(columns.disabled).toBe(true);
  await render(pages);
  expect(columns.disabled).toBe(false);
  await pick("Group by", "platform");
  await pick("Filter by", "platform");
  await filterValue("other");
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t("kb.table.noMatches"));
  expect(host.querySelector("[data-kb-count]")?.textContent).toBe("0 pages");
  expect(host.querySelector("[data-kb-row]")).toBeNull();
  await filterValue("");
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelector("[data-kb-row]")?.getAttribute("data-kb-row")).toBe("wiki/a.md");
});

it("groups under one table and one header, with a count of distinct pages", async () => {
  localStorage.removeItem("kb.table.columns");
  await render([page("wiki/a.md", { tags: ["x", "y"] }), page("wiki/b.md", { platform: "小红书" }), page("wiki/c.md", { platform: "web" })]);
  await pick("Group by", "platform");
  const table = host.querySelector("[data-kb-table]")!;
  expect([table.querySelectorAll("table").length, table.querySelectorAll("thead").length]).toEqual([1, 1]);
  const group = [...table.querySelectorAll("[data-kb-group]")].find((row) => row.textContent?.includes("小红书"))!;
  expect(group.textContent).toContain("1");
  expect(host.querySelector("[data-kb-count]")!.textContent).toBe("3 pages");
  await pick("Group by", "tags");
  expect(host.querySelector("[data-kb-count]")!.textContent).toBe("3 pages");
  await render([page("wiki/a.md", {})]);
  expect(host.querySelector("[data-kb-count]")!.textContent).toBe("1 page");
});
