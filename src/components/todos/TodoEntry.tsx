import { ListTodo } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useTodos } from "@/lib/todos";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** Todos as one of the sidebar's top icons, in the look `className` gives it. */
export function TodoEntry({ className, iconSize, onOpened }: { className: string; iconSize: number; onOpened?: () => void }) {
  const { refused } = useTodos();
  const dispatch = useStoreDispatch();
  const open = useStoreSelector((state) => state.activeView === "todos");
  if (refused) return null;
  const label = t("todos.title");
  return (
    <button type="button" data-sidebar-todos aria-label={label} title={label} aria-current={open ? "page" : undefined}
      onClick={() => { dispatch({ type: open ? "showChat" : "showTodos" }); if (!open) onOpened?.(); }}
      className={cn(className, open && "bg-ink/[0.08] text-ink")}>
      <ListTodo size={iconSize} aria-hidden="true" />
    </button>
  );
}
