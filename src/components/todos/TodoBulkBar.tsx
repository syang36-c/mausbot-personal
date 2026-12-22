import { X } from "lucide-react";

import { t } from "@/lib/i18n";
import { TodoRescheduleMenu } from "./TodoRescheduleMenu";

/** Takes the input line's place while several rows are picked; one press is one change. */
export function TodoBulkBar({ count, today, now, onDone, onDate, onCancel, onDelete, onClear }: {
  count: number;
  today: string;
  now: string;
  onDone: () => void;
  onDate: (date: string | null) => void;
  onCancel: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const action = "rounded-md px-1 text-[13px] font-medium text-ink hover:bg-ink/[0.06]";
  return (
    <div role="toolbar" aria-label={t("todos.selected", { count })} className="flex min-h-11 flex-wrap items-center gap-3 text-[13px]">
      <span className="text-ink-secondary">{t("todos.selected", { count })}</span>
      <button type="button" onClick={onDone} className={action}>{t("todos.complete")}</button>
      <TodoRescheduleMenu todo={null} today={today} now={now} label={t("todos.reschedule")} name={t("todos.reschedule")} className={action}
        onPick={(pick) => { if ("fields" in pick && pick.fields.planDate !== undefined) onDate(pick.fields.planDate); }} />
      <button type="button" onClick={onCancel} className={action}>{t("todos.cancel")}</button>
      <button type="button" onClick={onDelete} className={action}>{t("todos.delete")}</button>
      <button type="button" onClick={onClear} aria-label={t("todos.clearSelection")} className="ms-auto flex size-6 items-center justify-center rounded-md text-ink-secondary"><X size={14} aria-hidden /></button>
    </div>
  );
}
