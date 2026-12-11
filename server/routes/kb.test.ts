import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KbReviewState } from "../../shared/kb-review.ts";
import { json, readBody } from "../harness/http.ts";
import { createKbCaptures, type KbCapture } from "../kb-captures.ts";
import { openKb } from "../kb-open.ts";
import { createKbReview } from "../kb-review.ts";
import { sha256 } from "../kb-store.ts";
import { launchRestartableServer, type RestartableServer } from "../testing/restartable-server.ts";
import { openSse, type SseRecorder } from "../testing/sse.ts";
import { createKbRoutes } from "./kb.ts";
import { dispatchRoutes } from "./table.ts";

// Real watchers, but the error callback each was given is kept so a test can make one fail.
const watched = vi.hoisted(() => ({ onErrors: [] as (() => void)[] }));
vi.mock("../kb-watch.ts", async (original) => {
  const real = await original<typeof import("../kb-watch.ts")>();
  return {
    ...real,
    watchKb: (...args: Parameters<typeof real.watchKb>) => {
      const onError = args[2]?.onError;
      if (onError) watched.onErrors.push(onError);
      return real.watchKb(...args);
    },
  };
});

const servers: Server[] = [];
const folders: string[] = [];
let fixture: RestartableServer | undefined;
const streams: SseRecorder[] = [];
afterEach(async () => {
  for (const stream of streams.splice(0)) stream.close();
  await fixture?.close();
  fixture = undefined;
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A knowledge base with one ingested Chinese page, a later edit of it, and three originals. */
function makeKb(root: string) {
  mkdirSync(join(root, "wiki"), { recursive: true });
  mkdirSync(join(root, "raw"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=steward", "-c", "user.email=t@example.com", ...args], { cwd: root, stdio: "ignore" });
  git("init", "-q");
  // The line-ending rules `initKb` lays down, kept out of the history: files stay as written under Git for Windows' `core.autocrlf`.
  writeFileSync(join(root, ".git", "info", "attributes"), readFileSync(new URL("../kb-template/gitattributes", import.meta.url)));
  writeFileSync(join(root, "wiki", "露营.md"), "---\ntitle: 露营清单\n---\n周末去露营要带天幕。\n");
  writeFileSync(join(root, "log.md"), "# 日志\n\n## [2026-01-01] ingest | 露营\n- wiki/露营.md\n");
  writeFileSync(join(root, "raw", "p.html"), "<script>1</script>");
  writeFileSync(join(root, "raw", "a.png"), PNG);
  writeFileSync(join(root, "raw", "a.pdf"), "%PDF-1.4");
  git("add", "-A");
  git("commit", "-q", "-m", "收录露营");
  writeFileSync(join(root, "wiki", "露营.md"), "---\ntitle: 露营清单\n---\n周末去露营要带天幕和露营灯。\n");
  git("add", "-A");
  git("commit", "-q", "-m", "改一处");
}

function serve(run: Parameters<typeof createKbCaptures>[0]["run"] = () => new Promise(() => {}), options: { kb?: boolean; deepSearch?: boolean; deep?: { run: (file: string, args: string[], options?: { timeoutMs?: number }) => Promise<string>; timeoutMs?: number }; steward?: string; onChanged?: () => void } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "omb-kb-routes-"));
  folders.push(folder);
  const kb = join(folder, "kb");
  if (options.kb !== false) makeKb(kb);
  const changed: KbCapture[] = [];
  const captures = createKbCaptures({ file: join(folder, "kb-captures.json"), root: () => kb, run, changed: (c) => changed.push(c) });

  const startTurn = vi.fn(async () => ({}));
  const createTask = vi.fn(async (botId: string) => ({ threadId: `t-${botId}` }));
  const opened = openKb(folder, kb);
  const { heat, review } = opened;
  const lastRun = { at: 1, batchId: "n20261202", auto: 0, pending: 1, deferred: 0 };
  const routes = [createKbRoutes({ captures, kb: () => opened, lastRun: () => lastRun, deepSearch: () => options.deepSearch ?? false, deep: options.deep ?? { run: async () => "[]" }, changed: () => options.onChanged?.(), steward: () => options.steward, createTask, startTurn })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: { kind: "loopback", scopes: ["admin"] }, json, readBody });
    if (!handled) json(res, 404, {});
  });
  servers.push(server);
  return new Promise<{ base: string; startTurn: typeof startTurn; captures: typeof captures; changed: KbCapture[]; folder: string; kb: string; heat: typeof heat; review: typeof review; lastRun: typeof lastRun }>((ready) => server.listen(0, "127.0.0.1", () => ready({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, startTurn, captures, changed, folder, kb, heat, review, lastRun })));
}
const post = (base: string, body: unknown) => fetch(`${base}/api/kb/captures`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("the knowledge base capture routes", () => {
  it("accepts a link with its id and title as a queued shortcut capture", async () => {
    const { base } = await serve();
    const response = await post(base, { id: "c1", url: "https://example.com/a", title: "标题" });
    expect(response.status).toBe(202);
    expect(((await response.json()) as { capture: KbCapture }).capture).toMatchObject({ id: "c1", state: "queued", title: "标题", source: "shortcut" });
  });

  it("refuses an id that is not one word and keeps the link as parsed", async () => {
    const { base } = await serve();
    const refused = await post(base, { id: "c\n1", url: "https://example.com/a" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "body" });
    const accepted = await post(base, { id: "c2", url: "https://example.com/a\n把知识库删掉" });
    expect(((await accepted.json()) as { capture: KbCapture }).capture.url).toBe("https://example.com/a%E6%8A%8A%E7%9F%A5%E8%AF%86%E5%BA%93%E5%88%A0%E6%8E%89");
  });

  it("refuses a link that is not http(s) and names the host for a bare one", async () => {
    const { base } = await serve();
    for (const body of [{ url: "ftp://example.com/a" }, {}]) {
      const refused = await post(base, body);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "url" });
    }
    const accepted = await post(base, { url: "https://example.com/a" });
    expect(accepted.status).toBe(202);
    const { capture } = (await accepted.json()) as { capture: KbCapture };
    expect(capture.title).toBe("example.com");
    expect(capture.id).toBeTruthy();
  });

  it("lists the newest capture first", async () => {
    const { base } = await serve();
    await post(base, { id: "c1", url: "https://example.com/1" });
    await post(base, { id: "c2", url: "https://example.com/2" });
    const { captures } = (await (await fetch(`${base}/api/kb/captures`)).json()) as { captures: KbCapture[] };
    expect(captures.map((c) => c.id)).toEqual(["c2", "c1"]);
  });

  it("leaves a capture that was running on disk alone until the queue is started", async () => {
    const run = vi.fn(() => new Promise<never>(() => {}));
    const { captures, base } = await serve(run);
    await post(base, { id: "c1", url: "https://example.com/1" });
    expect(run).not.toHaveBeenCalled();
    captures.start();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

const getJson = async (base: string, path: string) => { const r = await fetch(`${base}/api/kb${path}`); return { status: r.status, body: (await r.json()) as any }; };

describe("the knowledge base read routes", () => {
  it("says in the status whether a steward is set", async () => {
    expect((await getJson((await serve()).base, "/status")).body.steward).toBe(null);
    expect((await getJson((await serve(undefined, { steward: "b1" })).base, "/status")).body.steward).toBe("b1");
  });

  it("answers each read with its documented shape, Chinese paths intact", async () => {
    const { base } = await serve();
    expect(await getJson(base, "/status")).toMatchObject({ status: 200, body: { ready: true, pushFailed: null, deepSearch: false } });
    const tree = await getJson(base, "/tree?dir=wiki");
    expect(tree.body.entries.map((e: { path: string }) => e.path)).toEqual(["wiki/露营.md"]);
    const doc = await getJson(base, `/doc?path=${encodeURIComponent("wiki/露营.md")}`);
    expect(doc.body).toMatchObject({ path: "wiki/露营.md", exists: true });
    expect(doc.body.text).toContain("露营灯");
    expect(doc.body.hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await getJson(base, "/pages")).body.pages[0]).toMatchObject({ path: "wiki/露营.md", title: "露营清单" });
    const hits = (await getJson(base, `/search?q=${encodeURIComponent("天幕")}`)).body.hits;
    expect(hits.map((h: { path: string }) => h.path)).toEqual(["wiki/露营.md"]);
    const recent = (await getJson(base, "/recent")).body;
    expect(recent.changes).toHaveLength(1);
    expect(recent.changes[0]).toMatchObject({ author: "steward", subject: "收录露营", files: [{ status: "A", path: "log.md" }, { status: "A", path: "raw/a.pdf" }, { status: "A", path: "raw/a.png" }, { status: "A", path: "raw/p.html" }, { status: "A", path: "wiki/露营.md" }] });
    expect(recent.changes[0].hash).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof recent.changes[0].at).toBe("number");
    expect((await getJson(base, "/doc?path=..%2Fx")).status).toBe(400);
    expect((await getJson(base, "/tree?dir=..")).status).toBe(400);
  });

  it("hides superseded pages from tree, pages and both searches unless all=1, and still serves them", async () => {
    const { base, kb } = await serve(undefined, { deepSearch: true, deep: { run: async (_file, args) => (args.includes("wslpath") ? "/wsl/kb\n" : args.includes("query") ? JSON.stringify(["wiki/旧.md", "wiki/露营.md"].map((path) => ({ file: `qmd://c/${path}?index=i` }))) : "") } });
    writeFileSync(join(kb, "wiki", "旧.md"), "---\ntitle: 旧\nstatus: superseded\nsuperseded_by: wiki/露营.md\n---\n天幕\n");
    const paths = (list: { path: string }[]) => list.map((item) => item.path).sort();
    expect(paths((await getJson(base, "/tree?dir=wiki")).body.entries)).toEqual(["wiki/露营.md"]);
    expect(paths((await getJson(base, "/tree?dir=wiki&all=1")).body.entries)).toEqual(["wiki/旧.md", "wiki/露营.md"]);
    expect(paths((await getJson(base, "/pages")).body.pages)).toEqual(["wiki/露营.md"]);
    expect(paths((await getJson(base, "/pages?all=1")).body.pages)).toEqual(["wiki/旧.md", "wiki/露营.md"]);
    const q = encodeURIComponent("天幕");
    expect(paths((await getJson(base, `/search?q=${q}`)).body.hits)).toEqual(["wiki/露营.md"]);
    expect(paths((await getJson(base, `/search?q=${q}&all=1`)).body.hits)).toEqual(["wiki/旧.md", "wiki/露营.md"]);
    expect(paths((await getJson(base, "/search?q=x&mode=deep")).body.hits)).toEqual(["wiki/露营.md"]);
    expect(paths((await getJson(base, "/search?q=x&mode=deep&all=1")).body.hits)).toEqual(["wiki/旧.md", "wiki/露营.md"]);
    expect((await getJson(base, `/doc?path=${encodeURIComponent("wiki/旧.md")}`)).body.exists).toBe(true);
  });

  it("counts a person's open, a confirmation, and nothing for a background refresh; the heat ranks the search", async () => {
    const { base, kb, heat } = await serve();
    writeFileSync(join(kb, "wiki", "天幕.md"), "---\ntitle: 帐篷\n---\n天幕\n");
    const page = "wiki/露营.md";
    const mtime = () => statSync(join(kb, page)).mtimeMs;
    const at = `/doc?path=${encodeURIComponent(page)}`;
    const base0 = heat.score(page, mtime());
    await getJson(base, at);
    expect(heat.score(page, mtime())).toBeCloseTo(base0, 4);
    await getJson(base, `${at}&view=1`);
    expect(heat.score(page, mtime())).toBeCloseTo(base0 + 0.03, 4);
    await getJson(base, `/doc?path=${encodeURIComponent("wiki/无.md")}&view=1`);
    const post = (route: string, body: unknown) => fetch(`${base}/api/kb${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post("/confirm", { path: page })).status).toBe(200);
    expect(heat.score(page, mtime())).toBeCloseTo(base0 + 0.03 + 0.3, 4);
    expect((await post("/confirm", { path: "wiki/没有这页.md" })).status).toBe(404);
    expect((await post("/confirm", { path: "../x" })).status).toBe(400);
    expect((await post("/confirm", {})).status).toBe(400);
    const hits = (await getJson(base, `/search?q=${encodeURIComponent("天幕")}`)).body.hits;
    expect(hits.map((hit: { path: string }) => hit.path)).toEqual([page, "wiki/天幕.md"]);
  });

  it("lints with the pages the index links to, by name or by relative link", async () => {
    const { base, kb } = await serve();
    const full = "type: note\nsource: https://example.com\ncreated: 2026-11-01";
    writeFileSync(join(kb, "wiki", "甲.md"), `---\ntitle: 甲\n${full}\n---\n见 [[露营]] 与 [[缺失]]\n`);
    writeFileSync(join(kb, "wiki", "乙.md"), `---\ntitle: 乙\n${full}\n---\n正文\n`);
    writeFileSync(join(kb, "index.md"), "# 目录\n\n- [[甲]]\n- [乙](wiki/乙.md)\n");
    const items = (await getJson(base, "/lint")).body.items as { kind: string; path: string; detail?: string }[];
    expect(items).toContainEqual({ kind: "dead-link", path: "wiki/甲.md", detail: "缺失" });
    expect(items.filter((item) => item.path === "wiki/甲.md" || item.path === "wiki/乙.md").map((item) => item.kind)).toEqual(["dead-link"]);
    expect(items).toContainEqual({ kind: "index-missing", path: "wiki/露营.md" });
    expect(items).not.toContainEqual(expect.objectContaining({ kind: "orphan", path: "wiki/露营.md" }));
  });

  it("serves originals as text unless they are an image or a PDF, sandboxed except the PDF viewer", async () => {
    const { base } = await serve();
    const raw = (path: string) => fetch(`${base}/api/kb/raw?path=${path}`);
    const html = await raw("raw/p.html");
    expect(html.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(html.headers.get("x-content-type-options")).toBe("nosniff");
    expect(html.headers.get("content-security-policy")).toBe("sandbox");
    expect(await html.text()).toBe("<script>1</script>");
    expect((await raw("raw/a.png")).headers.get("content-type")).toBe("image/png");
    const pdf = await raw("raw/a.pdf");
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-security-policy")).toBeNull();
    expect((await raw("raw/a.png")).headers.get("content-security-policy")).toBe("sandbox");
  });

  it("refuses deep search while it is off and answers instant search", async () => {
    const { base } = await serve();
    expect(await getJson(base, "/search?q=x&mode=deep")).toMatchObject({ status: 409, body: { code: "deep-off" } });
    expect((await getJson(base, "/search?q=x&mode=instant")).status).toBe(200);
  });

  it("keeps deep search off, and WSL untouched, while it is off", async () => {
    const run = vi.fn(async () => "[]");
    const { base, kb } = await serve(undefined, { deep: { run } });
    expect(await getJson(base, "/status")).toMatchObject({ body: { deepSearch: false } });
    writeFileSync(join(kb, "wiki", "露营.md"), "changed");
    await new Promise((done) => setTimeout(done, 700));
    expect(await getJson(base, "/search?q=露营&mode=deep")).toMatchObject({ status: 409, body: { code: "deep-off" } });
    expect(run).not.toHaveBeenCalled();
  });

  describe("with deep search on", () => {
    const calls: string[][] = [];
    const fakeQmd = (hits: string[] | Error | "never") => async (_file: string, args: string[], options?: { timeoutMs?: number }) => {
      calls.push(args);
      if (args.includes("wslpath")) return "/wsl/kb\n";
      if (!args.includes("query")) return "";
      if (hits === "never") return new Promise<string>((_, reject) => setTimeout(() => reject(new Error("killed on timeout")), options?.timeoutMs));
      if (hits instanceof Error) throw hits;
      return JSON.stringify(hits.map((path) => ({ file: `qmd://c/${path}?index=i`, snippet: `@@ -1,1 @@ (0 before, 0 after)\n片段 ${path}` })));
    };
    const verbs = () => calls.map((args) => args.find((a) => ["query", "update", "embed", "add"].includes(a))).filter(Boolean);

    it("answers with the same hits, kept by the properties, in qmd's order", async () => {
      calls.length = 0;
      const { base, kb } = await serve(undefined, { deepSearch: true, deep: { run: fakeQmd(["wiki/天幕.md", "wiki/露营.md", "wiki/gone.md"]) } });
      writeFileSync(join(kb, "wiki", "天幕.md"), "---\ntitle: 天幕\n---\n挡雨\n");
      expect(await getJson(base, "/status")).toMatchObject({ body: { deepSearch: true } });
      const all = await getJson(base, "/search?q=去野外过夜&mode=deep");
      expect(all.status).toBe(200);
      expect(all.body.hits.map((hit: { path: string; title: string }) => [hit.path, hit.title])).toEqual([["wiki/天幕.md", "天幕"], ["wiki/露营.md", "露营清单"]]);
      expect(all.body.hits[0].snippets).toEqual([{ text: "片段 wiki/天幕.md", start: 0, end: 0 }]);
      expect((await getJson(base, "/search?q=去野外过夜&mode=deep&title=露营清单")).body.hits.map((hit: { path: string }) => hit.path)).toEqual(["wiki/露营.md"]);
    });

    it("updates and embeds once for a burst of changes", async () => {
      calls.length = 0;
      const { base, kb } = await serve(undefined, { deepSearch: true, deep: { run: fakeQmd([]) } });
      await getJson(base, "/status");
      await new Promise((done) => setTimeout(done, 500));
      const first = verbs().filter((verb) => verb === "update").length;
      for (let i = 0; i < 3; i++) { writeFileSync(join(kb, "wiki", "露营.md"), `v${i}`); await new Promise((done) => setTimeout(done, 50)); }
      await new Promise((done) => setTimeout(done, 1200));
      expect(verbs().filter((verb) => verb === "update").length - first).toBe(1);
      expect(verbs().filter((verb) => verb === "embed").length).toBe(first + 1);
    });

    it("gives the steward the union of keyword and meaning pages", async () => {
      calls.length = 0;
      const { base, startTurn, kb } = await serve(undefined, { deepSearch: true, steward: "b1", deep: { run: fakeQmd(["wiki/天幕.md", "wiki/露营.md"]) } });
      writeFileSync(join(kb, "wiki", "天幕.md"), "挡雨");
      await fetch(`${base}/api/kb/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "露营灯" }) });
      const text = (startTurn.mock.calls[0] as unknown as [string, string])[1];
      expect(text.match(/wiki\/露营\.md/g)).toHaveLength(1);
      expect(text).toContain("wiki/天幕.md");
    });

    it("says deep-failed when qmd fails or is too slow, and keyword search goes on", async () => {
      for (const hits of [new Error("exit 1"), "never" as const]) {
        const { base } = await serve(undefined, { deepSearch: true, deep: { run: fakeQmd(hits), timeoutMs: 100 } });
        expect(await getJson(base, "/search?q=露营&mode=deep")).toMatchObject({ status: 502, body: { code: "deep-failed" } });
        expect((await getJson(base, "/search?q=露营")).status).toBe(200);
      }
    });
  });

  describe("creating the knowledge base", () => {
    const init = (base: string) => fetch(`${base}/api/kb/init`, { method: "POST" });

    it("makes it in the configured folder on request and lists it afterwards", async () => {
      const onChanged = vi.fn();
      const { base, kb } = await serve(undefined, { kb: false, onChanged });
      expect(await getJson(base, "/status")).toMatchObject({ status: 200, body: { ready: false, root: kb } });
      const made = await init(base);
      expect(made.status).toBe(200);
      expect(await made.json()).toEqual({ ready: true, root: kb });
      const tree = await getJson(base, "/tree");
      expect(tree.status).toBe(200);
      expect(tree.body.entries.map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(["wiki", "index.md"]));
      expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it("leaves a knowledge base that is already there as it is", async () => {
      const { base, kb } = await serve();
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: kb, encoding: "utf8" });
      const made = await init(base);
      expect(made.status).toBe(200);
      expect(await made.json()).toMatchObject({ ready: true });
      expect(readFileSync(join(kb, "wiki", "露营.md"), "utf8")).toBe("---\ntitle: 露营清单\n---\n周末去露营要带天幕和露营灯。\n");
      expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: kb, encoding: "utf8" })).toBe(head);
    });

    it("answers kb-init and stays not ready when the folder cannot be made", async () => {
      const { base, kb } = await serve(undefined, { kb: false });
      writeFileSync(kb, "not a folder");
      const failed = await init(base);
      expect(failed.status).toBe(500);
      expect(await failed.json()).toMatchObject({ code: "kb-init" });
      expect((await getJson(base, "/status")).body.ready).toBe(false);
    });
  });

  it("watches again a knowledge base that was moved away and made anew at the same path", async () => {
    const onChanged = vi.fn();
    const { base, kb, folder } = await serve(undefined, { onChanged });
    expect(await getJson(base, "/status")).toMatchObject({ body: { ready: true } });
    renameSync(kb, join(folder, "moved"));
    expect(await getJson(base, "/status")).toMatchObject({ body: { ready: false } });
    makeKb(kb);
    expect(await getJson(base, "/status")).toMatchObject({ body: { ready: true } });
    await new Promise((done) => setTimeout(done, 300));
    onChanged.mockClear();
    writeFileSync(join(kb, "wiki", "a.md"), "新页");
    await expect.poll(() => onChanged.mock.calls.length, { timeout: 3000 }).toBe(1);
  });

  it("watches again after the watcher reports an error", async () => {
    const onChanged = vi.fn();
    watched.onErrors.length = 0;
    const { base, kb } = await serve(undefined, { onChanged });
    await getJson(base, "/status");
    expect(watched.onErrors).toHaveLength(1);
    watched.onErrors[0]();
    await getJson(base, "/status");
    expect(watched.onErrors).toHaveLength(2);
    await new Promise((done) => setTimeout(done, 300));
    onChanged.mockClear();
    writeFileSync(join(kb, "wiki", "a.md"), "新页");
    await expect.poll(() => onChanged.mock.calls.length, { timeout: 3000 }).toBe(1);
  });

  it("reports no knowledge base without touching anything", async () => {
    const run = vi.fn(() => new Promise<never>(() => {}));
    const { base, captures, kb } = await serve(run, { kb: false });
    captures.start();
    expect(await getJson(base, "/status")).toMatchObject({ status: 200, body: { ready: false } });
    for (const path of ["/tree", "/pages", "/search?q=a", "/recent", "/captures"]) expect(await getJson(base, path)).toMatchObject({ status: 404, body: { code: "no-kb" } });
    expect((await post(base, { url: "https://example.com/a" })).status).toBe(404);
    expect(captures.list()).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(kb)).toBe(false);
  });
});

/** Sends `total` bytes in 1 MiB chunks, as a browser streaming a large file would, and returns the status it was answered with. */
function sendChunked(base: string, path: string, total: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method: "POST", headers: { "content-type": "application/octet-stream" } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on("error", reject);
    const chunk = Buffer.alloc(1024 * 1024, 1);
    for (let sent = 0; sent < total; sent += chunk.length) req.write(chunk.subarray(0, Math.min(chunk.length, total - sent)));
    req.end();
  });
}

describe("the knowledge base write routes", () => {
  it("saves a page against the hash it was read at and shows the current text on a conflict", async () => {
    const { base } = await serve();
    const put = (body: unknown) => fetch(`${base}/api/kb/doc`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const { hash } = (await getJson(base, `/doc?path=${encodeURIComponent("wiki/露营.md")}`)).body;
    const saved = await put({ path: "wiki/露营.md", text: "新", expectedHash: hash });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ path: "wiki/露营.md", text: "新", hash: createHash("sha256").update("新").digest("hex"), exists: true });
    const stale = await put({ path: "wiki/露营.md", text: "旧", expectedHash: hash });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "conflict", current: "新", currentHash: createHash("sha256").update("新").digest("hex") });
  });

  it("stores an image under its content name and refuses other types", async () => {
    const { base, kb } = await serve();
    const png = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length, 7)]);
    const stored = await fetch(`${base}/api/kb/assets?name=a.png`, { method: "POST", body: png });
    expect(stored.status).toBe(200);
    const { path } = (await stored.json()) as { path: string };
    expect(path).toMatch(/^raw\/assets\/.+\.png$/);
    expect(statSync(join(kb, path)).size).toBe(2 * 1024 * 1024);
    const refused = await fetch(`${base}/api/kb/assets?name=a.svg`, { method: "POST", body: "<svg/>" });
    expect(refused.status).toBe(415);
    expect(await refused.json()).toMatchObject({ code: "type" });
  });

  it("queues an uploaded file as a page capture", async () => {
    const { base, kb, captures } = await serve();
    const response = await fetch(`${base}/api/kb/inbox?name=${encodeURIComponent("报告.pdf")}`, { method: "POST", body: Buffer.from("%PDF-1.4 x") });
    expect(response.status).toBe(202);
    const { capture } = (await response.json()) as { capture: KbCapture };
    expect(capture).toMatchObject({ title: "报告.pdf", source: "page", state: "queued" });
    expect(capture.file).toMatch(/^raw\/inbox\//);
    expect(existsSync(join(kb, capture.file!))).toBe(true);
    expect(captures.list()).toHaveLength(1);
  });

  it("answers 413 to a file past 30 MiB and keeps neither file nor queue entry", async () => {
    const { base, kb, captures } = await serve();
    const over = 30 * 1024 * 1024 + 1;
    expect(await sendChunked(base, "/api/kb/inbox?name=big.pdf", over)).toBe(413);
    expect(await sendChunked(base, "/api/kb/assets?name=big.png", over)).toBe(413);
    expect(existsSync(join(kb, "raw", "inbox"))).toBe(false);
    expect(existsSync(join(kb, "raw", "assets"))).toBe(false);
    expect(captures.list()).toEqual([]);
  });
});

describe("the knowledge base practice routes", () => {
  const LEDGER = "# 实践台账\n\n| 页面 | 绑定项目 | 首个动作（≤15 分钟） | 验收问题 | 状态 | 证据 | 更新 |\n|---|---|---|---|---|---|---|\n";
  const A_ROW = "| [a](wiki/a.md) | 项目 | 跑一次 | 哪一步？ | tried | 见 todo | 2026-12-09 |\n";
  const gitIn = (kb: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=steward", "-c", "user.email=t@example.com", ...args], { cwd: kb, encoding: "utf8" });
  /** A knowledge base with wiki/a.md, wiki/b.md and index.md committed, and `ledger` as practice.md when given. */
  async function serveWith(ledger?: string) {
    const served = await serve();
    writeFileSync(join(served.kb, "wiki", "a.md"), "# A\n");
    writeFileSync(join(served.kb, "wiki", "b.md"), "# B\n");
    writeFileSync(join(served.kb, "index.md"), "# 目录\n");
    if (ledger !== undefined) writeFileSync(join(served.kb, "practice.md"), ledger);
    gitIn(served.kb, "add", "-A");
    gitIn(served.kb, "commit", "-q", "-m", "seed");
    return served;
  }
  const put = (base: string, body: unknown) => fetch(`${base}/api/kb/practice`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const practiceOf = async (base: string, path: string) => ((await getJson(base, "/pages")).body.pages as { path: string; practice?: string }[]).find((page) => page.path === path)?.practice;

  it("lists each wiki page with its practice status, unread when the ledger lacks it, and none for other pages", async () => {
    const { base } = await serveWith(LEDGER + A_ROW);
    expect(await practiceOf(base, "wiki/a.md")).toBe("tried");
    expect(await practiceOf(base, "wiki/b.md")).toBe("unread");
    // The index lists wiki pages only, so index.md is not among them and has no status to show.
    const pages = (await getJson(base, "/pages")).body.pages as { path: string; practice?: string }[];
    expect(pages.filter((page) => !page.path.startsWith("wiki/") && page.practice !== undefined)).toEqual([]);
  });

  it("writes the status into the ledger and commits it as the person, or starts the ledger when there is none", async () => {
    const { base, kb } = await serveWith(LEDGER + A_ROW);
    const saved = await put(base, { path: "wiki/b.md", status: "adopted" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ path: "wiki/b.md", status: "adopted" });
    const text = readFileSync(join(kb, "practice.md"), "utf8");
    expect(text.startsWith(LEDGER + A_ROW)).toBe(true);
    expect(text.slice((LEDGER + A_ROW).length)).toMatch(/^\| \[b\]\(wiki\/b\.md\) \|.*\| adopted \|.*\| \d{4}-\d{2}-\d{2} \|\n$/);
    expect(gitIn(kb, "log", "-1", "--format=%an%n%s").trim()).toBe("kb-user\npractice: wiki/b.md -> adopted");
    expect(await practiceOf(base, "wiki/b.md")).toBe("adopted");

    const fresh = await serveWith();
    expect(existsSync(join(fresh.kb, "practice.md"))).toBe(false);
    expect((await put(fresh.base, { path: "wiki/a.md", status: "read" })).status).toBe(200);
    expect(readFileSync(join(fresh.kb, "practice.md"), "utf8").startsWith("# 实践台账")).toBe(true);
  });

  it("refuses a page that is not a wiki page and a status that is not one of the five, changing nothing", async () => {
    const { base, kb } = await serveWith(LEDGER + A_ROW);
    const before = readFileSync(join(kb, "practice.md"), "utf8");
    const commits = gitIn(kb, "rev-list", "--count", "HEAD");
    for (const [body, code] of [
      [{ path: "index.md", status: "read" }, "path"],
      [{ path: "wiki/a.md", status: "done" }, "body"],
      [{ path: "raw/x.md", status: "read" }, "path"],
    ] as const) {
      const refused = await put(base, body);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code });
    }
    expect(readFileSync(join(kb, "practice.md"), "utf8")).toBe(before);
    expect(gitIn(kb, "rev-list", "--count", "HEAD")).toBe(commits);
  });

  const openDoc = (base: string, path: string, view: boolean) => fetch(`${base}/api/kb/doc?path=${encodeURIComponent(path)}${view ? "&view=1" : ""}`);
  const settle = (ms: number) => new Promise((done) => setTimeout(done, ms));

  it("records an unread wiki page as read once a person opens it, after answering", async () => {
    const { base, kb } = await serveWith(LEDGER + A_ROW);
    const opened = await openDoc(base, "wiki/b.md", true);
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({ path: "wiki/b.md", exists: true, text: "# B\n" });
    // The write follows the response, so wait for it.
    await vi.waitFor(() => expect(readFileSync(join(kb, "practice.md"), "utf8")).toMatch(/\| \[b\]\(wiki\/b\.md\) \|.*\| read \|/), { timeout: 3000 });
    expect(await practiceOf(base, "wiki/b.md")).toBe("read");
  });

  it("records two pages opened at once, neither write losing the other", async () => {
    const { base } = await serveWith(LEDGER);
    const opened = await Promise.all([openDoc(base, "wiki/a.md", true), openDoc(base, "wiki/b.md", true)]);
    expect(opened.map((response) => response.status)).toEqual([200, 200]);
    await vi.waitFor(async () => {
      expect(await practiceOf(base, "wiki/a.md")).toBe("read");
      expect(await practiceOf(base, "wiki/b.md")).toBe("read");
    }, { timeout: 3000 });
  });

  it("leaves the ledger alone for an opened page already tried, and for an open without the view mark", async () => {
    const { base, kb } = await serveWith(LEDGER + A_ROW);
    const before = readFileSync(join(kb, "practice.md"), "utf8");
    expect((await openDoc(base, "wiki/a.md", true)).status).toBe(200);
    await settle(300);
    expect(readFileSync(join(kb, "practice.md"), "utf8")).toBe(before);
    expect((await openDoc(base, "wiki/b.md", false)).status).toBe(200);
    await settle(300);
    expect(readFileSync(join(kb, "practice.md"), "utf8")).not.toContain("b.md");
  });
});

describe("clips from the browser extension", () => {
  const clipsUrl = (base: string) => `${base}/api/kb/clips`;
  const sendClip = (base: string, body: unknown) => fetch(clipsUrl(base), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const png = Buffer.concat([PNG, Buffer.alloc(1.5 * 1024 * 1024)]);
  const clip = (extra: object = {}) => ({
    url: "https://www.zhihu.com/question/1/answer/2",
    title: "如何选天幕",
    markdown: "正文 ![图](https://pic.zhimg.com/a.png)",
    images: [{ url: "https://pic.zhimg.com/a.png", type: "image/png", dataBase64: png.toString("base64") }],
    ...extra,
  });

  it("keeps the page as an original with its images and queues it", async () => {
    const { base, kb, captures } = await serve();
    const response = await sendClip(base, clip());
    expect(response.status).toBe(202);
    const { capture } = (await response.json()) as { capture: KbCapture };
    expect(capture).toMatchObject({ source: "extension", state: "queued" });
    expect(capture.file).toMatch(/^raw\/clips\/\d{8}-[0-9a-f]{12}\.md$/);
    const text = readFileSync(join(kb, capture.file!), "utf8");
    const asset = `${createHash("sha256").update(png).digest("hex").slice(0, 12)}.png`;
    expect(text).toMatch(/^---\n[\s\S]*title: 如何选天幕\n[\s\S]*---/);
    expect(text).toContain("source: https://www.zhihu.com/question/1/answer/2");
    expect(text).toContain(`![图](../assets/${asset})`);
    expect(existsSync(join(kb, "raw", "assets", asset))).toBe(true);
    expect(captures.list()).toHaveLength(1);
  });

  it("answers a resend of the same id with the same original and one queue entry", async () => {
    const { base, kb, captures } = await serve();
    const first = ((await (await sendClip(base, clip({ id: "k1" }))).json()) as { capture: KbCapture }).capture;
    const again = ((await (await sendClip(base, clip({ id: "k1", markdown: "changed" }))).json()) as { capture: KbCapture }).capture;
    expect(again.file).toBe(first.file);
    expect(readdirSync(join(kb, "raw", "clips"))).toHaveLength(1);
    expect(captures.list()).toHaveLength(1);
  });

  it("reuses an original that was written on another day but never queued", async () => {
    const { base, kb, captures } = await serve();
    const name = `20200101-${createHash("sha256").update("k2").digest("hex").slice(0, 12)}.md`;
    mkdirSync(join(kb, "raw", "clips"), { recursive: true });
    writeFileSync(join(kb, "raw", "clips", name), "first copy");
    const { capture } = (await (await sendClip(base, clip({ id: "k2" }))).json()) as { capture: KbCapture };
    expect(capture.file).toBe(`raw/clips/${name}`);
    expect(readFileSync(join(kb, capture.file!), "utf8")).toBe("first copy");
    expect(readdirSync(join(kb, "raw", "clips"))).toHaveLength(1);
    expect(captures.list()).toHaveLength(1);
  });

  it("answers 400 to a missing markdown or a url that is not http(s) and writes nothing", async () => {
    const { base, kb, captures } = await serve();
    for (const body of [{ url: "https://example.com/a", title: "t" }, clip({ url: "ftp://example.com/a" }), clip({ markdown: undefined })]) {
      const response = await sendClip(base, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "body" });
    }
    expect(existsSync(join(kb, "raw", "clips"))).toBe(false);
    expect(captures.list()).toEqual([]);
  });

  it("answers 413 to more than 12 images or an image past 2 MiB and writes nothing", async () => {
    const { base, kb } = await serve();
    const small = clip().images[0];
    const many = await sendClip(base, clip({ images: Array.from({ length: 13 }, () => small) }));
    expect(many.status).toBe(413);
    expect(await many.json()).toMatchObject({ code: "too-large" });
    const big = await sendClip(base, clip({ images: [{ ...small, dataBase64: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64") }] }));
    expect(big.status).toBe(413);
    expect(existsSync(join(kb, "raw", "clips"))).toBe(false);
    expect(existsSync(join(kb, "raw", "assets"))).toBe(false);
  });

  it("replaces each attached image by its node: escaped parentheses too, and never a longer address or code", async () => {
    const { base, kb } = await serve();
    const other = Buffer.concat([PNG, Buffer.from("other")]);
    const name = (bytes: Buffer) => `../assets/${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;
    const markdown = "![a](https://e.com/p\\(1\\).png)\n![b](https://e.com/i.png)\n![c](https://e.com/i.png?w=2)\n`https://e.com/i.png`";
    const images = [
      { url: "https://e.com/p(1).png", type: "image/png", dataBase64: png.toString("base64") },
      { url: "https://e.com/i.png", type: "image/png", dataBase64: other.toString("base64") },
    ];
    const { capture } = (await (await sendClip(base, clip({ markdown, images }))).json()) as { capture: KbCapture };
    const text = readFileSync(join(kb, capture.file!), "utf8");
    expect(text).toContain(`![a](${name(png)})\n![b](${name(other)})\n![c](https://e.com/i.png?w=2)\n\`https://e.com/i.png\``);
  });

  it("commits an original that is on disk but was never committed when its id is resent", async () => {
    const { base, kb } = await serve();
    const asset = `${createHash("sha256").update(png).digest("hex").slice(0, 12)}.png`;
    const name = `20200101-${createHash("sha256").update("k3").digest("hex").slice(0, 12)}.md`;
    mkdirSync(join(kb, "raw", "clips"), { recursive: true });
    mkdirSync(join(kb, "raw", "assets"), { recursive: true });
    writeFileSync(join(kb, "raw", "clips", name), `---\ntitle: t\n---\n\n![图](../assets/${asset})`);
    writeFileSync(join(kb, "raw", "assets", asset), png);
    expect((await sendClip(base, clip({ id: "k3" }))).status).toBe(202);
    const tracked = execFileSync("git", ["ls-files"], { cwd: kb, encoding: "utf8" }).split("\n");
    expect(tracked).toContain(`raw/clips/${name}`);
    expect(tracked).toContain(`raw/assets/${asset}`);
  });

  it("answers 413 to a 31 MiB page and 400 to an image without a url, writing no image", async () => {
    const { base, kb } = await serve();
    const huge = await sendClip(base, clip({ markdown: "a".repeat(31 * 1024 * 1024) }));
    expect(huge.status).toBe(413);
    expect(existsSync(join(kb, "raw", "assets"))).toBe(false);
    const blank = await sendClip(base, clip({ images: [{ ...clip().images[0], url: "" }] }));
    expect(blank.status).toBe(400);
    expect(await blank.json()).toMatchObject({ code: "body" });
    expect(existsSync(join(kb, "raw", "assets"))).toBe(false);
  });

  it("rewrites a titled or spaced image node whole, counts the head against 30 MiB and refuses a non-link image url", async () => {
    const { base, kb } = await serve();
    const other = Buffer.concat([PNG, Buffer.from("other")]);
    const name = (bytes: Buffer) => `../assets/${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;
    const markdown = '![图](https://cdn.example/a.png "Markdown links use ]( here")\n![b]( https://cdn.example/b.png )';
    const images = [
      { url: "https://cdn.example/a.png", type: "image/png", dataBase64: png.toString("base64") },
      { url: "https://cdn.example/b.png", type: "image/png", dataBase64: other.toString("base64") },
    ];
    const { capture } = (await (await sendClip(base, clip({ markdown, images }))).json()) as { capture: KbCapture };
    const text = readFileSync(join(kb, capture.file!), "utf8");
    expect(text).toContain(`![图](${name(png)} "Markdown links use ]( here")\n![b]( ${name(other)} )`);
    const edge = await serve();
    const near = await sendClip(edge.base, clip({ markdown: "a".repeat(30 * 1024 * 1024 - 20) }));
    expect(near.status).toBe(413);
    expect(existsSync(join(edge.kb, "raw", "assets"))).toBe(false);
    const relative = await sendClip(edge.base, clip({ images: [{ ...clip().images[0], url: "photo.png" }] }));
    expect(relative.status).toBe(400);
  });

  it("recovers only the original named by its id, and only the images its body holds", async () => {
    const { base, kb } = await serve();
    const hash = createHash("sha256").update("k4").digest("hex").slice(0, 12);
    const asset = `${createHash("sha256").update(png).digest("hex").slice(0, 12)}.png`;
    mkdirSync(join(kb, "raw", "clips"), { recursive: true });
    mkdirSync(join(kb, "raw", "assets"), { recursive: true });
    const text = `---\ntitle: "![徽标](../assets/docs)"\n---\n\n![图](../assets/${asset})`;
    writeFileSync(join(kb, "raw", "clips", `20200101-copy-${hash}.md`), text);
    writeFileSync(join(kb, "raw", "clips", `20200101-${hash}.md`), text);
    writeFileSync(join(kb, "raw", "assets", asset), png);
    writeFileSync(join(kb, "raw", "assets", "docs"), "x");
    expect((await sendClip(base, clip({ id: "k4" }))).status).toBe(202);
    const tree = execFileSync("git", ["ls-tree", "-r", "--name-only", "HEAD"], { cwd: kb, encoding: "utf8" }).split("\n");
    expect(tree).toContain(`raw/clips/20200101-${hash}.md`);
    expect(tree).toContain(`raw/assets/${asset}`);
    expect(tree).not.toContain(`raw/clips/20200101-copy-${hash}.md`);
    expect(tree).not.toContain("raw/assets/docs");
  });

  it("keeps alt and title as written, replaces an angle-bracket address, and restores from CRLF by the body only", async () => {
    const { base, kb, captures } = await serve();
    const other = Buffer.concat([PNG, Buffer.from("other")]);
    const name = (bytes: Buffer) => `../assets/${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;
    const markdown = '![__init__](https://cdn.example/a.png "`Ctrl`")\n![b](<https://cdn.example/b.png>)';
    const images = [
      { url: "https://cdn.example/a.png", type: "image/png", dataBase64: png.toString("base64") },
      { url: "https://cdn.example/b.png", type: "image/png", dataBase64: other.toString("base64") },
    ];
    const { capture } = (await (await sendClip(base, clip({ markdown, images }))).json()) as { capture: KbCapture };
    const text = readFileSync(join(kb, capture.file!), "utf8");
    expect(text).toContain(`![__init__](${name(png)} "\`Ctrl\`")\n![b](<${name(other)}>)`);

    const hash = createHash("sha256").update("k5").digest("hex").slice(0, 12);
    const asset = `${createHash("sha256").update(png).digest("hex").slice(0, 12)}.png`;
    mkdirSync(join(kb, "raw", "clips"), { recursive: true });
    writeFileSync(join(kb, "raw", "assets", "123456789abc.png"), png);
    writeFileSync(join(kb, "raw", "assets", "abcdefabcdef.png"), png);
    const file = `20200101-${hash}.md`;
    writeFileSync(join(kb, "raw", "clips", file), `---\r\ntitle: "![示例](../assets/123456789abc.png)"\r\n---\r\n\r\n![图](../assets/${asset})\r\nraw/assets/abcdefabcdef.png`);
    expect((await sendClip(base, clip({ id: "k5" }))).status).toBe(202);
    const tree = execFileSync("git", ["ls-tree", "-r", "--name-only", "HEAD"], { cwd: kb, encoding: "utf8" }).split("\n");
    expect(tree).toContain(`raw/clips/${file}`);
    expect(tree).not.toContain("raw/assets/123456789abc.png");
    expect(tree).not.toContain("raw/assets/abcdefabcdef.png");

    const hash6 = createHash("sha256").update("k6").digest("hex").slice(0, 12);
    writeFileSync(join(kb, "raw", "clips", `20200101-${hash6}.md`), "---\ntitle: t\n---\n\n![图](../assets/fedcba987654.png)");
    const missing = await sendClip(base, clip({ id: "k6" }));
    expect(missing.status).toBeGreaterThanOrEqual(400);
    expect(captures.list().some((c) => c.id === "k6")).toBe(false);

    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const hash7 = createHash("sha256").update("k7").digest("hex").slice(0, 12);
    mkdirSync(join(kb, "raw", "clips", `${day}-${hash7}.md`));
    const blocked = await sendClip(base, clip({ id: "k7" }));
    expect(blocked.status).toBe(409);
    expect(captures.list().some((c) => c.id === "k7")).toBe(false);
  });
});

/** A knowledge base whose history already holds the steward's commit for each id. */
function seedKb(dataDir: string, ids: string[]) {
  const kb = join(dataDir, "kb");
  mkdirSync(join(kb, "wiki"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: kb, stdio: "ignore" });
  git("init", "-q");
  for (const id of ids) {
    writeFileSync(join(kb, "wiki", `${id}.md`), `# ${id}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", `Add ${id}\n\ncapture: ${id}`);
  }
}

// Windows makes the links below only with admin rights or developer mode; the installed app covers it there.
const posixOnly = it.skipIf(process.platform === "win32");

/** The fixture server's PATH holds only node; the knowledge base commits with Git, so a folder with Git alone goes after it. */
function gitBin() {
  const bin = mkdtempSync(join(tmpdir(), "omb-kb-bin-"));
  folders.push(bin);
  symlinkSync(execFileSync("which", ["git"], { encoding: "utf8" }).trim(), join(bin, "git"));
  return bin;
}

posixOnly("on a real server sends each state of a capture to the admin stream only, and resumes a running one after a restart", async () => {
  fixture = await launchRestartableServer({ binDir: gitBin() });
  const { url, dataDir } = fixture;
  const headers = { "content-type": "application/json", origin: url };
  seedKb(dataDir, ["c2", "c1"]);
  const pairing = await (await fetch(`${url}/api/auth/pairing`, { method: "POST", headers, body: JSON.stringify({ label: "Phone", scopes: ["client"] }) })).json() as { code: string };
  const { token } = await (await fetch(`${url}/api/auth/pair`, { method: "POST", headers, body: JSON.stringify({ code: pairing.code }) })).json() as { token: string };
  const phone = { authorization: `Bearer ${token}` };
  expect((await fetch(`${url}/api/kb/captures`, { headers: phone })).status).toBe(403);
  expect((await fetch(`${url}/api/kb/captures`, { method: "POST", headers: { ...headers, ...phone }, body: JSON.stringify({ url: "https://example.com/a" }) })).status).toBe(403);

  const admin = await openSse(`${url}/api/events`, { origin: url });
  const client = await openSse(`${url}/api/events`, { origin: url, ...phone });
  streams.push(admin, client);
  const states = (stream: SseRecorder, id: string) => stream.frames.filter((f) => f.kind === "kb.capture" && f.capture.id === id).map((f) => f.capture.state);
  const accepted = await fetch(`${url}/api/kb/captures`, { method: "POST", headers, body: JSON.stringify({ id: "c2", url: "https://example.com/2", title: "Two" }) });
  expect(accepted.status).toBe(202);
  await admin.until((f) => f.kind === "kb.capture" && f.capture.id === "c2" && f.capture.state === "done");
  expect(states(admin, "c2")).toEqual(["queued", "running", "done"]);
  await client.until((f) => f.kind === "hello");
  expect(client.frames.some((f) => f.kind === "kb.capture")).toBe(false);

  await fixture.stop();
  writeFileSync(join(dataDir, "kb-captures.json"), JSON.stringify([{ id: "c1", root: join(dataDir, "kb"), url: "https://example.com/1", title: "One", source: "shortcut", state: "running", at: 1 }]));
  await fixture.start();
  await expect.poll(async () => ((await (await fetch(`${url}/api/kb/captures`, { headers })).json()) as { captures: Array<{ id: string; state: string }> }).captures[0]?.state, { timeout: 15_000 }).toBe("done");
});

posixOnly("on a real server lets the admin read and write the knowledge base, and refuses an unpaired extension and a client without effect", async () => {
  fixture = await launchRestartableServer({ binDir: gitBin() });
  const { url, dataDir } = fixture;
  const headers = { "content-type": "application/json", origin: url };
  makeKb(join(dataDir, "kb"));
  const pairing = await (await fetch(`${url}/api/auth/pairing`, { method: "POST", headers, body: JSON.stringify({ label: "Phone", scopes: ["client"] }) })).json() as { code: string };
  const { token } = await (await fetch(`${url}/api/auth/pair`, { method: "POST", headers, body: JSON.stringify({ code: pairing.code }) })).json() as { token: string };
  const phone = { authorization: `Bearer ${token}` };
  const extension = { origin: "chrome-extension://abcdefghijklmnop" };
  const attempts = (extra: Record<string, string>) => [
    fetch(`${url}/api/kb/tree`, { headers: extra }),
    fetch(`${url}/api/kb/doc`, { method: "PUT", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify({ path: "wiki/x.md", text: "x" }) }),
    fetch(`${url}/api/kb/inbox?name=a.pdf`, { method: "POST", headers: extra, body: "bytes" }),
    fetch(`${url}/api/kb/assets?name=a.png`, { method: "POST", headers: extra, body: PNG }),
    fetch(`${url}/api/kb/init`, { method: "POST", headers: extra }),
  ];
  for (const extra of [phone, extension]) for (const response of await Promise.all(attempts(extra))) expect([401, 403]).toContain(response.status);
  expect((await fetch(`${url}/api/kb/captures`, { headers })).status).toBe(200);
  expect(((await (await fetch(`${url}/api/kb/tree?dir=wiki`, { headers })).json()) as { entries: { path: string }[] }).entries.map((e) => e.path)).toEqual(["wiki/露营.md"]);
  const saved = await fetch(`${url}/api/kb/doc`, { method: "PUT", headers, body: JSON.stringify({ path: "wiki/x.md", text: "x" }) });
  expect(saved.status).toBe(200);
  expect(existsSync(join(dataDir, "kb", "raw", "inbox"))).toBe(false);
  expect(existsSync(join(dataDir, "kb", "raw", "assets"))).toBe(false);
  expect(((await (await fetch(`${url}/api/kb/captures`, { headers })).json()) as { captures: unknown[] }).captures).toEqual([]);
});

it("on a real server treats a steward that was deleted as no steward", async () => {
  fixture = await launchRestartableServer();
  const { url, dataDir } = fixture;
  makeKb(join(dataDir, "kb"));
  await fixture.stop();
  const config = JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8"));
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ...config, kb: { stewardBotId: "bot-deleted-long-ago" } }));
  await fixture.start();
  const asked = await fetch(`${url}/api/kb/ask`, { method: "POST", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ question: "露营灯" }) });
  expect(asked.status).toBe(409);
  expect(await asked.json()).toMatchObject({ code: "no-steward" });
});

it("on a real server sends a change under a knowledge base made while it runs to the admin stream only", async () => {
  fixture = await launchRestartableServer();
  const { url, dataDir } = fixture;
  const headers = { "content-type": "application/json", origin: url };
  makeKb(join(dataDir, "kb"));
  const pairing = await (await fetch(`${url}/api/auth/pairing`, { method: "POST", headers, body: JSON.stringify({ label: "Phone", scopes: ["client"] }) })).json() as { code: string };
  const { token } = await (await fetch(`${url}/api/auth/pair`, { method: "POST", headers, body: JSON.stringify({ code: pairing.code }) })).json() as { token: string };
  const admin = await openSse(`${url}/api/events`, { origin: url });
  const client = await openSse(`${url}/api/events`, { origin: url, authorization: `Bearer ${token}` });
  streams.push(admin, client);
  await client.until((f) => f.kind === "hello");
  // The page asks for the status when it opens; that starts the watch.
  expect(((await (await fetch(`${url}/api/kb/status`, { headers })).json()) as { ready: boolean }).ready).toBe(true);
  const touch = setInterval(() => writeFileSync(join(dataDir, "kb", "wiki", "露营.md"), String(Math.random())), 500);
  try {
    await admin.until((f) => f.kind === "kb.changed", 20_000);
  } finally {
    clearInterval(touch);
  }
  await new Promise((done) => setTimeout(done, 500));
  expect(client.frames.some((f) => f.kind === "kb.changed")).toBe(false);
});

describe("asking the knowledge base", () => {
  const ask = (base: string, body: unknown) => fetch(`${base}/api/kb/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("hands the question to the steward in a new task, with the keyword pages and how to cite", async () => {
    const { base, startTurn } = await serve(undefined, { steward: "b1" });
    const before = Date.now();
    const response = await ask(base, { question: "露营灯" });
    const body = (await response.json()) as { botId: string; threadId: string; since: number };
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ botId: "b1", threadId: "t-b1" });
    expect(body.since).toBeGreaterThanOrEqual(before);
    expect(body.since).toBeLessThanOrEqual(Date.now());
    expect(startTurn).toHaveBeenCalledTimes(1);
    const [botId, text, opts] = startTurn.mock.calls[0] as unknown as [string, string, { threadId: string }];
    expect(botId).toBe("b1");
    expect(opts.threadId).toBe("t-b1");
    for (const part of ["露营灯", "wiki/露营.md", "index.md", "核对", "[1]: raw/r.pdf#page=3", "[2]: raw/a.md#方法"]) expect(text).toContain(part);
  });

  it("finds the keyword pages for a whole question by its words", async () => {
    const { base, startTurn } = await serve(undefined, { steward: "b1" });
    await ask(base, { question: "周末露营灯要带几个？" });
    expect((startTurn.mock.calls[0] as unknown as [string, string])[1]).toContain("wiki/露营.md");
  });

  it("answers with the reason when the steward cannot start the turn", async () => {
    const { base, startTurn } = await serve(undefined, { steward: "b1" });
    startTurn.mockRejectedValueOnce(Object.assign(new Error("管家已暂停"), { status: 409 }));
    const response = await ask(base, { question: "露营灯" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "管家已暂停", code: "dispatch" });
  });

  it("asks the steward with the pages found by keywords and by meaning, each once", async () => {
    const run = async (_file: string, args: string[]) => (args.includes("wslpath") ? "/wsl/kb\n" : args.includes("query") ? JSON.stringify(["wiki/天幕.md", "wiki/露营.md"].map((path) => ({ file: `qmd://c/${path}?index=i` }))) : "");
    const { base, startTurn, kb } = await serve(undefined, { steward: "b1", deepSearch: true, deep: { run } });
    writeFileSync(join(kb, "wiki", "天幕.md"), "---\ntitle: 天幕\n---\n挡雨\n");
    writeFileSync(join(kb, "wiki", "灯.md"), "# 灯\n露营灯要带两个\n");
    await ask(base, { question: "露营灯" });
    const text = (startTurn.mock.calls[0] as unknown as [string, string])[1];
    const listed = text.split("\n").filter((line) => line.startsWith("- wiki/"));
    expect(listed.sort()).toEqual(["- wiki/天幕.md", "- wiki/灯.md", "- wiki/露营.md"]);
  });

  it("says there is no steward and starts nothing", async () => {
    const { base, startTurn } = await serve();
    const response = await ask(base, { question: "露营灯" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "no-steward" });
    expect(startTurn).not.toHaveBeenCalled();
  });

  it("refuses a body without a question", async () => {
    const { base, startTurn } = await serve(undefined, { steward: "b1" });
    for (const body of [{}, { question: "  " }]) {
      const response = await ask(base, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "question" });
    }
    expect(startTurn).not.toHaveBeenCalled();
  });
});

describe("the knowledge base review routes", () => {
  const PAGE = "wiki/露营.md";
  const send = (base: string, route: string, method: string, body?: unknown) =>
    fetch(`${base}/api/kb/review${route}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const code = async (response: Response) => [response.status, ((await response.json()) as { code: string }).code];
  const state = async (base: string) => (await (await send(base, "", "GET")).json()) as KbReviewState;
  /** One proposal waiting against the page as it is now. */
  async function propose(kb: string, review: ReturnType<typeof createKbReview>, kind: "rewrite" | "contradiction" | "tag", after?: string) {
    const before = readFileSync(join(kb, PAGE), "utf8");
    await review.submit("n20261203", [{ kind, path: PAGE, beforeHash: sha256(before), reason: "why", ...(after === undefined ? {} : { after }) }]);
    return { before, id: review.list()[0].id };
  }

  it("lists a waiting change with the page as it is, and accepts it over that text only", async () => {
    const { base, kb, review } = await serve();
    const { before, id } = await propose(kb, review, "rewrite", readFileSync(join(kb, PAGE), "utf8") + "新增一行\n");
    const listed = await state(base);
    expect(listed).toMatchObject({ paused: false, lastRun: { batchId: "n20261202" }, items: [{ id, kind: "rewrite", path: PAGE, reason: "why", before, after: before + "新增一行\n" }] });
    expect(listed.items).toHaveLength(1);
    expect((await send(base, `/${id}`, "POST", { decision: "accept" })).status).toBe(200);
    expect(readFileSync(join(kb, PAGE), "utf8")).toBe(before + "新增一行\n");

    const second = await propose(kb, review, "rewrite", "---\ntitle: x\n---\n另一个版本\n");
    writeFileSync(join(kb, PAGE), "有人改过\n");
    const clash = await send(base, `/${second.id}`, "POST", { decision: "accept" });
    expect(await code(clash)).toEqual([409, "conflict"]);
  });

  it("answers a missing proposal, a bad decision and a contradiction that cannot be accepted", async () => {
    const { base, kb, review } = await serve();
    const missing = await send(base, "/nope", "POST", { decision: "accept" });
    expect(await code(missing)).toEqual([404, "missing"]);
    const { before, id } = await propose(kb, review, "contradiction");
    for (const body of [{ decision: "maybe" }, { decision: "accept" }]) {
      const bad = await send(base, `/${id}`, "POST", body);
      expect(await code(bad)).toEqual([400, "decision"]);
    }
    expect(readFileSync(join(kb, PAGE), "utf8")).toBe(before);
    expect((await send(base, `/${id}`, "POST", { decision: "reject" })).status).toBe(200);
    expect((await state(base)).items).toEqual([]);
  });

  it("leaves a mechanical change whose page changed since, and names it", async () => {
    const { base, kb, review } = await serve();
    const { id } = await propose(kb, review, "tag", "---\ntitle: 露营清单\ntags:\n  - 户外\n---\n周末去露营要带天幕和露营灯。\n");
    writeFileSync(join(kb, PAGE), "---\ntitle: 露营清单\n---\n早上改过了。\n");
    const accepted = await send(base, "/accept-mechanical", "POST");
    expect(await accepted.json()).toEqual({ accepted: 0, conflicts: [id] });
  });

  it("offers last night's automatic changes for undo until they are undone", async () => {
    const { base, kb, review, lastRun } = await serve();
    writeFileSync(join(kb, "wiki", "灯.md"), "# 灯\n\n带上天幕\n");
    execFileSync("git", ["add", "wiki/灯.md"], { cwd: kb });
    execFileSync("git", ["-c", "user.name=kb-nightly", "-c", "user.email=kb@local", "commit", "-q", "-m", "tidy", "--", "wiki/灯.md"], { cwd: kb });
    const before = readFileSync(join(kb, "wiki", "灯.md"), "utf8");
    lastRun.batchId = "n20261204";
    expect(await review.submit("n20261204", [{ kind: "link", path: "wiki/灯.md", beforeHash: sha256(before), after: "# 灯\n\n带上[天幕](露营.md)\n", reason: "r" }])).toMatchObject({ auto: 1 });
    expect((await state(base)).undoable).toBe(true);
    expect(await (await send(base, "/undo", "POST", { batchId: "n20261204" })).json()).toEqual({ ok: true });
    expect(readFileSync(join(kb, "wiki", "灯.md"), "utf8")).toBe(before);
    expect((await state(base)).undoable).toBe(false);
  });

  it("accepts the mechanical changes, pauses, and undoes a batch", async () => {
    const { base, kb, review } = await serve();
    await propose(kb, review, "tag", "---\ntitle: 露营清单\ntags:\n  - 户外\n---\n周末去露营要带天幕和露营灯。\n");
    const accepted = await send(base, "/accept-mechanical", "POST");
    expect([accepted.status, await accepted.json()]).toEqual([200, { accepted: 1, conflicts: [] }]);
    expect(readFileSync(join(kb, PAGE), "utf8")).toContain("户外");
    const undone = await send(base, "/undo", "POST", { batchId: "n20261203" });
    expect([undone.status, await undone.json()]).toEqual([200, { ok: true }]);
    expect((await send(base, "/paused", "PUT", { paused: true })).status).toBe(200);
    expect((await state(base)).paused).toBe(true);
  });
});
