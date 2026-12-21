// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { t } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import type { KbReviewItem, KbReviewState } from "../../../shared/kb-review";
import { KbReview } from "./KbReview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const lastRun = { at: 1, batchId: "b-1", auto: 2, pending: 2, deferred: 0 };
let requests: { url: string; method: string; body?: unknown }[];
let state: KbReviewState;
let host: HTMLDivElement;
let root: Root;

let answers: Record<string, Response>;
beforeEach(() => {
  requests = [];
  pages = [];
  answers = {};
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET") return reply(state);
    requests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answers[url]?.clone() ?? reply({ ok: true });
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

const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const NOW = 1_800_000_000_000;
const indexed = (path: string, title: string): KbPage => ({ path, title, props: {}, links: [], deadLinks: [], mtimeMs: 1 });
let pages: KbPage[] = [];
type Shown = Omit<KbReviewState, "undoable"> & { undoable?: boolean };
const showFirst = async (next: Shown, version = 0) => { state = { undoable: true, ...next }; await act(async () => root.render(createElement(KbReview, { pages, onOpen: () => {}, version }))); await settle(); };
const show = showFirst;
const status = () => host.querySelector("[data-kb-review-status]")!.textContent;
const press = async (label: string, within: ParentNode = host) => { await act(async () => [...within.querySelectorAll("button")].find((b) => b.textContent === label)!.click()); await settle(); };
const rewrite = (id: string, reason: string, before: string, after: string): KbReviewItem => ({ id, kind: "rewrite", path: "wiki/a.md", reason, before, after, batchId: "nightly-2026-12-02", createdAt: 1 });
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-kb-review-item]")];

it("keeps diff prefixes on the left and isolates fallback messages in an RTL review", async () => {
  host.dir = "rtl";
  await show({ items: [rewrite("r", "Fix tags.", "category:\ntags: [قدیم]", "category:\ntags: [جدید]")], lastRun: null, paused: false });
  const [before, after] = rows()[0]!.querySelectorAll("pre");
  expect(before?.dir).toBe("ltr");
  expect(after?.dir).toBe("ltr");
  expect(before?.textContent).toBe(" category:\n-tags: [قدیم]");
  expect(after?.textContent).toBe(" category:\n+tags: [جدید]");
  expect(host.querySelector("[data-kb-review-status]")?.getAttribute("dir")).toBe("auto");
  expect(rows()[0]!.querySelector("p bdi")?.textContent).toBe("Reason: Fix tags.");
  await show({ items: [], lastRun: null, paused: false }, 1);
  expect(host.querySelector("p bdi")?.textContent).toBe(t("kb.review.emptyHint"));
});

it("shows a rewrite with its reason and both sides; accept and reject each post their decision and drop the row", async () => {
  await show({ items: [rewrite("r1", "两段重复", "旧", "新"), rewrite("r2", "太长", "甲", "乙")], lastRun, paused: false });
  expect(rows()[0]!.textContent).toContain("两段重复");
  expect(rows()[0]!.textContent).toContain("旧");
  expect(rows()[0]!.textContent).toContain("新");
  await press("Accept", rows()[0]);
  expect(requests).toEqual([{ url: "/api/kb/review/r1", method: "POST", body: { decision: "accept" } }]);
  expect(rows()).toHaveLength(1);
  await press("Reject", rows()[0]);
  expect(requests[1]).toEqual({ url: "/api/kb/review/r2", method: "POST", body: { decision: "reject" } });
  expect(host.textContent).toContain("Nothing to review");
});

it("lists both sources of a contradiction side by side, clickable, with only a Got it button that rejects", async () => {
  const opened: string[] = [];
  state = { items: [{ id: "c1", kind: "contradiction", path: "wiki/a.md", reason: "说法相反", before: "", sources: ["raw/a.md", "raw/b.md"], batchId: "nightly-2026-12-02", createdAt: 1 }], lastRun, paused: false, undoable: true };
  await act(async () => root.render(createElement(KbReview, { pages, onOpen: (path: string) => opened.push(path) })));
  await settle();
  const sources = [...rows()[0]!.querySelectorAll<HTMLElement>("[data-kb-review-source]")];
  expect(sources.map((s) => s.textContent)).toEqual(["raw/a.md", "raw/b.md"]);
  for (const source of sources) {
    expect(source.classList.contains("h-8")).toBe(true);
    expect(source.querySelector("svg")?.getAttribute("width")).toBe("16");
  }
  await act(async () => sources[1]!.click());
  expect(opened).toEqual(["raw/b.md"]);
  expect([...rows()[0]!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["raw/a.md", "raw/b.md", "Got it"]);
  await press("Got it");
  expect(requests).toEqual([{ url: "/api/kb/review/c1", method: "POST", body: { decision: "reject" } }]);
});

it("accepts all mechanical, undoes last night's batch, and toggles the pause", async () => {
  await show({ items: [rewrite("r1", "x", "旧", "新")], lastRun, paused: false });
  await press("Accept all mechanical");
  await press("Undo last night's automatic changes");
  await act(async () => host.querySelector<HTMLButtonElement>('button[role="switch"]')!.click());
  await settle();
  expect(requests).toEqual([
    { url: "/api/kb/review/accept-mechanical", method: "POST", body: undefined },
    { url: "/api/kb/review/undo", method: "POST", body: { batchId: "b-1" } },
    { url: "/api/kb/review/paused", method: "PUT", body: { paused: true } },
  ]);
});

const HOUR = 3_600_000;
const tidy = { at: NOW - 2 * HOUR, batchId: "n1", auto: 12, pending: 2, deferred: 0 };
const link = (id: string): KbReviewItem => ({ id, kind: "link", path: "wiki/a.md", reason: "两段重复", before: "旧", after: "新", batchId: "n1", createdAt: 1 });
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

it("groups waiting items by how they can be reviewed and removes an empty group after a decision", async () => {
  await show({ items: [
    rewrite("r1", "shorter", "a", "b"),
    { ...link("c1"), kind: "contradiction", sources: ["a.md", "b.md"] },
    { ...link("t1"), kind: "tag" },
    { ...link("m1"), kind: "merge" },
    link("l1"),
    { ...link("f1"), kind: "mechanical" },
  ], lastRun: tidy, paused: false });
  const headings = () => [...host.querySelectorAll("h2")].map((heading) => heading.textContent);
  expect(headings()).toEqual([
    `${t("kb.review.mechanicalChanges")} 3`,
    `${t("kb.review.contentChanges")} 2`,
    `${t("kb.review.sourceConflicts")} 1`,
  ]);
  const groups = [...host.querySelectorAll("ul")].map((list) => [...list.querySelectorAll("li")].map((row) => row.textContent));
  expect(groups).toEqual([
    ["Add tag", "Add link", "Format fix"].map((kind) => expect.stringContaining(kind)),
    ["Rewrite", "Merge"].map((kind) => expect.stringContaining(kind)),
    [expect.stringContaining("Contradiction")],
  ]);
  await press("Got it");
  expect(headings()).toHaveLength(2);
  expect(status()).toContain("to review: 5");
});

it("announces loading and lets a failed queue load be retried in place", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(reply({ error: "offline" }, 503));
  act(() => root.render(createElement(KbReview, { pages, onOpen: () => {} })));
  expect(host.querySelector('[role="status"]')!.textContent).toBe(t("kb.review.loading"));
  await settle();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(t("kb.review.loadFailed"));
  state = { items: [link("l1")], lastRun: tidy, paused: false, undoable: true };
  await press("Retry");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(rows()).toHaveLength(1);
});

it("keeps pending items visible when a refresh fails and clears the error on retry", async () => {
  const pending = { items: [link("l1")], lastRun: null, paused: false };
  await show(pending);
  expect(status()).toBe(t("kb.review.pending", { count: 1 }));
  vi.mocked(fetch).mockResolvedValueOnce(reply({ error: "offline" }, 503));
  await show({ ...pending, items: [] }, 1);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("offline");
  expect(rows()).toHaveLength(1);
  await press("Retry");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toContain(t("kb.review.emptyHint"));
});

it("keeps a failed decision beside the affected row until it is retried", async () => {
  await show({ items: [link("l1"), link("l2")], lastRun: tidy, paused: false });
  answers["/api/kb/review/l2"] = reply({ error: "offline" }, 503);
  await press("Accept", rows()[1]);
  expect(rows()[1]!.querySelector('[role="alert"]')!.textContent).toContain("offline");
  await press("Reject", rows()[0]);
  expect(rows()[0]!.querySelector('[role="alert"]')!.textContent).toContain("offline");
  answers["/api/kb/review/l2"] = reply({ ok: true });
  await press("Accept", rows()[0]);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(status()).toContain("Nothing to review");
});

it("opens with last night's result, then the batch row, then each proposal as title, reason, before and after, and only then the buttons", async () => {
  pages = [indexed("wiki/a.md", "篷布（Tarpaulin）")];
  await show({ items: [link("l1"), link("l2")], lastRun: tidy, paused: false });
  expect(status()).toBe("Last tidy 2 hr ago · automatic changes: 12 · to review: 2");
  const batch = host.querySelector("[data-kb-review-batch]")!;
  expect(before(host.querySelector("[data-kb-review-status]")!, batch)).toBe(true);
  expect(before(batch, rows()[0]!)).toBe(true);
  const text = rows()[0]!.textContent!;
  expect([text.indexOf("篷布（Tarpaulin） · Add link"), text.indexOf("Reason: 两段重复")].every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]!))).toBe(true);
  const [pre, post] = ["[data-kb-review-before]", "[data-kb-review-after]"].map((sel) => rows()[0]!.querySelector(sel)!);
  expect(text.indexOf("Reason")).toBeLessThan(text.indexOf("Before"));
  expect(before(pre!, post!)).toBe(true);
  const accept = [...rows()[0]!.querySelectorAll("button")].find((b) => b.textContent === "Accept")!;
  expect(before(post!, accept)).toBe(true);
  const toggle = host.querySelector<HTMLElement>('button[role="switch"]')!;
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle.click());
  await settle();
  expect(requests).toEqual([{ url: "/api/kb/review/paused", method: "PUT", body: { paused: true } }]);
  expect(status()).toBe("Paused");
});

it("keeps a proposal whose page changed since and says so under it, and names the pages an undo could not restore", async () => {
  await show({ items: [link("l1")], lastRun: tidy, paused: false });
  answers["/api/kb/review/l1"] = reply({ code: "conflict" }, 409);
  await press("Accept", rows()[0]);
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.querySelector("[data-kb-review-conflict]")!.textContent).toBe("This page has changed since; the proposal stays here");
  answers["/api/kb/review/undo"] = reply({ ok: false, conflict: ["wiki/a.md", "wiki/b.md"] });
  await press("Undo last night's automatic changes");
  const note = host.querySelector("[data-kb-review-batch] [data-kb-undo-conflict]")!;
  expect(note.textContent).toContain("wiki/a.md");
  expect(note.textContent).toContain("wiki/b.md");
});

it("says in one line why there is nothing to review", async () => {
  const show = async (next: Shown) => { await act(async () => root.unmount()); root = createRoot(host); await showFirst(next); };
  await showFirst({ items: [], lastRun: tidy, paused: false });
  expect(status()).toBe("Nothing to review · last tidy 2 hr ago");
  await show({ items: [], lastRun: tidy, paused: true });
  expect(status()).toBe("Tidying is paused");
  expect(host.textContent).toContain("Nothing to review");
  await show({ items: [], lastRun: { ...tidy, error: "model output was not JSON" }, paused: false });
  expect(status()).toBe("Last tidy failed: model output was not JSON");
  expect(host.textContent).toContain("Nothing to review");
  await show({ items: [], lastRun: null, paused: false });
  expect(status()).toBe("Nothing to review");
});

const lines = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

it("shows a rewrite as its changed lines with two lines of context, and a gap between separate changes", async () => {
  const nine = lines("l", 9);
  await show({ items: [rewrite("r1", "x", nine.join("\n"), nine.map((l) => (l === "l5" ? "L5" : l)).join("\n"))], lastRun, paused: false });
  expect(host.querySelector("[data-kb-review-before]")!.textContent).toBe(" l3\n l4\n-l5\n l6\n l7");
  expect(host.querySelector("[data-kb-review-after]")!.textContent).toBe(" l3\n l4\n+L5\n l6\n l7");
  await act(async () => root.unmount());
  root = createRoot(host);
  const twelve = lines("a", 12);
  await show({ items: [rewrite("r2", "x", twelve.join("\n"), twelve.map((l) => (l === "a2" ? "A2" : l === "a11" ? "A11" : l)).join("\n"))], lastRun, paused: false });
  expect(host.querySelector("[data-kb-review-before]")!.textContent).toBe(" a1\n-a2\n a3\n a4\n…\n a9\n a10\n-a11\n a12");
  expect(host.querySelector("[data-kb-review-after]")!.textContent).toBe(" a1\n+A2\n a3\n a4\n…\n a9\n a10\n+A11\n a12");
});

it("truncates a long page name beside its kind, names a contradiction's sources by page title, and sizes the sides by its own width", async () => {
  pages = [indexed("wiki/a.md", "篷布（Tarpaulin）")];
  await show({ items: [
    { id: "k1", kind: "link", path: "wiki/a.md", reason: "x", before: "a", after: "b", batchId: "n", createdAt: 1 },
    { id: "c1", kind: "contradiction", path: "wiki/b.md", reason: "x", before: "", sources: ["wiki/a.md", "raw/b.md"], batchId: "n", createdAt: 1 },
  ], lastRun, paused: false });
  const spans = [...rows()[0]!.querySelectorAll<HTMLElement>("div:first-child span")];
  const name = spans.find((s) => s.textContent === "篷布（Tarpaulin）")!;
  expect(name.className).toContain("truncate");
  expect(name.title).toBe("篷布（Tarpaulin）");
  expect(spans.find((s) => s.textContent?.includes("Add link"))!.className).toContain("shrink-0");
  const sources = [...host.querySelectorAll<HTMLElement>("[data-kb-review-source]")];
  expect(sources.map((s) => s.textContent)).toEqual(["篷布（Tarpaulin）", "raw/b.md"]);
  expect(sources.map((s) => s.title)).toEqual(["wiki/a.md", "raw/b.md"]);
  expect((host.firstElementChild as HTMLElement).className).toContain("@container");
});

it("keeps both rows gone when two decisions are in flight and answer out of order", async () => {
  await show({ items: [rewrite("rA", "a", "旧", "新"), rewrite("rB", "b", "甲", "乙")], lastRun, paused: false });
  const pending: Record<string, () => void> = {};
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (init?.method ?? "GET") === "GET"
    ? Promise.resolve(reply(state))
    : new Promise<Response>((resolve) => { pending[url] = () => resolve(reply({ ok: true })); })));
  await act(async () => { for (const row of rows()) [...row.querySelectorAll("button")].find((b) => b.textContent === "Reject")!.click(); });
  await act(async () => { pending["/api/kb/review/rB"]!(); await settle(); });
  await act(async () => { pending["/api/kb/review/rA"]!(); await settle(); });
  expect(rows()).toHaveLength(0);
});

it("lists only the changed line and two lines around it for a page past the diff limit", async () => {
  const page = (mid: string) => Array.from({ length: 401 }, (_, i) => (i === 200 ? mid : `line ${i + 1}`)).join("\n");
  await show({ items: [rewrite("r1", "长页", page("old"), page("new"))], lastRun, paused: false });
  expect(host.querySelector("[data-kb-review-before]")!.textContent).toBe(" line 199\n line 200\n-old\n line 202\n line 203");
  expect(host.querySelector("[data-kb-review-after]")!.textContent).toBe(" line 199\n line 200\n+new\n line 202\n line 203");
});

it("marks a removed blank line between equal lines", async () => {
  await show({ items: [rewrite("r1", "空行", "a\n\nb", "a\nb")], lastRun, paused: false });
  expect(host.querySelector("[data-kb-review-before]")!.textContent).toBe(" a\n-\n b");
});

it("says last night's tidy failed even while older proposals wait", async () => {
  await show({ items: [link("l1")], lastRun: { ...tidy, error: "commit failed: index.lock" }, paused: false });
  expect(status()).toBe("Last tidy failed: commit failed: index.lock");
});

it("offers the undo only while last night's changes can still be undone", async () => {
  const undo = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Undo last night's automatic changes")!;
  await show({ items: [], lastRun: tidy, paused: false, undoable: true });
  expect(undo().disabled).toBe(false);
  state = { ...state, undoable: false };
  await press("Undo last night's automatic changes");
  expect(undo().disabled).toBe(true);
});

it("marks each proposal accept-all left because its page changed since", async () => {
  await show({ items: [link("l1"), link("l2")], lastRun: tidy, paused: false });
  answers["/api/kb/review/accept-mechanical"] = reply({ accepted: 1, conflicts: ["l2"] });
  state = { ...state, items: [link("l2")] };
  await press("Accept all mechanical");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.querySelector("[data-kb-review-conflict]")).not.toBeNull();
});

it("holds a proposal's buttons while its decision is on the way", async () => {
  await show({ items: [link("l1"), link("l2")], lastRun: tidy, paused: false });
  let release!: () => void;
  answers["/api/kb/review/l1"] = reply({ ok: true });
  const base = fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (url === "/api/kb/review/l1" ? new Promise<Response>((resolve) => { release = () => resolve(reply({ ok: true })); }) : base(url, init))));
  await press("Accept", rows()[0]);
  const held = [...rows()[0]!.querySelectorAll("button")];
  expect(held.every((button) => button.disabled)).toBe(true);
  expect([...rows()[1]!.querySelectorAll("button")].some((button) => button.disabled)).toBe(false);
  await act(async () => release());
  await settle();
  expect(rows()).toHaveLength(1);
});

it("reads the queue again when the knowledge base changes", async () => {
  await show({ items: [], lastRun: tidy, paused: false });
  state = { ...state, items: [link("l9")] };
  await act(async () => root.render(createElement(KbReview, { pages, onOpen: () => {}, version: 1 })));
  await settle();
  expect(rows()).toHaveLength(1);
});
