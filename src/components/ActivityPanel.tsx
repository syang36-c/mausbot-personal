import { routineLineText } from "@/lib/activity-text";
import { useStoreDispatch } from "@/state/store-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, RefreshCw, X } from "lucide-react";
import { type Bot } from "@/state/store";
import { cn } from "@/lib/cn";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import {
  activityApp,
  activityLabel,
  formatActivityTime,
  groupActivityByDay,
  outcomeChip,
  type ActivityRow,
  type ChipTone,
} from "@/lib/activity";
import { listenLiveFrames } from "@/lib/live-events";
import { useActivityFocus } from "@/lib/activity-focus";
import { localizedTaskTitle } from "@/lib/task-title";
import { t } from "@/lib/i18n";
import { serverFetch } from "@/lib/relay-server";
import { useAdvancedMode } from "@/lib/interface-mode";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";

const LIMIT = 300;

const TONE_CLASS: Record<ChipTone, { desktop: string; compact: string }> = {
  ok: { desktop: "bg-success/12", compact: "bg-accent/12 text-accent" },
  danger: { desktop: "bg-danger/15", compact: "bg-danger/15 text-danger" },
  accent: { desktop: "bg-accent/12", compact: "bg-accent/12 text-accent" },
  warn: { desktop: "bg-warning/15", compact: "bg-warning/15 text-warning" },
};

export function ActivityPanel({ bot, overlay }: { bot: Bot; overlay?: boolean }) {
  const dispatch = useStoreDispatch();
  const { dragProps } = useCaptionChrome();
  const advanced = useAdvancedMode(), phone = useMediaQuery(PHONE_LAYOUT);
  const desktopAdvanced = advanced && !phone;
  const headerButton = desktopAdvanced ? "ui-icon-button ui-button-ghost" : "rounded-md p-1 text-ink-secondary hover:bg-raised hover:text-ink";
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadAbort = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    try {
      const res = await serverFetch(`/api/bots/${bot.id}/activity?limit=${LIMIT}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`${res.status}`);
      // SAFETY: the same-version harness's typed activity endpoint; malformed transport data is handled by catch.
      const next = (await res.json()) as { rows: ActivityRow[] };
      if (controller.signal.aborted) return;
      setRows(next.rows);
      setError(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (loadAbort.current === controller) loadAbort.current = null;
    }
  }, [bot.id]);

  useEffect(() => {
    setRows(null);
    void load();
    return () => loadAbort.current?.abort();
  }, [load]);

  const threadKey = [bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)].join("\n");
  const threadIds = useMemo(() => new Set(threadKey.split("\n")), [threadKey]);
  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | null = null;
    const stopLive = listenLiveFrames({
      onMissedFrames: () => void load(),
      onFrame: (frame) => {
        if (frame.kind !== "runtime") return;
        const runtime = frame.event;
        if (!threadIds.has(runtime.threadId)) return;
        if (
          runtime.type === "turn.completed" ||
          runtime.type === "runtime.error" ||
          runtime.type === "request.opened" ||
          runtime.type === "request.resolved" ||
          runtime.type === "item.completed" ||
          (runtime.type === "item.updated" && runtime.itemType === "tool")
        ) {
          if (settle) clearTimeout(settle);
          settle = setTimeout(() => void load(), 400);
        }
      },
    });
    return () => {
      stopLive();
      if (settle) clearTimeout(settle);
    };
  }, [threadIds, load]);

  const days = useMemo(() => (rows ? groupActivityByDay(rows, new Date()) : []), [rows]);
  const focus = useActivityFocus(bot.id);
  const scrolled = useRef<typeof focus>(null);
  const list = useRef<HTMLDivElement>(null);
  const focused = (row: ActivityRow) => Boolean(focus?.turnId && row.turnId === focus.turnId && row.threadId === focus.threadId);
  useEffect(() => {
    if (!focus || (desktopAdvanced && focus === scrolled.current)) return;
    const target = list.current?.querySelector("[data-activity-focused]");
    if (!target) return;
    target.scrollIntoView({ block: "nearest" });
    scrolled.current = focus;
  }, [rows, focus, desktopAdvanced]);

  const targets = new Map(bot.tasks?.filter(task => task.threadId !== bot.threadId).map(task => [task.threadId, localizedTaskTitle(task.title)]));

  return (
    <aside aria-label={t("activity.panel.aria", { name: bot.name })} className={cn("animate-panel-in flex h-full w-[400px] max-w-full shrink-0 flex-col border-l border-hairline/40 bg-panel max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30", overlay && "absolute inset-y-0 right-0 z-30")}>
      <div {...dragProps} className="flex items-center justify-between px-4 py-3">
        <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <ListChecks size={16} className="text-ink-secondary" /> {t("activity.panel.title")}
        </span>
        <span className="flex items-center gap-1">
          <button
            onClick={() => void load()}
            className={headerButton}
            title={t("activity.panel.reload")}
            aria-label={t("activity.panel.reload")}
          >
            <RefreshCw size={desktopAdvanced ? 16 : 14} />
          </button>
          <button
            onClick={() => dispatch({ type: "toggleActivity", open: false })}
            aria-label={t("activity.panel.close")}
            title={t("activity.panel.close")}
            className={headerButton}
          >
            <X size={desktopAdvanced ? 16 : 18} />
          </button>
        </span>
      </div>

      <p className="border-b border-hairline/40 px-4 pb-3 text-[12px] text-ink-secondary">
        {t("activity.panel.subtitle", { name: bot.name, count: LIMIT })}
      </p>

      <div ref={list} className="min-h-0 flex-1 overflow-y-auto">
        {error && <div className="px-4 py-3 text-[13px] text-danger">{t("activity.panel.error", { message: error })}</div>}
        {rows && rows.length === 0 && !error && (
          <div className="px-4 py-6 text-[13px] text-ink-secondary">
            {t("activity.panel.empty", { name: bot.name })}
          </div>
        )}
        {!rows && !error && <div className="px-4 py-6 text-[13px] text-ink-secondary">{t("activity.panel.loading")}</div>}
        {days.map((day) => (
          <section key={day.key}>
            <h3 className="sticky top-0 bg-panel px-4 pt-3 pb-1 text-[12px] font-medium text-ink-secondary">
              {day.label}
            </h3>
            {day.rows.map((row) => (
              <ActivityLine key={`${row.threadId}:${row.at}:${row.tool}:${row.requestId ?? ""}`} row={row}
                desktopAdvanced={desktopAdvanced} target={targets.get(row.threadId)} focused={focused(row)}
                onJump={() => dispatch({ type: "switchTask", botId: bot.id, threadId: row.threadId })} />
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

function ActivityLine({ row, target, focused, onJump, desktopAdvanced }: { row: ActivityRow; target?: string; focused: boolean; onJump: () => void; desktopAdvanced: boolean }) {
  const chip = outcomeChip(row.outcome);
  const size = desktopAdvanced ? "text-[12px] leading-4" : "text-[11px]";
  const Tag = target ? "button" : "div";
  return (
    <Tag
      type={target ? "button" : undefined}
      onClick={target ? onJump : undefined}
      aria-current={focused || undefined}
      data-activity-focused={focused ? "" : undefined}
      className={cn("flex w-full items-start gap-3 border-b border-hairline/20 px-4 py-2 text-left", target && "hover:bg-raised/60", focused && "bg-raised/60", focused && desktopAdvanced && "scroll-mt-8")}
      title={row.tool}
    >
      <time dateTime={row.at} className={cn("mt-[2px] shrink-0 tabular-nums text-ink-secondary", size, desktopAdvanced && "font-medium")}>{formatActivityTime(row.at)}</time>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13px] text-ink">
          {row.app && <span className="font-medium">{activityApp(row)}</span>}
          {row.app && <span className="text-ink-secondary">·</span>}
          <span className="min-w-0 break-words">{activityLabel(row)}</span>
        </span>
        {row.summary && (
          <span className={cn("mt-0.5 block whitespace-pre-wrap break-words font-mono text-ink-secondary", size)}>{routineLineText(row.summaryCode, row.summary, row.summaryParams)}</span>
        )}
        {target && <span className="mt-1 block break-words text-xs text-accent">{t("activity.panel.openOtherTask", { name: target })}</span>}
      </span>
      <span className={cn("mt-[2px] shrink-0 rounded px-1.5 py-0.5 font-medium", size,
        desktopAdvanced ? ["text-ink", TONE_CLASS[chip.tone].desktop] : TONE_CLASS[chip.tone].compact)}>
        {chip.text}
      </span>
    </Tag>
  );
}
