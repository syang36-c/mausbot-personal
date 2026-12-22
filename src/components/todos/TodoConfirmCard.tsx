// What waits for a press before it is saved: a bulk change, or one that rests on something read (§6.2, §6.3).
import { useId, useState } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useSharedTodos } from "@/lib/todos";
import type { LocaleKey } from "@/locales";
import type { Message } from "@/state/store";
import { CardShell, end, ghost, heading, useCardOps, type Item } from "./TodoCardShell";
import { addDays, localDay, localTime, monthDay, TodoRescheduleMenu, todoWhen, weekDate, type Todo } from "./TodoRescheduleMenu";

const BULK_SHOWN = 3;
const SOURCES = new Set(["outside", "pasted", "image", "said", "silences"]);

type Times = { planDate?: string | null; planTime?: string | null };
type When = Times & Pick<NonNullable<Item["when"]>, "dueDate" | "dueTime">;

/** A card's `before`, "M/D HH:MM" with no year (server/todo/gate.ts), in the words the rows use. */
function wasWhen(before: string, today: string) {
  const [, month, day, time] = /^(\d+)\/(\d+)(?: (\d\d:\d\d))?$/.exec(before) ?? [];
  if (!month) return before;
  const year = Number(today.slice(0, 4));
  const [date] = [year - 1, year, year + 1].map((each) => `${each}-${month.padStart(2, "0")}-${day!.padStart(2, "0")}`)
    .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(today)) - Math.abs(Date.parse(b) - Date.parse(today)));
  return todoWhen(date!, time, today);
}

/** What a row rests on, as one line of plain text. */
const shortBasis = (basis: string) => basis.replace(/\s+/g, " ").slice(0, 60);

export function TodoConfirmCard({ message }: { message: Message }) {
  const card = message.todo!;
  const { todos } = useSharedTodos();
  const head = useId();
  const ops = useCardOps();
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [times, setTimes] = useState<Record<string, Times>>({});
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [sent, setSent] = useState(false);
  const today = localDay(Date.now(), todos?.personZone);
  const now = localTime(Date.now(), todos?.personZone);
  const disabled = ops.busy || ops.offline || sent;
  const bulk = card.source === "bulk";

  const dueOf = (item: Item) => (item.todoId ? (todos?.byId.get(item.todoId) as Todo | undefined)?.dueDate : null);
  // Rows with a command change; one with only a todo stays as it is. What has a due date is asked about first.
  const acting = card.items.filter((item) => item.opId).sort((a, b) => Number(!dueOf(a)) - Number(!dueOf(b)));
  const still = card.items.filter((item) => !item.opId && item.todoId);
  const adds = acting.every((item) => !item.todoId);
  const rows = acting.flatMap((item) => (dropped.has(item.opId!) ? [] : [{ opId: item.opId!, ...(times[item.opId!] ? { fields: times[item.opId!] } : {}) }]));
  const source = card.source && (SOURCES.has(card.source) ? t(`todos.chat.source.${card.source}` as LocaleKey) : bulk ? "" : card.source);
  // One sentence behind every row is said once, under the source.
  const said = acting.every((item) => item.basis === acting[0]?.basis) ? acting[0]?.basis : undefined;
  const after = acting[0]?.after;
  const oneDay = bulk && !adds && after && /\d\/\d/.test(after) && acting.every((item) => item.after === after);
  const title = oneDay
    ? t("todos.chat.bulkMove", { count: acting.length, when: after.endsWith(monthDay(addDays(today, 1), today)) ? t("todos.tomorrow") : after })
    : t(adds ? "todos.chat.askAdd" : "todos.chat.askChange");

  const press = (kind: "confirm" | "reject") => void ops.send([{ kind, fields: { messageId: message.id, ...(kind === "confirm" && { rows }) } }], () => setSent(true));

  // Not pressed the day it was asked: one line until opened.
  if (!expanded && localDay(message.at, todos?.personZone) < today) {
    return (
      <CardShell kind={card.kind} headId={head} ops={ops}>
        <p id={head} className="flex min-h-9 items-center justify-between gap-2 text-[14px] text-ink">
          <span className="min-w-0 truncate">{t("todos.chat.waiting", { what: title })}</span>
          <button type="button" onClick={() => setExpanded(true)} className={ghost}>{t("todos.chat.expand")}</button>
        </p>
      </CardShell>
    );
  }

  const label = (item: Item, when: When | undefined) => {
    let before = item.before, next = item.after;
    if (when) {
      before &&= wasWhen(before, today);
      const plan = when.planDate ? todoWhen(when.planDate, when.planTime, today) : "";
      const due = when.dueDate ? t("todos.due", { date: todoWhen(when.dueDate, when.dueTime, today) }) : "";
      if (!item.todoId) next = plan && due ? t("todos.chat.dueThen", { due, change: plan }) : plan || due;
      // A planned day still where it was means the due date is what moves.
      else next = !times[item.opId!] && plan === before ? due || plan : plan || due;
    }
    let change = before && next ? `${before} → ${next}` : next || t("todos.chat.noDate");
    if (!bulk && item.todoId && when) change = `${t("todos.chat.moveRow")} ${change}`;
    const due = dueOf(item);
    return bulk && due ? t("todos.chat.dueThen", { due: t("todos.due", { date: weekDate(due, today) }), change }) : change;
  };
  const fold = bulk && acting.length > BULK_SHOWN && !all;

  return (
    <CardShell kind={card.kind} headId={head} ops={ops}>
      <h3 id={head} className={cn("min-h-9 py-1.5", heading)}>{title}</h3>
      {source && <p className="truncate text-[13px] leading-[18px] text-ink-secondary">{source}</p>}
      {said && <p dir="auto" className="truncate text-[13px] leading-[18px] text-ink-secondary">{t("todos.chat.youSaid", { said: shortBasis(said) })}</p>}
      <fieldset disabled={disabled} aria-busy={ops.busy || undefined} className="contents">
        <ul>
          {acting.slice(0, fold ? BULK_SHOWN : undefined).map((item) => {
            const given = times[item.opId!];
            // A new day alone keeps the row's planned clock; no day, no clock.
            const when = item.when && { ...item.when, ...given, ...(given?.planDate === null && { planTime: null }) };
            const text = label(item, when);
            return (
              <li key={item.opId} className="flex items-start gap-3 py-2">
                <input type="checkbox" aria-label={item.title} checked={!dropped.has(item.opId!)} className="mt-0.5 size-4 shrink-0 accent-accent"
                  onChange={() => setDropped((held) => { const next = new Set(held); if (!next.delete(item.opId!)) next.add(item.opId!); return next; })} />
                <span className="min-w-0 flex-1">
                  <span dir="auto" title={item.title} className="block truncate text-[14px] leading-5 text-ink">{item.title}</span>
                  {!said && item.basis && <span dir="auto" className="block truncate text-[12px] leading-4 text-ink-tertiary">{shortBasis(item.basis)}</span>}
                </span>
                <span className="flex max-w-[60%] shrink-0 justify-end text-end">
                  {when ? (
                    <TodoRescheduleMenu todo={when.planDate ? when as Todo : null} today={today} now={now} label={text} name={`${t("todos.reschedule")} ${item.title}`}
                      onPick={(pick) => { if ("fields" in pick) setTimes((held) => ({ ...held, [item.opId!]: { ...held[item.opId!], ...pick.fields } })); }}
                      className={cn(end, "-mx-1 -my-0.5 min-h-6 shrink rounded-md px-1 text-end")} />
                  ) : <span className={cn(end, "shrink")}>{text}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        {fold && <button type="button" onClick={() => setAll(true)} className={ghost}>{t("todos.chat.more", { count: acting.length - BULK_SHOWN })}</button>}
        {!!still.length && (
          <p className="flex min-h-9 items-center justify-between gap-2 text-[12px] text-ink-secondary">
            <span>{t("todos.chat.still", { count: still.length })}</span>
            {!skipped && <button type="button" onClick={() => void ops.send(still.map((item) => ({ kind: "skip", target: { id: item.todoId } })), () => setSkipped(true))} className={ghost}>{t("todos.skip")}</button>}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={() => press("reject")} className={ghost}>{t("todos.chat.reject")}</button>
          <button type="button" disabled={!rows.length} onClick={() => press("confirm")} className="ui-button ui-button-primary ui-button-sm">{t(adds ? "todos.chat.add" : "todos.chat.apply", { count: rows.length })}</button>
        </div>
      </fieldset>
    </CardShell>
  );
}
