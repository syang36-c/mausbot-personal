// @vitest-environment happy-dom
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EditorView } from "codemirror";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { json, readBody } from "../../../server/harness/http.ts";
import { createKbRoutes } from "../../../server/routes/kb.ts";
import { openKb } from "../../../server/kb-open.ts";
import { dispatchRoutes } from "../../../server/routes/table.ts";

const dispatch = vi.fn();
let storeKb: { kbPath: string | null; kbOpens: number; notice?: { kind: "note"; botName: null; text: string } } = { kbPath: null, kbOpens: 0 };
// Several components listen; each frame goes to every one that is mounted.
const frameListeners = new Set<{ onFrame: (frame: { kind: string }) => void }>();
const emitFrame = (frame: { kind: string }) => frameListeners.forEach((listener) => listener.onFrame(frame));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config: {}, ...storeKb }, dispatch }) };
});
vi.mock("@/lib/live-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-events")>()),
  listenLiveFrames: (listener: { onFrame: (frame: { kind: string }) => void }) => { frameListeners.add(listener); return () => { frameListeners.delete(listener); }; },
}));

// The answer's sources are KbAsk's; here it only hands the page the targets it would.
vi.mock("./KbAsk", async () => {
  const { createElement: h } = await import("react");
  return {
    KbAsk: ({ onOpen }: { onOpen: (target: unknown) => void }) => h("button", { type: "button", "data-kb-source": true, onClick: () => onOpen({ kind: "page", path: "wiki/a.md", anchor: "小节" }) }, "source"),
  };
});

const { KbPage } = await import("./KbPage");
const { fetchKbDoc, fetchKbPages, fetchKbRecent, fetchKbStatus, fetchKbTree, searchKb } = await import("@/lib/kb");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const entry = (name: string, kind: "dir" | "file", dir = "") => ({ name, path: dir ? `${dir}/${name}` : name, kind, size: 1, mtimeMs: 1 });
let ready = true;
let docText = "# 周末\n露营清单";
let requested: string[] = [];
let pushFailed: string | null = null;
let statusFailures = 0;
let docs: Record<string, string> = {};
let docFails = false;
let recent: unknown[] = [];
let indexPages: unknown[] = [];
let deepSearch = false;
let searchHits: unknown[] = [];
let missing: string[] = [];
let root_ = "/home/u/kb";
let initReply: { status: number; body: unknown } | null = null;
let initCalls = 0;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  ready = true;
  docText = "# 周末\n露营清单";
  requested = [];
  pushFailed = null;
  statusFailures = 0;
  docs = {};
  docFails = false;
  recent = [];
  indexPages = [];
  deepSearch = false;
  searchHits = [];
  missing = [];
  initReply = null;
  initCalls = 0;
  storeKb = { kbPath: null, kbOpens: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    requested.push(input);
    const url = new URL(input, "http://x");
    if (url.pathname === "/api/kb/init" && init?.method === "POST") {
      initCalls += 1;
      if (initReply?.status === 200) ready = true;
      return initReply ? reply(initReply.body, initReply.status) : reply({}, 404);
    }
    if (url.pathname === "/api/kb/status") return statusFailures-- > 0 ? reply({ error: "boom" }, 500) : reply({ ready, root: root_, pushFailed, deepSearch, steward: "steward-bot" });
    if (url.pathname === "/api/kb/tree") {
      const dir = url.searchParams.get("dir");
      return reply({ entries: dir === "wiki" ? [entry("a.md", "file", "wiki")] : dir === "raw" ? [entry("data.xlsx", "file", "raw"), entry("r.pdf", "file", "raw"), entry("assets", "dir", "raw")] : dir === "raw/assets" ? [entry("x.png", "file", "raw/assets")] : [entry("wiki", "dir"), entry("raw", "dir"), entry("index.md", "file")] });
    }
    if (url.pathname === "/api/kb/recent") return reply({ changes: recent });
    if (url.pathname === "/api/kb/doc" && docFails) return reply({ error: "boom" }, 500);
    if (url.pathname === "/api/kb/doc") return reply({ path: url.searchParams.get("path"), text: docs[url.searchParams.get("path")!] ?? docText, hash: "h", exists: !missing.includes(url.searchParams.get("path")!) });
    if (url.pathname === "/api/kb/search") return reply({ hits: searchHits });
    if (url.pathname === "/api/kb/pages") return reply({ pages: url.searchParams.get("all") === "1" ? indexPages : indexPages.filter((page) => (page as { props: Record<string, unknown> }).props.status !== "superseded") });
    return reply({}, 404);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const atWidth = (width: number) => vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width, height: 600, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 600, toJSON: () => ({}) });
const body = () => host.querySelector("[data-kb-body]")!;
const pressEscape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); };

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = async () => { await act(async () => root.render(createElement(KbPage))); await settle(); };
const rowFor = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-kb-entry]")].find((node) => node.textContent === name);
const click = async (node: HTMLElement | undefined) => { await act(async () => { node!.click(); }); await settle(); };

it("lists the folder, opens a folder and a file with view=1", async () => {
  await show();
  expect(rowFor("wiki")).toBeTruthy();
  expect(rowFor("index.md")).toBeTruthy();
  expect(rowFor("wiki")!.getAttribute("aria-expanded")).toBe("false");
  expect(rowFor("index.md")!.getAttribute("aria-current")).toBe("page");
  await click(rowFor("wiki"));
  expect(requested).toContain("/api/kb/tree?dir=wiki");
  expect(rowFor("a.md")).toBeTruthy();
  expect(rowFor("wiki")!.getAttribute("aria-expanded")).toBe("true");
  const childrenId = rowFor("wiki")!.getAttribute("aria-controls")!;
  expect(document.getElementById(childrenId)?.contains(rowFor("a.md")!)).toBe(true);
  await click(rowFor("a.md"));
  expect(requested).toContain("/api/kb/doc?path=wiki%2Fa.md&view=1");
  expect(rowFor("a.md")!.getAttribute("aria-current")).toBe("page");
  expect(rowFor("index.md")!.hasAttribute("aria-current")).toBe(false);
  expect(host.textContent).toContain("露营清单");
});

it("opens a PDF source beside the page at the page the link names", async () => {
  docText = "[第 3 页](../raw/r.pdf#page=3)";
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  await click([...host.querySelectorAll("a")].find((node) => node.textContent === "第 3 页"));
  expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fr.pdf#page=3");
});

it("says the folder is not set up and asks for no tree", async () => {
  ready = false;
  await show();
  expect(host.textContent).toContain("The knowledge base folder isn't set up yet");
  expect(requested.some((url) => url.startsWith("/api/kb/tree"))).toBe(false);
});

it("fetches the folder, the backup state and the open page again on kb.changed, without view=1, and counts one opening", async () => {
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  requested = [];
  for (let i = 0; i < 2; i += 1) { await act(async () => emitFrame({ kind: "kb.changed" })); await settle(); }
  expect(requested.filter((url) => url === "/api/kb/status")).toHaveLength(2);
  expect(requested.filter((url) => url === "/api/kb/tree" || url === "/api/kb/tree?dir=wiki")).toHaveLength(4);
  expect(requested.filter((url) => url === "/api/kb/doc?path=wiki%2Fa.md")).toHaveLength(2);
  expect(requested.some((url) => url.includes("view=1"))).toBe(false);
});

it("downloads Office originals without fetching them as text", async () => {
  await show();
  await click(rowFor("raw"));
  const clickLink = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await click(rowFor("data.xlsx"));
    expect(clickLink.mock.instances[0]).toMatchObject({ download: "data.xlsx" });
    expect(clickLink.mock.instances[0]).toMatchObject({ href: expect.stringContaining("/api/kb/raw?path=raw%2Fdata.xlsx") });
    expect(requested.some((url) => url.includes("data.xlsx"))).toBe(false);
  } finally { clickLink.mockRestore(); }
});

it("opens a PDF or an image original without reading its text, and closes the PDF again", async () => {
  await show();
  requested = [];
  await click(rowFor("raw"));
  await click(rowFor("r.pdf"));
  expect(host.querySelector("iframe")?.getAttribute("src")).toMatch(/#page=1$/);
  await click(host.querySelector<HTMLElement>("[data-kb-preview-close]")!);
  expect(host.querySelector("iframe")).toBeNull();
  await click(rowFor("assets"));
  await click(rowFor("x.png"));
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fassets%2Fx.png");
  expect(requested.some((url) => url.startsWith("/api/kb/doc") && url.includes("raw%2F"))).toBe(false);
});

it("marks only the visible file as current and tracks a side PDF separately", async () => {
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  await click(rowFor("raw"));
  await click(rowFor("r.pdf"));
  const current = () => [...host.querySelectorAll('nav [aria-current="page"]')].map((row) => row.textContent);
  expect(current()).toEqual(["a.md"]);
  expect(rowFor("r.pdf")!.getAttribute("aria-pressed")).toBe("true");
  await click(rowFor("assets"));
  await click(rowFor("x.png"));
  expect(current()).toEqual(["x.png"]);
  expect(rowFor("r.pdf")!.getAttribute("aria-pressed")).toBe("true");
  await click(host.querySelector<HTMLElement>("[data-kb-preview-close]")!);
  expect(rowFor("r.pdf")!.getAttribute("aria-pressed")).toBe("false");
  expect(current()).toEqual(["x.png"]);
});

it("uncovers an image opened from recent additions on a narrow container", async () => {
  atWidth(560);
  recent = [{ hash: "c1", at: 1, author: "u", subject: "收录", files: [{ status: "A", path: "raw/assets/x.png" }] }];
  await show();
  const ingest = host.querySelector<HTMLElement>('[data-kb-panel="ingest"]')!;
  await click(ingest);
  expect(body().hasAttribute("inert")).toBe(true);
  await click(host.querySelector<HTMLElement>("[data-kb-change-more]")!);
  await click(host.querySelector<HTMLElement>("[data-kb-change-file]")!);
  expect(body().querySelector("img")?.getAttribute("alt")).toBe("raw/assets/x.png");
  expect(ingest.getAttribute("aria-pressed")).toBe("false");
  expect(body().hasAttribute("inert")).toBe(false);
});

it("shows a failed backup under the tabs, also on the table tab, which gives its room to the table", async () => {
  pushFailed = "push rejected";
  await show();
  expect(host.textContent).toContain("Saved on this computer; backup to GitHub failed");
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(host.textContent).toContain("Saved on this computer; backup to GitHub failed");
  expect(host.querySelector("nav")).toBeNull();
});

it("keeps the backup failure's raw text behind its details toggle", async () => {
  pushFailed = "fatal: auth";
  await show();
  const banner = host.querySelector<HTMLElement>("[data-kb-backup][role=alert]")!;
  expect(banner.textContent).toContain("Saved on this computer; backup to GitHub failed");
  const raw = () => [...banner.querySelectorAll<HTMLElement>("*")].find((node) => node.textContent === "fatal: auth" && node.children.length === 0)!;
  expect(raw().closest(".hidden")).not.toBeNull();
  await click(banner.querySelector<HTMLElement>("[data-kb-backup-details]")!);
  expect(raw().closest(".hidden")).toBeNull();
});

it("shows a failed status with a retry, and opens what the last notification names even after a manual open", async () => {
  statusFailures = 1;
  await show();
  expect(host.textContent).toContain("Couldn't load the knowledge base");
  await click([...host.querySelectorAll<HTMLElement>("button")].find((node) => node.textContent === "Retry"));
  expect(requested.filter((url) => url === "/api/kb/status")).toHaveLength(2);
  expect(rowFor("wiki")).toBeTruthy();

  docs = { "wiki/a.md": "文档A", "index.md": "文档B" };
  storeKb = { kbPath: "wiki/a.md", kbOpens: 1 };
  await show();
  expect(host.textContent).toContain("文档A");
  await click(rowFor("index.md"));
  expect(host.textContent).toContain("文档B");
  storeKb = { kbPath: "wiki/a.md", kbOpens: 2 };
  await show();
  expect(host.textContent).toContain("文档A");
  expect(host.textContent).not.toContain("文档B");
});

const typeSearch = async (text: string) => {
  const box = host.querySelector<HTMLInputElement>("nav input[type=search]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
};
const hit = { path: "wiki/a.md", title: "篷布", snippets: [{ text: "篷布很大", start: 0, end: 2 }], score: 1 };

it("starts the left column with the search box and keeps a long name on one line", async () => {
  await show();
  const nav = host.querySelector("nav")!;
  expect(nav.querySelector("input, button, select, textarea, a[href]")?.matches("input[type=search]")).toBe(true);
  const entries = [...nav.querySelectorAll<HTMLElement>("[data-kb-entry]")];
  expect(entries.length).toBeGreaterThan(0);
  for (const row of entries) {
    expect(row.getAttribute("title")).toBe(row.textContent);
    expect(row.querySelector("span.truncate")?.textContent).toBe(row.textContent);
    for (const icon of row.querySelectorAll("svg")) expect(icon.getAttribute("class")).toContain("shrink-0");
  }
});

it("replaces the tree with the results of a query, and the tree comes back when it is emptied", async () => {
  searchHits = [hit];
  deepSearch = true;
  await show();
  await typeSearch("篷布");
  expect(host.querySelectorAll("nav [data-kb-hit]")).toHaveLength(1);
  expect(host.querySelectorAll("nav [data-kb-entry]")).toHaveLength(0);
  expect(host.querySelector("nav ul li:first-child [data-kb-deep]")?.textContent).toBe("Search by meaning for “篷布”");
  await typeSearch("");
  expect(host.querySelectorAll("[data-kb-hit]")).toHaveLength(0);
  expect(host.querySelectorAll("[data-kb-entry]").length).toBeGreaterThan(0);
  searchHits = [];
  await typeSearch("没有");
  expect(host.querySelector("nav")?.textContent).toContain("Nothing found");
});

const doc = () => host.querySelector<HTMLElement>("[data-kb-doc]")!;
const link = (from: string, ...to: string[]) => ({ path: from, title: from.slice(5, -3).toUpperCase(), props: {}, links: to, deadLinks: [], mtimeMs: 1 });

it("opens with a title first, the page's place and a count of who links to it, and the backlinks last", async () => {
  indexPages = [link("wiki/a.md"), link("wiki/b.md", "wiki/a.md"), link("wiki/c.md", "wiki/a.md", "wiki/b.md")];
  docs = { "raw/clips/x.md": "---\ntitle: Tarpaulin\n---\n正文", "raw/clips/20261204-4e.md": "正文", "wiki/a.md": "# 篷布（Tarpaulin）\n正文", "wiki/b.md": "# B\n正文", "wiki/c.md": "# C\n正文" };
  await openedBy("raw/clips/x.md", 1);
  expect(doc().firstElementChild?.matches("h1[data-kb-doc-title]")).toBe(true);
  expect(doc().firstElementChild?.textContent).toBe("Tarpaulin");
  expect(doc().querySelector("textarea, input[type=search], [data-kb-ingest-input]")).toBeNull();
  await openedBy("raw/clips/20261204-4e.md", 2);
  expect(doc().querySelector("[data-kb-doc-title]")?.textContent).toBe("20261204-4e");
  await openedBy("wiki/a.md", 3);
  expect([...host.querySelectorAll("h1")].filter((node) => node.textContent === "篷布（Tarpaulin）")).toHaveLength(1);
  expect(doc().querySelector("[data-kb-doc-title]")?.getAttribute("title")).toBe("篷布（Tarpaulin）");
  expect(doc().querySelector("[data-kb-doc-meta]")?.textContent).toContain("wiki › a.md");
  expect(doc().querySelector('[data-kb-doc-meta] [title="wiki/a.md"]')?.textContent).toBe("wiki › a.md");
  expect(doc().querySelector("[data-kb-linked-from]")?.textContent).toBe("Linked from 2 pages");
  expect(doc().lastElementChild).toBe(doc().querySelector("[data-kb-backlinks]"));
  expect(doc().querySelectorAll("[data-kb-backlinks] [data-kb-backlink]")).toHaveLength(2);
  for (const backlink of doc().querySelectorAll<HTMLElement>("[data-kb-backlink]")) {
    expect(backlink.classList.contains("h-8")).toBe(true);
    expect(backlink.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(backlink.classList.contains("truncate")).toBe(true);
    expect(backlink.getAttribute("title")).toBe(backlink.textContent);
  }
  await openedBy("wiki/b.md", 4);
  expect(doc().querySelector("[data-kb-linked-from]")?.textContent).toBe("Linked from 1 page");
  await openedBy("wiki/c.md", 5);
  expect(doc().querySelector("[data-kb-linked-from]")).toBeNull();
  expect(doc().querySelector("[data-kb-backlinks]")).toBeNull();
});

it("keeps a long document title on one line beside the practice control with the full title available", async () => {
  const title = "露营清单与搭建方法 ".repeat(12).trim();
  docs = { "wiki/a.md": `# ${title}\n正文` };
  await openedBy("wiki/a.md", 1);
  const heading = doc().querySelector<HTMLElement>("[data-kb-doc-title]")!;
  expect(heading.title).toBe(title);
  expect(heading.classList.contains("truncate")).toBe(true);
  expect(heading.parentElement!.querySelector("[data-kb-practice]")).not.toBeNull();
});

it("opens index.md without counting a reading, and says so when it is missing", async () => {
  await show();
  expect(requested).toContain("/api/kb/doc?path=index.md");
  expect(requested.filter((url) => url.includes("path=index.md") && url.includes("view=1"))).toEqual([]);
  expect(doc().textContent).toContain("露营清单");
  missing = ["index.md"];
  await act(async () => emitFrame({ kind: "kb.changed" }));
  await settle();
  expect(doc().textContent).toContain("Choose a page from the list");
});

it("leaves index.md alone when a PDF is what was asked for", async () => {
  storeKb = { kbPath: "raw/a.pdf", kbOpens: 1 };
  await show();
  expect(requested.some((url) => url.includes("path=index.md"))).toBe(false);
  expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fa.pdf#page=1");
});

it("shows the reason a capture failed when its notification is clicked on this page", async () => {
  storeKb = { kbPath: null, kbOpens: 0, notice: { kind: "note", botName: null, text: "未能收录：先设置知识库管家" } };
  await show();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("未能收录：先设置知识库管家");
});

const openedBy = async (path: string, opens: number) => { storeKb = { kbPath: path, kbOpens: opens }; await show(); };
const docRequests = () => requested.filter((url) => url.startsWith("/api/kb/doc"));

it("opens a notification's page from the table tab, on the document tab", async () => {
  docs = { "wiki/a.md": "文档A" };
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  await openedBy("wiki/a.md", 1);
  expect(host.querySelector('[data-kb-tab="doc"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(host.textContent).toContain("文档A");
});

it("opens a notification's or a recent change's PDF and image by type, and a page from a source replaces the image", async () => {
  recent = [{ hash: "c1", at: 1, author: "u", subject: "收录", files: [{ status: "A", path: "raw/r.pdf" }] }];
  await show();
  requested = [];
  await click(host.querySelector<HTMLElement>("[data-kb-change-file]")!);
  expect(host.querySelector("iframe")?.getAttribute("src")).toMatch(/raw%2Fr\.pdf#page=1$/);
  await openedBy("raw/assets/x.png", 1);
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fassets%2Fx.png");
  expect(docRequests()).toEqual([]);
  await click(host.querySelector<HTMLElement>("[data-kb-source]")!);
  expect(host.querySelector("img")).toBeNull();
  expect(host.textContent).toContain("露营清单");
});

it("opens a PDF from a notification, and an svg as text", async () => {
  await openedBy("raw/r.pdf", 1);
  expect(host.querySelector("iframe")?.getAttribute("src")).toMatch(/#page=1$/);
  await openedBy("raw/x.svg", 2);
  expect(host.querySelector("img")).toBeNull();
  expect(docRequests()).toEqual(["/api/kb/doc?path=raw%2Fx.svg&view=1"]);
});

it("keeps the open page when showKb comes without a path", async () => {
  docs = { "wiki/a.md": "文档A", "index.md": "文档B" };
  await openedBy("wiki/a.md", 1);
  await click(rowFor("index.md"));
  await openedBy("wiki/a.md", 1);
  expect(host.textContent).toContain("文档B");
});

it("shows the tree once the status turns ready on kb.changed", async () => {
  ready = false;
  await show();
  expect(rowFor("wiki")).toBeUndefined();
  ready = true;
  await act(async () => emitFrame({ kind: "kb.changed" }));
  await settle();
  expect(requested).toContain("/api/kb/tree");
  expect(rowFor("wiki")).toBeTruthy();
});

const createButton = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Create knowledge base");

it("offers to create the knowledge base where it will be made, and shows the tree once it is", async () => {
  ready = false;
  initReply = { status: 200, body: { ready: true, root: root_ } };
  await show();
  expect(host.textContent).toContain("The knowledge base folder isn't set up yet");
  expect(host.textContent).toContain("It will be created at /home/u/kb");
  expect(createButton()).toBeTruthy();
  await click(createButton());
  expect(initCalls).toBe(1);
  expect(rowFor("wiki")).toBeTruthy();
});

it("says why the knowledge base could not be created and lets the button be pressed again", async () => {
  ready = false;
  initReply = { status: 500, body: { error: "ENOTDIR: not a directory", code: "kb-init" } };
  await show();
  await click(createButton());
  expect(host.textContent).toContain("Couldn't create the knowledge base: ENOTDIR: not a directory");
  expect(createButton()!.disabled).toBe(false);
});

it("says so when the open page cannot be read", async () => {
  docFails = true;
  await openedBy("wiki/a.md", 1);
  expect(host.querySelector("section")?.textContent).toContain("Couldn't load the knowledge base");
  const retry = doc().querySelector<HTMLButtonElement>('[role="alert"] button')!;
  expect(retry.textContent).toBe("Retry");
  docFails = false;
  requested = [];
  await click(retry);
  expect(docRequests()).toEqual(["/api/kb/doc?path=wiki%2Fa.md&view=1"]);
  expect(doc().querySelector('[role="alert"]')).toBeNull();
  expect(doc().textContent).toContain("露营清单");
});

it("clears the document error when kb.changed recovers the open page without counting another view", async () => {
  docFails = true;
  await openedBy("wiki/a.md", 1);
  expect(doc().querySelector('[role="alert"]')).not.toBeNull();
  docFails = false;
  requested = [];
  await act(async () => emitFrame({ kind: "kb.changed" }));
  await settle();
  expect(docRequests()).toEqual(["/api/kb/doc?path=wiki%2Fa.md"]);
  expect(doc().textContent).toContain("露营清单");
  expect(doc().querySelector('[role="alert"]')).toBeNull();
});

it("puts the editing toolbar under the title in place of the meta row, and Done editing brings the meta row back", async () => {
  await openedBy("wiki/a.md", 1);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  const article = host.querySelector("[data-kb-doc]")!;
  expect(article.querySelector("[data-kb-doc-meta]")).toBeNull();
  const bar = article.querySelector("h1[data-kb-doc-title]")!.nextElementSibling!.querySelector("[data-kb-editor-toolbar]")!;
  expect([...bar.children].map((node) => node.matches("[data-kb-editor-save]") ? "save" : node.matches('[role="radiogroup"]') ? "modes" : node.matches("[data-kb-edit]") ? `done:${node.textContent}` : "other").slice(0, 3)).toEqual(["save", "modes", "done:Done editing"]);
  expect([...bar.querySelectorAll('[role="radio"]')].map((node) => node.textContent)).toEqual(["Split", "Live preview"]);
  await click(bar.querySelector<HTMLElement>("[data-kb-edit]")!);
  expect(article.querySelector("[data-kb-editor-toolbar]")).toBeNull();
  expect(article.querySelector("[data-kb-doc-meta]")).not.toBeNull();
});

it("keeps the page and draft of B when the save of A answers after B was opened", async () => {
  docs = { "wiki/a.md": "文档A", "wiki/b.md": "文档B" };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (init?.method === "PUT" ? gate.then(() => reply({ path: "wiki/a.md", text: "A新", hash: "h2", exists: true })) : base(input, init))));
  const write = async (text: string) => {
    const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
  };
  await openedBy("wiki/a.md", 1);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await write("A新");
  await click(host.querySelector<HTMLElement>("[data-kb-editor-save]")!);
  await openedBy("wiki/b.md", 2);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await write("B新");
  release();
  await settle();
  expect(host.querySelector("[data-kb-editor-preview]")!.textContent).toContain("B新");
  expect(host.querySelector(".cm-editor")!.getAttribute("aria-label") ?? host.querySelector(".cm-content")!.getAttribute("aria-label")).toBe("wiki/b.md");
  expect(host.textContent).not.toContain("A新");
});

const writeDraft = async (text: string) => {
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
};
const draftShown = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!.state.doc.toString();

it("keeps what was typed while another tab was looked at", async () => {
  docs = { "wiki/a.md": "文档A" };
  await openedBy("wiki/a.md", 1);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await writeDraft("文档A 改了一半");
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  await click(host.querySelector<HTMLElement>('[data-kb-tab="doc"]')!);
  expect(draftShown()).toBe("文档A 改了一半");
});

it("leaves editing when another page opens, and takes an unsaved draft up again on coming back", async () => {
  docs = { "wiki/a.md": "文档A", "wiki/b.md": "文档B", "wiki/c.md": "文档C" };
  await openedBy("wiki/a.md", 1);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await openedBy("wiki/b.md", 2);
  await openedBy("wiki/a.md", 3);
  // Nothing was typed on A: it opens for reading.
  expect(host.querySelector(".cm-editor")).toBeNull();
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await writeDraft("A 没存的草稿");
  await openedBy("wiki/c.md", 4);
  expect(host.querySelector(".cm-editor")).toBeNull();
  await openedBy("wiki/a.md", 5);
  expect(draftShown()).toBe("A 没存的草稿");
  // Done editing lets the resumed draft go and shows the page for reading.
  await click(host.querySelector<HTMLElement>("[data-kb-editor-toolbar] [data-kb-edit]")!);
  expect(host.querySelector(".cm-editor")).toBeNull();
});

it("offers nothing to save on a page written with Windows line ends that was not changed", async () => {
  docs = { "wiki/a.md": "# 甲\r\n第一行\r\n" };
  await openedBy("wiki/a.md", 1);
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  expect(host.querySelector<HTMLButtonElement>("[data-kb-editor-save]")!.disabled).toBe(true);
});

it("shows the saved text when a read started before the save answers after it", async () => {
  docs = { "wiki/a.md": "旧" };
  await openedBy("wiki/a.md", 1);
  let releaseRead!: () => void;
  const base = vi.mocked(fetch).getMockImplementation()!;
  let gateNext = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method === "PUT") return reply({ path: "wiki/a.md", text: "新", hash: "h2", exists: true });
    if (gateNext && input.startsWith("/api/kb/doc")) { gateNext = false; return new Promise<Response>((resolve) => { releaseRead = () => resolve(reply({ path: "wiki/a.md", text: "旧", hash: "h", exists: true })); }); }
    return base(input, init);
  }));
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  await writeDraft("新");
  gateNext = true;
  await act(async () => emitFrame({ kind: "kb.changed" }));
  await settle();
  await click(host.querySelector<HTMLElement>("[data-kb-editor-save]")!);
  await act(async () => releaseRead());
  await settle();
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  expect(doc().textContent).toContain("新");
  expect(doc().textContent).not.toContain("旧");
});

it("turns a PDF to the page asked for even when it is open on another, or on that one", async () => {
  await openedBy("raw/a.pdf", 1);
  const frame = host.querySelector("iframe")!;
  await openedBy("raw/a.pdf", 2);
  expect(host.querySelector("iframe")).not.toBe(frame);
});

// The client reading the answers of the real routes over a real socket, not the shapes this file made up.
const servers: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const serveRealRoutes = async (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "omb-kb-client-"));
  folders.push(folder);
  const kb = join(folder, "kb");
  mkdirSync(join(kb, "wiki"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: kb, stdio: "ignore" });
  git("init", "-q");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(kb, name), text);
  git("add", "-A");
  git("commit", "-q", "-m", "收录");
  const opened = openKb(folder, kb);
  const routes = [createKbRoutes({ captures: { enqueue: () => ({}) as never, list: () => [] }, kb: () => opened, deepSearch: () => false, deep: { run: async () => "[]" }, changed: () => {}, steward: () => undefined, createTask: async () => ({ threadId: "t" }), startTurn: async () => ({}), lastRun: () => null })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["admin"] }, json, readBody })) json(res, 404, {});
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  // happy-dom's fetch is not what the app runs on: a plain socket stands in for the browser's.
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: input, method: init?.method, headers: init?.body ? { "content-type": "application/json" } : {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: { "content-type": String(res.headers["content-type"]) } })));
    }).on("error", reject);
    req.end(init?.body as string | undefined);
  }));
};

it("reads the real routes' answers", async () => {
  await serveRealRoutes({ "wiki/露营.md": "---\ntitle: 露营清单\n---\n周末去露营。\n", "log.md": "# 日志\n" });
  expect(await fetchKbStatus()).toEqual({ ready: true, root: expect.any(String), pushFailed: null, deepSearch: false, steward: null });
  expect((await fetchKbTree("wiki")).map((item) => item.path)).toEqual(["wiki/露营.md"]);
  expect(await fetchKbDoc("wiki/露营.md", true)).toMatchObject({ path: "wiki/露营.md", exists: true });
  expect((await fetchKbPages())[0]).toMatchObject({ path: "wiki/露营.md", title: "露营清单" });
  expect((await searchKb("露营", { title: "露营清单" }))[0]).toMatchObject({ path: "wiki/露营.md" });
  expect(await fetchKbRecent()).toEqual([]);
});

it("waits for the page list and retries failures before showing an empty table or graph", async () => {
  const first = Promise.withResolvers<Response>();
  const retry = Promise.withResolvers<Response>();
  const base = vi.mocked(fetch).getMockImplementation()!;
  const pages = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => input.startsWith("/api/kb/pages") ? pages() : base(input, init)));
  await show();
  const tab = (name: string) => click(host.querySelector<HTMLElement>(`[data-kb-tab="${name}"]`)!);
  const noEmptyState = () => {
    expect(body().querySelector("[data-kb-table]")).toBeNull();
    expect(body().textContent).not.toContain("No links between pages yet");
  };
  for (const name of ["table", "graph"]) {
    await tab(name);
    noEmptyState();
    expect(body().querySelector('[role="status"]')?.textContent).toBe("Loading pages…");
  }
  first.resolve(reply({ error: "offline" }, 503));
  await settle();
  for (const name of ["graph", "table"]) {
    await tab(name);
    noEmptyState();
    expect(body().querySelector('[role="alert"]')?.textContent).toContain("Couldn't load the page list");
  }
  await click(body().querySelector<HTMLElement>('[role="alert"] button')!);
  expect(pages).toHaveBeenCalledTimes(2);
  expect(body().querySelector('[role="status"]')?.textContent).toBe("Loading pages…");
  noEmptyState();
  retry.resolve(reply({ pages: [] }));
  await settle();
  expect(body().querySelector('[role="alert"]')).toBeNull();
  expect(body().querySelector("[data-kb-table]")?.textContent).toContain("No pages yet");
  await tab("graph");
  expect(body().textContent).toContain("No links between pages yet");
});

it("keeps the table and filter on a failed list refresh and retries with updated rows", async () => {
  indexPages = [{ ...link("wiki/a.md"), props: { platform: "web" } }];
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  const scroll = body().querySelector("[data-kb-table-scroll]");
  const filter = body().querySelector<HTMLSelectElement>('select[aria-label="Filter by"]')!;
  await act(async () => { filter.value = "platform"; filter.dispatchEvent(new Event("change", { bubbles: true })); });
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => input.startsWith("/api/kb/pages") ? reply({}, 503) : base(input, init)));
  await act(async () => emitFrame({ kind: "kb.changed" }));
  await settle();
  expect(body().querySelector('[role="alert"]')?.textContent).toContain("Couldn't load the page list");
  expect(body().querySelector('[data-kb-row="wiki/a.md"]')).not.toBeNull();
  vi.stubGlobal("fetch", base);
  indexPages = [{ ...link("wiki/b.md"), props: { platform: "mobile" } }];
  await click(body().querySelector<HTMLElement>('[role="alert"] button')!);
  expect(body().querySelector('[role="alert"]')).toBeNull();
  expect(body().querySelector('[data-kb-row="wiki/b.md"]')).not.toBeNull();
  expect(body().querySelector("[data-kb-table-scroll]")).toBe(scroll);
  expect(body().querySelector('select[aria-label="Filter by"]')).toBe(filter);
  expect(filter.value).toBe("platform");
});

it("draws the table tab from the pages and opens a row's page", async () => {
  const pages = [{ path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input.startsWith("/api/kb/pages") ? reply({ pages }) : base(input, init))));
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(host.querySelector('[data-kb-row="wiki/a.md"]')?.textContent).toContain("web");
  await click(host.querySelector<HTMLElement>('[data-kb-row="wiki/a.md"]')!);
  expect(host.textContent).toContain("露营清单");
});

it("keeps the table's filter and rows across a trip to the document tab, with no search or ask box inside it", async () => {
  const pages = [
    { path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 },
    { path: "wiki/b.md", title: "B", props: { platform: "小红书" }, links: [], deadLinks: [], mtimeMs: 1 },
  ];
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input.startsWith("/api/kb/pages") ? reply({ pages }) : base(input, init))));
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  const table = host.querySelector<HTMLElement>("[data-kb-table]")!;
  expect(table.querySelector("textarea, input[type=\"search\"]")).toBeNull();
  expect(host.querySelectorAll('select[aria-label="Filter by"]')).toHaveLength(1);
  const filter = () => host.querySelector<HTMLSelectElement>('select[aria-label="Filter by"]')!;
  await act(async () => { filter().value = "platform"; filter().dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { const input = host.querySelector<HTMLInputElement>('input[aria-label="Value"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "小红书"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  const paths = () => [...table.querySelectorAll("[data-kb-row]")].map((row) => row.getAttribute("data-kb-row"));
  expect(paths()).toEqual(["wiki/b.md"]);
  await click(host.querySelector<HTMLElement>('[data-kb-tab="doc"]')!);
  const scroll = table.querySelector("[data-kb-table-scroll]");
  expect(scroll).not.toBeNull();
  expect(table.closest(".hidden")).not.toBeNull();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(table.closest(".hidden")).toBeNull();
  expect(host.querySelector("[data-kb-table-scroll]")).toBe(scroll);
  expect(scroll!.closest(".hidden")).toBeNull();
  expect(paths()).toEqual(["wiki/b.md"]);
  expect(filter().value).toBe("platform");
});

it("makes each graph node a keyboard link named by its page, opened with Enter", async () => {
  const pages = [
    { path: "wiki/a.md", title: "露营", props: {}, links: ["wiki/b.md"], deadLinks: [], mtimeMs: 1 },
    { path: "wiki/b.md", title: "装备", props: {}, links: [], deadLinks: [], mtimeMs: 1 },
  ];
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input.startsWith("/api/kb/pages") ? reply({ pages }) : base(input, init))));
  const measure = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 800, height: 600, x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600, toJSON: () => ({}) });
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="graph"]')!);
  const node = host.querySelector<SVGElement>('[data-kb-node="wiki/b.md"]')!;
  expect([node.getAttribute("role"), node.getAttribute("tabindex"), node.getAttribute("aria-label")]).toEqual(["link", "0", "装备"]);
  expect(node.querySelector("text")!.getAttribute("class")).toContain("text-[12px]");
  expect(host.querySelector("[data-kb-graph]")!.getAttribute("class")).not.toContain("max-w-");
  await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
  expect(host.querySelector('[data-kb-tab="doc"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(requested).toContain("/api/kb/doc?path=wiki%2Fb.md&view=1");
  measure.mockRestore();
});

it("keeps the body shown and previews the new text after saving through the real routes", async () => {
  await serveRealRoutes({ "wiki/a.md": "旧文本\n" });
  storeKb = { kbPath: "wiki/a.md", kbOpens: 1 };
  await show();
  // Real sockets answer slower than the stubs: wait for the page to arrive.
  await vi.waitFor(() => expect(host.querySelector("[data-kb-edit]")).toBeTruthy());
  await click(host.querySelector<HTMLElement>("[data-kb-edit]")!);
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "新文本" } }));
  const socket = globalThis.fetch;
  const puts: Promise<unknown>[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => { const answer = socket(input, init); if (init?.method === "PUT") puts.push(answer); return answer; });
  await click(host.querySelector<HTMLElement>("[data-kb-editor-save]")!);
  await Promise.all(puts);
  await settle();
  expect(host.querySelector("[data-kb-edit]")).toBeTruthy();
  expect(host.querySelector("[data-kb-editor-preview]")!.textContent).toContain("新文本");
});

it("keeps the body out of reach while the ask panel covers it on a narrow container", async () => {
  atWidth(560);
  await show();
  expect(body().hasAttribute("inert")).toBe(false);
  await click(host.querySelector<HTMLElement>('[data-kb-panel="ask"]')!);
  expect(body().hasAttribute("inert")).toBe(true);
  await click(host.querySelector<HTMLElement>('[data-kb-panel="ask"]')!);
  expect(body().hasAttribute("inert")).toBe(false);
});

it("leaves the body reachable beside the ask panel on a wide container", async () => {
  atWidth(1120);
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-panel="ask"]')!);
  expect(body().hasAttribute("inert")).toBe(false);
});

it("moves the focus into the drawer when the contents toggle opens it, and Esc closes it and gives the focus back", async () => {
  atWidth(560);
  await show();
  const toggle = host.querySelector<HTMLElement>("[data-kb-nav-toggle]")!;
  toggle.focus();
  await click(toggle);
  const nav = host.querySelector("nav")!;
  expect(nav.contains(document.activeElement)).toBe(true);
  expect(body().hasAttribute("inert")).toBe(true);
  await pressEscape();
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(toggle);
  expect(body().hasAttribute("inert")).toBe(false);
});

it("closes only the columns menu on the first Escape and returns focus before closing the panel", async () => {
  atWidth(1120);
  indexPages = [{ ...link("wiki/a.md"), props: { custom: "x" } }];
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  const ask = host.querySelector<HTMLElement>('[data-kb-panel="ask"]')!;
  await click(ask);
  const columns = host.querySelector<HTMLElement>("[data-kb-columns] button")!;
  await click(columns);
  expect(document.activeElement?.getAttribute("data-kb-column")).toBe("custom");
  await pressEscape();
  expect(columns.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(columns);
  expect(ask.getAttribute("aria-pressed")).toBe("true");
  await pressEscape();
  expect(ask.getAttribute("aria-pressed")).toBe("false");
  expect(document.activeElement).toBe(ask);
});

it("closes the ask panel with Esc on a wide container after the header search left the contents open", async () => {
  atWidth(1120);
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  await click(host.querySelector<HTMLElement>("[data-kb-search]")!);
  const ask = host.querySelector<HTMLElement>('[data-kb-panel="ask"]')!;
  await click(ask);
  await pressEscape();
  expect(ask.getAttribute("aria-pressed")).toBe("false");
  expect(document.activeElement).toBe(ask);
});

it("asks for the whole page table, and keeps a superseded page out of the table tab", async () => {
  indexPages = [link("wiki/a.md"), { ...link("wiki/历史/guide.md"), props: { status: "superseded" } }];
  await show();
  expect(requested).toContain("/api/kb/pages?all=1");
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  const text = host.querySelector("[data-kb-table]")!.textContent!;
  expect(text).toContain("A");
  expect(text).not.toContain("GUIDE");
});

it("opens a superseded page in a subfolder from an old wiki link", async () => {
  indexPages = [link("wiki/a.md"), { ...link("wiki/历史/guide.md"), props: { status: "superseded" } }];
  docs = { "wiki/a.md": "见 [[guide|旧指南]]" };
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  await click([...host.querySelectorAll("a")].find((node) => node.textContent === "旧指南"));
  expect(requested).toContain(`/api/kb/doc?path=${encodeURIComponent("wiki/历史/guide.md")}&view=1`);
});
