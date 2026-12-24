// Noting a sentence as a todo without the model: the message menu, /todo and the "not noted" line.
import { best_effort_todo_words } from "../../shared/todo-words";
import { announceArchiveNotice } from "@/components/bot-archive";
import { localDay } from "@/components/todos/TodoRescheduleMenu";
import { saidOf, todoFields } from "@/components/todos/TodoQuickAdd";
import { t } from "@/lib/i18n";
import { submitTodo, todoZone } from "@/lib/todos";
import type { LocaleKey } from "@/locales";

/** Why a command did not save, or null when it did. */
export const notSaved = (result: { status: string; code?: string }) =>
  result.status === "applied" || result.status === "already" ? null
    : result.status === "ignored" || result.status === "gone" ? t(`todos.${result.status}`)
    : [t("todos.notSaved"), result.code && t(`todos.refused.${result.code}` as LocaleKey)].filter(Boolean).join(": ");

/** What an undo left alone because it changed since, or null. */
export const keptSaid = ({ kept, keptCount = kept?.length ?? 0 }: { kept?: string[]; keptCount?: number }) =>
  kept?.length ? t(keptCount > 1 ? "todos.keptMany" : "todos.kept", { title: kept[0]!, count: keptCount - 1 }) : null;

/** The same `id` sent again is the same todo, so a retry or a second press adds nothing. */
export async function noteTodo(words: string, id: string): Promise<string | null> {
  const zone = todoZone(), said = words.trim();
  const fields = todoFields(said, zone, null) as { title: string; planDate?: string; planTime?: string; dueDate?: string };
  // Reading "下周三" out of "记下周三开会" leaves its "记" behind.
  const left = said.startsWith("记下") && !fields.title.startsWith("记下") ? fields.title.replace(/^记(?=.)/, "") : fields.title;
  fields.title = best_effort_todo_words(left);
  // A title holds 200 characters; the rest of a long sentence is kept as its note.
  if (fields.title.length > 200) Object.assign(fields, { note: said.slice(0, 4000), title: fields.title.slice(0, 200) });
  let why: string | null;
  try {
    let result = await submitTodo({ kind: "create", target: { id }, fields });
    // Noted before and since deleted: noting it again brings it back.
    if (result.status === "already") result = await submitTodo({ kind: "restore", target: { id } });
    why = notSaved(result);
  }
  catch { why = t("todos.notSaved"); }
  announceArchiveNotice(why ? { error: true, text: why } : {
    error: false,
    text: [t("todos.chat.noted", { title: fields.title }), saidOf(fields, localDay(Date.now(), zone))].filter(Boolean).join(" · "),
  });
  return why;
}
