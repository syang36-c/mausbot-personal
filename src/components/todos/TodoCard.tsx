// What a bot noted or asks to note, drawn in the chat from the live todos (todo-system-design/4-desktop.md §6).
import { useEffect, useState } from "react";

import { CardHint } from "@/components/CardHint";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { noteTodo } from "@/lib/todo-capture";
import { rereadTodos, useSharedTodos } from "@/lib/todos";
import type { Message } from "@/state/store";
import { useStoreSelector } from "@/state/store-select";
import { TodoAskCard } from "./TodoAskCard";
import { ghost, shell, TodoSettledCard } from "./TodoCardShell";
import { TodoConfirmCard } from "./TodoConfirmCard";
import { TodoSavedCard } from "./TodoSavedCard";

export function TodoCard({ message }: { message: Message }) {
  const card = message.todo;
  const { todos, refused } = useSharedTodos();
  const [checked, setChecked] = useState(false);
  // A card can arrive before the read that knows its todos, so what looks gone is asked about once.
  const unsure = !!todos && card?.kind === "saved" && card.items.some((item) => item.todoId && !todos.byId.has(item.todoId));
  useEffect(() => {
    if (unsure && !checked) void rereadTodos().then(() => setChecked(true));
  }, [unsure, checked]);

  if (!card || refused) return <p dir="auto" className="whitespace-pre-wrap text-[14px] text-ink">{message.text}</p>;
  if (card.outcome) return <TodoSettledCard card={card} outcome={card.outcome} />;
  if (card.kind === "confirm") return <TodoConfirmCard message={message} />;
  if (card.kind === "ask") return <TodoAskCard message={message} />;
  return (
    <>
      <TodoSavedCard message={message} loaded={!!todos && (!unsure || checked)} />
      {card.kind === "saved" && <CardHint id="todo.card" />}
    </>
  );
}

/** Under the person's message a bot said it noted but did not. */
export function TodoMissedLine({ message }: { message: Message }) {
  const { todos, refused } = useSharedTodos();
  const offline = !useStoreSelector((state) => state.connected);
  const [busy, setBusy] = useState(false);
  const [noted, setNoted] = useState(false);
  const id = `said:${message.id}`;
  if (refused || noted || todos?.byId.has(id)) return null;
  const note = async () => {
    setBusy(true);
    const failed = await noteTodo(message.text ?? "", id);
    setBusy(false);
    setNoted(!failed);
  };
  return (
    <div data-todo-missed aria-live="polite" title={offline ? t("todos.offline") : undefined} className={cn(shell, "mt-1 flex flex-wrap items-center justify-end gap-x-2 py-1 text-[13px] text-ink-secondary")}>
      <span>{t("todos.chat.missed")}</span>
      <button type="button" disabled={busy || offline} onClick={() => void note()} className={ghost}>{t("todos.chat.capture")}</button>
    </div>
  );
}
