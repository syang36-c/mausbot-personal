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
import { dispatchRoutes } from "../../../server/routes/table.ts";

const dispatch = vi.fn();
let storeKb: { kbPath: string | null; kbOpens: number } = { kbPath: null, kbOpens: 0 };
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
  storeKb = { kbPath: null, kbOpens: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    requested.push(input);
    const url = new URL(input, "http://x");
    if (url.pathname === "/api/kb/status") return statusFailures-- > 0 ? reply({ error: "boom" }, 500) : reply({ ready, pushFailed, deepSearch: false });
    if (url.pathname === "/api/kb/tree") {
      const dir = url.searchParams.get("dir");
      return reply({ entries: dir === "wiki" ? [entry("a.md", "file", "wiki")] : dir === "raw" ? [entry("r.pdf", "file", "raw"), entry("assets", "dir", "raw")] : dir === "raw/assets" ? [entry("x.png", "file", "raw/assets")] : [entry("wiki", "dir"), entry("raw", "dir"), entry("index.md", "file")] });
    }
    if (url.pathname === "/api/kb/recent") return reply({ changes: recent });
    if (url.pathname === "/api/kb/doc" && docFails) return reply({ error: "boom" }, 500);
    if (url.pathname === "/api/kb/doc") return reply({ path: url.searchParams.get("path"), text: docs[url.searchParams.get("path")!] ?? docText, hash: "h", exists: true });
    if (url.pathname === "/api/kb/pages") return reply({ pages: [] });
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
});

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = async () => { await act(async () => root.render(createElement(KbPage))); await settle(); };
const rowFor = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-kb-entry]")].find((node) => node.textContent === name);
const click = async (node: HTMLElement | undefined) => { await act(async () => { node!.click(); }); await settle(); };

it("lists the folder, opens a folder and a file with view=1", async () => {
  await show();
  expect(rowFor("wiki")).toBeTruthy();
  expect(rowFor("index.md")).toBeTruthy();
  await click(rowFor("wiki"));
  expect(requested).toContain("/api/kb/tree?dir=wiki");
  expect(rowFor("a.md")).toBeTruthy();
  await click(rowFor("a.md"));
  expect(requested).toContain("/api/kb/doc?path=wiki%2Fa.md&view=1");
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

it("gives a PDF preview the width of the side column and brings the column back on close", async () => {
  docText = "[第 3 页](../raw/r.pdf#page=3)";
  await show();
  await click(rowFor("wiki"));
  await click(rowFor("a.md"));
  expect(host.querySelector("aside")).not.toBeNull();
  await click([...host.querySelectorAll("a")].find((node) => node.textContent === "第 3 页"));
  expect(host.querySelector("aside")).toBeNull();
  expect(host.querySelector("iframe")?.parentElement?.className).toContain("flex-1");
  expect(host.querySelector("section")?.className).toContain("flex-1");
  await click(host.querySelector<HTMLElement>("[data-kb-preview-close]")!);
  expect(host.querySelector("aside")).not.toBeNull();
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

it("opens a PDF or an image original without reading its text, and closes the PDF again", async () => {
  await show();
  await click(rowFor("raw"));
  await click(rowFor("r.pdf"));
  expect(host.querySelector("iframe")?.getAttribute("src")).toMatch(/#page=1$/);
  await click(host.querySelector<HTMLElement>("[data-kb-preview-close]")!);
  expect(host.querySelector("iframe")).toBeNull();
  await click(rowFor("assets"));
  await click(rowFor("x.png"));
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/kb/raw?path=raw%2Fassets%2Fx.png");
  expect(requested.some((url) => url.startsWith("/api/kb/doc"))).toBe(false);
});

it("shows a failed backup under the tabs, also on the table tab, which gives its room to the table", async () => {
  pushFailed = "push rejected";
  await show();
  expect(host.textContent).toContain("Backup to GitHub failed");
  expect(host.textContent).toContain("push rejected");
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(host.textContent).toContain("Backup to GitHub failed");
  expect(host.querySelector("nav")).toBeNull();
  expect(host.querySelector("aside")).toBeNull();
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

it("does not draw an open PDF on the table tab", async () => {
  await openedBy("raw/r.pdf", 1);
  expect(host.querySelector("iframe")).toBeTruthy();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(host.querySelector("iframe")).toBeNull();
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

it("says so when the open page cannot be read", async () => {
  docFails = true;
  await openedBy("wiki/a.md", 1);
  expect(host.querySelector("section")?.textContent).toContain("Couldn't load the knowledge base");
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
  const routes = [createKbRoutes({ captures: { enqueue: () => ({}) as never, list: () => [] }, root: () => kb, deepSearch: () => false, deep: { run: async () => "[]" }, changed: () => {}, steward: () => undefined, createTask: async () => ({ threadId: "t" }), startTurn: async () => ({}) })];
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
  expect(await fetchKbStatus()).toEqual({ ready: true, pushFailed: null, deepSearch: false });
  expect((await fetchKbTree("wiki")).map((item) => item.path)).toEqual(["wiki/露营.md"]);
  expect(await fetchKbDoc("wiki/露营.md", true)).toMatchObject({ path: "wiki/露营.md", exists: true });
  expect((await fetchKbPages())[0]).toMatchObject({ path: "wiki/露营.md", title: "露营清单" });
  expect((await searchKb("露营", { title: "露营清单" }))[0]).toMatchObject({ path: "wiki/露营.md" });
  expect(await fetchKbRecent()).toEqual([]);
});

it("draws the table tab from the pages and opens a row's page", async () => {
  const pages = [{ path: "wiki/a.md", title: "A", props: { platform: "web" }, links: [], deadLinks: [], mtimeMs: 1 }];
  const base = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input === "/api/kb/pages" ? reply({ pages }) : base(input, init))));
  await show();
  await click(host.querySelector<HTMLElement>('[data-kb-tab="table"]')!);
  expect(host.querySelector('[data-kb-row="wiki/a.md"]')?.textContent).toContain("web");
  await click(host.querySelector<HTMLElement>('[data-kb-row="wiki/a.md"]')!);
  expect(host.textContent).toContain("露营清单");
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
