// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { KbPage } from "@/lib/kb";
import { KbMarkdown } from "./KbMarkdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const onOpen = vi.fn();
const page = (path: string): KbPage => ({ path, title: path, props: {}, links: [], deadLinks: [], mtimeMs: 1 });

beforeEach(() => {
  onOpen.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

// The math plugin is a lazy import: wait until it has drawn rather than for a fixed number of ticks.
const settle = (math = false) => act(async () => { for (let i = 0; i < (math ? 100 : 5) && !host.querySelector(".katex"); i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); });
const show = async (text: string, extra: { path?: string; pages?: KbPage[]; anchor?: string } = {}) => {
  await act(async () => root.render(createElement(KbMarkdown, { path: "wiki/a.md", text, pages: [], onOpen, ...extra })));
  await settle(text.includes("$"));
};
const link = (label: string) => [...host.querySelectorAll("a")].find((node) => node.textContent === label)!;

it("keeps a clipped page's escaped brackets as text instead of math, as Obsidian does", async () => {
  await show("用途很多。\\[4\\] 见下图\n\n[![](../raw/assets/1.png)](https://en.wikipedia.org/wiki/File:A.jpg)\n\n说明 \\[5\\] 结束 $$x^2$$\n");
  await settle(true);
  expect(host.textContent).toContain("用途很多。[4] 见下图");
  expect(host.textContent).toContain("说明 [5] 结束");
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fassets%2F1.png");
  expect(host.querySelector(".katex-error")).toBeNull();
  expect(host.querySelectorAll(".katex").length).toBe(1);
});

it("shows the properties as a bar, the image from the server and a wiki link that opens the page", async () => {
  await show("---\ntitle: 露营清单\nplatform: xiaohongshu\n---\n![图](../raw/assets/1.png) 见 [[户外]]\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$x^2$$\n");
  expect(host.querySelector("[data-kb-props]")?.textContent).toContain("platform");
  expect(host.querySelector("[data-kb-props]")?.textContent).toContain("xiaohongshu");
  expect(host.textContent).not.toContain("---");
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fassets%2F1.png");
  expect(host.querySelector("table")).toBeTruthy();
  expect(host.querySelector(".katex")).toBeTruthy();
  act(() => link("户外").click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "page", path: "wiki/户外.md" });
});

it("finds a wiki link's page by its file name in any case, and scrolls to the heading the anchor names", async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  await show("## 装备\n\n去 [[Tent#小节]] 看\n\n## 小节\n内容\n", { pages: [page("wiki/tent.md")], anchor: "小节" });
  act(() => link("Tent#小节").click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "page", path: "wiki/tent.md", anchor: "小节" });
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll.mock.contexts[0]).toBe(host.querySelector('[data-kb-heading="小节"]'));
});

it("opens a PDF source at its page and keeps a web link and a bad link apart", async () => {
  await show("[第 3 页](../raw/r.pdf#page=3)\n\n[外链](https://x.com/a)\n\n[坏](javascript:alert(1))\n");
  act(() => link("第 3 页").click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "pdf", path: "raw/r.pdf", page: 3 });
  expect(link("外链").getAttribute("target")).toBe("_blank");
  expect(link("外链").getAttribute("rel")).toBe("noreferrer");
  expect(link("坏").hasAttribute("href")).toBe(false);
});
