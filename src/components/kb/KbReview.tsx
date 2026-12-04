import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/SettingsPrimitives";
import { t } from "@/lib/i18n";
import { acceptKbMechanical, decideKbReview, fetchKbReview, setKbPaused, undoKbBatch, type KbPage } from "@/lib/kb";
import { relativeTime } from "@/lib/memory";
import { ApiError } from "@/state/api";
import { diffLines } from "../../../shared/line-diff";
import type { KbReviewItem, KbReviewState } from "../../../shared/kb-review";
import { CONTROL } from "./KbTable";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const CONTEXT = 2;
/** Equal first and last lines are peeled off so `diffLines` only sees the middle; a long page with one edit stays under its size limit. */
function trimmedDiff(before: string, after: string): string[] {
  if (before === after) return [];
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return [
    ...a.slice(0, head).map((line) => ` ${line}`),
    ...diffLines(a.slice(head, a.length - tail), b.slice(head, b.length - tail)),
    ...a.slice(a.length - tail).map((line) => ` ${line}`),
  ];
}

/** The changed lines of a rewrite with two lines around each, `…` where unchanged lines were left out. `side` is the mark of the lines that belong to the other side. */
function evidence(diff: readonly string[], side: "-" | "+"): string {
  const near = diff.map(() => false);
  diff.forEach((line, i) => { if (line[0] !== " ") for (let j = Math.max(0, i - CONTEXT); j <= Math.min(diff.length - 1, i + CONTEXT); j += 1) near[j] = true; });
  const out: string[] = [];
  let gap = false;
  diff.forEach((line, at) => {
    if (!near[at]) { gap = out.length > 0; return; }
    if (gap) out.push("…");
    gap = false;
    if (line[0] !== side) out.push(line);
  });
  return out.join("\n");
}

/** What the steward proposed overnight and could not apply by itself: last night's result first, then each proposal with its evidence before its buttons. */
export function KbReview({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const [state, setState] = useState<KbReviewState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ReadonlySet<string>>(new Set());
  const [undoConflict, setUndoConflict] = useState<string[]>([]);
  const load = useCallback(() => fetchKbReview().then(setState).catch((error) => setFailed(errorText(error))), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (call: () => Promise<unknown>, reload = true) => {
    setFailed(null);
    try { await call(); if (reload) await load(); } catch (error) { setFailed(errorText(error)); }
  };
  const decide = (id: string, decision: "accept" | "reject") => run(async () => {
    try {
      await decideKbReview(id, decision);
    } catch (error) {
      // The page changed after the proposal was made: the proposal stays, and says so.
      if (error instanceof ApiError && error.status === 409 && error.body?.code === "conflict") { setConflicts((prev) => new Set(prev).add(id)); return; }
      throw error;
    }
    setState((prev) => prev && { ...prev, items: prev.items.filter((entry) => entry.id !== id) });
  }, false);
  const undo = (batchId: string) => run(async () => {
    const answer = await undoKbBatch(batchId);
    setUndoConflict(answer.ok ? [] : answer.conflict);
  });
  const pause = (paused: boolean) => run(async () => {
    await setKbPaused(paused);
    setState((prev) => prev && { ...prev, paused });
  }, false);
  if (!state) return failed ? <p className="text-[13px] text-danger">{failed}</p> : null;

  const { items, lastRun, paused } = state;
  const titleOf = (path: string) => pages.find((page) => page.path === path)?.title ?? path;
  const when = lastRun ? relativeTime(lastRun.at) : "";
  const status = items.length === 0
    ? lastRun?.error ? t("kb.review.lastFailed", { reason: lastRun.error }) : paused ? t("kb.review.pausedEmpty") : lastRun ? t("kb.review.emptyLast", { when }) : t("kb.review.empty")
    : paused ? t("kb.review.paused") : lastRun ? t("kb.review.status", { when, auto: lastRun.auto, pending: items.length }) : "";

  const item = (entry: KbReviewItem) => {
    const diff = trimmedDiff(entry.before, entry.after ?? "");
    return (
    <li key={entry.id} data-kb-review-item className="flex flex-col gap-2 rounded-lg border border-hairline/40 p-3">
      <div className="flex text-[13px] font-medium text-ink">
        <span title={titleOf(entry.path)} className="min-w-0 truncate">{titleOf(entry.path)}</span>
        <span className="shrink-0 whitespace-pre"> · {t(`kb.review.kind.${entry.kind}`)}</span>
      </div>
      <div className="text-[13px] text-ink-secondary">{t("kb.review.reason", { reason: entry.reason })}</div>
      {entry.kind === "contradiction" ? (
        <div className="flex gap-3">
          {(entry.sources ?? []).map((source) => (
            <button key={source} type="button" data-kb-review-source onClick={() => onOpen(source)} title={source} className="min-w-0 flex-1 truncate text-start text-[13px] underline">{titleOf(source)}</button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 @[640px]:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-ink-tertiary">{t("kb.review.before")}</span>
            <pre data-kb-review-before className="min-w-0 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[12px]">{evidence(diff, "+")}</pre>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] text-ink-tertiary">{t("kb.review.after")}</span>
            <pre data-kb-review-after className="min-w-0 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[12px]">{evidence(diff, "-")}</pre>
          </div>
        </div>
      )}
      <div className="flex gap-2">
        {entry.kind === "contradiction" ? (
          <button type="button" className={`${CONTROL} hover:bg-raised`} onClick={() => void decide(entry.id, "reject")}>{t("kb.review.gotIt")}</button>
        ) : (
          <>
            <button type="button" className={`${CONTROL} hover:bg-raised`} onClick={() => void decide(entry.id, "accept")}>{t("kb.review.accept")}</button>
            <button type="button" className={`${CONTROL} hover:bg-raised`} onClick={() => void decide(entry.id, "reject")}>{t("kb.review.reject")}</button>
          </>
        )}
      </div>
      {conflicts.has(entry.id) && <p data-kb-review-conflict role="status" className="text-[13px] text-danger">{t("kb.review.conflict")}</p>}
    </li>
    );
  };

  return (
    <div className="@container flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <p data-kb-review-status role="status" className="min-w-0 flex-1 text-[13px] text-ink-secondary">{status}</p>
        <label className="flex shrink-0 items-center gap-2 text-[13px] text-ink-secondary">
          {t("kb.review.pause")}
          <Switch compact checked={paused} onClick={() => void pause(!paused)} />
        </label>
      </div>
      <div data-kb-review-batch className="flex flex-wrap items-center gap-2">
        <button type="button" className={`${CONTROL} hover:bg-raised`} onClick={() => void run(acceptKbMechanical)}>{t("kb.review.acceptMechanical")}</button>
        <button type="button" disabled={!lastRun} className={`${CONTROL} hover:bg-raised`} onClick={() => void undo(lastRun!.batchId)}>{t("kb.review.undo")}</button>
        {undoConflict.length > 0 && <span data-kb-undo-conflict className="text-[13px] text-danger">{t("kb.review.undoConflict", { paths: undoConflict.join(", ") })}</span>}
        {failed && <span className="text-[13px] text-danger">{failed}</span>}
      </div>
      {items.length > 0 && <ul className="flex flex-col gap-2">{items.map(item)}</ul>}
    </div>
  );
}
