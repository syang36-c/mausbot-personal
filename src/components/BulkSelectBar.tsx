import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { imeComposing } from "@/lib/send-key";
import { archivedIds, chunkIds, clearSelection, clickRow, isTickable, olderThanIds, selectAll, summarizeDelete, type DeleteResponse, type SelectableRow } from "@/lib/bulk-select";
import { api, type BotAnnouncement, type Group } from "@/state/store"; import type { Action } from "@/state/actions";
import { ConfirmDialog } from "./ConfirmDialog";
import { focusPaneOpener } from "./SidebarPopoverMenu";

export type BulkDeleteResult = { responses: DeleteResponse[]; error?: string };
type Selection = ReadonlySet<string>;
type BulkOperation = "delete" | "retitle" | "archive";
type Archive = (threadIds: string[]) => Promise<string[]> | void;

export async function archiveThreadsInBulk(botId: string, threadIds: string[], dispatch: (action: Action) => void) {
  const archivedAt = Date.now();
  const saved = await Promise.all(threadIds.map((threadId) => new Promise<boolean>((onSettled) => {
    dispatch({ type: "updateTask", botId, threadId, patch: { archivedAt }, onSettled });
  })));
  return threadIds.filter((_, i) => saved[i]);
}

/** One request per chunk, in order; a failed chunk stops the rest, and earlier chunks stay deleted. */
export async function deleteThreadsInBulk(owner: { botId: string } | { groupId: string }, threadIds: string[], dispatch: (action: Action) => void, scope: "all" | "closed" = "all"): Promise<BulkDeleteResult> {
  const url = "botId" in owner ? `/api/bots/${owner.botId}/tasks/delete` : `/api/groups/${owner.groupId}/tasks/delete`;
  const responses: DeleteResponse[] = [];
  try {
    for (const part of chunkIds(threadIds)) {
      const response = await api<DeleteResponse & { bot?: BotAnnouncement; group?: Partial<Group> & { id: string } }>(url, { method: "POST", body: JSON.stringify(scope === "closed" ? { threadIds: part, scope } : { threadIds: part }) });
      responses.push(response);
      if (response.bot) dispatch({ type: "botPatched", bot: response.bot });
      if (response.group) dispatch({ type: "groupPatched", group: response.group });
    }
    return { responses };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    dispatch({ type: "error", message });
    return { responses, error: message };
  }
}

export type BulkRetitleResult = { named: number; failed: number; error?: string };

/** One thread at a time, like the menu's Regenerate title; a thread that fails keeps its title and the rest still go. */
export async function retitleThreadsInBulk(botId: string, threadIds: string[]): Promise<BulkRetitleResult> {
  const outcome: BulkRetitleResult = { named: 0, failed: 0 };
  for (const threadId of threadIds) {
    try {
      await api(`/api/bots/${botId}/tasks/${threadId}/title`, { method: "POST" });
      outcome.named++;
    } catch (error) {
      outcome.failed++;
      outcome.error ??= error instanceof Error ? error.message : String(error);
    }
  }
  return outcome;
}

export function bulkRetitleOutcome(outcome: BulkRetitleResult): string {
  return [
    t("task.bulk.retitleResult", { count: outcome.named }),
    outcome.failed > 0 ? t("task.bulk.retitleFailed", { count: outcome.failed, message: outcome.error ?? "" }) : null,
  ].filter(Boolean).join(" ");
}

export function bulkDeleteBody(rows: readonly SelectableRow[], selected: Selection, freshConversation: boolean): string {
  const pinned = rows.filter((row) => selected.has(row.threadId) && row.pinned === true).length;
  const runs = rows.filter((row) => selected.has(row.threadId) && row.routineRunId).length;
  const everything = rows.length > 0 && rows.every((row) => selected.has(row.threadId));
  return [
    t("task.bulk.confirmBody"),
    pinned > 0 ? t("task.bulk.pinnedNote", { count: pinned }) : null,
    runs > 0 ? t("task.bulk.runsNote", { count: runs }) : null,
    freshConversation && everything ? t("task.bulk.freshNote") : null,
  ].filter(Boolean).join(" ");
}

export function bulkDeleteOutcome(outcome: BulkDeleteResult): string {
  const done = summarizeDelete(outcome.responses);
  return [
    t("task.bulk.result", { count: done.deleted }),
    done.busy > 0 ? t("task.bulk.resultBusy", { count: done.busy }) : null,
    done.missing > 0 ? t("task.bulk.resultMissing", { count: done.missing }) : null,
    done.notClosed > 0 ? t("task.bulk.resultNotClosed", { count: done.notClosed }) : null,
    outcome.error ? t("task.bulk.resultError", { message: outcome.error }) : null,
  ].filter(Boolean).join(" ");
}

const OLDER_DAYS = 30;

const chip = "rounded-full border border-hairline/50 px-2.5 py-0.5 text-[11px] text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-40";

/** Each render hands `forRows` the rows the list shows, in display order, so ranges and filters touch only visible rows. */
export function useBulkSelect() {
  const [active, setActive] = useState(false);
  const [operation, setOperation] = useState<BulkOperation | null>(null);
  const [picked, setPicked] = useState<Selection>(new Set());
  const anchor = useRef<string | null>(null);
  const shown = useRef<readonly SelectableRow[]>([]);
  useLayoutEffect(() => { if (!picked.size) anchor.current = null; }, [picked.size]);
  const toggle = useCallback((task: { threadId: string }, shiftKey: boolean) => {
    if (operation) return;
    const from = anchor.current;
    anchor.current = task.threadId;
    setPicked((previous) => clickRow(previous, shown.current, from, task.threadId, shiftKey));
  }, [operation]);
  const start = useCallback(() => setActive(true), []);
  const finish = useCallback(() => {
    if (operation) return;
    setActive(false);
    setPicked(clearSelection());
  }, [operation]);
  const remove = (ids: string[]) => {
    setPicked((previous) => {
      const remaining = new Set(previous);
      for (const id of ids) remaining.delete(id);
      return remaining;
    });
  };
  const forRows = (rows: readonly SelectableRow[]): Selection => {
    shown.current = rows;
    return new Set(rows.filter((row) => picked.has(row.threadId) && isTickable(row)).map((row) => row.threadId));
  };
  return { active, start, finish, forRows, setSelected: setPicked, toggle, busy: !!operation, operation, setOperation, remove };
}

function mountPaneSelection(button: HTMLButtonElement | null) {
  const scroller = button?.closest<HTMLElement>("[data-bot-threads-scroll]");
  const bar = scroller?.querySelector<HTMLElement>("[data-bulk-bar]");
  if (!button || !scroller || !bar) return;
  const measure = () => {
    const height = bar.getBoundingClientRect().height;
    scroller.style.scrollPaddingBlockEnd = `${height}px`;
    scroller.style.paddingBottom = `${height}px`;
    bar.style.bottom = `${-height}px`;
    bar.style.marginBottom = `${-height}px`;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(bar, { box: "border-box" });
  button.focus({ preventScroll: true });
  return () => {
    observer.disconnect();
    scroller.style.scrollPaddingBlockEnd = "";
    scroller.style.paddingBottom = "";
  };
}

export function BulkSelectFilters({ pane, busy, rows, selected, now, onChange, onDone }: {
  pane?: boolean;
  busy?: boolean;
  rows: readonly SelectableRow[];
  selected: Selection;
  now: number;
  onChange: (selected: Selection) => void;
  onDone: () => void;
}) {
  const add = (ids: string[]) => onChange(new Set([...selected, ...ids]));
  return <div className={`flex flex-wrap items-center gap-1 px-2 pb-1.5 pt-1${pane ? " sticky top-0 z-10 bg-panel" : ""}`} role="group" aria-label={t("task.bulk.select")}>
    <button ref={pane ? mountPaneSelection : undefined} type="button" className={chip} disabled={busy} onClick={() => onChange(selectAll(rows))}>{t("task.bulk.selectAll")}</button>
    <button type="button" className={chip} disabled={busy} onClick={() => add(olderThanIds(rows, OLDER_DAYS, now))}>{t("task.bulk.older", { days: OLDER_DAYS })}</button>
    <button type="button" className={chip} disabled={busy} onClick={() => add(archivedIds(rows))}>{t("task.bulk.archived")}</button>
    <button type="button" className={chip} disabled={busy || selected.size === 0} onClick={() => onChange(clearSelection())}>{t("task.bulk.clear")}</button>
    <button type="button" disabled={busy} onClick={onDone} className="ml-auto rounded px-1.5 py-0.5 text-[11px] font-medium text-accent hover:underline disabled:opacity-40">{t("task.bulk.done")}</button>
  </div>;
}

type BulkActions = {
  pane?: boolean;
  bulk: ReturnType<typeof useBulkSelect>;
  rows: readonly SelectableRow[];
  selected: Selection;
  maxDeletable?: number;
  freshConversation: boolean;
  onDelete: (threadIds: string[]) => Promise<BulkDeleteResult>;
  onRetitle?: (threadIds: string[]) => Promise<BulkRetitleResult>;
  onArchive?: Archive;
};

export function BulkSelectBar({ pane, bulk, rows, selected, maxDeletable, freshConversation, onDelete, onRetitle, onArchive }: BulkActions) {
  const [confirming, setConfirming] = useState<{ ids: string[]; body: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { busy, operation, setOperation, finish } = bulk;
  const count = selected.size;
  const overLimit = maxDeletable !== undefined && count > maxDeletable;
  const archiveIds = pane ? rows.filter((row) => selected.has(row.threadId) && row.archivedAt === undefined).map((row) => row.threadId) : [...selected];
  const deleting = operation === "delete", retitling = operation === "retitle";
  useLayoutEffect(() => {
    const root = pane && cancel.current?.closest<HTMLElement>("[data-bot-threads-pane]");
    if (!root || busy || confirming) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || imeComposing(event) || document.querySelector('[aria-modal="true"], [data-thread-overlay]')
        || root.querySelector('[data-bot-threads-more] button[aria-expanded="true"]')) return;
      event.preventDefault();
      finish();
    };
    root.addEventListener("keydown", escape);
    return () => root.removeEventListener("keydown", escape);
  }, [pane, busy, confirming, finish]);
  const run = async (action: BulkOperation) => {
    if (busy) return;
    setOperation(action);
    setResult(null);
    try {
      if (action === "retitle" && onRetitle) {
        setResult(bulkRetitleOutcome(await onRetitle([...selected])));
      } else if (action === "archive" && onArchive) {
        const saved = await onArchive(archiveIds);
        const archived = saved ?? (pane ? [] : archiveIds);
        bulk.remove(archived);
        setResult(t("task.bulk.archiveResult", { count: archived.length }));
      } else if (action === "delete" && confirming) {
        const outcome = await onDelete(confirming.ids);
        bulk.remove(outcome.responses.flatMap((response) => response.deleted));
        setResult(bulkDeleteOutcome(outcome));
        setConfirming(null);
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : String(error));
      setConfirming(null);
    } finally {
      setOperation(null);
    }
  };
  useLayoutEffect(() => {
    if (pane && result && !busy && (document.activeElement === document.body || cancel.current?.parentElement?.contains(document.activeElement))) {
      cancel.current?.focus({ preventScroll: true });
    }
  }, [pane, result, busy]);
  return <div data-bulk-bar={pane ? "" : undefined} className="sticky bottom-0 z-10 -mx-1 border-t border-hairline/40 bg-panel px-2 py-1.5">
    <span role="status" className="block text-[11px] text-ink-secondary">
      {result ?? (overLimit ? t("task.bulk.channelLimit") : "")}
    </span>
    <div className={pane ? "grid grid-cols-2 gap-1 [&>button]:px-1 [&>button]:wrap-anywhere" : "flex items-center gap-2"}>
      <span role={pane ? "status" : undefined} aria-atomic={pane || undefined} className={pane ? "col-span-2 text-[12px] font-medium text-ink" : "min-w-0 flex-1 truncate text-[12px] font-medium text-ink"}>{t("task.bulk.selected", { count })}</span>
      <button ref={cancel} type="button" disabled={(!pane && count === 0) || busy} onClick={pane ? finish : () => bulk.setSelected(clearSelection())}
        className="rounded-md px-2.5 py-1 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-40">{t("task.bulk.cancel")}</button>
      {onRetitle && <button type="button" disabled={count === 0 || busy} aria-busy={retitling || undefined} onClick={() => void run("retitle")}
        className="rounded-md px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-raised disabled:opacity-40">
        {retitling ? t("task.bulk.retitling") : t("task.bulk.retitle")}
      </button>}
      {onArchive && <button type="button" disabled={!archiveIds.length || busy} aria-busy={operation === "archive" || undefined} onClick={() => void run("archive")}
        className="rounded-md px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-raised disabled:opacity-40">
        {t("task.bulk.archive", { count: archiveIds.length })}
      </button>}
      <button type="button" disabled={count === 0 || overLimit || busy} aria-busy={deleting || undefined}
        onClick={() => setConfirming({ ids: [...selected], body: bulkDeleteBody(rows, selected, freshConversation) })}
        className="rounded-md bg-danger px-2.5 py-1 text-[12px] font-medium text-white hover:brightness-110 disabled:opacity-40">
        {deleting ? t("task.bulk.deleting") : t("task.bulk.delete", { count })}
      </button>
    </div>
    {confirming && <ConfirmDialog open title={t("task.bulk.confirmTitle", { count: confirming.ids.length })} body={confirming.body} confirmLabel={t("task.bulk.delete", { count: confirming.ids.length })}
      returnFocus={pane ? focusPaneOpener : undefined} pending={deleting} onCancel={() => { if (!busy) setConfirming(null); }} onConfirm={() => void run("delete")} />}
  </div>;
}

export function ThreadListFooter({ total, canSelect, onShowAll, ...actions }: BulkActions & {
  total: number;
  canSelect: boolean;
  onShowAll?: () => void;
}) {
  const { pane, bulk } = actions;
  const wasActive = useRef(false);
  useLayoutEffect(() => {
    if (pane && wasActive.current && !bulk.active) {
      const root = document.querySelector("[data-bot-threads-pane]:not([hidden])");
      const target = root?.querySelector<HTMLElement>("[data-bot-threads-more] button:not(:disabled)") ?? root?.querySelector<HTMLElement>("[data-threads-pane-toggle], [data-sidebar-thread-row]");
      target?.focus({ preventScroll: true });
    }
    wasActive.current = bulk.active;
  }, [pane, bulk.active]);
  if (bulk.active) return <BulkSelectBar {...actions} />;
  if (pane || (!onShowAll && !canSelect)) return null;
  const link = "inline-flex h-7 items-center text-[13px] font-medium leading-4 text-ink-secondary hover:text-ink";
  return <div className="flex items-center justify-between pl-6 pr-2">
    {onShowAll ? <button type="button" onClick={onShowAll} className={link}>{t("task.showAll", { count: total })}</button> : <span />}
    {canSelect && <button type="button" onClick={bulk.start} className={link}>{t("task.bulk.select")}</button>}
  </div>;
}
