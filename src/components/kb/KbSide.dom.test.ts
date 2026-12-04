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
import { dispatchRoutes } from "../../../server/routes/table.ts";
import { fetchKbRecent, type KbPage } from "@/lib/kb";
import { backlinks } from "@/lib/kb-pages";
import { KbSide } from "./KbSide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const page = (path: string, title: string, links: string[] = []): KbPage => ({ path, title, props: {}, links, deadLinks: [], mtimeMs: 1 });
const pages = [page("wiki/a.md", "A"), page("wiki/b.md", "装备", ["wiki/a.md"]), page("wiki/c.md", "安全", ["wiki/a.md"]), page("wiki/d.md", "其他", ["wiki/b.md"])];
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
const show = async (props: { path?: string | null } = {}) => {
  await act(async () => root.render(createElement(KbSide, { pages, path: "wiki/a.md", onOpen, version: 0, ...props })));
  await settle();
};

it("lists the pages that link to a page by title, and opens one", async () => {
  expect(backlinks(pages, "wiki/a.md").map((p) => p.title)).toEqual(["安全", "装备"]);
  expect(backlinks(pages, "wiki/none.md")).toEqual([]);
  await show();
  const rows = [...host.querySelectorAll<HTMLElement>("[data-kb-backlink]")];
  expect(rows.map((row) => row.textContent)).toEqual(["安全", "装备"]);
  await act(async () => rows[1]!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/b.md");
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
  const render = async (version: number) => { await act(async () => root.render(createElement(KbSide, { pages, path: "wiki/a.md", onOpen, version }))); await settle(); };
  await render(0);
  expect(host.textContent).toContain("旧收录");
  await render(1);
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
  const routes = [createKbRoutes({ captures: { enqueue: () => ({}) as never, list: () => [] }, root: () => kb, deepSearch: () => false, deep: { run: async () => "[]" }, changed: () => {}, steward: () => undefined, createTask: async () => ({ threadId: "t" }), startTurn: async () => ({}) })];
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
  await show({ path: null });
  const rows = host.querySelectorAll("[data-kb-change]");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.textContent).toContain("kb-ai");
  expect(rows[0]!.textContent).toContain("收录露营");
  expect(rows[0]!.querySelector("[data-kb-change-at]")?.textContent).toBe(new Date(change!.at).toLocaleString());
  await act(async () => [...rows[0]!.querySelectorAll<HTMLElement>("[data-kb-change-file]")].find((node) => node.textContent === "wiki/露营.md")!.click());
  expect(onOpen).toHaveBeenCalledWith("wiki/露营.md");
});
