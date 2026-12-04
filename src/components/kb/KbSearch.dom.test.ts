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

const show = async (deepSearch: boolean) => { await act(async () => root.render(createElement(KbSearch, { pages, deepSearch, onOpen }))); };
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

it("adds the chosen property filter to the request", async () => {
  await show(false);
  await type("露营");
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
