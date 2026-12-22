import { ListTodo } from "lucide-react";

import { groupTodos } from "../../../shared/todo-views";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useMinuteTick } from "@/lib/minute-tick";
import { useTodos } from "@/lib/todos";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { localDay } from "./TodoRescheduleMenu";

/** Todos as one of the sidebar's top icons, in the look `className` gives it, with how many are left today. */
export function TodoEntry({ className, iconSize, onOpened }: { className: string; iconSize: number; onOpened?: () => void }) {
  const { todos, refused } = useTodos();
  const dispatch = useStoreDispatch();
  const open = useStoreSelector((state) => state.activeView === "todos");
  const today = localDay(useMinuteTick(), todos?.personZone);
  // What stands from earlier days is not counted, nor a step under its todo.
  const count = todos && groupTodos([...todos.byId.values()], today).today
    .filter((todo) => !todo.indented && (todo.planDate === today || (todo.dueDate && todo.dueDate <= today))).length;
  if (refused) return null;
  const label = count ? t("todos.entry.left", { count }) : t("todos.title");
  return (
    <button type="button" data-sidebar-todos={count ?? ""} aria-label={label} title={label} aria-current={open ? "page" : undefined}
      onClick={() => { dispatch({ type: open ? "showChat" : "showTodos" }); if (!open) onOpened?.(); }}
      className={cn("relative", className, open && "bg-ink/[0.08] text-ink")}>
      <ListTodo size={iconSize} aria-hidden="true" />
      {!!count && <span aria-hidden="true" className="absolute -right-0.5 -top-1 flex min-w-4 items-center justify-center rounded-full bg-ink-secondary px-0.5 text-[10px] font-semibold leading-4 text-panel">{count > 9 ? "9+" : count}</span>}
    </button>
  );
}
