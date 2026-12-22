import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import type { Todo } from "./TodoRescheduleMenu";

const TRASH_DAYS = 30, DAY_MS = 86_400_000, PURGE_ARMED_MS = 4000;

export function TodoTrash({ todos, failures, disabled, onRestore, onPurge }: {
  /** The deleted ones, the latest first. */
  todos: Todo[];
  failures: ReadonlyMap<string, { why: string }>;
  disabled: boolean;
  onRestore: (todo: Todo) => void;
  onPurge: (todo: Todo) => void;
}) {
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(null), PURGE_ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  if (!todos.length) return <p className="mt-24 text-center text-[13px] text-ink-secondary">{t("todos.emptyTrash")}</p>;
  return (
    <fieldset disabled={disabled} className="contents"><ul>
      {todos.map((todo) => (
        <li key={todo.id} data-todo-row={todo.id} className="flex min-h-10 flex-wrap items-center gap-3 text-[13px]">
          <span data-todo-title dir="auto" className="min-w-0 flex-1 truncate text-[14px] text-ink">{todo.title}</span>
          <span className="text-[12px] text-ink-tertiary">{t("todos.daysLeft", { days: Math.max(0, TRASH_DAYS - Math.floor((Date.now() - todo.deletedAt!) / DAY_MS)) })}</span>
          <button type="button" onClick={() => onRestore(todo)} className="rounded-md px-1 text-[12px] font-medium text-ink-secondary hover:text-ink">{t("todos.restore")}</button>
          <button type="button" onClick={() => (armed === todo.id ? onPurge(todo) : setArmed(todo.id))}
            className={armed === todo.id ? "rounded-md px-1 text-[12px] font-medium text-danger" : "rounded-md px-1 text-[12px] font-medium text-ink-secondary"}>
            {armed === todo.id ? t("todos.purgeAgain") : t("todos.purge")}
          </button>
          {armed === todo.id && <p className="w-full text-[12px] text-ink-secondary">{t("todos.purgeNote")}</p>}
          {failures.has(todo.id) && <p role="alert" className="w-full text-[12px] text-ink">{failures.get(todo.id)!.why}</p>}
        </li>
      ))}
    </ul></fieldset>
  );
}
