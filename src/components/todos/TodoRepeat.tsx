import { useState, type ReactNode } from "react";

import { nextDate, type Rule } from "../../../shared/todo-rule";
import { namesLocale } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { weekday, type Series, type Todo } from "./TodoRescheduleMenu";
import { ruleText } from "./TodoRow";

export const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-9 items-center justify-between gap-3 text-[13px] leading-[18px]">
    <span className="shrink-0 text-ink-secondary">{label}</span>
    <div className="flex min-w-0 items-center justify-end gap-2 text-end text-ink">{children}</div>
  </div>
);

/** The day of the next occurrence if this one were closed today; null when there is none. */
export function nextOn(todo: Todo, series: Series | undefined, today: string): string | null {
  const rule = series?.rule;
  if (!rule || series.endedAt) return null;
  const next = nextDate(rule, rule.basis === "done" ? today : todo.occurrenceDate ?? today, today);
  return series.endsOn && next > series.endsOn ? null : next;
}

/** Only a repeat that goes by the calendar holds a row back from the next. */
export const comingOf = (todo: Todo, series: Series | undefined, today: string) => (series?.rule?.basis === "schedule" ? nextOn(todo, series, today) : null);

/** The rules offered in one press, on the day the todo stands on. */
function rulesFor(date: string): Array<Rule | null> {
  const every = { every: 1, basis: "schedule" } as const;
  return [null, { unit: "day", ...every }, { unit: "week", ...every, weekdays: [1, 2, 3, 4, 5] }, { unit: "week", ...every, weekdays: [weekday(date) + 1] }, { unit: "month", ...every, day: Number(date.slice(8)) }];
}

const select = "min-w-0 max-w-full truncate rounded-md bg-transparent text-end text-[13px] text-ink";
const UNITS = ["day", "week", "month", "year"] as const;
const NTH = [1, 2, 3, 4, -1] as const;
const dayName = (day: number) => new Intl.DateTimeFormat(namesLocale(), { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2024, 0, day));

function CustomRule({ from, date, onSave }: { from: Rule | null | undefined; date: string; onSave: (rule: Rule) => void }) {
  const [every, setEvery] = useState(String(from?.every ?? 1));
  const [unit, setUnit] = useState<Rule["unit"]>(from?.unit ?? "week");
  const [days, setDays] = useState<number[]>(from?.weekdays ?? [weekday(date) + 1]);
  const [by, setBy] = useState<"day" | "nth">(from?.nth ? "nth" : "day");
  const [day, setDay] = useState(String(from?.day ?? Number(date.slice(8))));
  const [n, setN] = useState(from?.nth?.n ?? 1);
  const [wanted, setWanted] = useState(from?.nth?.weekday ?? weekday(date) + 1);
  const count = Number(every);
  const valid = Number.isInteger(count) && count >= 1 && count <= 99 && (unit !== "week" || days.length > 0);
  const save = () => onSave({
    unit, every: count, basis: from?.basis ?? "schedule",
    ...(unit === "week" && { weekdays: [...days].sort() }),
    ...(unit === "month" && (by === "nth" ? { nth: { n, weekday: wanted } } : { day: day === "last" ? "last" : Number(day) })),
    ...(unit === "year" && from?.unit === "year" && { day: from.day }),
  });
  return (
    <div className="flex flex-col items-end gap-2 py-1 text-[13px] text-ink">
      <div className="flex items-center gap-2">
        <span className="text-ink-secondary">{t("todos.custom.every")}</span>
        <input type="number" min={1} max={99} value={every} aria-label={t("todos.custom.every")} onChange={(event) => setEvery(event.target.value)} className="w-14 rounded-md border border-hairline bg-app px-1 text-end" />
        <select aria-label={t("todos.custom.unit")} value={unit} onChange={(event) => setUnit(event.target.value as Rule["unit"])} className={select}>
          {UNITS.map((each) => <option key={each} value={each}>{t(`todos.custom.${each}`)}</option>)}
        </select>
      </div>
      {unit === "week" && (
        <div className="flex flex-wrap justify-end gap-1">
          {[1, 2, 3, 4, 5, 6, 7].map((each) => (
            <button key={each} type="button" aria-pressed={days.includes(each)} onClick={() => setDays(days.includes(each) ? days.filter((other) => other !== each) : [...days, each])}
              className={cn("rounded-full px-2 py-1 text-[12px] font-medium", days.includes(each) ? "bg-accent text-white" : "bg-ink/[0.07] text-ink")}>{dayName(each)}</button>
          ))}
        </div>
      )}
      {unit === "month" && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <select aria-label={t("todos.custom.by")} value={by} onChange={(event) => setBy(event.target.value as "day" | "nth")} className={select}>
            <option value="day">{t("todos.custom.byDay")}</option>
            <option value="nth">{t("todos.custom.byWeekday")}</option>
          </select>
          {by === "day" ? (
            <select aria-label={t("todos.custom.byDay")} value={day} onChange={(event) => setDay(event.target.value)} className={select}>
              {Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
              <option value="last">{t("todos.custom.lastDay")}</option>
            </select>
          ) : (
            <>
              <select aria-label={t("todos.custom.nth")} value={n} onChange={(event) => setN(Number(event.target.value) as typeof n)} className={select}>
                {NTH.map((each) => <option key={each} value={each}>{t(`todos.custom.nth.${each}` as LocaleKey)}</option>)}
              </select>
              <select aria-label={t("todos.custom.weekday")} value={wanted} onChange={(event) => setWanted(Number(event.target.value))} className={select}>
                {[1, 2, 3, 4, 5, 6, 7].map((each) => <option key={each} value={each}>{dayName(each)}</option>)}
              </select>
            </>
          )}
        </div>
      )}
      <button type="button" disabled={!valid} onClick={save} className="rounded-md px-2 py-1 font-medium text-accent-text disabled:opacity-40">{t("common.save")}</button>
    </div>
  );
}

export function TodoRepeat({ todo, rule, date, onSet }: {
  todo: Todo;
  rule?: Rule | null;
  /** The day it stands on, or today. */
  date: string;
  onSet: (fields: Record<string, unknown>) => unknown;
}) {
  const [custom, setCustom] = useState(false);
  // A repeat needs a day to start from.
  const choose = (next: Rule | null) => onSet(next && !todo.planDate && !todo.dueDate ? { planDate: date, rule: next } : { rule: next });
  return (
    <>
      <Line label={t("todos.field.repeat")}>
        <select aria-label={t("todos.field.repeat")} value={custom ? "custom" : rule ? "current" : "0"} disabled={todo.state !== "open"} className={select}
          onChange={(event) => {
            const { value } = event.target;
            setCustom(value === "custom");
            if (value !== "custom" && value !== "current") void choose(rulesFor(date)[Number(value)]!);
          }}>
          {rule && <option value="current">{ruleText(rule)}</option>}
          {rulesFor(date).map((each, index) => <option key={index} value={index}>{each ? ruleText(each) : t("todos.noRepeat")}</option>)}
          <option value="custom">{t("todos.custom")}</option>
        </select>
      </Line>
      {custom && <CustomRule from={rule} date={date} onSave={(next) => { setCustom(false); void choose(next); }} />}
      {rule && (
        <Line label={t("todos.repeatFrom")}>
          <select aria-label={t("todos.repeatFrom")} value={rule.basis} onChange={(event) => onSet({ rule: { ...rule, basis: event.target.value } })} className={select}>
            <option value="schedule">{t("todos.repeatFixed")}</option>
            <option value="done">{t("todos.repeatAfterDone")}</option>
          </select>
        </Line>
      )}
    </>
  );
}
