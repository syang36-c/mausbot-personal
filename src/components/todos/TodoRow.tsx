import { BellRing, Circle, CircleCheck, Ellipsis, GripVertical, MessageCircle } from "lucide-react";
import type { DragEvent, MouseEvent, ReactNode } from "react";

import type { Rule } from "../../../shared/todo-rule";

import { SidebarPopoverMenu, type SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { namesLocale } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { TodoRescheduleMenu, type Pick, type Todo } from "./TodoRescheduleMenu";

/** 每 2 周的周二、周四: the whole rule in words. */
export function ruleText(rule: Rule): string {
  const { unit, every, basis, weekdays = [], day, nth } = rule;
  const weekdayName = (each: number) => new Intl.DateTimeFormat(namesLocale(), { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2024, 0, each));
  const days = weekdays.map(weekdayName).join(t("todos.listSeparator"));
  const onDay = nth ? t("todos.onNth", { nth: t(`todos.custom.nth.${nth.n}` as LocaleKey).toLocaleLowerCase(), day: weekdayName(nth.weekday) })
    : day === "last" ? t("todos.onLastDay") : day ? t("todos.onDay", { day }) : "";
  const text = unit === "day" ? (every === 1 ? t("todos.daily") : t("todos.everyDays", { n: every }))
    : unit === "year" ? (every === 1 ? t("todos.yearly") : t("todos.everyYears", { n: every }))
    : unit === "month" ? (onDay ? (every === 1 ? t("todos.monthlyOn", { when: onDay }) : t("todos.everyMonthsOn", { n: every, when: onDay })) : every === 1 ? t("todos.monthly") : t("todos.everyMonths", { n: every }))
    : !days ? (every === 1 ? t("todos.weeklyPlain") : t("todos.everyWeeks", { n: every }))
    : every > 1 ? t("todos.everyWeeksOn", { n: every, days })
    : weekdays.join() === "1,2,3,4,5" ? t("todos.weekdays") : t("todos.weekly", { day: days });
  return basis === "done" ? t("todos.afterDone", { rule: text }) : text;
}

/** The circle that finishes a todo or a step: filled once done. */
export const TodoCircle = ({ done, size = 16 }: { done: boolean; size?: number }): ReactNode => done
  ? <CircleCheck size={size} aria-hidden className="fill-ink-tertiary text-ink-tertiary [&>path]:stroke-app" /> : <Circle size={size} aria-hidden />;

export interface RowDrag {
  line: "above" | "below" | null;
  onDragStart: (event: DragEvent) => void;
  onDragOver: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
  onDragEnd: () => void;
}

export function TodoRow({ todo, today, now, next, repeats, checked, tail, strong, second, note, missed, indent, selected, open, fading, tabIndex, failed, disabled, drag, menu, onToggle, onPick, onChat, onCard, onClick }: {
  todo: Todo;
  today: string;
  now: string;
  next?: string | null;
  repeats?: boolean;
  checked: boolean;
  /** The one thing said at the end of the row. */
  tail: string;
  /** Today's clock reads stronger than other ends. */
  strong?: boolean;
  /** The next step. */
  second?: string;
  note?: string;
  /** The turn before this one was not done. */
  missed?: { text: string; makeUp: () => void };
  indent?: boolean;
  selected: boolean;
  open: boolean;
  /** Leaving the list. */
  fading: boolean;
  tabIndex: number;
  failed?: { why: string; retry: () => void; label?: string };
  /** Nothing on the row can be changed. */
  disabled?: boolean;
  drag?: RowDrag;
  menu: SidebarMenuItem[];
  onToggle: () => void;
  onPick: (pick: Pick) => void;
  /** Opens the chat it came from. */
  onChat?: () => void;
  /** Opens the cards its report became, in place of the chat. */
  onCard?: () => void;
  onClick: (event: MouseEvent) => void;
}) {
  return (
    <li data-todo-row={todo.id} tabIndex={tabIndex} onClick={onClick} draggable={!!drag} aria-selected={selected || undefined} title={disabled ? t("todos.offline") : undefined}
      onDragStart={drag?.onDragStart} onDragOver={drag?.onDragOver} onDrop={drag?.onDrop} onDragEnd={drag?.onDragEnd}
      className={cn(
        "group/todo relative flex min-h-14 cursor-default items-start gap-2 px-5 py-3 focus-visible:bg-ink/[0.04] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
        disabled ? "*:opacity-50 [&>fieldset>*]:opacity-50" : "hover:bg-ink/[0.04] active:bg-ink/[0.08]",
        fading && "opacity-0 transition-opacity duration-[180ms] motion-reduce:transition-none", indent && "ps-12", (open || selected) && "bg-ink/[0.06]",
        drag?.line === "above" && "before:absolute before:inset-x-5 before:top-0 before:h-0.5 before:bg-accent",
        drag?.line === "below" && "after:absolute after:inset-x-5 after:bottom-0 after:h-0.5 after:bg-accent",
      )}>
      {drag && <GripVertical size={16} aria-hidden className="absolute start-0.5 top-5 text-ink-tertiary opacity-0 group-hover/todo:opacity-100 group-focus-within/todo:opacity-100 touch:opacity-100" />}
      <fieldset disabled={disabled} className="contents">
        {/* The circle, the first line of the title and the end of the row share one midline: 32px tall, 44px by touch. */}
        <button type="button" role="checkbox" tabIndex={-1} aria-checked={checked} aria-label={t("todos.markDone", { title: todo.title })} onClick={onToggle}
          className="-ms-2 flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-ink touch:size-11"><TodoCircle done={checked} size={20} /></button>
        <div className="min-w-0 flex-1 pt-1.5 touch:pt-3">
          <span data-todo-title dir="auto" title={todo.title} className={cn("block truncate text-[15px] leading-5", checked ? "text-ink-tertiary line-through" : "text-ink")}>{todo.title}</span>
          {second && <span className="block truncate text-[13px] leading-[18px] text-ink-secondary">{second}</span>}
          {note && <span className="block truncate text-[12px] leading-4 text-ink-tertiary">{note}</span>}
          {missed && (
            <span className="block text-[12px] leading-4 text-ink-tertiary">
              {missed.text} <button type="button" tabIndex={-1} onClick={missed.makeUp} className="font-semibold text-ink-secondary">{t("todos.makeUp")}</button>
            </span>
          )}
          {failed && (
            <span role="alert" className="block text-[12px] text-ink">
              {failed.why} <button type="button" tabIndex={-1} onClick={failed.retry} className="font-semibold">{failed.label ?? t("todos.retry")}</button>
            </span>
          )}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-1 touch:h-11">
          {(onCard ?? onChat) && (
            <button type="button" data-todo-chat tabIndex={-1} onClick={onCard ?? onChat} className="me-2 flex h-8 items-center gap-1.5 rounded-full border border-hairline px-3 text-[13px] font-medium text-ink hover:bg-ink/[0.06] touch:h-11">
              <MessageCircle size={14} aria-hidden />{t(onCard ? "cards.openCard" : "todos.openChat")}
            </button>
          )}
          {todo.insist && !!tail && <BellRing size={14} role="img" aria-label={t("todos.insist")} className="shrink-0 text-ink-secondary" />}
          <TodoRescheduleMenu todo={todo} today={today} now={now} next={next} repeats={repeats} label={tail} name={[t("todos.reschedule"), tail].filter(Boolean).join(" ")} onPick={onPick} tabIndex={-1}
            className={cn("min-h-6 min-w-4 rounded-md px-1 text-end text-[13px] font-medium leading-5 tabular-nums", strong && !checked ? "text-ink" : "text-ink-tertiary")} />
          <span data-todo-more className="absolute end-0 opacity-0 group-focus-within/todo:opacity-100 group-hover/todo:opacity-100 touch:static touch:opacity-100">
            <SidebarPopoverMenu ariaLabel={t("todos.more")} placement="below" align="end" triggerClassName="flex h-6 w-5 items-center justify-center rounded-md text-ink-secondary" triggerTabIndex={-1}
              items={menu} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />
          </span>
        </div>
      </fieldset>
    </li>
  );
}
