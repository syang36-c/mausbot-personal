// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { KbPage } from "@/lib/kb";
import { KbSearch } from "./KbSearch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const pages: KbPage[] = [{ path: "wiki/a.md", title: "露营清单", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
const onOpen = vi.fn();
let requested: string[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  requested = [];
  onOpen.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    requested.push(input);
    return reply({ hits: [{ path: "wiki/a.md", title: "露营清单", snippets: [{ text: "周末去露营吧", start: 3, end: 5 }], score: 11 }] });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = async (deepSearch: boolean) => { await act(async () => root.render(createElement(KbSearch, { pages, deepSearch, onOpen }, createElement("p", { "data-tree": true }, "tree")))); };
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const input = () => host.querySelector<HTMLInputElement>("input[type=search]")!;
const type = async (value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
};

it("asks once after 150 ms of quiet, marks the match and opens the page of a row", async () => {
  await show(true);
  await type("露");
  await advance(100);
  await type("露营");
  await advance(149);
  expect(requested).toEqual([]);
  await advance(1);
  expect(requested).toEqual(["/api/kb/search?q=%E9%9C%B2%E8%90%A5"]);
  expect(host.textContent).toContain("露营清单");
  expect(host.querySelector("mark")?.textContent).toBe("露营");
  await act(async () => host.querySelector<HTMLElement>("[data-kb-hit]")!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/a.md");
});

it("adds the chosen property filter to the request, from a toggle that shows when it is on", async () => {
  await show(false);
  await type("露营");
  const toggle = host.querySelector<HTMLElement>("[data-kb-filter-toggle]")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector("select")).toBeNull();
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(async () => {
    const select = host.querySelector<HTMLSelectElement>("select")!;
    select.value = "platform";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(host.querySelector("input[data-kb-filter-value]"), "web");
    host.querySelector("input[data-kb-filter-value]")!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await advance(150);
  expect(requested.at(-1)).toBe("/api/kb/search?q=%E9%9C%B2%E8%90%A5&platform=web");
  expect(toggle.className).toContain("text-accent");
});

it("puts the results in place of its children, brings them back when emptied, and says when nothing matched", async () => {
  await show(true);
  expect(host.querySelector("[data-tree]")).toBeTruthy();
  await type("露营");
  await advance(150);
  expect(host.querySelector("[data-tree]")).toBeNull();
  expect(host.querySelector("ul li:first-child [data-kb-deep]")?.textContent).toBe("Search by meaning for “露营”");
  await type("");
  expect(host.querySelector("[data-tree]")).toBeTruthy();
  expect(host.querySelector("[data-kb-hit]")).toBeNull();
  vi.mocked(fetch).mockImplementationOnce(async () => reply({ hits: [] }));
  await type("没有");
  await advance(150);
  expect(host.textContent).toContain("Nothing found");
});

it("empties the box on Escape and shows the children again", async () => {
  await show(false);
  await type("露营");
  await advance(150);
  expect(host.querySelector("[data-kb-hit]")).toBeTruthy();
  await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(input().value).toBe("");
  expect(host.querySelector("[data-kb-hit]")).toBeNull();
  expect(host.querySelector("[data-tree]")).toBeTruthy();
});

it("offers no deep search when it is off, and Enter does not ask for one", async () => {
  await show(false);
  await type("露营");
  await advance(150);
  expect(host.querySelector("[data-kb-deep]")).toBeNull();
  await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await advance(150);
  expect(requested.some((url) => url.includes("mode=deep"))).toBe(false);
  expect(host.querySelector("[data-kb-hit]")).toBeTruthy();
});

it("asks for a deep search by the button or Enter and says it is waiting", async () => {
  await show(true);
  await type("露营");
  await advance(150);
  let release!: () => void;
  vi.mocked(fetch).mockImplementationOnce((input) => { requested.push(String(input)); return new Promise<Response>((resolve) => { release = () => resolve(reply({ hits: [] })); }); });
  await act(async () => host.querySelector<HTMLElement>("[data-kb-deep]")!.click());
  expect(requested.at(-1)).toBe("/api/kb/search?q=%E9%9C%B2%E8%90%A5&mode=deep");
  expect(host.textContent).toContain("Searching by meaning…");
  await act(async () => release());
  expect(host.textContent).not.toContain("Searching by meaning…");
  vi.mocked(fetch).mockImplementationOnce((input) => { requested.push(String(input)); return new Promise<Response>(() => {}); });
  await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(requested.at(-1)).toBe("/api/kb/search?q=%E9%9C%B2%E8%90%A5&mode=deep");
  expect(host.textContent).toContain("Searching by meaning…");
});

it("lets Enter pre-empt the pending instant search, and says so when the deep search fails", async () => {
  await show(true);
  vi.mocked(fetch).mockImplementationOnce(async (input) => { requested.push(String(input)); return new Response(JSON.stringify({ error: "x", code: "deep-failed" }), { status: 502, headers: { "content-type": "application/json" } }); });
  await type("露营");
  await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await advance(150);
  expect(requested).toEqual(["/api/kb/search?q=%E9%9C%B2%E8%90%A5&mode=deep"]);
  expect(host.textContent).toContain("Search by meaning failed");
  expect(host.querySelector("[data-kb-hit]")).toBeNull();
});

it("clears the deep-search failure when the box is emptied", async () => {
  await show(true);
  vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({ error: "x", code: "deep-failed" }), { status: 502, headers: { "content-type": "application/json" } }));
  await type("露营");
  await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await advance(150);
  expect(host.textContent).toContain("Search by meaning failed");
  await type("");
  expect(host.textContent).not.toContain("Search by meaning failed");
});

it("shows one snippet per result, with a styled mark", async () => {
  vi.mocked(fetch).mockImplementation(async () => reply({ hits: [{ path: "wiki/a.md", title: "露营清单", snippets: [{ text: "周末去露营吧", start: 3, end: 5 }, { text: "露营灯", start: 0, end: 2 }], score: 11 }] }));
  await show(false);
  await type("露营");
  await advance(150);
  const hit = host.querySelector("[data-kb-hit]")!;
  expect(hit.querySelectorAll("p")).toHaveLength(1);
  expect(hit.querySelector("p")!.textContent).toBe("周末去露营吧");
  expect(hit.querySelector("mark")!.textContent).toBe("露营");
  expect(hit.querySelector("mark")!.className).toBe("rounded-sm bg-accent/25 px-0.5 text-ink");
});

it("clears the box with its own button and keeps the focus in the box", async () => {
  await show(false);
  expect(host.querySelector('button[aria-label="Clear search"]')).toBeNull();
  expect(input().className).toContain("[&::-webkit-search-cancel-button]:hidden");
  await type("露营");
  await advance(150);
  const clear = host.querySelector<HTMLElement>('button[aria-label="Clear search"]')!;
  expect(clear).toBeTruthy();
  await act(async () => clear.click());
  expect(input().value).toBe("");
  expect(host.querySelector("[data-kb-hit]")).toBeNull();
  expect(document.activeElement).toBe(input());
});

it("searches for the words without the spaces around them", async () => {
  await show(false);
  await type(" 露营 ");
  await advance(150);
  expect(requested).toEqual(["/api/kb/search?q=%E9%9C%B2%E8%90%A5"]);
});

it("says the search failed instead of that nothing matched", async () => {
  vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({ error: "x" }), { status: 500, headers: { "content-type": "application/json" } }));
  await show(false);
  await type("露营");
  await advance(150);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Search failed");
  expect(host.textContent).not.toContain("Nothing found");
});

it("drops an answer for the words before, and searches again when the pages change", async () => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  await show(false);
  await type("露");
  await advance(150);
  await type("露营");
  await act(async () => release(reply({ hits: [{ path: "wiki/old.md", title: "旧词的结果", snippets: [], score: 1 }] })));
  expect(host.textContent).not.toContain("旧词的结果");
  await advance(150);
  expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
  await act(async () => root.render(createElement(KbSearch, { pages: [...pages], deepSearch: false, onOpen }, createElement("p", { "data-tree": true }, "tree"))));
  await advance(150);
  expect(vi.mocked(fetch).mock.calls).toHaveLength(3);
});

it("marks nothing in a snippet that has no matched words", async () => {
  vi.mocked(fetch).mockImplementation(async () => reply({ hits: [{ path: "wiki/a.md", title: "露营清单", snippets: [{ text: "按意思找到的片段", start: 0, end: 0 }], score: 1 }] }));
  await show(false);
  await type("露营");
  await advance(150);
  expect(host.querySelector("[data-kb-hit] p")!.textContent).toBe("按意思找到的片段");
  expect(host.querySelector("[data-kb-hit] mark")).toBeNull();
});
