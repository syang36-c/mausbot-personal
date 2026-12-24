// What was noted or changed, each row as it stands now (todo-system-design/4-desktop.md §6.1).
import { Ellipsis } from "lucide-react";
import { useId, useState } from "react";

import { SidebarPopoverMenu, type SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useMinuteTick } from "@/lib/minute-tick";
import { randomUuid } from "@/lib/random-uuid";
import { keptSaid } from "@/lib/todo-capture";
import { useSharedTodos, type Todos } from "@/lib/todos";
import type { Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { CardShell, end, ghost, heading, useCardOps, type Item } from "./TodoCardShell";
import { localDay, localTime, TodoRescheduleMenu, todoWhen, weekDate, type Pick, type Series, type Todo } from "./TodoRescheduleMenu";
import { comingOf } from "./TodoRepeat";
import { TodoCircle } from "./TodoRow";

const SHOWN_AT_FIRST = 5;
const UNDO_MS = 30 * 86_400_000;

type Row = Todo & { timeAssumed?: boolean };
/** A date this card set, and what the row said before. */
type Moved = { batch: string; was: string; date: string | null; time: string | null };
type Action = { label: string; run: () => void };

const whenOf = (todo: Row, today: string) => {
  const date = todo.planDate ?? todo.dueDate;
  if (!date) return t("todos.chat.noDate");
  return todo.planDate ? todoWhen(date, todo.planTime, today) : t("todos.due", { date: todoWhen(date, todo.dueTime, today) });
};

/** The date the way a card's `before` and `after` write it (server/todo/gate.ts). */
const asCard = (todo: Row) => {
  const [date, time] = todo.planDate ? [todo.planDate, todo.planTime] : [todo.dueDate, todo.dueTime];
  return date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8))}${time ? ` ${time}` : ""}` : undefined;
};

export function TodoSavedCard({ message, loaded }: { message: Message; loaded: boolean }) {
  const card = message.todo!;
  const { todos } = useSharedTodos();
  const dispatch = useStoreDispatch();
  const head = useId();
  const ops = useCardOps();
  const at = useMinuteTick();
  const [all, setAll] = useState(false);
  const [kept, setKept] = useState<string | null>(null);
  /** Repeats stopped from this card, by row: the batch that takes it back. */
  const [stopped, setStopped] = useState<Record<string, string>>({});
  const [undone, setUndone] = useState<string | null>(null);
  const [moved, setMoved] = useState<Record<string, Moved>>({});
  const today = localDay(Date.now(), todos?.personZone);
  const now = localTime(Date.now(), todos?.personZone);
  const disabled = ops.busy || ops.offline || !todos;
  const rows = card.items.map((item) => ({ item, todo: item.todoId ? todos?.byId.get(item.todoId) as Row | undefined : undefined }));
  const titles = rows.map(({ item, todo }) => todo?.title ?? item.title).join(t("todos.listSeparator"));
  const single = card.items.length === 1;
  const fold = card.items.length > SHOWN_AT_FIRST + 1 && !all;
  const gone = loaded && rows.every(({ todo }) => !todo || todo.deletedAt !== null);

  const cardUndo: Action | null = card.batchId && !gone && Date.now() - message.at <= UNDO_MS ? {
    label: t("todos.chat.undo"),
    run: () => {
      const batch = randomUuid();
      void ops.send([{ kind: "undo", fields: { batchId: card.batchId } }], ([result]) => {
        const left = keptSaid(result!);
        setKept(left);
        if (!left) setUndone(batch);
      }, batch);
    },
  } : null;
  // Shown the day it was made; after that it waits in ⋯.
  const fresh = localDay(message.at, todos?.personZone) === today;
  const headline = single ? t("todos.chat.savedOne") : card.kind === "saved" ? t("todos.chat.saved", { count: card.items.length }) : card.head;

  if (undone) {
    return (
      <CardShell kind={card.kind} headId={head} ops={ops} live={(
        <p id={head} className="flex min-h-9 items-center justify-between gap-2 text-[14px] text-ink">
          <span className="min-w-0 truncate">{t("todos.chat.undone", { titles })}</span>
          <button type="button" disabled={disabled} onClick={() => void ops.send([{ kind: "undo", fields: { batchId: undone } }], () => setUndone(null))} className={ghost}>{t("todos.restore")}</button>
        </p>
      )} />
    );
  }

  const view = ({ item, todo }: { item: Item; todo?: Row }) => {
    const deleted = loaded && (!todo || todo.deletedAt !== null);
    const series = todo?.seriesId ? todos?.series.get(todo.seriesId) as Series | undefined : undefined;
    const repeats = !!series && !series.endedAt;
    const target = { id: item.todoId };
    // A skipped repeat is a closed row with the next one already open.
    const next = repeats && todo!.state === "cancelled" ? openOf(todos!, todo!.seriesId!) : undefined;
    const change = item.todoId ? moved[item.todoId] : undefined;
    const set = todo?.state === "open" && !deleted;
    let line: { text: string; action?: Action } | null = null;
    // Reopening a turn whose follower is already closed would leave the series with none open.
    const followed = !!todo?.seriesId && [...todos!.byId.values()].some((each) => { const other = each as Row; return other.seriesId === todo.seriesId && other.state !== "open" && other.occurrenceDate! > todo.occurrenceDate!; });
    const stop = item.todoId && !repeats ? stopped[item.todoId] : undefined;
    if (stop) line = { text: t("todos.chat.stoppedRepeat"), action: { label: t("todos.chat.undo"), run: () => void ops.send([{ kind: "undo", fields: { batchId: stop } }]) } };
    else if (next) line = { text: t("todos.skippedNext", { date: weekDate((next.planDate ?? next.dueDate)!, today) }), action: { label: t("todos.stopRepeat"), run: () => {
      const batch = randomUuid();
      void ops.send([{ kind: "stop", target: { id: next.id } }], () => setStopped((held) => ({ ...held, [todo!.id]: batch })), batch);
    } } };
    else if (todo?.state === "done" && !deleted) line = { text: t("todos.done"), action: { label: t("todos.chat.undo"), run: () => void ops.send([{ kind: "reopen", target }]) } };
    else if (set && change && change.date === todo.planDate && change.time === todo.planTime) {
      line = { text: t("todos.chat.movedTo", { when: whenOf(todo, today), was: change.was }), action: { label: t("todos.chat.undo"), run: () => void ops.send([{ kind: "undo", fields: { batchId: change.batch } }]) } };
    } else if (set && item.before) {
      // Changed again since: the row's end already says the latest, so only the undo stays.
      const same = !item.after || item.after === asCard(todo);
      const action = single && fresh ? cardUndo ?? undefined : undefined;
      if (same || action) line = { text: same ? t("todos.chat.movedTo", { when: whenOf(todo, today), was: item.before }) : "", action };
    }
    else if (single && cardUndo && fresh) line = { text: headline!, action: cardUndo };
    let tail = !todo ? item.after ?? "" : "";
    if (set) {
      const snooze = todos!.rings.find((ring) => ring.todoId === todo.id && ring.kind === "snooze" && ring.dueAt! > at);
      tail = snooze ? t("todos.snoozed", { time: localTime(snooze.dueAt!, todos!.personZone) })
        : todo.planTime && todo.planDate === today && todo.planTime < now ? t("todos.passed", { time: todo.planTime })
        : [whenOf(todo, today), todo.planTime && todo.timeAssumed && t("todos.assumed")].filter(Boolean).join(" ");
    }
    const menu: SidebarMenuItem[] = !todo || deleted ? [] : [
      ...(single && cardUndo && line?.action !== cardUndo ? [{ key: "undo", label: cardUndo.label, onSelect: cardUndo.run }] : []),
      ...(set && repeats ? [{ key: "skip", label: t("todos.skip"), onSelect: () => void ops.send([{ kind: "skip", target }]) }] : []),
      { key: "open", label: t("todos.ringing.openTodos"), onSelect: () => dispatch({ type: "showTodos", todoId: todo.id }) },
      { key: "delete", label: t("todos.delete"), onSelect: () => void ops.send([{ kind: "delete", target }]) },
    ];
    return { item, todo, deleted, repeats, followed, coming: todo && comingOf(todo, series, today), target, next, line, tail, menu };
  };
  const views = rows.slice(0, fold ? SHOWN_AT_FIRST : undefined).map(view);

  const row = ({ item, todo, deleted, repeats, followed, coming, target, next, line, tail, menu }: ReturnType<typeof view>, index: number) => {
    const title = todo?.title ?? item.title;
    const done = todo?.state === "done";
    const dropped = todo?.state === "cancelled";
    const restore = (kind: "restore" | "reopen") => <button type="button" onClick={() => void ops.send([{ kind, target }])} className={ghost}>{t("todos.restore")}</button>;
    return (
      <li key={item.todoId ?? index} className="group/todo flex min-h-9 flex-wrap items-center gap-x-1">
        <button type="button" role="checkbox" aria-checked={done} aria-label={t("todos.markDone", { title })} disabled={!todo || deleted || dropped}
          onClick={() => void ops.send([{ kind: done ? "reopen" : "done", target }])} className="-ms-2 flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:text-ink touch:size-11"><TodoCircle done={done} /></button>
        <span id={single ? head : undefined} dir="auto" title={title} className={cn("min-w-0 flex-1 truncate text-[14px] leading-5", done || deleted ? "text-ink-tertiary line-through" : "text-ink")}>{title}</span>
        {deleted ? <><span className={end}>{t("todos.deleted")}</span>{todo && restore("restore")}</>
          : dropped ? !next && <><span className={end}>{t("todos.chat.dropped")}</span>{!followed && restore("reopen")}</>
          : done ? null
          : todo ? (
            <TodoRescheduleMenu todo={todo} today={today} now={now} next={coming} repeats={repeats} label={tail} name={`${t("todos.reschedule")} ${tail}`}
              onPick={(pick: Pick) => {
                if ("skip" in pick) return void ops.send([{ kind: "skip", target }]);
                const batch = randomUuid(), was = whenOf(todo, today);
                void ops.send([{ kind: "set", target, fields: { ...pick.fields, scope: "this" } }], () => setMoved((held) => ({
                  ...held, [todo.id]: { batch, was, date: pick.fields.planDate !== undefined ? pick.fields.planDate : todo.planDate, time: pick.fields.planTime !== undefined ? pick.fields.planTime : pick.fields.planDate === null ? null : todo.planTime },
                })), batch);
              }}
              className={cn(end, "min-h-6 rounded-md px-1 text-end")} />
          ) : <span className={end}>{tail}</span>}
        {!!menu.length && (
          <span className="shrink-0 opacity-0 group-focus-within/todo:opacity-100 group-hover/todo:opacity-100 touch:opacity-100">
            <SidebarPopoverMenu ariaLabel={t("todos.more")} placement="below" align="end" triggerClassName="flex h-6 w-5 items-center justify-center rounded-md text-ink-secondary"
              items={menu} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />
          </span>
        )}
        {line && (
          <p className="flex w-full items-center justify-between gap-2 ps-7 text-[12px] leading-4 text-ink-secondary">
            <span className="min-w-0">{line.text}</span>
            {line.action && <button type="button" onClick={line.action.run} className={ghost}>{line.action.label}</button>}
          </p>
        )}
      </li>
    );
  };

  // Read out what a press changed; the plain "noted" line is already on the card when it arrives.
  const said = views.flatMap(({ line }) => (line && line.action !== cardUndo ? [line.text] : [])).join(" ");
  return (
    <CardShell kind={card.kind} headId={head} ops={ops} live={<>
      <span className="sr-only">{said}</span>
      {kept && <p className="text-ink-secondary">{kept}</p>}
    </>}>
      {!single && (
        <div className="flex min-h-9 items-center justify-between gap-2">
          <h3 id={head} className={cn("min-w-0 truncate", heading)}>{headline}</h3>
          {cardUndo && (fresh
            ? <button type="button" disabled={disabled} onClick={cardUndo.run} className={ghost}>{cardUndo.label}</button>
            : <SidebarPopoverMenu ariaLabel={t("todos.more")} placement="below" align="end" triggerClassName="flex h-6 w-5 items-center justify-center rounded-md text-ink-secondary"
              items={[{ key: "undo", label: cardUndo.label, onSelect: cardUndo.run }]} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />)}
        </div>
      )}
      <fieldset disabled={disabled} aria-busy={ops.busy || undefined} className="contents">
        <ul>{views.map(row)}</ul>
      </fieldset>
      {fold && <button type="button" onClick={() => setAll(true)} className={ghost}>{t("todos.chat.more", { count: card.items.length - SHOWN_AT_FIRST })}</button>}
    </CardShell>
  );
}

const openOf = (todos: Todos, seriesId: string) =>
  [...todos.byId.values()].map((each) => each as Row).find((each) => each.seriesId === seriesId && each.state === "open" && each.deletedAt === null);
