import { ChevronRight, Ellipsis, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { TodoOp } from "../../../shared/todo";
import type { Rule } from "../../../shared/todo-rule";
import { Switch } from "@/components/SettingsPrimitives";
import { SidebarPopoverMenu, type SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/api";
import { localDay, localTime, todoWhen, weekDate, TodoRescheduleMenu, type Pick, type Reminder, type Todo } from "./TodoRescheduleMenu";
import { TodoListLine, type TodoList } from "./TodoLists";
import { Line, TodoRepeat } from "./TodoRepeat";
import { TodoCircle } from "./TodoRow";
import { Field, TodoSteps } from "./TodoSteps";

const MAX_REMINDERS = 5;

type Op = Omit<TodoOp, "opId" | "at">;
type Entry = { seq: number; at: number; actor: string; kind: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null };

const reminderText = (reminder: Reminder): string => {
  if ("at" in reminder) return reminder.at.replace("T", " ");
  if ("days" in reminder) return t("todos.reminder.days", { days: reminder.days, time: reminder.time });
  return reminder.minutes ? t("todos.reminder.before", { minutes: reminder.minutes }) : t("todos.reminder.onTime");
};

const FIELD_WORDS: Record<string, LocaleKey> = {
  planDate: "todos.field.planDate", planTime: "todos.field.remind", dueDate: "todos.field.due", title: "todos.field.title", note: "todos.field.note",
  insist: "todos.insist", loud: "todos.field.loud", reminders: "todos.field.reminders",
};

function History({ todo, today, zone, disabled, onRestore }: { todo: Todo; today: string; zone: string | undefined; disabled: boolean; onRestore: (fields: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async (before?: string) => {
    setFailed(false);
    try {
      const page = await api<{ items: Entry[]; next: string | null }>(`/api/todos/history?view=item&todoId=${encodeURIComponent(todo.id)}${before ? `&before=${before}` : ""}`);
      setEntries((held) => (before ? [...(held ?? []), ...page.items] : page.items));
      setNext(page.next);
    } catch {
      setFailed(true);
    }
  };
  // A change to the todo adds to its past.
  useEffect(() => { if (open) void load(); }, [open, todo.updatedAt, todo.state]);

  const shown = (value: unknown, name: string) => value === null || value === undefined || value === "" ? t("todos.none")
    : name.endsWith("Date") ? weekDate(String(value), today) : String(value);
  const text = (entry: Entry) => {
    const actor = t(entry.actor === "you" ? "todos.actor.you" : entry.actor === "bot" ? "todos.actor.bot" : "todos.actor.system");
    if (entry.kind !== "set") return `${actor}${t(`todos.history.${entry.kind}` as LocaleKey)}`;
    const name = ["planDate", "dueDate", "planTime", "title"].find((each) => entry.after && each in entry.after);
    if (!name) return `${actor}${t("todos.history.changed", { field: Object.keys(entry.after ?? {}).map((each) => t(FIELD_WORDS[each] ?? "todos.field.other")).join("、") })}`;
    const values = { to: shown(entry.after![name], name), from: shown(entry.before?.[name], name) };
    return `${actor}${t(name === "title" ? "todos.history.renamed" : name === "dueDate" ? "todos.history.due" : "todos.history.moved", values)}`;
  };
  const kinds = new Set(["create", "set", "done", "cancel", "reopen", "delete", "restore", "skip", "skip_to", "stop", "unmark", "undo"]);
  // Joining a repeat is bookkeeping, not something the person changed.
  const internal = new Set(["seriesId", "occurrenceDate"]);
  const rows = entries?.filter((entry) => kinds.has(entry.kind) && !(entry.kind === "set" && Object.keys(entry.after ?? {}).every((name) => internal.has(name))));

  return (
    <div className="text-[13px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center justify-between text-ink-secondary">
        <span>{t("todos.history.title")}</span>
        <span className="flex items-center gap-1 text-[12px]">{rows && t("todos.history.count", { count: rows.length })}<ChevronRight size={14} aria-hidden className={open ? "rotate-90" : "rtl:-scale-x-100"} /></span>
      </button>
      {open && failed && <p role="alert">{t("todos.loadFailed")} <button type="button" onClick={() => void load()} className="font-semibold">{t("todos.retry")}</button></p>}
      {open && rows && (
        <ul>
          {rows.map((entry) => {
            const day = localDay(entry.at, zone);
            return (
              <li key={entry.seq} className="group/entry flex items-baseline justify-between gap-2 py-1">
                <span className="text-[12px] text-ink-secondary">{text(entry)} · {day === today ? "" : `${weekDate(day, today)} `}{localTime(entry.at, zone)}</span>
                {entry.kind === "set" && entry.before && (
                  <button type="button" disabled={disabled} onClick={() => onRestore(entry.before!)} className="shrink-0 text-[12px] font-medium text-ink opacity-0 group-focus-within/entry:opacity-100 group-hover/entry:opacity-100 touch:opacity-100">{t("todos.history.restoreThis")}</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && next && <button type="button" onClick={() => void load(next)} className="text-[12px] font-medium text-ink-secondary">{t("todos.showMore")}</button>}
    </div>
  );
}

export function TodoDetail({ todo, today, now, zone, lists, rule, next, steps, focusTitle, failed, disabled, onOp, onPick, onToggle, onRemove, onUnmark, onOpenChat, onClose }: {
  todo: Todo;
  today: string;
  now: string;
  zone: string | undefined;
  lists: TodoList[];
  rule?: Rule | null;
  next?: string | null;
  steps: Todo[];
  focusTitle?: boolean;
  /** Why the last change was not saved. */
  failed: string | null;
  disabled: boolean;
  /** False when it was not saved. */
  onOp: (op: Op) => Promise<boolean>;
  onPick: (todo: Todo, pick: Pick) => void;
  onToggle: (todo: Todo) => void;
  onRemove: (todo: Todo, kind: "cancel" | "delete") => void;
  /** Set for a finished turn that cannot be opened again. */
  onUnmark?: () => void;
  onOpenChat: () => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const target = { id: todo.id };
  const set = (fields: Record<string, unknown>) => onOp({ kind: "set", target, fields: todo.seriesId ? { scope: "rule" in fields ? "all" : "this", ...fields } : fields });
  // Words and ringing belong to every turn of a repeat; a date only to this one.
  const setAll = (fields: Record<string, unknown>) => set(todo.seriesId ? { ...fields, scope: "all" } : fields);
  const clock = todo.planTime ?? todo.dueTime;
  // What rings with none said, as server/todo/rings.ts has it.
  const reminders: Reminder[] = todo.reminders ?? (todo.planDate && todo.planTime ? [{ base: "plan", minutes: 0 }] : todo.dueDate && todo.dueTime ? [{ base: "due", minutes: 60 }] : []);
  const base = todo.planTime ? "plan" as const : "due" as const;
  const addReminder = (reminder: Reminder) => { setAdding(false); setAll({ reminders: [...reminders, reminder] }); };
  // The day a rule sets: the due date, or the plan date where there is none.
  const date = todo.dueDate ?? todo.planDate ?? today;
  const menu: SidebarMenuItem[] = [
    ...(onUnmark ? [{ key: "unmark", label: t("todos.unmark"), onSelect: onUnmark }] : []),
    { key: "cancel", label: t("todos.cancel"), onSelect: () => onRemove(todo, "cancel") },
    { key: "delete", label: t("todos.delete"), onSelect: () => onRemove(todo, "delete") },
  ];
  const chip = (label: string, onClick: () => void) => <button key={label} type="button" onClick={onClick} className="rounded-full bg-ink/[0.07] px-3 py-1 text-[12px] font-medium text-ink">{label}</button>;
  const select = "rounded-md bg-transparent text-end text-[13px] text-ink";

  return (
    <aside data-todo-detail aria-label={todo.title}
      className="flex w-[380px] shrink-0 flex-col gap-1 overflow-y-auto border-s border-hairline/35 bg-panel px-5 py-3 animate-panel-beside-in motion-reduce:animate-none max-xl:absolute max-xl:inset-y-0 max-xl:end-0 max-xl:z-40 max-xl:bg-menu max-xl:shadow-xl max-md:w-full">
      <div className="flex justify-end gap-1">
        <fieldset disabled={disabled} className="contents">
          <SidebarPopoverMenu ariaLabel={t("todos.more")} placement="below" align="end" triggerClassName="flex size-8 items-center justify-center rounded-md text-ink-secondary" items={menu} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />
        </fieldset>
        <button type="button" aria-label={t("todos.closeDetail")} onClick={onClose} className="flex size-8 items-center justify-center rounded-md text-ink-secondary max-md:order-first max-md:me-auto"><X size={16} aria-hidden /></button>
      </div>
      <fieldset disabled={disabled} title={disabled ? t("todos.offline") : undefined} className={cn("contents", disabled && "*:opacity-50")}>
      {todo.deletedAt !== null && <p role="status" className="text-[13px]">{t("todos.deleted")} <button type="button" onClick={() => onOp({ kind: "restore", target })} className="font-semibold">{t("todos.restore")}</button></p>}
      {failed && <p role="alert" className="text-[13px] text-ink">{failed}</p>}
      <div className="flex items-start gap-2">
        <button type="button" role="checkbox" aria-checked={todo.state === "done"} aria-label={t("todos.markDone", { title: todo.title })} onClick={() => onToggle(todo)} className="-ms-1 flex size-6 shrink-0 items-center justify-center text-ink-secondary">
          <TodoCircle done={todo.state === "done"} />
        </button>
        <Field label={t("todos.field.title")} value={todo.title} autoFocus={focusTitle} onSave={(title) => (title.trim() ? setAll({ title }) : true)} className="text-[17px] font-semibold leading-6 text-ink" />
      </div>

      <Line label={t("todos.field.planDate")}>
        <TodoRescheduleMenu todo={todo} today={today} now={now} next={next} repeats={!!rule} name={t("todos.field.planDate")} onPick={(pick) => onPick(todo, pick)}
          label={todo.planDate ? `${todo.planDate === today ? `${t("todos.today")} ` : ""}${todo.planDate === today ? weekDate(today, today) : todoWhen(todo.planDate, null, today)}` : <span className="text-ink-tertiary">{t("todos.none")}</span>} />
      </Line>
      <Line label={t("todos.field.remind")}>
        <Field type="time" label={t("todos.field.remind")} value={todo.planTime ?? ""} shown={todo.planTime ?? t("todos.none")} className="text-end"
          onSave={(planTime) => set(planTime ? { planDate: todo.planDate && todo.planDate > today ? todo.planDate : today, planTime } : { planTime: null })} />
      </Line>
      {clock && (
        <>
          <ul className="text-[12px] text-ink-secondary">
            {(todo.reminders ?? []).map((reminder, index) => (
              <li key={index} className="flex items-center justify-end gap-1">
                {reminderText(reminder)}
                <button type="button" aria-label={t("todos.reminder.remove")} onClick={() => setAll({ reminders: todo.reminders!.filter((_, at) => at !== index) })} className="flex size-5 items-center justify-center"><X size={12} aria-hidden /></button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={reminders.length >= MAX_REMINDERS} aria-expanded={adding} onClick={() => setAdding(!adding)} className="text-[12px] font-medium text-ink-secondary disabled:opacity-40">{t("todos.reminder.add")}</button>
            {adding && reminders.length < MAX_REMINDERS && (
              <>
                {chip(t("todos.reminder.before", { minutes: 60 }), () => addReminder({ base, minutes: 60 }))}
                {chip(t("todos.reminder.days", { days: 1, time: "09:00" }), () => addReminder({ base, days: 1, time: "09:00" }))}
                <input type="datetime-local" aria-label={t("todos.reminder.at")} className={select} onBlur={(event) => { if (event.target.value) addReminder({ at: event.target.value }); }} />
              </>
            )}
          </div>
          <Line label={t("todos.field.loud")}>
            <select aria-label={t("todos.field.loud")} value={todo.loud ?? "full"} onChange={(event) => setAll({ loud: event.target.value })} className={select}>
              {(["full", "banner", "alarm"] as const).map((loud) => <option key={loud} value={loud}>{t(`todos.loud.${loud}`)}</option>)}
            </select>
          </Line>
          {todo.loud === "alarm" && <p className="text-[12px] text-ink-tertiary">{t("todos.loud.alarmNote")}</p>}
          <Line label={t("todos.insistUntil")}>
            <Switch compact checked={!!todo.insist} aria-label={t("todos.insistUntil")} onClick={() => setAll({ insist: !todo.insist })} />
          </Line>
          {todo.insist && <p className="text-[12px] text-ink-tertiary">{t("todos.insistNote")}</p>}
        </>
      )}
      <Line label={t("todos.field.due")}>
        <Field type="date" label={t("todos.field.due")} value={todo.dueDate ?? ""} shown={todo.dueDate ? weekDate(todo.dueDate, today) : t("todos.none")} className="text-end" onSave={(dueDate) => set({ dueDate: dueDate || null })} />
      </Line>
      {!todo.parentId && <TodoListLine lists={lists} value={todo.listId ?? null} onChange={(listId) => void setAll({ listId })} />}
      {!todo.parentId && <TodoRepeat todo={todo} rule={rule} date={date} onSet={set} />}

      {!todo.parentId && <TodoSteps todo={todo} steps={steps} today={today} now={now} onOp={onOp} onPick={onPick} onToggle={onToggle} onRemove={onRemove} />}

      <div className="mt-4">
        <h2 className="text-[13px] text-ink-secondary">{t("todos.field.note")}</h2>
        <Field multiline label={t("todos.field.note")} value={todo.note ?? ""} onSave={(note) => setAll({ note })} className="text-[13px] text-ink" />
      </div>

      </fieldset>

      <div className="mt-auto pt-4">
        {todo.source?.thread_id && (
          <Line label={t("todos.recordedBy", { name: todo.source.bot_name ?? t("todos.actor.bot") })}>
            <button type="button" onClick={onOpenChat} className="flex items-center gap-1 text-[12px] text-ink-secondary">{t("todos.openChat")}<ChevronRight size={14} aria-hidden className="rtl:-scale-x-100" /></button>
          </Line>
        )}
        <History key={todo.id} todo={todo} today={today} zone={zone} disabled={disabled} onRestore={set} />
      </div>
    </aside>
  );
}
