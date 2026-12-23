import { ListTodo } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useTodos } from "@/lib/todos";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** Todos as one of the sidebar's top icons, in the look `className` gives it, with how many a bot left for the person to handle or read. */
export function TodoEntry({ className, iconSize, onOpened }: { className: string; iconSize: number; onOpened?: () => void }) {
  const { todos, refused } = useTodos();
  const dispatch = useStoreDispatch();
  const open = useStoreSelector((state) => state.activeView === "todos");
  // The person's own list is no news to them.
  const count = todos && [...todos.byId.values()].filter((todo) => todo.state === "open" && todo.deletedAt === null && todo.sourceKey?.startsWith("report:")).length;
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
