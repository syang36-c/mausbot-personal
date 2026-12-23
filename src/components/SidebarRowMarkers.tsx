import { Star } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { Mark } from "@/lib/sidebar-attention";
import { StatusMark } from "./StatusMark";
import { MAIN_THREAD_TITLE } from "../../shared/wire";

/** The colour behind a Simple row, which the status dot on its avatar is ring-cut against. */
export function rowSurface(selected: boolean): string {
  return selected
    ? "[--row:var(--color-raised)]"
    : "[--row:var(--color-panel)] max-md:[--row:var(--color-app)] hover:[--row:color-mix(in_srgb,var(--color-ink)_6%,var(--color-panel))]";
}

/** The conversation the chat window has open: the same plain fill as a selected row. */
export const rowSelectedSurface = "bg-raised";

/** The row's one mark at its end, in the spot its ⋯ takes on hover or focus. A touch screen always shows the ⋯, so
 * there the mark sits just before it, at the end of the name line. */
export function RowMark({ mark }: { mark: Mark }) {
  if (!mark) return null;
  return (
    <>
      <span aria-hidden="true" data-row-dot="" className="pointer-events-none absolute right-[3px] top-1/2 flex size-6 -translate-y-1/2 items-center justify-center transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 touch:opacity-0 max-md:hidden">
        <StatusMark mark={mark} label="" />
      </span>
      <StatusMark mark={mark} label="" className="hidden self-center max-md:inline-flex touch:inline-flex" />
    </>
  );
}

/** Room at a Simple row's end on a computer for its dot, and for the actions that take its place on hover. */
const ROW_END_ROOM = "md:pe-7 md:group-hover:pe-[3.25rem] md:group-focus-within:pe-[3.25rem] md:touch:pe-[3.25rem]";

/** A Simple row's second line on a computer: what the bot is doing, or else its role. */
export function rowSecondLine(doing: boolean): string {
  return doing ? ROW_END_ROOM : "md:sr-only";
}

export function RowRole({ role }: { role: string }) {
  return <div data-bot-role="" title={role} className={cn("truncate text-[13px] leading-[18px] text-ink-secondary max-md:hidden", ROW_END_ROOM)}>{role}</div>;
}

/** What the row's mark shows, said once for a screen reader. */
export function RowStatusText({ mark }: { mark: Mark }) {
  return mark && <span className="sr-only">{t(mark === "needs" ? "sidebar.preview.waiting" : "chat.activity.working")}</span>;
}

export function titleSaysMain(title: string): boolean {
  const said = title.trim().toLocaleLowerCase();
  return [MAIN_THREAD_TITLE, t("task.mainThread"), t("sidebar.threads.main")].some((word) => word.toLocaleLowerCase() === said);
}

/** The bot's main thread ("Set as main thread"): one mark for every list of its threads. It never shrinks, so a long
 * title is cut short before it. Beside a title that already says Main it keeps only the star. */
export function MainThreadMark({ className, threadTitle, iconOnly }: { className?: string; threadTitle?: string; iconOnly?: boolean }) {
  const bare = iconOnly || (threadTitle !== undefined && titleSaysMain(threadTitle));
  const label = t("sidebar.bot.simple.mainThread");
  return <span role="img" data-main-thread-mark="" aria-label={label} title={label}
    className={cn("flex shrink-0 items-center gap-1 text-[12px] font-medium leading-4 text-ink-secondary", className)}>
    <Star size={14} aria-hidden="true" className="fill-current" />{!bare && t("sidebar.threads.main")}
  </span>;
}
