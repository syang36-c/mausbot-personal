// @vitest-environment happy-dom
import { EditorView } from "codemirror";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale, t } from "@/lib/i18n";

const dispatch = vi.fn();
let kbPath: string | null = null;
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config: {}, kbPath, kbOpens: kbPath ? 1 : 0 }, dispatch }) };
});
vi.mock("@/lib/live-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-events")>()),
  listenLiveFrames: () => () => {},
}));

const { KbPage } = await import("./KbPage");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const entry = (name: string, kind: "dir" | "file") => ({ name, path: name, kind, size: 1, mtimeMs: 1 });
const ANSWER = "见 [1]\n\n[1]: raw/x.pdf#page=3";
let captures: unknown[];
let reviewItems: unknown[];
let requests: { url: string; init?: RequestInit }[];
let inboxAnswer: () => Response;
let steward: string | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  captures = [];
  reviewItems = [];
  requests = [];
  kbPath = null;
  steward = "steward-bot";
  inboxAnswer = () => reply({ capture: {} }, 202);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    requests.push({ url: input, init });
    const url = new URL(input, "http://x");
    if (url.pathname === "/api/kb/status") return reply({ ready: true, pushFailed: null, deepSearch: false, steward });
    if (url.pathname === "/api/kb/tree") return reply({ entries: [entry("wiki", "dir"), entry("index.md", "file")] });
    if (url.pathname === "/api/kb/doc") return reply({ path: url.searchParams.get("path"), text: "# 目录", hash: "h", exists: true });
    if (url.pathname === "/api/kb/pages") return reply({ pages: [] });
    if (url.pathname === "/api/kb/recent") return reply({ changes: [] });
    if (url.pathname === "/api/kb/captures") return reply({ captures });
    if (url.pathname === "/api/kb/inbox") return inboxAnswer();
    if (url.pathname === "/api/kb/assets") return reply({ path: "raw/assets/x.png" });
    if (url.pathname === "/api/kb/review") return reply({ items: reviewItems, paused: false, lastRun: null });
    if (url.pathname === "/api/kb/ask") return reply({ botId: "b", threadId: "t", since: 1 });
    if (url.pathname === "/api/threads/t/job") return reply({ state: "completed", version: "v" });
    if (url.pathname === "/api/threads/t/messages") return reply({ messages: [{ id: "a", role: "bot", kind: "text", text: ANSWER }] });
    return reply({}, 404);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setLocale("en");
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = async () => { await act(async () => root.render(createElement(KbPage))); await settle(); };
const click = async (node: Element | null | undefined) => { await act(async () => { (node as HTMLElement).click(); }); await settle(); };
const q = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const panelButton = (name: string) => q(`header button[data-kb-panel="${name}"]`);
const visible = (node: Element) => node.closest(".hidden") === null;
const side = (name: string) => q(`[data-kb-side="${name}"]`);
const tab = (name: string) => click(q(`[data-kb-tab="${name}"]`));

it("mirrors the return arrow and keeps the header actions at the inline end in RTL", async () => {
  host.dir = "rtl";
  await show();
  expect(q("header button svg").classList.contains("rtl:-scale-x-100")).toBe(true);
  expect(q("header h1").classList.contains("me-1")).toBe(true);
  expect(panelButton("ask").closest(".ms-auto")).toBe(q('header [role="group"]').nextElementSibling);
});

it("puts the two panel buttons in the header on every tab, and the search button on the tabs without a left column", async () => {
  reviewItems = [{ id: "1" }, { id: "2" }];
  await show();
  const views = q('header [role="group"]');
  expect([...views.querySelectorAll<HTMLElement>("[data-kb-tab]")].map((button) => button.dataset.kbTab)).toEqual(["doc", "table", "graph", "review"]);
  expect(t("kb.tab.doc")).toBe("Documents");
  expect(q('[data-kb-tab="doc"]').textContent).toBe(t("kb.tab.doc"));
  for (const name of ["doc", "table", "graph"]) {
    await tab(name);
    expect([...views.querySelectorAll<HTMLElement>('[aria-pressed="true"]')].map((button) => button.dataset.kbTab)).toEqual([name]);
    expect(panelButton("ingest")).toBeTruthy();
    expect(panelButton("ask")).toBeTruthy();
    expect(host.querySelector("header button[data-kb-search]") !== null).toBe(name !== "doc");
  }
  expect(q('[data-kb-tab="review"]').textContent).toBe("Review");
});

it("uses the visible Chinese ask label for speech input and keeps the full prompt in the tooltip and panel", async () => {
  setLocale("zh");
  await show();
  const ask = panelButton("ask");
  expect(ask.textContent).toBe("提问");
  expect(ask.getAttribute("aria-label")).toBe(ask.textContent);
  expect(ask.title).toBe("问知识库");
  await click(ask);
  expect(side("ask").querySelector("h2")?.textContent).toBe(ask.title);
  expect(q('[data-kb-tab="doc"]').textContent).toBe("文档");
});

it("gives the graph and table the full body and keeps the document and review insets", async () => {
  await show();
  for (const name of ["doc", "table", "graph", "review"]) {
    await tab(name);
    const full = name === "graph" || name === "table";
    const body = q("[data-kb-body]");
    expect(body.classList.contains("overflow-hidden")).toBe(full);
    expect(/\bp-\d/.test(body.className)).toBe(!full);
  }
});

it("shows one panel at a time, keeps what was typed, and closes on Escape with the focus back on its button", async () => {
  await show();
  await click(panelButton("ask"));
  expect(visible(side("ask"))).toBe(true);
  const box = () => side("ask").querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "问题");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(panelButton("ingest"));
  expect(visible(side("ingest"))).toBe(true);
  expect(visible(side("ask"))).toBe(false);
  expect(document.activeElement?.hasAttribute("data-kb-ingest-input")).toBe(true);
  await click(panelButton("ask"));
  expect(box().value).toBe("问题");
  expect(panelButton("ask").getAttribute("aria-pressed")).toBe("true");
  box().focus();
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(visible(side("ask"))).toBe(false);
  expect(document.activeElement).toBe(panelButton("ask"));
  await click(panelButton("ask"));
  await click(panelButton("ask"));
  expect(visible(side("ask"))).toBe(false);
  for (const field of host.querySelectorAll("textarea, [data-kb-ingest-input]")) expect(field.closest("[data-kb-side]")).not.toBeNull();
});

it("puts the cursor in the question box on opening, and closes on Escape pressed on the header button", async () => {
  await show();
  await click(panelButton("ask"));
  expect(document.activeElement).toBe(side("ask").querySelector("textarea"));
  panelButton("ask").focus();
  await act(async () => { panelButton("ask").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(visible(side("ask"))).toBe(false);
  expect(document.activeElement).toBe(panelButton("ask"));
});

it("says why nothing can be asked when no bot keeps the knowledge base", async () => {
  steward = null;
  await show();
  await click(panelButton("ask"));
  expect(side("ask").textContent).toContain("Set up a knowledge-base bot first");
  expect(side("ask").querySelector("[data-kb-ask]")!.hasAttribute("disabled")).toBe(true);
});

it("marks the ingest button while something is queued or running, and not for a failure", async () => {
  captures = [{ id: "1", title: "a", source: "page", state: "running", at: 1 }];
  await show();
  expect(panelButton("ingest").querySelector("[data-kb-busy]")).not.toBeNull();
  captures = [{ id: "1", title: "a", source: "page", state: "failed", error: "x", at: 1 }];
  act(() => root.unmount());
  root = createRoot(host);
  await show();
  expect(panelButton("ingest").querySelector("[data-kb-busy]")).toBeNull();
  expect(panelButton("ingest").querySelector(".text-danger")).toBeNull();
});

it("opens a PDF source from the answer on any tab, over the panel, and gives the panel back when closed", async () => {
  await show();
  await tab("table");
  await click(panelButton("ask"));
  await act(async () => {
    const box = side("ask").querySelector<HTMLTextAreaElement>("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "问");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(q("[data-kb-ask]"));
  await settle();
  await click([...side("ask").querySelectorAll("a")].find((node) => node.textContent === "1"));
  expect(q("iframe").getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fx.pdf#page=3");
  expect(visible(side("ask"))).toBe(false);
  await click(q("[data-kb-preview-close]"));
  expect(host.querySelector("iframe")).toBeNull();
  expect(visible(side("ask"))).toBe(true);
  expect(side("ask").textContent).toContain("见");
  await click(q("[data-kb-search]"));
  expect(q('[data-kb-tab="doc"]').getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(q("nav input[type=search]"));
  expect(visible(q("nav"))).toBe(true);
});

// The page measures itself to know when its drawer and slot cover the body.
const atWidth = (width: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width, height: 600, top: 0, left: 0, right: width, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
const ask = async (answer: string) => {
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (new URL(input, "http://x").pathname === "/api/threads/t/messages" ? reply({ messages: [{ id: "a", role: "bot", kind: "text", text: answer }] }) : base(input, init))));
  await click(panelButton("ask"));
  await act(async () => {
    const box = side("ask").querySelector<HTMLTextAreaElement>("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "问");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(q("[data-kb-ask]"));
  await settle();
};

it("in a narrow window, a page opened from the answer comes out from under the panel, which keeps its answer", async () => {
  const measured = atWidth(560);
  await show();
  await ask("见 [1]\n\n[1]: wiki/a.md#方法");
  await click([...side("ask").querySelectorAll("a")].find((node) => node.textContent === "1"));
  expect(visible(side("ask"))).toBe(false);
  expect(q("[data-kb-body]").hasAttribute("inert")).toBe(false);
  await click(panelButton("ask"));
  expect(side("ask").textContent).toContain("见");
  measured.mockRestore();
});

it("in a narrow window, shows one cover at a time and Escape closes the one shown", async () => {
  const measured = atWidth(560);
  await show();
  await click(q("[data-kb-nav-toggle]"));
  await click(panelButton("ask"));
  expect(q("nav").className).toContain("hidden");
  expect(visible(side("ask"))).toBe(true);
  await click(q("[data-kb-nav-toggle]"));
  expect(visible(side("ask"))).toBe(false);
  q("[data-kb-nav-toggle]").focus();
  await act(async () => { q("[data-kb-nav-toggle]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(q("nav").className).toContain("hidden");
  measured.mockRestore();
});

it("in a middle window with no panel, the header search keeps the list in its column instead of a drawer over the page", async () => {
  const measured = atWidth(900);
  await show();
  await tab("table");
  await click(q("[data-kb-search]"));
  expect(q("nav").className).not.toContain("absolute");
  expect(document.activeElement).toBe(q("nav input[type=search]"));
  measured.mockRestore();
});

it("moves the focus into a PDF opened with no panel open, where Escape closes it", async () => {
  kbPath = "raw/x.pdf";
  await show();
  expect(host.querySelector("iframe")).not.toBeNull();
  expect(q("[data-kb-slot]").contains(document.activeElement)).toBe(true);
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(host.querySelector("iframe")).toBeNull();
});

const dropOn = async (target: Element, file: File) => {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files: [file], types: ["Files"] } });
  await act(async () => { target.dispatchEvent(event); });
  await settle();
};
const pdf = () => new File([new Uint8Array([1, 2, 3])], "报告.pdf");
const inboxPosts = () => requests.filter((r) => r.url.startsWith("/api/kb/inbox"));

it("keeps an image dropped into the editor in the page, and hands any other file to the ingest panel", async () => {
  kbPath = "wiki/a.md";
  await show();
  await click(q("[data-kb-edit]"));
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  await dropOn(view.contentDOM, new File([new Uint8Array([1])], "x.png", { type: "image/png" }));
  expect(requests.filter((r) => r.url.startsWith("/api/kb/assets"))).toHaveLength(1);
  expect(inboxPosts()).toHaveLength(0);
  expect(view.state.doc.toString()).toContain("![](../raw/assets/x.png)");
  const before = view.state.doc.toString();
  expect(visible(side("ingest"))).toBe(false);
  await dropOn(view.contentDOM, pdf());
  expect(inboxPosts().map((r) => r.url)).toEqual(["/api/kb/inbox?name=%E6%8A%A5%E5%91%8A.pdf"]);
  expect(view.state.doc.toString()).toBe(before);
  expect(visible(side("ingest"))).toBe(true);
});

it("takes a file dropped on the reading area into the ingest panel, and shows there why one was refused", async () => {
  kbPath = "wiki/a.md";
  await show();
  // The server lists the dropped file as under way once it is queued.
  captures = [{ id: "1", title: "报告.pdf", source: "page", state: "running", at: 1 }];
  await dropOn(q("[data-kb-doc]"), pdf());
  expect(inboxPosts()).toHaveLength(1);
  expect(new Uint8Array(await (inboxPosts()[0]!.init!.body as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  expect(visible(side("ingest"))).toBe(true);
  expect(side("ingest").textContent).toContain("Queued");
  inboxAnswer = () => reply({ error: "The file is larger than 30 MiB" }, 413);
  await dropOn(q("[data-kb-doc]"), pdf());
  expect(side("ingest").textContent).toContain("The file is larger than 30 MiB");
});
