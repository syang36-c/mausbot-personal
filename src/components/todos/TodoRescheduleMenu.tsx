import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { Rule } from "../../../shared/todo-rule";
import type { TodoItem } from "../../../shared/todo-views";
import { MENU_META, MENU_NOTE, MENU_ROW, MENU_SEPARATOR, MENU_SHEET } from "@/components/menu-recipe";
import { nextMenuIndex } from "@/components/SidebarPopoverMenu";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { namesLocale } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

/** A row of the sync, with the fields the page draws beyond what grouping needs. */
export type Todo = TodoItem & {
  note?: string; parentId?: string | null; listId?: string | null; loud?: "full" | "banner" | "alarm"; insist?: boolean;
  reminders?: Reminder[] | null; seriesId?: string | null; occurrenceDate?: string | null;
  planZone?: string | null;
  source?: { kind: string; bot_name?: string; thread_id?: string; message_id?: string };
};
export type Reminder = { base: "plan" | "due"; minutes: number } | { base: "plan" | "due"; days: number; time: string } | { at: string };
export type Series = { id: string; rule?: Rule | null; endsOn?: string | null; leftCount?: number | null; endedAt?: number | null };
export type Pick = { skip: true } | { fields: { planDate?: string | null; planTime?: string | null } };

const DAY_MS = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date: string, days: number) => new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);
/** 0 is Monday. */
export const weekday = (date: string) => (new Date(utc(date)).getUTCDay() + 6) % 7;

function zoned(at: number, zone: string | undefined) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(at).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
/** The instant a clock in `zone` shows `wall` (YYYY-MM-DDTHH:mm). */
export function wallAt(wall: string, zone: string | undefined): number {
  const target = Date.parse(`${wall}Z`);
  const off = (at: number) => { const { day, time } = zoned(at, zone); return Date.parse(`${day}T${time}Z`) - at; };
  return target - off(target - off(target));
}
export const localDay = (at: number, zone: string | undefined) => zoned(at, zone).day;
export const localTime = (at: number, zone: string | undefined) => zoned(at, zone).time;

/** 12/28, with the year when it is not this one. */
export function monthDay(date: string, today: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${String(year) === today.slice(0, 4) ? "" : `${year}/`}${month}/${day}`;
}
/** 周五 12/18 */
export const weekDate = (date: string, today: string) =>
  `${new Intl.DateTimeFormat(namesLocale(), { weekday: "short", timeZone: "UTC" }).format(utc(date))} ${monthDay(date, today)}`;

/** Today is only its clock; tomorrow says so; every other day is written out. */
export function todoWhen(date: string, time: string | null | undefined, today: string): string {
  const name = date === today ? (time ? "" : t("todos.today")) : `${date === addDays(today, 1) ? `${t("todos.tomorrow")} ` : ""}${weekDate(date, today)}`;
  return [name, time].filter(Boolean).join(" ");
}

export function TodoRescheduleMenu({ todo, today, now, next: nextDay, repeats = false, label, name, className, tabIndex, onPick }: {
  /** Null for several at once. */
  todo: Todo | null;
  today: string;
  now: string;
  /** The next occurrence's day, when the calendar sets it. */
  next?: string | null;
  /** A rule is still in force. */
  repeats?: boolean;
  label: ReactNode;
  name: string;
  className?: string;
  tabIndex?: number;
  onPick: (pick: Pick) => void;
}) {
  const [page, setPage] = useState<null | "rows" | "date" | "time">(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (root.current?.contains(document.activeElement)) trigger.current?.focus();
    setPage(null);
  };
  usePopoverDismiss(!!page, root, close);

  useEffect(() => {
    if (page) root.current?.querySelector<HTMLElement>('[role="menu"] input, [role="menuitem"]')?.focus();
  }, [page]);

  const onSheetKey = (event: KeyboardEvent<HTMLElement>) => {
    // Escape goes on to the dismiss hook; the page's own keys stay out of the sheet.
    if (event.key === "Escape") return;
    event.stopPropagation();
    // A date or clock box keeps its arrows.
    if (page !== "rows") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
    const next = nextMenuIndex(event.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
    if (next === null) return;
    event.preventDefault();
    rows[next]?.focus();
  };

  // This one cannot be moved onto the next.
  const skip = repeats && !!nextDay && nextDay <= addDays(today, 1);
  const wd = weekday(today);
  const shortcuts = [
    { key: "today", date: today, meta: weekDate(today, today) },
    { key: skip ? "skip" : "tomorrow", date: addDays(today, 1), meta: weekDate(addDays(today, 1), today) },
    { key: "weekend", date: addDays(today, (5 - wd + 7) % 7 || 7), meta: weekDate(addDays(today, (5 - wd + 7) % 7 || 7), today) },
    { key: "nextMonday", date: addDays(today, 7 - wd), meta: monthDay(addDays(today, 7 - wd), today) },
  ].filter((each, i, all) => all.findIndex((other) => other.date === each.date) === i)
    // A repeat cannot be moved onto the next one or past it.
    .filter((each) => each.key === "skip" || !nextDay || each.date < nextDay);
  // A clock set on a day that has gone by is meant for today.
  const clockDay = todo?.planDate && todo.planDate > today ? todo.planDate : today;
  const past = !!time && clockDay === today && time <= now;

  const pick = (chosen: Pick) => { close(); onPick(chosen); };
  const item = (text: string, meta: string | null, onClick: () => void) => (
    <button key={text} type="button" role="menuitem" onClick={onClick} className={cn(MENU_ROW, "w-full justify-between text-ink hover:bg-menu-hover")}>
      <span>{text}</span>
      {meta && <span className={MENU_META}>{meta}</span>}
    </button>
  );
  const save = (disabled: boolean, onClick: () => void) => (
    <button type="button" disabled={disabled} onClick={onClick} className="self-end rounded-md px-2 py-1 text-[13px] font-medium text-accent-text disabled:opacity-40">{t("common.save")}</button>
  );
  const field = "w-full rounded-md border border-hairline bg-app px-2 py-1 text-[13px] text-ink";

  return (
    <span ref={root} className="relative inline-flex">
      <button ref={trigger} type="button" data-todo-when tabIndex={tabIndex} aria-haspopup="menu" aria-expanded={!!page} aria-label={name} onClick={() => setPage(page ? null : "rows")} className={className}>{label}</button>
      {page && (
        <div role="menu" aria-label={t("todos.reschedule")} className={cn(MENU_SHEET, "absolute end-0 top-full z-50 w-[237px] text-start")}
          onKeyDown={onSheetKey}>
          {page === "rows" && (
            <>
              {shortcuts.map((each) => item(t(each.key === "skip" ? "todos.skip" : each.key === "today" ? "todos.today" : each.key === "tomorrow" ? "todos.tomorrow" : each.key === "weekend" ? "todos.weekend" : "todos.nextMonday"), each.meta,
                () => pick(each.key === "skip" ? { skip: true } : { fields: { planDate: each.date } })))}
              {item(t("todos.pickDay"), null, () => { setDate(todo?.planDate ?? today); setPage("date"); })}
              <div className={MENU_SEPARATOR} />
              {todo && item(t("todos.remind"), todo.planTime, () => { setTime(todo.planTime ?? ""); setPage("time"); })}
              {!repeats && item(t("todos.noDate"), null, () => pick({ fields: { planDate: null } }))}
              {repeats && <p className={MENU_NOTE}>{t("todos.onlyThis")}</p>}
            </>
          )}
          {page === "date" && (
            <>
              <input type="date" min={today} max={nextDay ? addDays(nextDay, -1) : undefined} value={date} onChange={(event) => setDate(event.target.value)} aria-label={t("todos.pickDay")} className={field} />
              {save(!date || date < today || (!!nextDay && date >= nextDay), () => pick({ fields: { planDate: date } }))}
            </>
          )}
          {page === "time" && (
            <>
              <input type="time" value={time} onChange={(event) => setTime(event.target.value)} aria-label={t("todos.remind")} className={field} />
              {past && <p className={MENU_NOTE}>{t("todos.timePassed")}</p>}
              {save(!time || past, () => pick({ fields: { planDate: clockDay, planTime: time } }))}
            </>
          )}
        </div>
      )}
    </span>
  );
}
