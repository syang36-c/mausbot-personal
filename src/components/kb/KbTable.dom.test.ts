// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { KbTable } from "./KbTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const pages = [{ path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("makes each row's title a button that opens the page, inside a table that scrolls sideways", async () => {
  const onOpen = vi.fn();
  await act(async () => root.render(createElement(KbTable, { pages, onOpen })));
  const title = host.querySelector<HTMLButtonElement>('[data-kb-row="wiki/a.md"] button');
  expect(title?.textContent).toBe("A");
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
  expect(scroll.querySelector("table")!.className).not.toContain("w-full");
  const tags = [...table.querySelectorAll('[data-kb-row="wiki/a.md"] td')].at(-1)!;
  expect(tags.children).toHaveLength(1);
  expect(tags.children[0]!.className).toContain("truncate");
  expect(tags.children[0]!.getAttribute("title")).toBe(tags.textContent);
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
const render = async (list: unknown[]) => { await act(async () => root.render(createElement(KbTable, { pages: list as typeof pages, onOpen: () => {} }))); };
const pick = async (label: string, value: string) => {
  const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
const menuRow = (name: string) => host.querySelector<HTMLElement>(`[data-kb-columns] [data-kb-column="${name}"]`)!;

it("shows a fixed set of columns, adding only what is in use or ticked, and remembers the ticks", async () => {
  localStorage.removeItem("kb.table.columns");
  const list = [page("wiki/a.md", full), page("wiki/b.md", { ...full, evidence: "" })];
  await render(list);
  expect(heads()).toEqual(["Title", "type", "platform", "evidence", "updated", "tags"]);
  await render([page("wiki/a.md", { ...full, category: "c" })]);
  expect(heads()).toEqual(["Title", "type", "category", "platform", "evidence", "updated", "tags"]);
  await render(list);
  await pick("Filter by", "platform");
  await act(async () => { const input = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "nothing"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(heads()).toEqual(["Title", "type", "platform", "evidence", "updated", "tags"]);
  await act(async () => host.querySelector<HTMLElement>("[data-kb-columns] button")!.click());
  expect(host.querySelector("[data-kb-columns]")!.textContent).toContain("superseded_by");
  expect(host.querySelector('[data-kb-column="title"]')).toBeNull();
  await act(async () => menuRow("source").click());
  expect(heads()).toContain("source");
  await act(async () => root.unmount());
  root = createRoot(host);
  await render(list);
  expect(heads()).toContain("source");
  expect(JSON.parse(localStorage.getItem("kb.table.columns")!)).toEqual(["source"]);
  await act(async () => host.querySelector<HTMLElement>("[data-kb-columns] button")!.click());
  await act(async () => menuRow("source").click());
  expect(heads()).not.toContain("source");
  localStorage.removeItem("kb.table.columns");
});

it("shows the sorted property as a column only while it sorts, and never a title column", async () => {
  localStorage.removeItem("kb.table.columns");
  await render([page("wiki/a.md", full)]);
  await pick("Sort by", "created");
  expect(heads()).toContain("created");
  await pick("Sort by", "");
  expect(heads()).not.toContain("created");
  await pick("Sort by", "title");
  expect(heads().filter((name) => name === "Title")).toHaveLength(1);
  expect(heads()).not.toContain("title");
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
