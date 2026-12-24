import { FileText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/SettingsPrimitives";
import { MENU_ROW } from "@/components/menu-recipe";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { acceptKbMechanical, decideKbReview, fetchKbReview, setKbPaused, undoKbBatch, type KbPage } from "@/lib/kb";
import { relativeTime } from "@/lib/memory";
import { ApiError } from "@/state/api";
import { lineDiff } from "../../../shared/line-diff";
import type { KbReviewItem, KbReviewState } from "../../../shared/kb-review";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const ACTION = "ui-button ui-button-md touch:min-h-10";
const QUIET_ACTION = cn(ACTION, "ui-button-ghost");
const GROUP = {
  mechanical: "mechanical", link: "mechanical", tag: "mechanical",
  merge: "content", rewrite: "content", contradiction: "sources",
} as const;

const CONTEXT = 2;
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

export function KbReview({ pages, onOpen, version = 0 }: { pages: readonly KbPage[]; onOpen: (path: string) => void; version?: number }) {
  const [state, setState] = useState<KbReviewState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ReadonlySet<string>>(new Set());
  const [undoConflict, setUndoConflict] = useState<string[]>([]);
  const [actions, setActions] = useState<Record<string, "sending" | { error: string }>>({});
  const load = useCallback(async () => {
    setLoadError(null);
    try { setState(await fetchKbReview()); } catch (error) { setLoadError(errorText(error)); }
  }, []);
  useEffect(() => { void load(); }, [load, version]);
  const run = async (key: string, call: () => Promise<void>) => {
    setActions((prev) => ({ ...prev, [key]: "sending" }));
    try {
      await call();
      setActions((prev) => { const rest = { ...prev }; delete rest[key]; return rest; });
    } catch (error) {
      setActions((prev) => ({ ...prev, [key]: { error: errorText(error) } }));
    }
  };
  const acceptMechanical = () => run("batch", async () => {
    const { conflicts: left } = await acceptKbMechanical();
    if (left.length) setConflicts((prev) => new Set([...prev, ...left]));
    await load();
  });
  const decide = (id: string, decision: "accept" | "reject") => run(id, async () => {
    try {
      await decideKbReview(id, decision);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.body?.code === "conflict") { setConflicts((prev) => new Set(prev).add(id)); return; }
      throw error;
    }
    setState((prev) => prev && { ...prev, items: prev.items.filter((entry) => entry.id !== id) });
  });
  const undo = (batchId: string) => run("batch", async () => {
    const answer = await undoKbBatch(batchId);
    setUndoConflict(answer.ok ? [] : answer.conflict);
    await load();
  });
  const pause = (paused: boolean) => run("pause", async () => {
    await setKbPaused(paused);
    setState((prev) => prev && { ...prev, paused });
  });

  const loadFailure = loadError !== null && (
    <div role="alert" className="flex min-h-8 flex-wrap items-center gap-2 text-[13px] leading-[18px]">
      <p className="wrap-anywhere text-danger">{t("kb.review.loadFailed")} <span className="text-ink-secondary">{loadError}</span></p>
      <button type="button" className={ACTION} onClick={() => void load()}>{t("kb.retry")}</button>
    </div>
  );
  if (!state) return loadFailure || <p role="status" className="flex min-h-8 items-center text-[13px] leading-[18px] text-ink-secondary">{t("kb.review.loading")}</p>;

  const actionError = (key: string) => {
    const action = actions[key];
    return action && action !== "sending" && (
      <p role="alert" className="col-span-full wrap-anywhere text-danger">
        {t("kb.review.actionFailed")} <span className="text-ink-secondary">{action.error}</span>
      </p>
    );
  };

  const { items, lastRun, paused, undoable } = state;
  const batchBusy = actions.batch === "sending" || actions.pause === "sending";
  const groups = Object.groupBy(items, (entry) => GROUP[entry.kind]);
  const titleOf = (path: string) => pages.find((page) => page.path === path)?.title ?? path;
  const when = lastRun ? relativeTime(lastRun.at) : "";
  const status = lastRun?.error ? t("kb.review.lastFailed", { reason: lastRun.error })
    : items.length === 0 ? paused ? t("kb.review.pausedEmpty") : lastRun ? t("kb.review.emptyLast", { when }) : t("kb.review.empty")
    : paused ? t("kb.review.paused") : lastRun ? t("kb.review.status", { when, auto: lastRun.auto, pending: items.length }) : t("kb.review.pending", { count: items.length });

  const item = (entry: KbReviewItem) => {
    const title = titleOf(entry.path);
    const diff = entry.kind === "contradiction" ? null : lineDiff(entry.before, entry.after ?? "");
    const held = actions[entry.id] === "sending";
    return (
      <li key={entry.id} data-kb-review-item className="grid grid-cols-1 items-start gap-x-4 gap-y-2 py-3 last:pb-0 @[640px]:grid-cols-[minmax(0,1fr)_auto] @[960px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
        <div className="col-span-full min-w-0 @[960px]:col-span-1">
          <div id={`review-${entry.id}`} className="flex items-baseline">
            <span dir="auto" title={title} className="min-w-0 truncate font-medium text-ink">{title}</span>
            <span className="shrink-0 whitespace-pre text-[12px] leading-4 text-ink-tertiary"> · {t(`kb.review.kind.${entry.kind}`)}</span>
          </div>
          <p className="mt-1 max-w-[72ch] wrap-anywhere text-ink-secondary"><bdi>{t("kb.review.reason", { reason: entry.reason })}</bdi></p>
        </div>
        {diff ? (
          <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 rounded-lg bg-inset p-2 text-[12px] leading-4 @[640px]:grid-cols-2">
            <div className="min-w-0">
              <span className="text-ink-tertiary">{t("kb.review.before")}</span>
              <pre data-kb-review-before dir="ltr" className="mt-1 whitespace-pre-wrap wrap-anywhere">{evidence(diff, "+")}</pre>
            </div>
            <div className="min-w-0">
              <span className="text-ink-tertiary">{t("kb.review.after")}</span>
              <pre data-kb-review-after dir="ltr" className="mt-1 whitespace-pre-wrap wrap-anywhere">{evidence(diff, "-")}</pre>
            </div>
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {entry.sources?.map((source) => (
              <button key={source} type="button" data-kb-review-source onClick={() => onOpen(source)} title={source} className={cn(MENU_ROW, "h-8")}>
                <FileText size={16} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                <span dir="auto" className="truncate group-hover:underline">{titleOf(source)}</span>
              </button>
            ))}
          </div>
        )}
        <div role="group" aria-labelledby={`review-${entry.id}`} className="flex flex-wrap items-center gap-1">
          {diff ? (
            <>
              <button type="button" disabled={held} className={ACTION} onClick={() => void decide(entry.id, "accept")}>{t("kb.review.accept")}</button>
              <button type="button" disabled={held} className={QUIET_ACTION} onClick={() => void decide(entry.id, "reject")}>{t("kb.review.reject")}</button>
            </>
          ) : (
            <button type="button" disabled={held} className={ACTION} onClick={() => void decide(entry.id, "reject")}>{t("kb.review.gotIt")}</button>
          )}
        </div>
        {conflicts.has(entry.id) && <p data-kb-review-conflict role="status" className="col-span-full text-danger">{t("kb.review.conflict")}</p>}
        {actionError(entry.id)}
      </li>
    );
  };

  const section = (label: string, entries?: KbReviewItem[]) => entries && (
    <section>
      <h2 className="flex items-baseline gap-2 text-[15px] font-semibold leading-5 text-ink">
        {label} <span className="text-[12px] font-normal leading-4 tabular-nums text-ink-tertiary">{entries.length}</span>
      </h2>
      <ul aria-label={label} className="divide-y divide-hairline/35">{entries.map(item)}</ul>
    </section>
  );

  return (
    <div className="@container flex flex-col gap-6 text-[13px] leading-[18px] text-ink">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p data-kb-review-status dir="auto" role="status" className={cn("wrap-anywhere tabular-nums", lastRun?.error ? "text-danger" : items.length ? "text-ink-secondary" : "font-medium text-ink")}>{status}</p>
          <label className="ms-auto flex min-h-8 cursor-pointer items-center gap-2 text-ink-secondary touch:min-h-10">
            {t("kb.review.pause")}
            <Switch compact checked={paused} disabled={batchBusy} onClick={() => void pause(!paused)} />
          </label>
        </div>
        {actionError("pause")}
        {!items.length && !lastRun && !paused && <p className="max-w-[72ch] text-ink-secondary"><bdi>{t("kb.review.emptyHint")}</bdi></p>}
        <div data-kb-review-batch className="flex flex-wrap items-center gap-2 empty:hidden">
          {items.length > 0 && <button type="button" disabled={batchBusy} className={ACTION} onClick={() => void acceptMechanical()}>{t("kb.review.acceptMechanical")}</button>}
          {lastRun && <button type="button" disabled={!undoable || batchBusy} className={QUIET_ACTION} onClick={() => void undo(lastRun.batchId)}>{t("kb.review.undo")}</button>}
          {undoConflict.length > 0 && <span data-kb-undo-conflict role="status" className="wrap-anywhere text-danger">{t("kb.review.undoConflict", { paths: undoConflict.join(", ") })}</span>}
          {actionError("batch")}
        </div>
        {loadFailure}
      </div>
      {items.length === 0 && (paused || lastRun?.error) && <p className="text-ink-secondary">{t("kb.review.empty")}</p>}
      {section(t("kb.review.mechanicalChanges"), groups.mechanical)}
      {section(t("kb.review.contentChanges"), groups.content)}
      {section(t("kb.review.sourceConflicts"), groups.sources)}
    </div>
  );
}
