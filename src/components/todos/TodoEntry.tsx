import { ListTodo } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { reportsLeft, useTodos } from "@/lib/todos";
import { CornerMark } from "../StatusMark";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** Todos as one of the sidebar's top icons, in the look `className` gives it, with a dot while a bot left something for the person to handle or read. */
export function TodoEntry({ className, iconSize, onOpened }: { className: string; iconSize: number; onOpened?: () => void }) {
  const { todos, refused } = useTodos();
  const dispatch = useStoreDispatch();
  const open = useStoreSelector((state) => state.activeView === "todos");
  const count = reportsLeft(todos);
  if (refused) return null;
  const label = count ? t("todos.entry.left", { count }) : t("todos.title");
  return (
    <button type="button" data-sidebar-todos={todos ? count : ""} aria-label={label} title={label} aria-current={open ? "page" : undefined}
      onClick={() => { dispatch({ type: open ? "showChat" : "showTodos" }); if (!open) onOpened?.(); }}
      className={cn("relative", className, open && "bg-ink/[0.08] text-ink")}>
      <ListTodo size={iconSize} aria-hidden="true" />
      <CornerMark mark={count > 0 ? "needs" : null} label="" />
    </button>
  );
}
