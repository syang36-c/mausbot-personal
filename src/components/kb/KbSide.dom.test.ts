// @vitest-environment happy-dom
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { json, readBody } from "../../../server/harness/http.ts";
import { createKbRoutes } from "../../../server/routes/kb.ts";
import { openKb } from "../../../server/kb-open.ts";
import { dispatchRoutes } from "../../../server/routes/table.ts";
import { t } from "@/lib/i18n";
import { fetchKbRecent } from "@/lib/kb";
import { relativeTime } from "@/lib/memory";
import { KbSide } from "./KbSide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const onOpen = vi.fn();
let host: HTMLDivElement;
let root: Root;
const servers: Server[] = [];
const folders: string[] = [];

beforeEach(() => {
  onOpen.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ changes: [] }), { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
type Titled = { path: string; title: string };
const show = async (pages: Titled[] = [], version = 0) => {
  await act(async () => root.render(createElement(KbSide, { pages: pages.map((page) => ({ ...page, props: {}, links: [], deadLinks: [], mtimeMs: 0 })), onOpen, version })));
  await settle();
};

it("waits for the first response before inviting the reader to add a link or file", async () => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  await show();
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t("kb.recent.loading"));
  release(Response.json({ changes: [] }));
  await settle();
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t("kb.recent.empty"));
  expect(host.querySelector("[data-kb-change]")).toBeNull();
});

it("keeps the last list on a refresh error and lets the reader retry in place", async () => {
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ changes: [
    { hash: "1", subject: "收录露营", author: "kb-ai", at: 1, files: [] },
  ] }));
  await show();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ error: "x" }, { status: 500 }));
  await show([], 1);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t("kb.recent.failed"));
  expect(host.querySelector("[data-kb-change]")?.textContent).toContain("收录露营");
  expect(host.textContent).not.toContain(t("kb.recent.empty"));
  const retry = host.querySelector("button")!;
  expect(retry.textContent).toBe("Retry");
  await act(async () => retry.click());
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t("kb.recent.empty"));
});

it("keeps the old ingests while a new version is fetched, then replaces them; no backup notice here", async () => {
  const changes = (hash: string, subject: string) => new Response(JSON.stringify({ changes: [{ hash, subject, author: "kb-ai", at: 1, files: [] }] }), { status: 200, headers: { "content-type": "application/json" } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    calls += 1;
    if (calls === 1) return changes("1", "旧收录");
    await gate;
    return changes("2", "新收录");
  }));
  await show([], 0);
  expect(host.textContent).toContain("旧收录");
  await show([], 1);
  expect(calls).toBe(2);
  expect(host.textContent).toContain("旧收录");
  release();
  await settle();
  expect(host.textContent).toContain("新收录");
  expect(host.textContent).not.toContain("旧收录");
  expect(host.textContent).not.toContain("Backup to GitHub failed");
});

it("lists the latest ingests of a history with an edit and its revert, with the real author, time and subject", async () => {
  const folder = mkdtempSync(join(tmpdir(), "omb-kb-side-"));
  folders.push(folder);
  const kb = join(folder, "kb");
  mkdirSync(join(kb, "wiki"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=kb-ai", "-c", "user.email=t@example.com", ...args], { cwd: kb, stdio: "ignore" });
  git("init", "-q");
  writeFileSync(join(kb, "wiki", "露营.md"), "周末去露营。\n");
  writeFileSync(join(kb, "log.md"), "# 日志\n\n## [2026-01-01] ingest | 露营\n- wiki/露营.md\n");
  git("add", "-A");
  git("commit", "-q", "-m", "收录露营");
  writeFileSync(join(kb, "wiki", "露营.md"), "周末去露营，带天幕。\n");
  git("add", "-A");
  git("commit", "-q", "-m", "改一处");
  git("revert", "--no-edit", "HEAD");
  const opened = openKb(folder, kb);
  const routes = [createKbRoutes({ captures: { enqueue: () => ({}) as never, list: () => [] }, kb: () => opened, deepSearch: () => false, deep: { run: async () => "[]" }, changed: () => {}, steward: () => undefined, createTask: async () => ({ threadId: "t" }), startTurn: async () => ({}), lastRun: () => null })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["admin"] }, json, readBody })) json(res, 404, {});
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  vi.stubGlobal("fetch", (input: string) => new Promise<Response>((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port, path: input }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: { "content-type": String(res.headers["content-type"]) } })));
    }).on("error", reject).end();
  }));
  const [change] = await fetchKbRecent();
  await show();
  // The answer runs git twice in the route: slower runners need more than settle's ticks.
  await vi.waitFor(async () => { await settle(); expect(host.querySelectorAll("[data-kb-change]")).toHaveLength(1); });
  const rows = host.querySelectorAll("[data-kb-change]");
  expect(rows[0]!.textContent).toContain("kb-ai");
  expect(rows[0]!.textContent).toContain("收录露营");
  const time = rows[0]!.querySelector("[data-kb-change-at]")!;
  expect(time.textContent).toBe(relativeTime(change!.at));
  expect(time.getAttribute("title")).toBe(new Date(change!.at).toLocaleString());
  expect(time.classList.contains("text-ink-tertiary")).toBe(true);
  await act(async () => [...rows[0]!.querySelectorAll<HTMLElement>("[data-kb-change-file]")].find((node) => node.textContent === "wiki/露营.md")!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/露营.md");
});

const stubRecent = (files: string[]) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
  changes: [{ hash: "1", subject: "收录", author: "kb-ai", at: 1, files: files.map((entry) => ({ status: entry.slice(0, 1), path: entry.slice(2) })) }],
}), { status: 200, headers: { "content-type": "application/json" } })));
const visibleFiles = () => [...host.querySelectorAll<HTMLElement>("[data-kb-change-file]")].filter((node) => !node.closest("[hidden], .hidden"));

it("lists only the wiki page titles of an ingest and folds the other files behind a count", async () => {
  host.dir = "rtl";
  stubRecent(["M index.md", "M log.md", "A raw/assets/a.webp", "A wiki/Tarpaulin.md", "A raw/clips/c.md"]);
  await show([{ path: "wiki/Tarpaulin.md", title: "篷布（Tarpaulin）" }]);
  const file = host.querySelector("[data-kb-change-file]")!;
  expect(file.classList.contains("h-8")).toBe(true);
  expect(file.querySelector("svg")?.getAttribute("width")).toBe("16");
  expect(file.classList.contains("truncate")).toBe(true);
  expect(file.getAttribute("title")).toBe("篷布（Tarpaulin）");
  for (const node of [host.querySelector("[data-kb-change]")!, host.querySelector("h2")!]) expect(node.classList.contains("px-2")).toBe(false);
  expect(visibleFiles().map((node) => node.textContent)).toEqual(["篷布（Tarpaulin）"]);
  const more = host.querySelector("[data-kb-change-more]")!;
  expect(host.querySelector("[data-kb-change-at]")?.getAttribute("dir")).toBe("auto");
  expect(more.querySelector("bdi")?.textContent).toBe("4 more files");
  expect(more.textContent).toBe("4 more files");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  const files = document.getElementById(more.getAttribute("aria-controls")!)!;
  expect(files.hidden).toBe(true);
  await act(async () => (more as HTMLElement).click());
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(files.hidden).toBe(false);
  expect(visibleFiles()).toHaveLength(5);
  await act(async () => visibleFiles().find((node) => node.textContent === "raw/assets/a.webp")!.click());
  expect(onOpen).toHaveBeenCalledWith("raw/assets/a.webp");
});

it("says '1 more file' for a single folded file and shows no fold when every file is a wiki page", async () => {
  stubRecent(["M log.md", "A wiki/a.md"]);
  await show();
  expect(host.querySelector("[data-kb-change-more]")!.textContent).toBe("1 more file");
  expect(visibleFiles().map((node) => node.textContent)).toEqual(["wiki/a.md"]);
  stubRecent(["A wiki/a.md"]);
  await show([], 1);
  expect(host.querySelector("[data-kb-change-more]")).toBeNull();
});
