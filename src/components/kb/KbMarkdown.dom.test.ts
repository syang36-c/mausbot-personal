// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadLocale, setLocale, t } from "@/lib/i18n";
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

it("keeps chat typography and rich blocks while spacing sections and nested lists", async () => {
  await show("正文\n\n## عنوان القسم\n\n3. 第三项\n   - 子项\n\n> 摘录\n\n---\n\n`代码`\n\n```txt\nabc\n```\n\n|甲|乙|\n|---|---|\n|1|`path/to/project-name`|");
  const prose = host.querySelector(".chat-md")!;
  expect(prose.className).not.toContain("max-w-");
  expect(prose.classList.contains("[&_.chat-table>*]:w-full")).toBe(true);
  expect(prose.querySelector("h2.md-heading")?.getAttribute("dir")).toBe("rtl");
  expect(prose.querySelector("ol[start='3'] li ul li")?.textContent).toBe("子项");
  expect(prose.querySelector("blockquote")?.classList.contains("text-ink-secondary")).toBe(true);
  expect(prose.querySelector("hr")).not.toBeNull();
  expect(prose.querySelector("code.ui-code-chip")?.textContent).toBe("代码");
  expect(prose.querySelector(".chat-code-block")?.textContent).toContain("abc");
  expect(prose.querySelector(".chat-table table")).not.toBeNull();
  expect(prose.querySelector(".chat-table td .ui-code-chip")?.textContent).toBe("path/to/project-name");
  expect([...prose.classList]).toEqual(expect.arrayContaining(["[&_.chat-table>*]:bg-app", "[&_.chat-table>*]:rounded-lg", "[&_.chat-table_td]:border-hairline/40", "[&_.chat-table_.ui-code-chip]:wrap-break-word"]));
});

it("distinguishes numbered references from numeric link labels, wiki links and linked pictures", async () => {
  await show("见 [1] 及 [2](https://example.com) 和 [[3]]\n\n[![图](../raw/a.png)](https://example.com/a)\n\n[1]: ../raw/book.pdf#page=5");
  expect(link("1").classList.contains("tabular-nums")).toBe(true);
  expect(link("2").classList.contains("tabular-nums")).toBe(false);
  expect(link("2").querySelector("svg")).not.toBeNull();
  expect(link("3").querySelector("svg")).toBeNull();
  for (const anchor of [link("2"), link("3")]) {
    expect([...anchor.classList]).toEqual(expect.arrayContaining(["decoration-1", "decoration-hairline/70", "underline-offset-[3px]", "hover:decoration-ink", "focus-visible:decoration-ink"]));
  }
  expect(host.querySelector("a img")?.parentElement?.querySelector("svg")).toBeNull();
  act(() => link("1").click());
  expect(onOpen).toHaveBeenCalledWith({ kind: "pdf", path: "raw/book.pdf", page: 5 });
});

it("moves focus to a local footnote and back to the chosen reference without opening another page", async () => {
  const text = "首次[^来源]，再次[^来源]。\n\n[^来源]: 见原文";
  await act(async () => root.render(["a", "b"].map((key) => createElement(KbMarkdown, { key, path: key + ".md", text, pages: [], onOpen }))));
  const second = host.querySelectorAll(".chat-md")[1]!;
  const refs = second.querySelectorAll<HTMLAnchorElement>("[data-footnote-ref]");
  const back = second.querySelectorAll<HTMLAnchorElement>("[data-footnote-backref]");
  const note = second.querySelector("section.footnotes li")!;
  expect(refs).toHaveLength(2);
  expect(back).toHaveLength(2);
  expect(back[1]!.textContent).toBe("2");
  expect(back[1]!.getAttribute("aria-label")).toBe("Back to reference 1-2");
  expect(document.getElementById(refs[1]!.getAttribute("aria-describedby")!)).toBe(second.querySelector("section h2"));
  expect(note.id).toBe(refs[1]!.getAttribute("href")!.slice(1));
  act(() => refs[1]!.click());
  expect(document.activeElement).toBe(note);
  act(() => back[1]!.click());
  expect(document.activeElement).toBe(refs[1]);
  expect(onOpen).not.toHaveBeenCalled();
});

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
  expect(host.querySelector("[data-kb-props] dt")?.textContent).toBe(t("kb.prop.platform"));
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

it("keeps a pending confirmation from being sent twice and allows retry after failure", async () => {
  const request = Promise.withResolvers<Response>();
  const fetchMock = vi.fn(() => request.promise);
  vi.stubGlobal("fetch", fetchMock);
  try {
    await show("---\ntitle: 甲\n---\n正文");
    const button = host.querySelector<HTMLButtonElement>("[data-kb-confirm]")!;
    act(() => button.click());
    expect(button.disabled).toBe(true);
    act(() => button.click());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => request.resolve(new Response("{}", { status: 503 })));
    expect(button.disabled).toBe(false);
    expect(host.querySelector("[data-kb-confirmed]")?.classList.contains("text-danger")).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says why a confirmation did not go through", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "No such page" }), { status: 404, headers: { "content-type": "application/json" } })));
  await show("---\ntitle: 甲\n---\n正文\n");
  await act(async () => host.querySelector<HTMLElement>("[data-kb-confirm]")!.click());
  expect(host.querySelector('[data-kb-confirmed][role="status"]')?.textContent).toBe("No such page");
  vi.unstubAllGlobals();
});

it("links each web source separately and keeps the descriptions and punctuation as text", async () => {
  const first = "https://github.com/yihui-dev/awesome-opus5-5-videos";
  const second = "https://github.com/yihui-dev/skillry-skills?tab=readme#intro";
  const source = `${first}（提示词合集）；${second} （技能库）`;
  await show(`---\nsource: ${source}\n---\n正文`);
  const links = [...host.querySelectorAll("a")];
  expect(links.map((a) => a.getAttribute("href"))).toEqual([first, second]);
  expect(links.map((a) => a.textContent)).toEqual([first, second]);
  expect(links[0]!.closest("p")?.textContent).toBe(t("kb.doc.source") + source);
  for (const a of links) {
    expect(a.title).toBe(a.textContent);
    expect(a.target).toBe("_blank");
    expect(a.rel).toBe("noreferrer");
    expect(a.querySelector("svg")).not.toBeNull();
  }
});

it("keeps plain sources inert and links only valid web addresses after a label", async () => {
  await show("---\nsource: 资料汇编 javascript:alert(1) https://\n---\n正文");
  expect(host.querySelector("a")).toBeNull();
  expect(host.querySelector("p")?.textContent).toContain("资料汇编 javascript:alert(1) https://");
  await show("---\nsource: 原文：http://example.com/wiki/Note_(book), 译文见附录\n---\n正文");
  expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["http://example.com/wiki/Note_(book)"]);
});

it("translates built-in property names in Chinese and keeps custom keys as written", async () => {
  await loadLocale("zh");
  try {
    await show("---\nplatform: web\nsuperseded_by: wiki/b.md\ntrip_date: Sunday\n---\n正文");
    await act(async () => host.querySelector<HTMLElement>("[data-kb-props-toggle]")!.click());
    expect([...host.querySelectorAll("[data-kb-props] dt")].map((node) => node.textContent)).toEqual(["平台", "已被替代为", "trip_date"]);
  } finally {
    setLocale("en");
  }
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
  expect(toggle.getAttribute("aria-controls")).toBe(props.id);
  expect(props.hidden).toBe(true);
  expect(props.closest(".hidden")).not.toBeNull();
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(props.hidden).toBe(false);
  expect(props.closest(".hidden")).toBeNull();
  const keys = [...props.querySelectorAll("dt")].map((node) => node.textContent);
  expect(keys).toContain(t("kb.prop.tags"));
  expect(keys).not.toContain("title");
  expect(keys).not.toContain(t("kb.table.title"));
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
