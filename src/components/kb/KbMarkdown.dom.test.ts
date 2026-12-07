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
const page = (path: string, title = path): KbPage => ({ path, title, props: {}, links: [], deadLinks: [], mtimeMs: 1 });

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
const show = async (text: string, extra: { path?: string; pages?: KbPage[]; anchor?: string; preview?: boolean } = {}) => {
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

it("shows a remote image without sending the page as referrer and keeps a bad image as its alt text", async () => {
  await show("![图二](https://pic.example.com/b.png)\n");
  const img = host.querySelector("img");
  expect(img?.getAttribute("src")).toBe("https://pic.example.com/b.png");
  expect(img?.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(img?.getAttribute("alt")).toBe("图二");
  await show("![坏](javascript:alert(1))\n");
  expect(host.querySelector("img")).toBeNull();
  expect(host.textContent).toContain("坏");
});

it("finds a wiki link's page by its file name in any case, and scrolls to the heading the anchor names", async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  await show("## 装备\n\n去 [[Tent#小节]] 看\n\n## 小节\n内容\n", { pages: [page("wiki/tent.md", "帐篷")], anchor: "小节" });
  act(() => link("帐篷 › 小节").click());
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

it("opens an original in the app, where the desktop is signed in, not in an outside browser", async () => {
  await show("[原图](../raw/assets/1.png)\n");
  expect(link("原图").hasAttribute("target")).toBe(false);
  act(() => link("原图").click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "raw", path: "raw/assets/1.png" });
});

it("shows a clickable notice over the properties of a superseded page", async () => {
  const newer: KbPage = { ...page("wiki/新.md"), title: "新做法" };
  await show("---\nstatus: superseded\nsuperseded_by: wiki/新.md\n---\n旧结论\n", { pages: [newer] });
  const notice = host.querySelector<HTMLElement>("[data-kb-superseded]")!;
  expect(notice.textContent).toBe("Replaced by 新做法");
  act(() => notice.click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "page", path: "wiki/新.md" });
  await show("---\nstatus: current\n---\n新\n");
  expect(host.querySelector("[data-kb-superseded]")).toBeNull();
});

it("confirms that a page is still valid from its property bar", async () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  await show("---\ntitle: 甲\n---\n正文\n");
  const button = host.querySelector<HTMLElement>("[data-kb-confirm]")!;
  expect(button.textContent).toBe("Confirm still valid");
  await act(async () => button.click());
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/kb/confirm");
  expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ path: "wiki/a.md" }) });
  expect(host.querySelector('[data-kb-confirmed][role="status"]')?.textContent).toBe("Confirmed");
  vi.unstubAllGlobals();
});

it("says why a confirmation did not go through", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "No such page" }), { status: 404, headers: { "content-type": "application/json" } })));
  await show("---\ntitle: 甲\n---\n正文\n");
  await act(async () => host.querySelector<HTMLElement>("[data-kb-confirm]")!.click());
  expect(host.querySelector('[data-kb-confirmed][role="status"]')?.textContent).toBe("No such page");
  vi.unstubAllGlobals();
});

it("sums the properties up in a line and a source link, keeps the rest behind a toggle, and confirms from the summary", async () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  await show("---\ntitle: 甲\ntype: 百科摘要\nplatform: 英文维基百科\nupdated: 2026-12-03\nsource: https://en.wikipedia.org/wiki/Tarpaulin\ntags: [a]\n---\n正文");
  expect(host.textContent).toContain("百科摘要 · 英文维基百科 · 2026-12-03");
  expect(link("https://en.wikipedia.org/wiki/Tarpaulin").getAttribute("href")).toBe("https://en.wikipedia.org/wiki/Tarpaulin");
  const toggle = host.querySelector<HTMLElement>("[data-kb-props-toggle]")!;
  const props = host.querySelector<HTMLElement>("[data-kb-props]")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(props.closest(".hidden")).not.toBeNull();
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(props.closest(".hidden")).toBeNull();
  const keys = [...props.querySelectorAll("dt")].map((node) => node.textContent);
  expect(keys).toContain("tags");
  expect(keys).not.toContain("title");
  await act(async () => toggle.click());
  await act(async () => host.querySelector<HTMLElement>("[data-kb-confirm]")!.click());
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/kb/confirm");
  expect(init.body).toBe(JSON.stringify({ path: "wiki/a.md" }));
  vi.unstubAllGlobals();
});

it("leaves out a first heading that is the title the page already shows", async () => {
  await act(async () => root.render(createElement(KbMarkdown, { path: "wiki/a.md", text: "# 篷布\n正文\n\n## 小节", pages: [], onOpen, title: "篷布" })));
  expect([...host.querySelectorAll("h1")]).toHaveLength(0);
  expect(host.querySelector("h2")?.textContent).toBe("小节");
});

it("shows a wiki link as its page's title unless it has an alias or the page is unknown", async () => {
  await show("[[grinder-choice]] [[Grinder-Choice|看这里]] [[grinder-choice#刻度]] [[无此页]] [说明](grinder-choice.md)", { pages: [page("wiki/grinder-choice.md", "磨豆机选择")] });
  expect([...host.querySelectorAll("a")].map((node) => node.textContent)).toEqual(["磨豆机选择", "看这里", "磨豆机选择 › 刻度", "无此页", "说明"]);
  act(() => host.querySelector("a")!.click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "page", path: "wiki/grinder-choice.md" });
});

it("leaves out the confirm button in a preview and keeps the properties toggle", async () => {
  await show("---\ntype: 笔记\n---\n正文", { preview: true });
  expect(host.querySelector("[data-kb-confirm]")).toBeNull();
  expect(host.querySelector("[data-kb-props-toggle]")).not.toBeNull();
  await show("---\ntype: 笔记\n---\n正文");
  expect(host.querySelector("[data-kb-confirm]")).not.toBeNull();
});

it("opens a superseded page in a subfolder from its wiki link", async () => {
  const old = { ...page("wiki/历史/guide.md", "旧指南"), props: { status: "superseded" } };
  await show("见 [[guide]]", { pages: [old] });
  await act(async () => { host.querySelector<HTMLAnchorElement>("a")!.click(); });
  expect(onOpen).toHaveBeenCalledWith({ kind: "page", path: "wiki/历史/guide.md" });
});
