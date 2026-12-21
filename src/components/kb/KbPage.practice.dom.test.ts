// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { KbPracticeStatus } from "../../../shared/kb-practice";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config: {}, kbPath: null, kbOpens: 0 }, dispatch: vi.fn() }) };
});
vi.mock("@/lib/live-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-events")>()),
  listenLiveFrames: () => () => {},
}));
vi.mock("./KbAsk", () => ({ KbAsk: () => null }));
vi.mock("@/lib/kb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/kb")>()),
  fetchKbStatus: vi.fn(),
  fetchKbTree: vi.fn(),
  fetchKbDoc: vi.fn(),
  fetchKbPages: vi.fn(),
  fetchKbRecent: vi.fn(async () => []),
  fetchKbCaptures: vi.fn(async () => []),
  searchKb: vi.fn(async () => []),
  setKbPractice: vi.fn(),
}));

const { KbPage } = await import("./KbPage");
const kb = await import("@/lib/kb");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const entry = (name: string, kind: "dir" | "file", dir = "") => ({ name, path: dir ? `${dir}/${name}` : name, kind, size: 1, mtimeMs: 1 });
const page = (path: string, title: string, practice?: KbPracticeStatus) => ({ path, title, props: {}, links: [], deadLinks: [], mtimeMs: 1, practice });
let pages: ReturnType<typeof page>[];
let wikiFiles: string[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  pages = [page("wiki/a.md", "A", "read")];
  wikiFiles = ["a.md"];
  vi.mocked(kb.fetchKbStatus).mockResolvedValue({ ready: true, root: "/kb", pushFailed: null, deepSearch: false, steward: null });
  vi.mocked(kb.fetchKbTree).mockImplementation(async (dir = "") =>
    dir === "wiki" ? wikiFiles.map((name) => entry(name, "file", "wiki")) : [entry("wiki", "dir"), entry("index.md", "file"), entry("practice.md", "file")]);
  vi.mocked(kb.fetchKbDoc).mockImplementation(async (path) => ({ path, text: `# ${path}\nbody`, hash: "h", exists: true }));
  vi.mocked(kb.fetchKbPages).mockImplementation(async () => pages);
  vi.mocked(kb.setKbPractice).mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = async () => { await act(async () => root.render(createElement(KbPage))); await settle(); };
const rowFor = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-kb-entry]")].find((node) => node.textContent === name);
const click = async (node: Element | undefined | null) => { await act(async () => { (node as HTMLElement).click(); }); await settle(); };
const choose = async (select: HTMLSelectElement, value: string) => {
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const picker = () => host.querySelector<HTMLSelectElement>("select[data-kb-practice]");

it("shows the page's practice status in a select, and changes it through setKbPractice", async () => {
  vi.mocked(kb.setKbPractice).mockResolvedValue({ path: "wiki/a.md", status: "tried" });
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  expect(picker()!.value).toBe("read");
  expect(picker()!.getAttribute("aria-label")).toBe("Practice");
  const before = vi.mocked(kb.fetchKbPages).mock.calls.length;
  await choose(picker()!, "tried");
  expect(kb.setKbPractice).toHaveBeenCalledTimes(1);
  expect(kb.setKbPractice).toHaveBeenCalledWith("wiki/a.md", "tried");
  expect(vi.mocked(kb.fetchKbPages).mock.calls.length).toBeGreaterThan(before);
});

it("says why a status was not saved and puts the select back", async () => {
  vi.mocked(kb.setKbPractice).mockRejectedValue(new Error("conflict"));
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  await choose(picker()!, "tried");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not save the practice status: conflict");
  expect(picker()!.value).toBe("read");
});

it("has no select on the index page or while a wiki page is being edited", async () => {
  await show();
  await click(rowFor("index.md"));
  expect(picker()).toBeNull();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  expect(picker()).not.toBeNull();
  await click(host.querySelector("[data-kb-edit]"));
  expect(picker()).toBeNull();
});

const FIVE: [string, KbPracticeStatus][] = [["u.md", "unread"], ["r.md", "read"], ["t.md", "tried"], ["a.md", "adopted"], ["d.md", "dropped"]];

it("removes the current page from practice results when an image replaces it", async () => {
  vi.mocked(kb.fetchKbTree).mockResolvedValueOnce([entry("wiki", "dir"), entry("x.png", "file")]);
  await show();
  const filter = host.querySelector<HTMLSelectElement>("select[data-kb-practice-filter]")!;
  await choose(filter, "read");
  await click(host.querySelector("[data-kb-practice-item]"));
  expect(host.querySelector('[data-kb-practice-item][aria-current="page"]')?.textContent).toBe("A");
  await choose(filter, "all");
  await click(rowFor("x.png"));
  await choose(filter, "read");
  expect(host.querySelector("[data-kb-practice-item]")?.textContent).toBe("A");
  expect(host.querySelector("nav [aria-current]")).toBeNull();
});

it("marks wiki pages in the tree by their status, and root files not at all", async () => {
  pages = FIVE.map(([name, status]) => page(`wiki/${name}`, name, status));
  wikiFiles = FIVE.map(([name]) => name);
  await show();
  await click(rowFor("wiki"));
  const mark = (name: string) => rowFor(name)!.querySelector<HTMLElement>("[data-kb-practice-mark]");
  expect(mark("u.md")?.getAttribute("data-kb-practice-mark")).toBe("unread");
  expect(mark("u.md")?.getAttribute("aria-label")).toBe("Unread");
  expect(mark("r.md")).toBeNull();
  expect(mark("t.md")?.getAttribute("data-kb-practice-mark")).toBe("tried");
  expect(mark("a.md")?.getAttribute("data-kb-practice-mark")).toBe("adopted");
  expect(mark("d.md")?.getAttribute("data-kb-practice-mark")).toBe("dropped");
  expect(rowFor("d.md")!.querySelector("span.truncate")?.className).toContain("text-ink-tertiary");
  expect(mark("index.md")).toBeNull();
  expect(mark("practice.md")).toBeNull();
});

it("filters the tree by status into a flat list that opens a page, and the tree comes back with All", async () => {
  pages = [page("wiki/b.md", "Beta", "unread"), page("wiki/a.md", "Alpha", "unread"), page("wiki/c.md", "Gamma", "tried"), { ...page("wiki/old.md", "Old", "unread"), props: { status: "superseded" } }];
  await show();
  const filter = () => host.querySelector<HTMLSelectElement>("select[data-kb-practice-filter]")!;
  const items = () => [...host.querySelectorAll("[data-kb-practice-item]")].map((node) => node.textContent);
  expect([...filter().options].find((option) => option.value === "unread")?.textContent).toBe("Unread (2)");
  await choose(filter(), "unread");
  expect(host.querySelectorAll("[data-kb-entry]")).toHaveLength(0);
  expect(items()).toEqual(["Alpha", "Beta"]);
  await click(host.querySelectorAll("[data-kb-practice-item]")[1]);
  expect(kb.fetchKbDoc).toHaveBeenCalledWith("wiki/b.md", true);
  expect(host.querySelector('[data-kb-practice-item][aria-current="page"]')?.textContent).toBe("Beta");
  await choose(filter(), "adopted");
  expect(host.querySelector("nav")?.textContent).toContain("No pages with this status");
  await choose(filter(), "all");
  expect(host.querySelectorAll("[data-kb-entry]").length).toBeGreaterThan(0);
  expect(items()).toEqual([]);
});
