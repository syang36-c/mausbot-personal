import type { useTranscriptViewport } from "@/hooks/use-transcript-viewport";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { memoInLocale } from "@/lib/locale-memo";
import { dayLabel } from "@/lib/transcript-derivations";
import { formatTime } from "@/state/store";

export const DaySeparator = memoInLocale(function DaySeparator({ at, today, simple = false, dateOnly = false }: { at: number; today: number; simple?: boolean; dateOnly?: boolean }) {
  return (
    <div className={cn("text-center text-[12px] font-medium leading-4 text-ink-secondary", simple ? "pt-5 pb-1" : dateOnly ? "py-1" : "py-3")}>
      {dayLabel(at, today)}{!dateOnly && ` ${formatTime(at)}`}
    </div>
  );
});

export function TranscriptStart({ viewport, desktopAdvanced }: { viewport: ReturnType<typeof useTranscriptViewport>; desktopAdvanced: boolean }) {
  const { topSentinelRef, hasEarlier, hiddenCount, olderPending, showOlderLoading, olderFailed, shortTranscript, showEarlier, loadOlder } = viewport;
  const sentinel = <div ref={topSentinelRef} className="h-2 w-full pointer-events-none" aria-hidden="true" />;
  if (!desktopAdvanced) return olderPending ? (
    <div className="flex items-center justify-center gap-2 py-3 text-xs text-ink-tertiary">
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      <span>{t("chat.loadingEarlier")}</span>
    </div>
  ) : hasEarlier ? sentinel : null;
  return (
    <div className="relative flex h-8 shrink-0 items-center justify-center">
      {sentinel}
      {showOlderLoading ? <span role="status" className="absolute text-xs text-ink-secondary">{t("chat.loadingEarlier")}</span>
        : !olderPending && hasEarlier && (olderFailed || shortTranscript) && (
          <button type="button" className="ui-pill absolute h-8" onClick={hiddenCount > 0 ? showEarlier : loadOlder}>
            {olderFailed ? t("chat.retryEarlier") : hiddenCount > 0 ? t("chat.showEarlier", { count: hiddenCount }) : t("chat.loadEarlier")}
          </button>
        )}
    </div>
  );
}
