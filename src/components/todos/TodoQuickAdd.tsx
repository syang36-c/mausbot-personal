import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";

import type { Rule } from "../../../shared/todo-rule";
import { best_effort_todo_time, type TodoTime } from "../../../shared/todo-time";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { randomUuid } from "@/lib/random-uuid";
import { imeComposing } from "@/lib/send-key";
import { monthDay, todoWhen, type Todo } from "./TodoRescheduleMenu";
import { ruleText } from "./TodoRow";

const PARSE_AFTER_MS = 250;

export type NewTodo = { id: string; fields: Record<string, unknown> };

type Read = Extract<TodoTime, { ok: true }>;
const read = (text: string, zone: string): Read | null => {
  const found = best_effort_todo_time(text, Date.now(), zone);
  return found.ok && (found.plan || found.due) ? found : null;
};

/** The words without the ones read as a time, and the dates those gave. */
function fieldsOf(text: string, found: Read | null, day: string | null): Record<string, unknown> {
  const [first = "", ...rest] = text.split("\n");
  const note = rest.join("\n").trim();
  let title = first;
  for (const { start, end } of [...(found?.matched ?? [])].reverse()) title = title.slice(0, start) + title.slice(end);
  title = title.replace(/^[\s，,。、]+|[\s，,。、]+$/g, "") || first.trim();
  const dates = found
    ? {
        ...(found.plan && { planDate: found.plan, ...(found.time && { planTime: found.time, ...(found.zone && { planZone: found.zone }) }) }),
        ...(found.due && { dueDate: found.due, ...(!found.plan && found.time && { dueTime: found.time, ...(found.zone && { dueZone: found.zone }) }) }),
        ...(found.assumed && found.time && { timeAssumed: true }),
        ...(found.repeat && { rule: found.repeat }),
      }
    : day && { planDate: day };
  return { title, ...(note && { note }), ...dates };
}

/** The fields a todo typed anywhere gets: its time and repeat are read from the first line. */
export const todoFields = (words: string, zone: string, day: string | null, literal = false) =>
  fieldsOf(words, literal ? null : read(words.split("\n")[0]!, zone), day);

type Dates = { planDate?: string; planTime?: string; dueDate?: string; dueTime?: string; rule?: Rule; timeAssumed?: boolean };
/** What was read as the day, the clock or the repeat, in words; empty without a day. */
export function saidOf(fields: Dates, today: string): string {
  const { planDate, dueDate, rule, timeAssumed } = fields, date = planDate ?? dueDate, time = planDate ? fields.planTime : fields.dueTime;
  if (!date) return "";
  const when = rule ? t("todos.repeatFirst", { rule: [ruleText(rule), time].filter(Boolean).join(" "), date: monthDay(date, today) }) : todoWhen(date, time, today);
  return [when, timeAssumed && t("todos.assumed")].filter(Boolean).join(" ");
}

export function TodoQuickAdd({ zone, today, defaultDay, todos, disabled, inputRef, onCreate, onOpen }: {
  zone: string;
  today: string;
  /** The day a todo gets when the words name none, or null. */
  defaultDay: string | null;
  todos: Iterable<Todo>;
  disabled?: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
  /** False when nothing was saved: the words stay. */
  onCreate: (todos: NewTodo[]) => Promise<boolean>;
  onOpen: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<Read | null>(null);
  const [literal, setLiteral] = useState(false);
  const [dayless, setDayless] = useState(false);
  const [pasted, setPasted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [same, setSame] = useState<string | null>(null);
  // An answer can be lost after the todo was saved: the same words sent again are the same todo.
  const draft = useRef<{ key: string; at: number; ids: string[] }>({ key: "", at: 0, ids: [] });

  useEffect(() => {
    setFound(null);
    if (!text.trim() || literal) return;
    const timer = setTimeout(() => setFound(read(text.split("\n")[0]!, zone)), PARSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text, literal, zone]);

  const lines = pasted ? text.split("\n").map((each) => each.trim()).filter(Boolean) : [];
  const day = dayless ? null : defaultDay;
  const clear = () => { setText(""); setLiteral(false); setDayless(false); setPasted(false); };

  const submit = async (split: boolean) => {
    if (saving || disabled || !text.trim()) return;
    setSaving(true);
    const key = `${split}\n${text}`;
    if (draft.current.key !== key) draft.current = { key, at: Date.now(), ids: [] };
    const { at, ids } = draft.current;
    const made = (split ? lines : [text.trim()]).map((words, index) => {
      const fields: Record<string, unknown> = todoFields(words, zone, day, literal);
      return { id: (ids[index] ??= randomUuid()), fields: split ? { ...fields, sort: at + index } : fields };
    });
    const title = made.length === 1 ? String(made[0]!.fields.title) : null;
    const twin = title && [...todos].find((todo) => todo.state === "open" && todo.deletedAt === null && todo.title === title);
    if (await onCreate(made)) {
      draft.current = { key: "", at: 0, ids: [] };
      clear();
      setSame(twin ? twin.id : null);
    }
    setSaving(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (imeComposing(event.nativeEvent)) return;
    if (event.key === "Escape" && text) { event.stopPropagation(); clear(); }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    void submit(false);
  };

  const chip = (label: string, dismiss: string, onClick: () => void) => (
    <span className="flex shrink-0 items-center gap-1 text-[12px] leading-4 text-ink-secondary">
      {label}
      <button type="button" aria-label={dismiss} onClick={onClick} className="flex size-5 items-center justify-center rounded-md hover:bg-ink/[0.06]"><X size={12} aria-hidden /></button>
    </span>
  );
  const rows = text.split("\n").length;

  return (
    <div>
      <div className="flex min-h-12 items-center gap-3 rounded-xl border border-hairline/60 px-5 focus-within:border-ink/30">
        <Plus size={16} aria-hidden className="shrink-0 text-ink-secondary" />
        <textarea ref={inputRef} rows={Math.min(rows, 6)} value={text} disabled={disabled} readOnly={saving} aria-label={t("todos.add")} placeholder={t("todos.add")}
          onChange={(event) => { setText(event.target.value); setSame(null); if (!event.target.value) clear(); }}
          onFocus={(event) => { event.target.placeholder = t("todos.addExample"); }}
          onBlur={(event) => { event.target.placeholder = t("todos.add"); }}
          onPaste={(event) => {
            const paste = event.clipboardData.getData("text").replace(/\r\n?/g, "\n").trim();
            if (text || !paste.includes("\n")) return;
            event.preventDefault();
            setText(paste);
            setPasted(true);
          }}
          onKeyDown={onKeyDown}
          className={cn("min-w-0 flex-1 resize-none bg-transparent py-1 text-[15px] leading-5 text-ink outline-none placeholder:text-ink-tertiary")} />
        {found ? chip(saidOf(fieldsOf(text, found, null), today), t("todos.literal"), () => setLiteral(true))
          : text.trim() && !pasted && day && chip(t("todos.today"), t("todos.noDate"), () => setDayless(true))}
      </div>
      {lines.length > 1 && (
        <p className="flex items-center gap-3 ps-6 text-[13px] text-ink-secondary">
          <span>{t("todos.lines", { count: lines.length })}</span>
          <button type="button" onClick={() => void submit(true)} className="font-medium text-ink">{t("todos.makeMany", { count: lines.length })}</button>
          <button type="button" onClick={() => void submit(false)} className="font-medium text-ink">{t("todos.makeOne")}</button>
        </p>
      )}
      {same && (
        <p className="ps-6 text-[13px] text-ink-secondary">
          {t("todos.sameName")} <button type="button" onClick={() => onOpen(same)} className="font-medium text-ink">{t("todos.open")}</button>
        </p>
      )}
    </div>
  );
}
