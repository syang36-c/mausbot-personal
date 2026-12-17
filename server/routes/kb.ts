import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { z } from "zod";

import { createKbIndex, linksIn } from "../kb-index.ts";
import { lintKb } from "../kb-lint.ts";
import type { createKbCaptures } from "../kb-captures.ts";
import { KB_USER, kbGit, recentChanges } from "../kb-git.ts";
import { initKb } from "../kb-init.ts";
import { readPractice, writePractice } from "../kb-practice.ts";
import { KB_MAX_BYTES as MAX_UPLOAD } from "../../shared/kb-files.ts";
import { KB_PRACTICE_STATUSES } from "../../shared/kb-practice.ts";
import type { KbNightlyRun, KbReviewState } from "../../shared/kb-review.ts";
import { KbReviewError } from "../kb-review.ts";
import type { KbOpened } from "../kb-open.ts";
import { createKbDeepSearch, type KbQmdRun } from "../kb-qmd.ts";
import { KbStoreError } from "../kb-store.ts";
import { watchKb } from "../kb-watch.ts";
import { memoryDate } from "../workspace.ts";
import { PASS, type RouteHandler } from "./pass.ts";

export interface KbRouteDeps {
  captures: Pick<ReturnType<typeof createKbCaptures>, "enqueue" | "list">;
  /** The knowledge base folder now configured, opened once for the whole app. */
  kb(): KbOpened;
  deepSearch(): boolean;
  /** How qmd is run in WSL. */
  deep: { run: KbQmdRun; timeoutMs?: number };
  /** A change on disk under the knowledge base, for the admin's pages to fetch again. */
  changed(): void;
  lastRun(): KbNightlyRun | null;
  /** The steward bot's id from the current config. */
  steward(): string | undefined;
  createTask(botId: string, title: string): Promise<{ threadId: string }>;
  startTurn(botId: string, text: string, opts: { threadId: string }): Promise<unknown>;
}

const MAX_CLIP_BODY = 40 * 1024 * 1024;
const RAW_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);
const askBody = z.object({ question: z.string().trim().min(1) });
const askPrompt = (question: string, pages: string[]) => [
  `回答这个关于知识库的问题：${question}`,
  pages.length ? `可能相关的页面（按关键词和语义找到的候选，不一定齐全）：\n${pages.map((page) => `- ${page}`).join("\n")}` : "没有找到可能相关的页面。",
  "先读 index.md，再核对候选页和它们的原文出处，然后回答。",
  "每条说法后标 [编号]，文末用 Markdown 引用定义列出出处，路径以库根为基准，如：\n[1]: raw/r.pdf#page=3\n[2]: raw/a.md#方法\n页面要渲染成可点击的编号并对应页码或小节。",
].join("\n\n");
const decisionBody = z.object({ decision: z.string() });
const batchBody = z.object({ batchId: z.string().min(1) });
const pausedBody = z.object({ paused: z.boolean() });
const confirmBody = z.object({ path: z.string() });
const practiceBody = z.object({ path: z.string(), status: z.enum(KB_PRACTICE_STATUSES) });
// The index lists only wiki pages, so this also refuses index.md and anything under raw/.
const isWikiPage = (kb: KbOpened, path: string) => kb.index.pages({ includeSuperseded: true }).some((page) => page.path === path);
const isUnread = (ledger: string, path: string) => (readPractice(ledger).get(path) ?? "unread") === "unread";
const docBody = z.object({ path: z.string(), text: z.string(), expectedHash: z.string().optional() });

/** The whole body as bytes; past `limit` nothing more is kept, but the rest is still read so the 413 reaches the sender. */
function readBytes(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
      else chunks.length = 0;
    });
    req.on("end", () => resolve(size > limit ? null : Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const WORDS = new Intl.Segmenter("zh", { granularity: "word" });
const MAX_CANDIDATES = 8;

/** Pages a question's words hit, best first: a question is a sentence, and a page rarely holds it whole. */
function keywordPages(index: ReturnType<typeof createKbIndex>, question: string): string[] {
  const words = [question, ...Array.from(WORDS.segment(question), (part) => part.segment).filter((word) => Array.from(word.trim()).length >= 2)];
  const scores = new Map<string, number>();
  for (const word of new Set(words)) for (const hit of index.search(word)) scores.set(hit.path, (scores.get(hit.path) ?? 0) + hit.score);
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, MAX_CANDIDATES).map(([path]) => path);
}

const captureBody = z.object({
  // The steward writes it as the last line of a commit message: one word, or it could never be matched.
  id: z.string().regex(/^[\w-]{1,64}$/).optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  source: z.enum(["shortcut", "page", "extension"]).default("shortcut"),
});

const clipBody = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/).optional(),
  url: z.string().refine(isWebLink),
  title: z.string().default(""),
  markdown: z.string(),
  images: z.array(z.object({ url: z.string().refine(isWebLink), type: z.string(), dataBase64: z.string() })).optional(),
});

function isWebLink(value: string | undefined): value is string {
  try { return ["http:", "https:"].includes(new URL(value ?? "").protocol); } catch { return false; }
}

/** Admin only, as every `/api` path not on the client allow list. The queue is started by the caller once the server is up. */
export function createKbRoutes(deps: KbRouteDeps): RouteHandler {
  const deepOn = () => deps.deepSearch();
  // The watch and the deep search of the base now open; a new base from `deps.kb()` starts both again.
  let opened: (KbOpened & { deep?: ReturnType<typeof createKbDeepSearch>; watch?: { close(): void } }) | undefined;
  let base: KbOpened | undefined;
  const open = () => {
    if (base !== deps.kb()) {
      opened?.watch?.close();
      base = deps.kb();
      opened = { ...base };
    }
    const kb = opened!;
    // A folder moved away ends its watch; the next request that finds a knowledge base there watches anew.
    if (kb.watch && !kb.store.ready()) { kb.watch.close(); kb.watch = undefined; }
    // Watched from the first request that finds it, so a knowledge base made while the app runs is watched too.
    if (!kb.watch && kb.store.ready()) {
      const reindex = () => { if (deepOn()) void deepOf(kb).reindex().catch(() => {}); };
      reindex();
      const watch: { close(): void } = watchKb(kb.root, () => { deps.changed(); reindex(); }, {
        onError: () => { watch.close(); if (kb.watch === watch) kb.watch = undefined; },
      });
      kb.watch = watch;
    }
    return kb;
  };

  const deepOf = (kb: NonNullable<typeof opened>) => (kb.deep ??= createKbDeepSearch({ run: deps.deep.run, root: kb.root, index: kb.index, timeoutMs: deps.deep.timeoutMs }));

  return async ({ req, res, url, path, method, json, readBody }) => {
    if (!path.startsWith("/api/kb/")) return PASS;
    const route = path.slice("/api/kb".length);
    const kb = open();
    if (route === "/status" && method === "GET") {
      let pushFailed: string | null = null;
      try {
        pushFailed = readFileSync(join(kb.root, ".git", "kb-push-failed"), "utf8").split("\n").slice(1).join("\n").trim() || "failed";
      } catch {
        // no marker: the last backup went through, or none was tried
      }
      return json(res, 200, { ready: kb.store.ready(), root: kb.root, pushFailed, deepSearch: deepOn(), steward: deps.steward() ?? null });
    }
    if (route === "/init" && method === "POST") {
      if (!kb.store.ready()) {
        try {
          initKb(kb.root);
        } catch (error) {
          return json(res, 500, { error: error instanceof Error ? error.message : String(error), code: "kb-init" });
        }
        deps.changed();
      }
      return json(res, 200, { ready: kb.store.ready(), root: kb.root });
    }
    if (!kb.store.ready()) return json(res, 404, { error: "There is no knowledge base yet", code: "no-kb" });
    const fail = (error: unknown) => {
      if (error instanceof KbReviewError) return json(res, error.status, { error: error.message, code: error.code });
      if (!(error instanceof KbStoreError)) throw error;
      return json(res, error.status, { error: error.message, code: error.code, ...(error.current !== undefined && { current: error.current }), ...(error.currentHash !== undefined && { currentHash: error.currentHash }) });
    };
    const query = url.searchParams;
    const all = query.get("all") === "1";
    try {
      if (method === "GET") {
        switch (route) {
          case "/tree": {
            const entries = kb.store.listTree(query.get("dir") ?? "");
            if (all) return json(res, 200, { entries });
            const replaced = new Set(kb.index.pages({ includeSuperseded: true }).filter((page) => page.props.status === "superseded").map((page) => page.path));
            return json(res, 200, { entries: entries.filter((entry) => !replaced.has(entry.path)) });
          }
          case "/doc": {
            const doc = kb.store.readDoc(query.get("path") ?? "");
            // Only a person's navigation asks for `view`; the page's refresh after a change does not.
            const viewed = doc.exists && query.get("view") === "1";
            if (viewed) kb.heat.opened(doc.path);
            const answered = json(res, 200, doc);
            // After the answer: opening a wiki page nobody has marked yet records it as read. The edit re-reads inside the write queue, so a page just set to another status is kept.
            if (viewed && isWikiPage(kb, doc.path) && isUnread(kb.store.readDoc("practice.md").text, doc.path)) {
              kb.store.rewriteDoc("practice.md", (current) => {
                if (!isUnread(current.text, doc.path)) return current.text;
                return writePractice(current.exists ? current.text : null, doc.path, "read", memoryDate());
              }, { author: KB_USER, subject: `practice: ${doc.path} -> read` }).catch((error: unknown) => console.warn("kb practice: could not record a page as read", error));
            }
            return answered;
          }
          case "/pages": {
            const practice = readPractice(kb.store.readDoc("practice.md").text);
            return json(res, 200, { pages: kb.index.pages({ includeSuperseded: all }).map((page) => ({ ...page, practice: practice.get(page.path) ?? "unread" })) });
          }
          case "/search": {
            if (query.get("mode") === "deep" && !deepOn()) return json(res, 409, { error: "Search by meaning is off", code: "deep-off" });
            const filters = Object.fromEntries([...query].filter(([key]) => key !== "q" && key !== "mode" && key !== "all"));
            if (query.get("mode") === "deep") {
              try {
                return json(res, 200, { hits: await deepOf(kb).search(query.get("q") ?? "", { filters, includeSuperseded: all }) });
              } catch {
                return json(res, 502, { error: "Search by meaning failed", code: "deep-failed" });
              }
            }
            return json(res, 200, { hits: kb.index.search(query.get("q") ?? "", { filters, includeSuperseded: all, rank: kb.heat.score }) });
          }
          case "/lint": {
            const pages = kb.index.pages();
            const index = kb.store.readDoc("index.md");
            return json(res, 200, { items: lintKb(pages, { indexLinks: index.exists ? linksIn("index.md", index.text, pages) : [], score: kb.heat.score, now: Date.now() }) });
          }
          case "/review": {
            const review = kb.review;
            const lastRun = deps.lastRun();
            return json(res, 200, { items: review.list(), lastRun, paused: review.paused(), undoable: Boolean(lastRun && review.undoable(lastRun.batchId)) } satisfies KbReviewState);
          }
          case "/recent": {
            const limit = Math.min(Math.max(Number(query.get("limit")) || 20, 1), 20);
            const log = kb.store.readDoc("log.md");
            return json(res, 200, { changes: log.exists ? await recentChanges(kbGit(kb.root), log.text, limit) : [] });
          }
          case "/raw": {
            const { bytes, mimeType } = kb.store.openRaw(query.get("path") ?? "");
            res.writeHead(200, { "content-type": RAW_TYPES.has(mimeType) ? mimeType : "text/plain; charset=utf-8", "x-content-type-options": "nosniff", ...(mimeType === "application/pdf" ? {} : { "content-security-policy": "sandbox" }), "content-length": bytes.length });
            return void res.end(bytes);
          }
        }
      }
      if (route === "/doc" && method === "PUT") {
        const parsed = docBody.safeParse(await readBody(req, MAX_UPLOAD + 1024 * 1024));
        if (!parsed.success) return json(res, 400, { error: "path and text must be strings", code: "body" });
        const saved = await kb.store.saveDoc(parsed.data.path, parsed.data.text, { expectedHash: parsed.data.expectedHash });
        return json(res, 200, saved);
      }
      if (route === "/practice" && method === "PUT") {
        const parsed = practiceBody.safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "path must be a string and status one of unread, read, tried, adopted, dropped", code: "body" });
        const { path: page, status } = parsed.data;
        if (!isWikiPage(kb, page)) return json(res, 400, { error: "Not a wiki page", code: "path" });
        await kb.store.rewriteDoc("practice.md", (current) => writePractice(current.exists ? current.text : null, page, status, memoryDate()), { author: KB_USER, subject: `practice: ${page} -> ${status}` });
        return json(res, 200, { path: page, status });
      }
      if (route.startsWith("/review/")) {
        const review = kb.review;
        const name = route.slice("/review/".length);
        if (method === "PUT" && name === "paused") {
          const parsed = pausedBody.safeParse(await readBody(req));
          if (!parsed.success) return json(res, 400, { error: "paused must be a boolean", code: "body" });
          review.setPaused(parsed.data.paused);
          return json(res, 200, { paused: parsed.data.paused });
        }
        if (method === "POST" && name === "accept-mechanical") {
          const { accepted, conflicts } = await review.acceptAllMechanical();
          return json(res, 200, { accepted, conflicts });
        }
        if (method === "POST" && name === "undo") {
          const parsed = batchBody.safeParse(await readBody(req));
          if (!parsed.success) return json(res, 400, { error: "batchId must be a string", code: "body" });
          return json(res, 200, await review.undoBatch(parsed.data.batchId));
        }
        if (method === "POST") {
          const parsed = decisionBody.safeParse(await readBody(req));
          if (!parsed.success) return json(res, 400, { error: "decision must be a string", code: "body" });
          await review.decide(name, parsed.data.decision as "accept" | "reject");
          return json(res, 200, { ok: true });
        }
      }
      if (route === "/confirm" && method === "POST") {
        const parsed = confirmBody.safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "path must be a string", code: "body" });
        // readDoc refuses a path outside the knowledge base.
        const { path: page, exists } = kb.store.readDoc(parsed.data.path);
        if (!exists) return json(res, 404, { error: "No such page", code: "missing" });
        kb.heat.confirmed(page);
        return json(res, 200, { path: page });
      }
      if ((route === "/assets" || route === "/inbox") && method === "POST") {
        const name = query.get("name") ?? "";
        const bytes = await readBytes(req, MAX_UPLOAD);
        if (!bytes) return json(res, 413, { error: "The file is larger than 30 MiB", code: "too-large" });
        if (route === "/assets") return json(res, 200, await kb.store.addAsset(name, bytes));
        const { path: file } = await kb.store.addInbox(name, bytes);
        return json(res, 202, { capture: deps.captures.enqueue({ file, title: name.split(/[\\/]/).pop(), source: "page" }) });
      }
      if (route === "/clips" && method === "POST") {
        const parsed = clipBody.safeParse(await readBody(req, MAX_CLIP_BODY));
        if (!parsed.success) return json(res, 400, { error: "url (http or https) and markdown are required", code: "body" });
        const { id = randomUUID(), url: link, title, markdown, images } = parsed.data;
        // A known id is answered before any file is touched.
        const known = deps.captures.list().find((c) => c.id === id);
        if (known) return json(res, 202, { capture: known });
        const { path: file } = await kb.store.addClip({ id, url: new URL(link).href, title, markdown, images });
        return json(res, 202, { capture: deps.captures.enqueue({ id, file, title: title || undefined, source: "extension" }) });
      }
      if (route === "/ask" && method === "POST") {
        const parsed = askBody.safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "question must be a non-empty string", code: "question" });
        const botId = deps.steward();
        if (!botId) return json(res, 409, { error: "There is no knowledge base bot yet", code: "no-steward" });
        const { question } = parsed.data;
        const since = Date.now();
        const { threadId } = await deps.createTask(botId, Array.from(question).slice(0, 40).join(""));
        // The page follows the turn by `since` and the thread's job.
        const pages = keywordPages(kb.index, question);
        // A failed or slow deep search leaves the keyword pages.
        if (deepOn()) for (const hit of await deepOf(kb).search(question).catch(() => [])) if (!pages.includes(hit.path)) pages.push(hit.path);
        // startTurn settles once the turn is handed over; the turn itself runs on.
        const refused = await deps.startTurn(botId, askPrompt(question, pages), { threadId }).then(() => null, (error: unknown) => error);
        if (refused) {
          const status = (refused as { status?: unknown }).status;
          return json(res, typeof status === "number" && status >= 400 && status < 600 ? status : 500, { error: refused instanceof Error ? refused.message : String(refused), code: "dispatch" });
        }
        return json(res, 200, { botId, threadId, since });
      }
    } catch (error) {
      return fail(error);
    }
    if (route !== "/captures") return PASS;
    if (method === "GET") return json(res, 200, { captures: deps.captures.list().reverse() });
    if (method !== "POST") return PASS;
    const parsed = captureBody.safeParse(await readBody(req));
    if (!parsed.success) return json(res, 400, { error: "id, title and source must be valid strings", code: "body" });
    if (!isWebLink(parsed.data.url)) return json(res, 400, { error: "url must be an http(s) link", code: "url" });
    // As parsed: a line break in the text would otherwise reach the steward's prompt as a line of its own.
    return json(res, 202, { capture: deps.captures.enqueue({ ...parsed.data, url: new URL(parsed.data.url).href }) });
  };
}
