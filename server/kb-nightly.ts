// Once a night, after the tidy hour, the steward is shown the pages that changed and the lint list as a text side job
// (no conversation turn) and answers with proposals; `kb-review.ts` decides what happens to them.
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "./atomic.ts";
import type { KbLintItem } from "./kb-lint.ts";
import type { KbNightlyRun, KbProposalKind } from "../shared/kb-review.ts";
import type { KbProposal, KbReview } from "./kb-review.ts";
import { DREAM_TIMEOUT_MS, TIDY_CHECK_MS } from "./memory-upkeep.ts";
import type { SideJobTextOptions } from "./side-jobs.ts";
import { memoryDate } from "./workspace.ts";

export type KbCursor = { at: number; path: string };
export type KbSnapshot = { path: string; text: string; hash: string };

export type KbNightlyDeps = {
  tidyHour: () => number;
  lint: () => KbLintItem[];
  /** Every changed page strictly after the cursor, in (at, path) order. */
  changedSince: (scannedTo: KbCursor | null) => KbCursor[];
  /** The pages as they are on disk now, with the hash each is later applied against. */
  pagesFor: (paths: readonly string[]) => KbSnapshot[];
  /** Every page by path and title, for the model to find what a link can point at; not given as text. */
  catalog: () => { path: string; title: string }[];
  engine: () => { generateText?: (prompt: string, options?: SideJobTextOptions) => Promise<string> } | null;
  review: Pick<KbReview, "submit" | "paused">;
  /** The state file of the knowledge base that is open now; read again whenever it names another. */
  file: () => string;
  busy: () => boolean;
  now?: () => number;
};

const MAX_PAGES = 10;
const INDEX = "index.md";
const KINDS = new Set<KbProposalKind>(["mechanical", "link", "tag", "merge", "rewrite", "contradiction", "delete", "rename"]);

const PROMPT = `You tidy a personal knowledge base. Below are the lint findings and the full text of the pages they or recent edits concern.
Propose changes only; nothing you write is applied as is. Reply with JSON only, no prose:
{"proposals":[{"kind":"mechanical|link|tag|merge|rewrite|contradiction","path":"wiki/x.md","after":"the whole new page text","reason":"why","sources":["pages that disagree, for a contradiction"]}]}
Change only the pages given in full below; the page list is only for finding what a link or a dead link should point at.
Use "link" to add a link around text that is already there, "tag" to change only the tags, "mechanical" for a dead link with one possible target, a missing title taken from the only first-level heading, or an index line for an ingested page; anything else is "rewrite" or "merge". A contradiction has no "after". Do not give hashes. Reply {"proposals":[]} when nothing needs doing.`;

const reject = (what: string): never => {
  throw new Error(what);
};

/** The model's reply as proposals bound to the snapshots it was given; anything else rejects the whole reply. */
function bind(raw: string, snapshots: ReadonlyMap<string, KbSnapshot>): KbProposal[] {
  const text = raw.trim();
  if (!text) return reject("The model's output was empty");
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return reject("The model's output is not valid proposals JSON");
  }
  const list = Array.isArray(value) ? value : (value as { proposals?: unknown } | null)?.proposals;
  if (!Array.isArray(list)) return reject("The model's output is not valid proposals JSON");
  return list.map((entry: Record<string, unknown> | null) => {
    const { kind, path, after, reason, sources } = entry ?? {};
    if (!KINDS.has(kind as KbProposalKind) || typeof path !== "string" || typeof reason !== "string" || !(after === undefined || typeof after === "string") || !(sources === undefined || (Array.isArray(sources) && sources.every((s) => typeof s === "string")))) {
      return reject("The model's proposals are malformed");
    }
    const edits = kind !== "contradiction" && kind !== "delete" && kind !== "rename";
    if (edits ? typeof after !== "string" : kind === "contradiction" && !(Array.isArray(sources) && new Set(sources.map((s) => s.trim()).filter(Boolean)).size >= 2)) {
      return reject("The model's proposals are malformed");
    }
    const snapshot = snapshots.get(path as string);
    if (!snapshot) return reject(`The model proposed a change to a page it was not given a snapshot of: ${String(path)}`);
    return { kind: kind as KbProposalKind, path: snapshot.path, beforeHash: snapshot.hash, reason: reason as string, ...(after === undefined ? {} : { after: after as string }), ...(sources === undefined ? {} : { sources: sources as string[] }) };
  });
}

export function createKbNightly(deps: KbNightlyDeps) {
  const now = deps.now ?? Date.now;
  let state: { scannedTo: KbCursor | null; wrote: { path: string; hash: string }[]; lastRun?: KbNightlyRun } = { scannedTo: null, wrote: [] };
  let loaded = "";
  const sync = () => {
    // A night under way keeps the base it started with, even if the base is switched before it ends.
    if (running) return loaded;
    const file = deps.file();
    if (file === loaded) return file;
    loaded = file;
    state = { scannedTo: null, wrote: [] };
    try {
      state = { ...state, ...(JSON.parse(readFileSync(file, "utf8")) as typeof state) };
    } catch {
      // no file yet, or one that cannot be read: the first night starts from the beginning
    }
    return file;
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  async function propose(paths: readonly string[], lint: readonly KbLintItem[]): Promise<KbProposal[]> {
    const snapshots = new Map(deps.pagesFor(paths).map((snapshot) => [snapshot.path, snapshot]));
    const engine = deps.engine();
    if (!engine?.generateText) return reject("No text engine for the steward");
    const prompt = [
      PROMPT,
      "Lint findings:",
      ...(lint.length ? lint.map((item) => `- ${item.kind} ${item.path}${item.detail ? ` ${item.detail}` : ""}`) : ["(none)"]),
      "Pages in the knowledge base:",
      ...deps.catalog().map((page) => `- ${page.path} ${page.title}`),
      ...[...snapshots.values()].map((snapshot) => `<page path="${snapshot.path}">\n${snapshot.text}\n</page>`),
    ].join("\n\n");
    let answer: string;
    try {
      answer = await engine.generateText(prompt, { signal: AbortSignal.timeout(DREAM_TIMEOUT_MS), timeoutMs: DREAM_TIMEOUT_MS });
    } catch (error) {
      return reject(`The model call failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return bind(answer, snapshots);
  }

  async function tick(): Promise<void> {
    const current = now();
    const file = sync();
    if (running || new Date(current).getHours() < deps.tidyHour()) return;
    if (state.lastRun && memoryDate(new Date(state.lastRun.at)) === memoryDate(new Date(current))) return;
    if (deps.review.paused() || deps.busy()) return;
    running = true;
    const batchId = `nightly-${memoryDate(new Date(current))}`;
    let run: KbNightlyRun;
    let scannedTo = state.scannedTo;
    let kept = state.wrote;
    try {
      const all = deps.changedSince(state.scannedTo);
      // A page the tidy wrote itself and nobody touched since is not shown to the model again, and does not take a place.
      const ownHash = new Map(state.wrote.map((entry) => [entry.path, entry.hash]));
      const found = deps.lint();
      const unchanged = new Set(deps.pagesFor([...new Set([...all.map((page) => page.path), ...found.map((item) => item.path)])].filter((path) => ownHash.has(path))).filter((snapshot) => ownHash.get(snapshot.path) === snapshot.hash).map((snapshot) => snapshot.path));
      // Findings that do not fit tonight's places come first on a later night: the list turns by a night's worth each day.
      const open = found.filter((item) => !unchanged.has(item.path));
      const turn = open.length ? (Math.floor(current / 86_400_000) * MAX_PAGES) % open.length : 0;
      const turned = [...open.slice(turn), ...open.slice(0, turn)];
      // The index is what a missing index line is fixed in, so it is shown whenever one is reported, in one of the ten places.
      const index = turned.some((item) => item.kind === "index-missing") ? [INDEX] : [];
      const fresh = all.filter((page) => !unchanged.has(page.path));
      const room = MAX_PAGES - index.length;
      const changed = fresh.slice(0, room);
      // Every page up to the last one handed over, or all of them when nothing was left out, is settled for tonight.
      const reached = fresh.length > room ? all.indexOf(changed[changed.length - 1]) + 1 : all.length;
      const settled = new Set(all.slice(0, reached).map((page) => page.path));
      const paths = [...new Set([...index, ...changed.map((page) => page.path), ...turned.map((item) => item.path)])].slice(0, MAX_PAGES);
      // The model is shown only the findings it is given the page for, or it would answer about a page it cannot see.
      const lint = turned.filter((item) => paths.includes(item.path) || (item.kind === "index-missing" && paths.includes(INDEX)));
      // A quiet night still settles what an earlier night held over.
      const proposals = changed.length || lint.length ? await propose(paths, lint) : [];
      // The base was switched while the model was thinking: its answer was about the other one, and is dropped unrecorded.
      if (deps.file() !== file) {
        running = false;
        return;
      }
      const result = await deps.review.submit(batchId, proposals);
      // Paused while the model was thinking: this night is not recorded, so it runs again once resumed.
      if (!result) {
        running = false;
        return;
      }
      const { wrote, ...counts } = result;
      scannedTo = reached ? all[reached - 1] : scannedTo;
      // A page the tidy wrote stays its own while nobody changes it, even once the cursor has passed it.
      const rewritten = new Set(wrote.map((entry) => entry.path));
      kept = [...state.wrote.filter((entry) => !rewritten.has(entry.path) && (!settled.has(entry.path) || unchanged.has(entry.path))), ...wrote];
      run = { at: now(), batchId, ...counts };
    } catch (error) {
      run = { at: now(), batchId, auto: 0, pending: 0, deferred: 0, error: error instanceof Error ? error.message : String(error) };
    }
    state = { scannedTo, wrote: kept, lastRun: run };
    try {
      writeFileAtomic(file, JSON.stringify(state));
    } finally {
      running = false;
    }
  }

  return {
    tick,
    status() {
      sync();
      return { scannedTo: state.scannedTo, ...(state.lastRun ? { lastRun: state.lastRun } : {}) };
    },
    start() {
      if (timer) return;
      timer = setInterval(() => void tick().catch(() => undefined), TIDY_CHECK_MS);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type KbNightly = ReturnType<typeof createKbNightly>;
