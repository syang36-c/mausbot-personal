// The collect queue: one JSON file, first in first out, one capture at a time. A capture that was running when the
// server stopped is queued again on start, where it stands: every capture before it has ended, so it runs first.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

import { writeFileAtomic } from "./atomic.ts";

const KEEP_FINISHED = 200;

export type KbCaptureFailure = "no-steward" | "unfinished" | "error";

export interface KbCapture {
  id: string;
  /** The knowledge base it was captured into; it runs and is listed only while that base is the one configured. */
  root: string;
  url?: string;
  file?: string;
  title: string;
  source: "shortcut" | "page" | "extension";
  state: "queued" | "running" | "done" | "failed";
  at: number;
  botId?: string;
  threadId?: string;
  added?: number;
  updated?: number;
  page?: string;
  backupError?: string;
  error?: string;
  reason?: KbCaptureFailure;
}

export type KbCaptureOutcome =
  | { ok: true; botId: string; threadId: string; backupError?: string; added: number; updated: number; page: string | null }
  | { ok: false; botId?: string; threadId?: string; error: string; reason: KbCaptureFailure };

export interface KbCaptureInput {
  id?: string;
  url?: string;
  file?: string;
  title?: string;
  source: KbCapture["source"];
}

export interface KbCapturesDeps {
  file: string;
  /** The knowledge base configured now. */
  root: () => string;
  run: (capture: KbCapture) => Promise<KbCaptureOutcome>;
  changed?: (capture: KbCapture) => void;
  now?: () => number;
}

function load(file: string): KbCapture[] {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return Array.isArray(raw) ? (raw as KbCapture[]) : [];
  } catch {
    return [];
  }
}

function titleOf(input: KbCaptureInput): string {
  if (input.title) return input.title;
  if (input.url) {
    try { return new URL(input.url).hostname; } catch { return input.url; }
  }
  return input.file ? basename(input.file.replaceAll("\\", "/")) : "";
}

export function createKbCaptures(deps: KbCapturesDeps) {
  const now = deps.now ?? Date.now;
  let items = load(deps.file);
  let started = false;
  let busy = false;

  const finished = (c: KbCapture) => c.state === "done" || c.state === "failed";
  const save = () => {
    let extra = items.filter(finished).length - KEEP_FINISHED;
    items = items.filter((c) => !finished(c) || extra-- <= 0);
    writeFileAtomic(deps.file, JSON.stringify(items, null, 2));
  };
  const update = (c: KbCapture, patch: Partial<KbCapture>) => {
    Object.assign(c, patch);
    save();
    deps.changed?.({ ...c });
  };

  function pump(): void {
    if (!started || busy) return;
    const root = deps.root();
    const next = items.find((c) => c.state === "queued" && c.root === root);
    if (!next) return;
    busy = true;
    update(next, { state: "running" });
    void deps.run({ ...next }).catch((e: unknown): KbCaptureOutcome => ({ ok: false, reason: "error", error: e instanceof Error ? e.message : String(e) })).then((outcome) => {
      if (outcome.ok) update(next, { state: "done", botId: outcome.botId, threadId: outcome.threadId, added: outcome.added, updated: outcome.updated, page: outcome.page ?? undefined, backupError: outcome.backupError });
      else update(next, { state: "failed", error: outcome.error, reason: outcome.reason, botId: outcome.botId ?? next.botId, threadId: outcome.threadId ?? next.threadId });
      busy = false;
      pump();
    });
  }

  return {
    enqueue(input: KbCaptureInput): KbCapture {
      const id = input.id ?? randomUUID();
      const root = deps.root();
      const known = items.find((c) => c.id === id || (input.file && c.root === root && c.file === input.file && (c.state === "queued" || c.state === "running")));
      if (known) return { ...known };
      const capture: KbCapture = { id, root, title: titleOf(input), source: input.source, state: "queued", at: now() };
      if (input.url) capture.url = input.url;
      if (input.file) capture.file = input.file;
      items.push(capture);
      save();
      const accepted = { ...capture };
      deps.changed?.(accepted);
      pump();
      return accepted;
    },
    list: (): KbCapture[] => {
      const root = deps.root();
      return items.filter((c) => c.root === root).map((c) => ({ ...c }));
    },
    /** The conversation is working on a capture: its turn end is told by the capture notice, not a second "done". */
    collecting: (threadId: string): boolean => items.some((c) => c.state === "running" && c.threadId === threadId),
    start(): void {
      started = true;
      for (const c of items) if (c.state === "running") c.state = "queued";
      pump();
    },
    /** The configured base changed: its own waiting captures go on. */
    rootChanged: pump,
    /** Keeps the first target: a restart must go back to the same bot and thread. */
    bindTarget(id: string, botId: string, threadId: string): void {
      const c = items.find((x) => x.id === id);
      if (!c || c.threadId) return;
      c.botId = botId;
      c.threadId = threadId;
      save();
    },
  };
}
