import { Ellipsis, GripVertical, Plus } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";

import type { TodoOp } from "../../../shared/todo";
import { SidebarPopoverMenu } from "@/components/SidebarPopoverMenu";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { randomUuid } from "@/lib/random-uuid";
import { imeComposing } from "@/lib/send-key";
import { todoWhen, TodoRescheduleMenu, type Pick, type Todo } from "./TodoRescheduleMenu";
import { TodoCircle } from "./TodoRow";

type Op = Omit<TodoOp, "opId" | "at">;

/** The new `sort` of whatever has to change for `todo` to stand at `to` among `rows`, which are in order. */
export function sortsFor(rows: Todo[], todo: Todo, to: number): Array<{ each: Todo; sort: number }> {
  const order = rows.filter((each) => each !== todo);
  order.splice(to, 0, todo);
  const above = order[to - 1]?.sort, below = order[to + 1]?.sort;
  // Equal neighbours leave no number between them: the whole list is numbered again.
  return above !== undefined && below !== undefined && above >= below
    ? order.map((each, index) => ({ each, sort: rows[0]!.sort + index })).filter(({ each, sort }) => each.sort !== sort)
    : [{ each: todo, sort: above === undefined ? below! - 1 : below === undefined ? above + 1 : (above + below) / 2 }];
}

/** Saved on leaving the box or Ctrl+Enter, dropped on Escape; kept when not saved. What is being typed is never replaced from outside.
 * With `shown`, the value reads as words until pressed. */
export function Field({ value, onSave, label, type = "text", multiline, className, autoFocus, shown }: {
  value: string; onSave: (value: string) => boolean | Promise<boolean>; label: string; type?: "text" | "time" | "date"; multiline?: boolean; className?: string; autoFocus?: boolean; shown?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const from = useRef(value);
  const seen = useRef(value);
  const dropped = useRef(false);
  useEffect(() => {
    if (value === seen.current) return;
    seen.current = value;
    if (draft !== null && value !== draft) setOther(value);
  }, [value, draft]);
  const leave = async () => {
    const drop = dropped.current;
    dropped.current = false;
    setPressed(false);
    if (!drop && draft !== null && draft !== from.current && !(await onSave(draft))) return;
    setDraft((held) => (held === draft ? null : held));
  };
  const props = {
    "aria-label": label, value: draft ?? value, autoFocus: autoFocus || pressed, dir: "auto" as const,
    className: cn("w-full rounded-md bg-transparent px-1 outline-none placeholder:text-ink-tertiary focus-visible:bg-ink/[0.04] focus-visible:outline-2 focus-visible:outline-focus", className),
    onFocus: () => { from.current = value; setDraft((held) => held ?? value); },
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => void leave(),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (imeComposing(event.nativeEvent)) return;
      if (event.key === "Escape") { event.stopPropagation(); dropped.current = true; event.currentTarget.blur(); }
      else if (event.key === "Enter" && (event.ctrlKey || event.metaKey || !multiline)) { event.preventDefault(); event.currentTarget.blur(); }
    },
  };
  return (
    <div className="-mx-1 min-w-0 flex-1">
      {multiline ? <textarea placeholder={t("todos.notePlaceholder")} {...props} className={cn(props.className, "field-sizing-content min-h-[3lh] resize-none")} />
        : shown !== undefined && !pressed && draft === null
          ? <button type="button" aria-label={`${label} ${shown}`} onClick={() => setPressed(true)} className={cn("w-full rounded-md px-1 text-end", !value && "text-ink-tertiary")}>{shown}</button>
          : <input type={type} {...props} />}
      {other !== null && (
        <p className="px-1 text-[12px] text-ink-secondary">
          {t("todos.changedElsewhere", { value: other })}{" "}
          <button type="button" className="font-medium text-ink" onMouseDown={(event) => event.preventDefault()} onClick={() => {
            if (draft !== null) { setDraft(other); from.current = other; }
            else if (other !== value) void onSave(other);
            setOther(null);
          }}>{t("todos.swapBack")}</button>
        </p>
      )}
    </div>
  );
}

/** Dragging among `rows`, which are in order: what each one needs to be picked up and dropped on. */
export function useSortDrag(rows: Todo[], moveTo: (id: string, to: number) => void) {
  const [drag, setDrag] = useState<{ id: string; over?: string; place?: "above" | "below" } | null>(null);
  return (todo: Todo) => ({
    line: drag?.over === todo.id ? drag.place! : null,
    onDragStart: (event: DragEvent) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", todo.title); setDrag({ id: todo.id }); },
    onDragOver: (event: DragEvent) => {
      if (!drag) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      setDrag({ id: drag.id, over: todo.id, place: event.clientY < box.top + box.height / 2 ? "above" : "below" });
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      if (!drag) return;
      const at = rows.filter((each) => each.id !== drag.id).indexOf(todo);
      setDrag(null);
      if (at >= 0) moveTo(drag.id, at + (drag.place === "below" ? 1 : 0));
    },
    onDragEnd: () => setDrag(null),
  });
}

export function TodoSteps({ todo, steps, today, now, onOp, onPick, onToggle, onRemove }: {
  todo: Todo;
  /** In order. */
  steps: Todo[];
  today: string;
  now: string;
  onOp: (op: Op) => Promise<boolean>;
  onPick: (todo: Todo, pick: Pick) => void;
  onToggle: (todo: Todo) => void;
  onRemove: (todo: Todo, kind: "delete") => void;
}) {
  const [step, setStep] = useState("");
  // The same words sent again after a lost answer are the same step.
  const stepDraft = useRef({ title: "", id: "" });
  const [said, setSaid] = useState("");
  const addStep = async () => {
    const title = step;
    if (!title.trim()) return;
    if (stepDraft.current.title !== title) stepDraft.current = { title, id: randomUuid() };
    if (!(await onOp({ kind: "create", target: { id: stepDraft.current.id }, fields: { title, parentId: todo.id, sort: Math.max(0, ...steps.map((each) => each.sort)) + 1 } }))) return;
    stepDraft.current = { title: "", id: "" };
    setStep((held) => (held === title ? "" : held));
  };
  const moveTo = async (id: string, to: number) => {
    const moved = steps.find((each) => each.id === id);
    if (!moved || to < 0 || to >= steps.length || steps[to] === moved) return;
    setSaid("");
    for (const { each, sort } of sortsFor(steps, moved, to)) {
      if (!(await onOp({ kind: "set", target: { id: each.id }, fields: { sort } }))) return;
    }
    setSaid(t("todos.place", { title: moved.title, place: to + 1, count: steps.length }));
  };
  const sortDrag = useSortDrag(steps, (id, to) => void moveTo(id, to));

  return (
    <section aria-label={t("todos.steps")} className="mt-4">
      <h2 className="flex justify-between text-[13px] text-ink-secondary"><span>{t("todos.steps")}</span>{!!steps.length && <span className="tabular-nums">{steps.filter((each) => each.state === "done").length}/{steps.length}</span>}</h2>
      <p aria-live="polite" className="sr-only">{said}</p>
      <ul>
        {steps.map((each, index) => {
          const drag = sortDrag(each);
          return (
          <li key={each.id}
            className={cn("group/step relative flex min-h-9 items-center gap-2 text-[14px]",
              drag.line === "above" && "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-accent",
              drag.line === "below" && "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent")}
            onDragOver={drag.onDragOver} onDrop={drag.onDrop}
            onKeyDown={(event) => {
              if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
              event.preventDefault();
              void moveTo(each.id, index + (event.key === "ArrowUp" ? -1 : 1));
            }}>
            <span draggable aria-hidden onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd}
              className="absolute -start-4 cursor-grab text-ink-tertiary opacity-0 group-focus-within/step:opacity-100 group-hover/step:opacity-100 touch:opacity-100"><GripVertical size={16} /></span>
            <button type="button" role="checkbox" aria-checked={each.state === "done"} aria-label={t("todos.markDone", { title: each.title })} onClick={() => onToggle(each)} className="-ms-1 flex size-6 shrink-0 items-center justify-center text-ink-secondary">
              <TodoCircle done={each.state === "done"} />
            </button>
            <Field label={t("todos.stepTitle", { title: each.title })} value={each.title} onSave={(title) => (title.trim() ? onOp({ kind: "set", target: { id: each.id }, fields: { title } }) : true)}
              className={cn("truncate", each.state === "open" ? "text-ink" : "text-ink-tertiary line-through")} />
            {!todo.seriesId && each.state === "open" && (
              <TodoRescheduleMenu todo={each} today={today} now={now} name={`${t("todos.reschedule")} ${each.title}`} label={each.planDate ? todoWhen(each.planDate, each.planTime, today) : t("todos.pickDay")}
                onPick={(pick) => onPick(each, pick)} className={cn("min-h-6 min-w-6 text-[12px] text-ink-tertiary", !each.planDate && "opacity-0 group-focus-within/step:opacity-100 group-hover/step:opacity-100 aria-expanded:opacity-100 touch:opacity-100")} />
            )}
            {/* In the panel's own padding, so the dates end on the same line as the values above. */}
            <span className="absolute -end-5 opacity-0 group-focus-within/step:opacity-100 group-hover/step:opacity-100 touch:opacity-100">
              <SidebarPopoverMenu ariaLabel={t("todos.stepMore", { title: each.title })} placement="below" align="end" triggerClassName="flex h-6 w-5 items-center justify-center rounded-md text-ink-secondary"
                items={[{ key: "delete", label: t("todos.delete"), onSelect: () => onRemove(each, "delete") }]} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />
            </span>
          </li>
          );
        })}
      </ul>
      <div className="flex min-h-9 items-center gap-2">
        <Plus size={16} aria-hidden className="me-1 shrink-0 text-ink-secondary" />
        <input value={step} onChange={(event) => setStep(event.target.value)} aria-label={t("todos.addStep")} placeholder={t("todos.addStep")}
          onKeyDown={(event) => { if (event.key === "Enter" && !imeComposing(event.nativeEvent)) void addStep(); }}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-focus" />
      </div>
      {todo.state === "open" && !!steps.length && steps.every((each) => each.state !== "open") && (
        <p className="flex items-center gap-3 text-[13px] text-ink-secondary">{t("todos.stepsDone")}<button type="button" onClick={() => onToggle(todo)} className="font-semibold text-ink">{t("todos.finishThis")}</button></p>
      )}
    </section>
  );
}
