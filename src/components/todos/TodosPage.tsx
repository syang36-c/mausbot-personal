import { useRef, useState, type FormEvent } from "react";
import { Circle, CircleCheck } from "lucide-react";

import { groupTodos, type TodoItem } from "../../../shared/todo-views";
import type { TodoOp, TodoOpResult } from "../../../shared/todo";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "@/components/ToolPageShell";
import { t } from "@/lib/i18n";
import { useMinuteTick } from "@/lib/minute-tick";
import { randomUuid } from "@/lib/random-uuid";
import { useTodos } from "@/lib/todos";
import type { LocaleKey } from "@/locales";
import { useStoreDispatch } from "@/state/store-select";

const dayIn = (zone: string | undefined) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
const shortDate = (date: string) => new Date(`${date}T00:00`).toLocaleDateString(undefined, { month: "numeric", day: "numeric" });

export function TodosPage() {
  const dispatch = useStoreDispatch();
  const { todos, unreadable, submit } = useTodos();
  useMinuteTick();
  const day = dayIn(todos?.personZone);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [finished, setFinished] = useState<{ batchId: string; title: string } | null>(null);
  const groups = groupTodos([...(todos?.byId.values() ?? [])], day);

  // An answer can be lost after the todo was saved: the same words sent again are the same todo.
  const draft = useRef({ id: "", title: "" });

  /** Null when it was not saved: the line under the box says why. */
  const send = async (op: Omit<TodoOp, "opId" | "at">, batchId?: string): Promise<TodoOpResult["status"] | null> => {
    setFailed(null);
    try {
      const result = await submit(op, batchId);
      if (result.status !== "rejected") return result.status;
      setFailed(`${t("todos.notSaved")}: ${t(`todos.refused.${result.code}` as LocaleKey)}`);
    } catch {
      setFailed(t("todos.notSaved"));
    }
    return null;
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !title.trim()) return;
    setSaving(true);
    if (draft.current.title !== title) draft.current = { id: randomUuid(), title };
    if (await send({ kind: "create", target: { id: draft.current.id }, fields: { title } })) {
      draft.current = { id: "", title: "" };
      setTitle("");
    }
    setSaving(false);
  };
  const finish = async (todo: TodoItem) => {
    const batchId = randomUuid();
    if (await send({ kind: "done", target: { id: todo.id } }, batchId) === "applied") setFinished({ batchId, title: todo.title });
  };
  const undo = async (batchId: string) => {
    if (await send({ kind: "undo", fields: { batchId } })) setFinished(null);
  };

  const column = (name: "today" | "later" | "done", rows: TodoItem[]) => (
    <section data-todo-group={name} aria-label={t(`todos.${name}`)} className="mt-5">
      <h2 className="text-[13px] font-semibold text-ink-secondary">{t(`todos.${name}`)}</h2>
      <ul>
        {rows.map((todo) => (
          <li key={todo.id} className="flex items-center gap-2 border-b border-hairline/35 py-2">
            {name === "done"
              ? <CircleCheck size={18} aria-hidden className="shrink-0 text-ink-secondary" />
              : <button type="button" onClick={() => void finish(todo)} aria-label={t("todos.markDone", { title: todo.title })} className="shrink-0 rounded-full text-ink-secondary hover:text-ink"><Circle size={18} /></button>}
            <span data-todo-title className={name === "done" ? "min-w-0 flex-1 text-ink-secondary line-through" : "min-w-0 flex-1 text-ink"}>{todo.title}</span>
            {name !== "done" && todo.dueDate && <span className="text-[12px] text-ink-secondary">{t("todos.due", { date: shortDate(todo.dueDate) })}</span>}
            {name !== "done" && todo.planDate && todo.planDate !== day && <span className="text-[12px] text-ink-secondary">{todo.planDate < day ? t("todos.was", { date: shortDate(todo.planDate) }) : shortDate(todo.planDate)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <ToolPage label={t("todos.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })}>
        <h1 className={TOOL_PAGE_TITLE}>{t("todos.title")}</h1>
      </ToolPageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto max-w-2xl">
          <form onSubmit={(event) => void add(event)}>
            <input value={title} onChange={(event) => setTitle(event.target.value)} readOnly={saving} aria-label={t("todos.add")} placeholder={t("todos.add")} className="w-full rounded-lg border border-hairline bg-raised px-3 py-2 text-ink" />
          </form>
          {failed && <p role="alert" className="mt-2 text-[13px] text-ink">{failed}</p>}
          {unreadable && <p role="alert" className="mt-2 text-[13px] text-ink">{t("todos.unreadable")}</p>}
          {finished && (
            <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-ink-secondary">
              <span className="min-w-0 truncate">{t("todos.finished", { title: finished.title })}</span>
              <button type="button" onClick={() => void undo(finished.batchId)} className="font-semibold text-ink">{t("todos.undo")}</button>
            </p>
          )}
          {column("today", groups.today)}
          {column("later", groups.later)}
          {column("done", groups.done)}
        </div>
      </div>
    </ToolPage>
  );
}
