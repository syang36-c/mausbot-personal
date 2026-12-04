// What the nightly steward may change. It only proposes; the rules here decide whether a proposal is applied, queued for
// the owner or dropped, by comparing the page before and after as Markdown and YAML, never by trusting the proposed kind.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, posix, resolve, win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { fromMarkdown } from "mdast-util-from-markdown";
import { parse as parseYaml } from "yaml";

import type { KbProposalKind, KbReviewItem } from "../shared/kb-review.ts";
import { WIKILINK } from "../src/lib/kb-markdown.ts";
import { writeFileAtomic } from "./atomic.ts";
import { FRONT_MATTER, createKbIndex, listPages, namesOf, type KbPage } from "./kb-index.ts";
import { KB_NIGHTLY, KB_USER, commitKb, type KbGitRun } from "./kb-git.ts";
import { KbStoreError, sha256, type KbChange, type KbStore } from "./kb-store.ts";
import { memoryDate } from "./workspace.ts";

export type KbProposal = { kind: KbProposalKind; path: string; beforeHash: string; after?: string; reason: string; sources?: string[] };

type Stored = KbReviewItem & { key: string };
type Batch = { commits: string[]; paths: string[] };
type State = {
  paused: boolean;
  date: string;
  auto: number;
  suggested: number;
  seen: string[];
  deferred: { batchId: string; proposal: KbProposal }[];
  items: Stored[];
  batches: Record<string, Batch>;
};

export class KbReviewError extends Error {
  readonly status: number;
  readonly code: "missing" | "decision";
  constructor(code: "missing" | "decision", message: string) {
    super(message);
    this.code = code;
    this.status = code === "missing" ? 404 : 400;
  }
}

/** Where a knowledge base keeps its own `name` state: the root is part of the file name, so another base never reads it. */
export const kbStateFile = (dataDir: string, root: string, name: string, platform: NodeJS.Platform = process.platform) =>
  // Windows opens one folder under any letter case.
  join(dataDir, `${name}-${createHash("sha256").update(platform === "win32" ? win32.resolve(root).toLowerCase() : resolve(root)).digest("hex").slice(0, 12)}.json`);

export const REVIEW_TTL_MS = 14 * 24 * 3_600_000;
const AUTO_PER_NIGHT = 20;
/** A single proposal that touches more places than a night allows is never applied unseen. */
const PLACES_PER_PROPOSAL = 20;
const SUGGESTIONS_PER_NIGHT = 10;
/** Pages whose whole history was written by the steward; `kb-ai` is the author the knowledge base rules give a bot. */
const MACHINE_AUTHORS = new Set(["kb-ai", KB_NIGHTLY]);

type MdNode = { type: string; value?: string; url?: string; depth?: number; children?: MdNode[]; position?: { start: { offset: number }; end: { offset: number } } };
type Split = { head: string; props?: Record<string, unknown>; bad: boolean; body: string };
type Span = { start: number; end: number; raw: string; display: string; target: string; wiki: boolean; alias: boolean };
type Grade = "discard" | "link" | "tag" | "mechanical" | "rewrite";

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const BULLET = /^[-*] \[([^\]]+)\]\(([^)\s]+\.md)\)\s*$/;

function split(text: string): Split {
  const front = FRONT_MATTER.exec(text);
  if (!front) return { head: "", bad: false, body: text };
  let props: Record<string, unknown> = {};
  let bad = false;
  try {
    const value: unknown = parseYaml(front[1] ?? "");
    if (value && typeof value === "object" && !Array.isArray(value)) props = value as Record<string, unknown>;
    else if (value != null) bad = true;
  } catch {
    bad = true;
  }
  return { head: front[0], props, bad, body: text.slice(front[0].length) };
}

const plain = (node: MdNode): string => node.value ?? (node.children ?? []).map(plain).join("");

/** Every link in a body, written as `[text](address)` or `[[page|text]]`, with where it sits in the source. */
function spans(body: string): Span[] {
  const out: Span[] = [];
  const walk = (node: MdNode) => {
    const start = node.position!.start.offset;
    const end = node.position!.end.offset;
    if (node.type === "link") {
      const kids = node.children ?? [];
      const display = kids.length ? body.slice(kids[0].position!.start.offset, kids[kids.length - 1].position!.end.offset) : "";
      out.push({ start, end, raw: body.slice(start, end), display, target: node.url ?? "", wiki: false, alias: true });
      return;
    }
    if (node.type === "text") {
      for (const match of body.slice(start, end).matchAll(WIKILINK)) {
        const [raw, target, alias] = match;
        const at = start + match.index!;
        out.push({ start: at, end: at + raw.length, raw, display: alias ?? target!, target: target!.split("#")[0]!.trim(), wiki: true, alias: alias !== undefined });
      }
    }
    node.children?.forEach(walk);
  };
  walk(fromMarkdown(body) as MdNode);
  return out;
}

/** The page a link points at, when it points at a Markdown page inside the base; a wiki link goes by file name, as the index reads it. */
function targetOf(page: string, span: Span, names: ReadonlyMap<string, string> = new Map()): string | null {
  if (span.wiki) return names.get(span.target.normalize("NFC").toLowerCase()) ?? null;
  if (!span.target || SCHEME.test(span.target) || span.target.startsWith("#") || span.target.startsWith("/")) return null;
  try {
    const rel = decodeURIComponent(span.target.split(/[?#]/)[0]);
    const joined = posix.normalize(posix.join(posix.dirname(page), rel));
    return rel.endsWith(".md") && !joined.startsWith("..") ? joined : null;
  } catch {
    return null;
  }
}

const INLINE = new Set(["text", "link", "linkReference", "emphasis", "strong", "delete", "inlineCode", "break", "image", "imageReference", "html"]);
/** The blocks of a body (headings with their level, paragraphs, lists...), without the words in them. */
const blocks = (body: string): string =>
  JSON.stringify(fromMarkdown(body), function (this: MdNode, key, value) {
    if (key === "position" || key === "value" || key === "url" || key === "title") return undefined;
    return key === "children" && Array.isArray(value) ? value.filter((node: MdNode) => !INLINE.has(node.type)) : value;
  });

/** The tree of a body with positions gone and runs of spaces in running text folded, so only a change of meaning differs. */
function shape(body: string): string {
  return JSON.stringify(fromMarkdown(body), function (this: MdNode, key, value) {
    if (key === "position") return undefined;
    return key === "value" && this.type === "text" ? String(value).replace(/\s+/g, " ") : value;
  });
}

export type KbReviewDeps = { file: string; store: KbStore; git: KbGitRun; index?: ReturnType<typeof createKbIndex>; now?: () => number };

export function createKbReview({ file, store, git, index = createKbIndex(store), now = Date.now }: KbReviewDeps) {
  let state: State = { paused: false, date: "", auto: 0, suggested: 0, seen: [], deferred: [], items: [], batches: {} };
  try {
    state = { ...state, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<State>) };
  } catch {
    // no file yet, or one that cannot be read: nothing waits and nothing is paused
  }
  const save = () => writeFileAtomic(file, JSON.stringify(state));
  // Proposals, decisions and undo each read, write and commit; one at a time keeps the state file and the repository agreeing.
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work);
    tail = run.catch(() => undefined);
    return run;
  };

  const live = (item: Stored) => now() - item.createdAt < REVIEW_TTL_MS;

  const exists = (path: string) => {
    try {
      return store.readDoc(path).exists;
    } catch {
      return false;
    }
  };

  /** The words a reader sees for a link: a wiki link without an alias reads as its page's title, then ` › section`. */
  function seen(path: string, span: Span, pages: readonly KbPage[], names: ReadonlyMap<string, string>): string {
    if (!span.wiki || span.alias) return span.display;
    const target = targetOf(path, span, names);
    const title = target && pages.find((page) => page.path === target)?.title;
    if (!title) return span.display;
    const section = span.display.includes("#") ? span.display.slice(span.display.indexOf("#") + 1).trim() : "";
    return section ? `${title} › ${section}` : title;
  }

  /** How many links the proposal adds, 0 when it is not a clean link addition. */
  function linkAdded(path: string, before: Split, after: Split): number {
    if (before.head !== after.head) return 0;
    const have = new Map<string, number>();
    for (const span of spans(before.body)) have.set(span.raw, (have.get(span.raw) ?? 0) + 1);
    const added: Span[] = [];
    for (const span of spans(after.body)) {
      const left = have.get(span.raw) ?? 0;
      if (left) have.set(span.raw, left - 1);
      else added.push(span);
    }
    if (!added.length) return 0;
    const pages = index.pages({ includeSuperseded: true });
    const names = namesOf(pages);
    let unlinked = after.body;
    for (const span of [...added].reverse()) unlinked = unlinked.slice(0, span.start) + seen(path, span, pages, names) + unlinked.slice(span.end);
    // The words must read the same and sit in the same blocks: a link around a heading's mark would make it a paragraph.
    const ok = unlinked === before.body && blocks(after.body) === blocks(before.body) && added.every((span) => {
      const target = targetOf(path, span, names);
      return target !== null && exists(target);
    });
    return ok ? added.length : 0;
  }

  /** How many link addresses the proposal repairs, 0 when it is not a clean repair. */
  function deadLinkFixed(path: string, before: Split, after: Split): number {
    if (before.head !== after.head) return 0;
    const was = spans(before.body);
    const now_ = spans(after.body);
    if (was.length !== now_.length) return 0;
    const mask = (body: string, list: Span[]) => [...list].reverse().reduce((text, span) => text.slice(0, span.start) + "\0" + text.slice(span.end), body);
    if (mask(before.body, was) !== mask(after.body, now_)) return 0;
    let changed = 0;
    for (let i = 0; i < was.length; i++) {
      if (was[i].raw === now_[i].raw) continue;
      changed++;
      const old = targetOf(path, was[i]);
      const fixed = targetOf(path, now_[i]);
      // Only the file changes: the section or query the link named stays as it was.
      const rest = (target: string) => target.slice(target.search(/[?#]|$/));
      if (was[i].wiki || now_[i].wiki || was[i].display !== now_[i].display || rest(was[i].target) !== rest(now_[i].target) || !old || !fixed || exists(old) || !exists(fixed)) return 0;
      const same = listPages(store, "wiki").map((page) => page.path).filter((page) => posix.basename(page).toLowerCase() === posix.basename(old).toLowerCase());
      if (same.length !== 1 || same[0] !== fixed) return 0;
    }
    return changed;
  }

  /** A missing title is filled from the page's only first-level heading. */
  function titleAdded(before: Split, after: Split): boolean {
    if (before.bad || after.bad || !after.props || before.body !== after.body || before.props?.title) return false;
    const headings = ((fromMarkdown(before.body) as MdNode).children ?? []).filter((node) => node.type === "heading" && node.depth === 1);
    return headings.length === 1 && isDeepStrictEqual(after.props, { ...before.props, title: plain(headings[0]).trim() });
  }

  function tagsOnly(before: Split, after: Split): boolean {
    if (before.bad || after.bad || !after.props || before.body !== after.body) return false;
    const { tags: was, ...rest } = before.props ?? {};
    const { tags, ...others } = after.props;
    return isDeepStrictEqual(rest, others) && Array.isArray(tags) && tags.every((tag) => typeof tag === "string") && (was === undefined || Array.isArray(was)) && !isDeepStrictEqual(was, tags);
  }

  /** Index lines are only added, each for a page that exists, carries a source and is not listed yet. */
  function indexSynced(path: string, before: string, after: string): boolean {
    if (path !== "index.md" || !after.startsWith(before)) return false;
    const listed = new Set(spans(split(before).body).map((span) => span.target));
    const lines = after.slice(before.length).split("\n").filter((line) => line.trim());
    return lines.length > 0 && lines.every((line) => {
      const target = BULLET.exec(line)?.[2];
      if (!target || listed.has(target) || !exists(target)) return false;
      listed.add(target);
      const source = split(store.readDoc(target).text).props?.source;
      return typeof source === "string" && source !== "";
    });
  }

  function grade(kind: KbProposalKind, path: string, beforeText: string, afterText: string): { grade: Grade; places: number } {
    const is = (value: Grade, places = 1) => ({ grade: value, places });
    if (beforeText === afterText) return is("discard");
    const before = split(beforeText);
    const after = split(afterText);
    if (!before.bad && !after.bad && Boolean(before.head) === Boolean(after.head) && isDeepStrictEqual(before.props ?? {}, after.props ?? {}) && shape(before.body) === shape(after.body)) return is("discard");
    const added = kind === "link" ? linkAdded(path, before, after) : 0;
    if (added) return is("link", added);
    if (kind === "tag" && tagsOnly(before, after)) return is("tag");
    const repaired = kind === "mechanical" ? deadLinkFixed(path, before, after) : 0;
    if (repaired) return is("mechanical", repaired);
    if (kind === "mechanical" && (titleAdded(before, after) || indexSynced(path, beforeText, afterText))) return is("mechanical");
    return is("rewrite");
  }

  /** Whether every commit that ever touched the page is the steward's and nothing on it is waiting uncommitted. */
  async function machineOnly(path: string): Promise<boolean> {
    try {
      const authors = (await git(["--literal-pathspecs", "log", "--format=%an", "--", path])).split("\n").map((line) => line.trim()).filter(Boolean);
      if (!authors.length || !authors.every((author) => MACHINE_AUTHORS.has(author))) return false;
      return !(await git(["--literal-pathspecs", "status", "--porcelain", "--untracked-files=all", "--", path])).trim();
    } catch {
      return false;
    }
  }

  // A contradiction is told apart by the pages it sets against each other, in any order.
  const keyOf = (proposal: KbProposal) => createHash("sha256").update(JSON.stringify([proposal.kind, proposal.path, proposal.beforeHash, proposal.after ?? null, proposal.sources ? [...new Set(proposal.sources)].sort() : null])).digest("hex");

  function startNight() {
    const today = memoryDate(new Date(now()));
    if (state.date !== today) state = { ...state, date: today, auto: 0, suggested: 0, seen: [] };
    state.items = state.items.filter(live);
  }

  function submit(batchId: string, proposals: readonly KbProposal[]): Promise<{ auto: number; pending: number; deferred: number; wrote: { path: string; hash: string }[]; error?: string } | null> {
    return serial(async () => {
      // Decided here, in the queue, so a pause set while the model was thinking still holds; null leaves the held-over items alone.
      if (state.paused) return null;
      startNight();
      // What was held over from an earlier night goes first.
      const queue = [...state.deferred.splice(0), ...proposals.map((proposal) => ({ batchId, proposal }))];
      const handled = new Set<string>();
      const touched = new Set<string>();
      const groups = new Map<string, { kind: string; changes: KbChange[]; keys: string[]; places: number }>();
      let auto = 0;
      let pending = 0;
      for (const entry of queue) {
        const { proposal } = entry;
        const key = keyOf(proposal);
        if (proposal.kind === "delete" || proposal.kind === "rename" || handled.has(key) || state.seen.includes(key) || state.items.some((item) => item.key === key) || touched.has(proposal.path)) continue;
        handled.add(key);
        let current;
        try {
          current = store.readDoc(proposal.path);
        } catch {
          continue;
        }
        if (!current.exists || current.hash !== proposal.beforeHash) continue;
        const contradiction = proposal.kind === "contradiction";
        if (!contradiction && typeof proposal.after !== "string") continue;
        const { grade: graded, places } = contradiction ? { grade: "rewrite" as Grade, places: 1 } : grade(proposal.kind, proposal.path, current.text, proposal.after!);
        if (graded === "discard") {
          state.seen.push(key);
          continue;
        }
        if (!contradiction && graded !== "rewrite" && places <= PLACES_PER_PROPOSAL && (await machineOnly(proposal.path))) {
          if (state.auto + places > AUTO_PER_NIGHT) {
            state.deferred.push(entry);
            continue;
          }
          state.auto += places;
          auto += places;
          touched.add(proposal.path);
          state.seen.push(key);
          const group = groups.get(graded) ?? { kind: graded, changes: [], keys: [], places: 0 };
          group.places += places;
          group.changes.push({ path: proposal.path, text: proposal.after!, expectedHash: current.hash });
          group.keys.push(key);
          groups.set(graded, group);
          continue;
        }
        if (state.suggested >= SUGGESTIONS_PER_NIGHT) {
          state.deferred.push(entry);
          continue;
        }
        state.suggested++;
        pending++;
        state.seen.push(key);
        const kind = contradiction ? "contradiction" : graded === "rewrite" ? (proposal.kind === "merge" ? "merge" : "rewrite") : graded;
        state.items.push({ id: key.slice(0, 12), key, kind, path: proposal.path, reason: proposal.reason, before: current.text, ...(contradiction ? {} : { after: proposal.after }), ...(proposal.sources ? { sources: proposal.sources } : {}), batchId: entry.batchId, createdAt: now() });
      }
      const wrote: { path: string; hash: string }[] = [];
      let failed: string | undefined;
      for (const group of groups.values()) {
        const subject = `nightly(${group.kind}): ${batchId}`;
        try {
          wrote.push(...(await store.writeBatch(group.changes, { author: KB_NIGHTLY, subject })));
        } catch (error) {
          if (!(error instanceof KbStoreError)) throw error;
          if (error.code === "commit-failed") {
            // Written but not committed: the pages were clean before, so their committed text is what they go back to.
            const paths = group.changes.map((change) => change.path);
            await store.exclusive(() => git(["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths]));
            failed = error.message;
          }
          // Nothing of this group was written: its pages take no quota and may be proposed again.
          state.auto -= group.places;
          auto -= group.places;
          state.seen = state.seen.filter((key) => !group.keys.includes(key));
          continue;
        }
        const commit = (await git(["log", "-1", "--format=%H", `--author=${KB_NIGHTLY}`, "--fixed-strings", `--grep=${subject}`])).trim();
        const batch = (state.batches[batchId] ??= { commits: [], paths: [] });
        batch.commits.push(commit);
        batch.paths.push(...group.changes.map((change) => change.path));
        save();
      }
      save();
      return { auto, pending, deferred: state.deferred.length, wrote, ...(failed && { error: failed }) };
    });
  }

  /** Writes the proposed page as the owner, but only over the very text the proposal was made against. */
  async function accept(item: Stored) {
    const current = store.readDoc(item.path);
    if (current.hash !== sha256(item.before)) throw new KbStoreError("conflict", `Changed since proposed: ${item.path}`, { current: current.text, currentHash: current.hash });
    await store.writeBatch([{ path: item.path, text: item.after!, expectedHash: current.hash }], { author: KB_USER, subject: `accept: ${item.path}` });
  }

  const drop = (item: Stored) => {
    state.items = state.items.filter((other) => other !== item);
    save();
  };

  function decide(id: string, decision: "accept" | "reject"): Promise<void> {
    return serial(async () => {
      const item = state.items.find((other) => other.id === id && live(other));
      if (!item) throw new KbReviewError("missing", `No such proposal: ${id}`);
      if (decision === "accept") {
        if (item.kind === "contradiction") throw new KbReviewError("decision", "A contradiction can only be removed");
        await accept(item);
      } else if (decision !== "reject") throw new KbReviewError("decision", `Unknown decision: ${String(decision)}`);
      drop(item);
    });
  }

  /** Only what the same check passes again today: the server never takes the proposed kind on trust. */
  function acceptAllMechanical(): Promise<{ accepted: number; skipped: number; conflicts: string[] }> {
    return serial(async () => {
      let accepted = 0;
      const conflicts: string[] = [];
      const open = state.items.filter(live);
      for (const item of open) {
        if (!["link", "tag", "mechanical"].includes(item.kind) || grade(item.kind, item.path, item.before, item.after!).grade !== item.kind) continue;
        try {
          await accept(item);
        } catch (error) {
          if (error instanceof KbStoreError && error.code === "conflict") {
            conflicts.push(item.id);
            continue;
          }
          throw error;
        }
        accepted++;
        drop(item);
      }
      return { accepted, skipped: open.length - accepted, conflicts };
    });
  }

  /**
   * Reverts that night's automatic commits, newest first, into one new commit. A page of the night that has changes
   * waiting, or a revert that does not apply, stops it with the repository exactly as it was.
   */
  function undoBatch(batchId: string): Promise<{ ok: true } | { ok: false; conflict: string[] }> {
    return serial(() => store.exclusive(async () => {
      const batch = state.batches[batchId];
      if (!batch) return { ok: true };
      const paths = [...new Set(batch.paths)];
      // A page renamed or deleted since would take the revert to another name, out of what is restored and committed here.
      const tracked = new Set((await git(["--literal-pathspecs", "ls-files", "-z", "--", ...paths])).split("\0"));
      const gone = paths.filter((path) => !tracked.has(path));
      if (gone.length) return { ok: false, conflict: gone };
      const waiting = (await git(["--literal-pathspecs", "status", "--porcelain", "-z", "--untracked-files=all", "--", ...paths])).split("\0").filter(Boolean).map((entry) => entry.slice(3));
      if (waiting.length) return { ok: false, conflict: waiting };
      try {
        await git(["revert", "--no-commit", ...[...batch.commits].reverse()]);
      } catch (error) {
        const conflict = (await git(["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);
        await git(["revert", "--quit"]);
        // The pages were clean when this began, so their committed state is the state they had.
        await git(["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths]);
        if (!conflict.length) throw error;
        return { ok: false, conflict };
      }
      try {
        await commitKb(git, { author: KB_USER, subject: `undo: ${batchId}`, paths });
      } catch (error) {
        await git(["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths]);
        throw error;
      }
      delete state.batches[batchId];
      save();
      return { ok: true };
    }));
  }

  return {
    submit,
    decide,
    undoBatch,
    acceptAllMechanical,
    list: (): KbReviewItem[] => state.items.filter(live).map(({ key: _key, ...item }) => item),
    paused: () => state.paused,
    undoable: (batchId: string) => Boolean(state.batches[batchId]),
    setPaused(on: boolean) {
      state.paused = on;
      save();
    },
  };
}

export type KbReview = ReturnType<typeof createKbReview>;
