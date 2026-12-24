import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { openCards, useCards } from "@/state/cards";
import { ChevronRight, Ellipsis, Search, X } from "lucide-react";

import { groupTodos, type TodoLine } from "../../../shared/todo-views";
import type { TodoOp, TodoOpResult } from "../../../shared/todo";
import type { Rule } from "../../../shared/todo-rule";
import { Segmented } from "@/components/SettingsPrimitives";
import { SidebarPopoverMenu, type SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "@/components/ToolPageShell";
import { UndoToast, useUndoToast, type Toast } from "@/components/UndoToast";
import { clickRow } from "@/lib/bulk-select";
import { namesLocale } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useMinuteTick } from "@/lib/minute-tick";
import { randomUuid } from "@/lib/random-uuid";
import { imeComposing } from "@/lib/send-key";
import { useShowThreads } from "@/lib/thread-preferences";
import { useTodos } from "@/lib/todos";
import type { LocaleKey } from "@/locales";
import { openNotificationTarget, useStore } from "@/state/store";
import { TodoBulkBar } from "./TodoBulkBar";
import { TodoDetail } from "./TodoDetail";
import { TodoLists, type ListDialog, type TodoList } from "./TodoLists";
import { TodoComing, type ComingGroup } from "./TodoComing";
import { TodoQuickAdd, type NewTodo } from "./TodoQuickAdd";
import { comingOf, nextOn } from "./TodoRepeat";
import { keptSaid } from "@/lib/todo-capture";
import { sortsFor, useSortDrag } from "./TodoSteps";
import { TodoTrash } from "./TodoTrash";
import { addDays, localDay, localTime, monthDay, weekDate, weekday, todoWhen, wallAt, type Pick, type Series, type Todo } from "./TodoRescheduleMenu";
import { ruleText, TodoRow } from "./TodoRow";

const DAY_MS = 86_400_000, LINGER_MS = 6000, FADE_MS = 180, GROUP_PAGE = 100, DONE_PAGE = 50;

type View = "today" | "later" | "done" | "trash";
type Op = Omit<TodoOp, "opId" | "at">;
type Group = { key: string; title?: string; rows: Todo[] };
type Status = TodoOpResult["status"];
type Finished = { title: string; steps: number; next: string | null };

/** 12月22日 周二 */
const longDate = (date: string) => new Intl.DateTimeFormat(namesLocale(), { month: "long", day: "numeric", weekday: "long", timeZone: "UTC" }).format(Date.parse(date));

const saved = (status: Status | null) => status === "applied" || status === "already";

/** The rule that repeats on `date` from now on; null when no rule the page knows can say that. */
function ruleOn(rule: Rule | null | undefined, date: string): Rule | null {
  if (rule?.basis !== "schedule" || rule.nth) return null;
  if (rule.unit === "week" && rule.weekdays?.length === 1) return { ...rule, weekdays: [weekday(date) + 1] };
  if (rule.unit === "month" && rule.day !== undefined) return { ...rule, day: Number(date.slice(8)) };
  return null;
}

export function TodosPage() {
  const { state, dispatch } = useStore();
  const threadsShown = useShowThreads();
  const { todos, unreadable, submit, submitMany } = useTodos();
  const minute = useMinuteTick();
  const zone = todos?.personZone;
  const today = localDay(Date.now(), zone);
  const now = localTime(Math.max(minute, Date.now()), zone);
  const all = [...((todos?.byId.values() ?? []) as Iterable<Todo>)];
  const series = (todos?.series ?? new Map()) as ReadonlyMap<string, Series>;
  const seriesOf = (todo: Todo) => (todo.seriesId ? series.get(todo.seriesId) : undefined);
  /** The rule still in force: an ended series repeats no more, though its rows keep its id. */
  const ruleOf = (todo: Todo) => { const own = seriesOf(todo); return own?.endedAt ? undefined : own?.rule; };
  // What a toast's button reads once it is pressed, after the answer has been drawn.
  const latest = useRef(all);
  latest.current = all;
  const openOccurrence = (seriesId: string | null | undefined) => (seriesId ? latest.current.find((each) => each.seriesId === seriesId && each.state === "open" && each.deletedAt === null) : undefined);

  const [view, setView] = useState<View>("today");
  const lists = todos?.lists ?? [];
  const [chosenList, setChosenList] = useState<string | null>(null);
  const [listDialog, setListDialog] = useState<ListDialog>(null);
  /** The todo whose rule was just saved. */
  const [ruled, setRuled] = useState<string | null>(null);
  // A list deleted on another device filters nothing.
  const filter = lists.some((list) => list.id === chosenList) ? chosenList : null;
  /** A step is filed where its todo is. */
  const listOf = (todo: Todo) => (todo.parentId ? (todos?.byId.get(todo.parentId) as Todo | undefined)?.listId : todo.listId);
  const inList = (rows: Todo[]) => (filter ? rows.filter((todo) => listOf(todo) === filter) : rows);
  /** Null while the search box is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [moved, setMoved] = useState<ReadonlyMap<string, number>>(new Map());
  const [said, setSaid] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const show = (next: View) => { setView(next); setQuery(null); setSelected(new Set()); };
  const offline = !state.connected;
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [earlierDay, setEarlierDay] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  /** What no row can say: a change to several or to the page, or one that no longer counts. */
  const [notice, setNotice] = useState<string | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<string, { why: string; retry: () => void; label?: string }>>(new Map());
  const [toast, showToast] = useUndoToast();

  // Ticked rows stay where they were, drawn from how they looked before, until no more are ticked.
  const [lingering, setLingering] = useState<ReadonlyMap<string, Todo>>(new Map());
  const [fading, setFading] = useState(false);
  const run = useRef<{ batchId: string; titles: Map<string, Finished>; timers: number[] } | null>(null);
  const endRun = () => {
    run.current?.timers.forEach(clearTimeout);
    run.current = null;
    setFading(false);
    setLingering(new Map());
  };
  useEffect(() => () => run.current?.timers.forEach(clearTimeout), []);

  const why = (result: TodoOpResult) => `${t("todos.notSaved")}: ${t(`todos.refused.${result.code}` as LocaleKey)}`;
  /** The server's answer, or why it was not saved; null while nothing can be sent. */
  const request = async (op: Op, batchId?: string): Promise<Status | { why: string } | null> => {
    if (offline) return null;
    setNotice(null);
    try {
      const result = await submit(op, batchId);
      if (result.status === "rejected") return { why: why(result) };
      // What an undo left alone, because it changed since.
      const kept = keptSaid(result);
      if (kept) setNotice(kept);
      else if (result.status === "ignored" || result.status === "gone") setNotice(t(`todos.${result.status}`));
      return result.status;
    } catch {
      return { why: t("todos.notSaved") };
    }
  };
  /** A command on no one row. */
  const send = async (op: Op, batchId?: string): Promise<Status | null> => {
    const answer = await request(op, batchId);
    if (typeof answer !== "object" || !answer) return answer;
    setNotice(answer.why);
    return null;
  };
  /** How many of them were applied. */
  const sendAll = async (ops: Op[], batchId: string): Promise<number> => {
    if (offline) return 0;
    setNotice(null);
    try {
      const results = await submitMany(ops, batchId);
      const refused = results.find((result) => result.status === "rejected");
      const late = results.find((result) => result.status === "ignored" || result.status === "gone");
      if (refused) setNotice(why(refused));
      else if (results.length < ops.length) setNotice(t("todos.notSaved"));
      else if (late) setNotice(t(`todos.${late.status as "ignored" | "gone"}`));
      return results.filter((result) => saved(result.status)).length;
    } catch {
      setNotice(t("todos.notSaved"));
      return 0;
    }
  };
  /** One command on one row: a failure is said under the row, where it can be tried again. */
  const act = async (todo: Todo, op: Op, batchId = randomUuid()): Promise<Status | null> => {
    const answer = await request(op, batchId);
    if (answer === null) return null;
    setFailures((held) => {
      const next = new Map(held);
      if (typeof answer === "object") next.set(todo.id, { why: answer.why, retry: () => void act(todo, op, batchId) });
      else next.delete(todo.id);
      return next;
    });
    if (typeof answer === "object") return null;
    if (saved(answer) && op.fields && "rule" in op.fields) setRuled(todo.id);
    return answer;
  };
  const undo = async (batchId: string) => {
    endRun();
    await send({ kind: "undo", fields: { batchId } });
  };
  const undoable = (batchId: string, text: string, more?: Partial<Toast>) => showToast({ text, undo: () => void undo(batchId), ...more });

  const create = async (made: NewTodo[]) => {
    const ops = made.map((each) => ({ kind: "create", target: { id: each.id }, fields: filter ? { ...each.fields, listId: filter } : each.fields }));
    if (ops.length === 1) return !!(await send(ops[0]!));
    return (await sendAll(ops, randomUuid())) === ops.length;
  };

  const deleteList = async (list: TodoList) => {
    const batchId = randomUuid();
    const count = all.filter((todo) => todo.listId === list.id && todo.deletedAt === null).length;
    if (await send({ kind: "list_delete", target: { id: list.id } }, batchId) === "applied") undoable(batchId, t("todos.list.deleted", { name: list.name, count }));
  };

  const steps = (id: string) => all.filter((todo) => todo.parentId === id && todo.deletedAt === null).sort((a, b) => a.sort - b.sort);

  const saidFinished = (current: { batchId: string; titles: Map<string, Finished> }) => {
    const count = current.titles.size;
    const [{ title, steps, next }] = [...current.titles.values()] as [Finished];
    undoable(current.batchId, count > 1 ? t("todos.finishedMany", { count })
      : next ? t("todos.finishedNext", { date: weekDate(next, today) })
      : steps ? t("todos.finishedSteps", { count: steps }) : t("todos.finishedOne", { title }));
  };
  const toggle = async (todo: Todo) => {
    if (offline) return;
    const target = { id: todo.id };
    if (todo.state !== "open" || lingering.has(todo.id)) {
      setLingering((held) => new Map([...held].filter(([id]) => id !== todo.id)));
      const current = run.current;
      const counted = current?.titles.delete(todo.id);
      const answer = await act(todo, { kind: "reopen", target });
      if (answer === "ignored" && stuck(todo)) {
        setNotice(null);
        setFailures((held) => new Map(held).set(todo.id, { why: t("todos.cannotReopen"), label: t("todos.unmark"), retry: () => void unmark(todo) }));
      }
      if (!saved(answer) || !counted || !toast) return;
      if (current!.titles.size) saidFinished(current!);
      else showToast(null);
      return;
    }
    const current = (run.current ??= { batchId: randomUuid(), titles: new Map(), timers: [] });
    current.timers.forEach(clearTimeout);
    current.timers = [window.setTimeout(() => setFading(true), LINGER_MS), window.setTimeout(endRun, LINGER_MS + FADE_MS)];
    setFading(false);
    setLingering((held) => new Map(held).set(todo.id, todo));
    const open = steps(todo.id).filter((step) => step.state === "open").length;
    // The last of a counted repeat has no next.
    const next = seriesOf(todo)?.leftCount === 1 ? null : nextOn(todo, seriesOf(todo), today);
    const status = await act(todo, { kind: "done", target }, current.batchId);
    if (status === null) setLingering((held) => new Map([...held].filter(([id]) => id !== todo.id)));
    if (status !== "applied") return;
    current.titles.set(todo.id, { title: todo.title, steps: open, next });
    saidFinished(current);
  };

  /** A finished turn of a repeat that cannot be opened again, a later one being closed too (1-model.md §5.6). */
  const stuck = (todo: Todo) => todo.state === "done" && !!todo.seriesId
    && all.some((each) => each.seriesId === todo.seriesId && each.occurrenceDate! > todo.occurrenceDate! && each.state !== "open");
  const unmark = async (todo: Todo) => {
    const batchId = randomUuid();
    if (await act(todo, { kind: "unmark", target: { id: todo.id } }, batchId) === "applied") undoable(batchId, t("todos.unmarked"));
  };
  /** The last turn missed before the open one, unless one since was done (§5.4). */
  const missedBefore = (todo: Todo) => {
    if (todo.state !== "open" || !todo.seriesId) return undefined;
    const last = all.filter((each) => each.seriesId === todo.seriesId && each.deletedAt === null && each.occurrenceDate! < todo.occurrenceDate! && (each.state === "missed" || each.state === "done"))
      .sort((a, b) => b.occurrenceDate!.localeCompare(a.occurrenceDate!))[0];
    return last?.state === "missed" ? last : undefined;
  };
  // Said of the open one's row, so a failure shows there.
  const makeUp = async (open: Todo, missed: Todo) => {
    const batchId = randomUuid();
    if (await act(open, { kind: "done", target: { id: missed.id } }, batchId) === "applied") undoable(batchId, t("todos.finishedOne", { title: missed.title }));
  };

  const movedText = (todo: Todo, date: string | null) => {
    const due = todo.dueDate ? weekDate(todo.dueDate, today) : "";
    if (date === null) return due ? t("todos.clearedDue", { due }) : t("todos.cleared");
    return todo.dueDate && date > todo.dueDate ? t("todos.movedPastDue", { date: weekDate(date, today), due }) : t("todos.movedTo", { date: weekDate(date, today) });
  };
  const skip = async (todo: Todo) => {
    const batchId = randomUuid();
    const next = nextOn(todo, seriesOf(todo), today);
    // Past the end of its series a skip is just not doing it.
    const repeats = !!ruleOf(todo);
    if (await act(todo, { kind: "skip", target: { id: todo.id } }, batchId) !== "applied") return;
    // Stopping is said to the one still open: the skipped one is already closed.
    const stop = () => {
      const open = openOccurrence(todo.seriesId) ?? todo;
      void act(open, { kind: "stop", target: { id: open.id } });
    };
    if (!repeats) return void undoable(batchId, t("todos.cancelled"));
    undoable(batchId, next ? t("todos.skippedNext", { date: weekDate(next, today) }) : t("todos.skipped"), { action: { label: t("todos.stopRepeat"), run: stop } });
  };
  const reschedule = async (todo: Todo, pick: Pick) => {
    if ("skip" in pick) return skip(todo);
    const target = { id: todo.id }, batchId = randomUuid();
    const fields = todo.seriesId ? { ...pick.fields, scope: "this" } : pick.fields;
    const { planDate } = pick.fields;
    if (await act(todo, { kind: "set", target, fields }, batchId) !== "applied" || planDate === undefined) return;
    // A repeat with a due day follows that day, so moving the plan only changes how early it is. Any other needs a new rule for a new day.
    const newDay = planDate !== todo.planDate && !todo.dueDate;
    const rule = newDay && planDate ? ruleOn(ruleOf(todo), planDate) : null;
    const always = async () => {
      const again = randomUuid();
      if (await act(todo, { kind: "set", target, fields: { ...pick.fields, scope: "all", ...(rule && { rule }) } }, again) === "applied") undoable(again, t("todos.alwaysApplied"));
    };
    undoable(batchId, movedText(todo, planDate), ruleOf(todo) && (!newDay || rule) ? { action: { label: t("todos.alwaysSo"), run: () => void always() } } : undefined);
  };
  const remove = async (todo: Todo, kind: "cancel" | "delete") => {
    if (kind === "cancel" && todo.seriesId) return skip(todo);
    const batchId = randomUuid();
    if (await act(todo, { kind, target: { id: todo.id } }, batchId) === "applied") undoable(batchId, kind === "delete" ? t("todos.trashed") : t("todos.cancelled"));
  };

  /** Several at once, as one change and one undo. Repeats keep their dates. */
  const many = async (rows: Todo[], what: { date: string | null } | "done" | "cancel" | "delete") => {
    const dated = typeof what === "object";
    const kept = dated ? rows.filter(ruleOf) : [];
    const ops: Op[] = rows.filter((todo) => !kept.includes(todo)).map((todo) => ({
      target: { id: todo.id },
      ...(dated ? { kind: "set", fields: { planDate: what.date } } : { kind: what === "cancel" && todo.seriesId ? "skip" : what }),
    }));
    const batchId = randomUuid();
    const count = ops.length ? await sendAll(ops, batchId) : 0;
    if (!count && ops.length) return;
    const text = kept.length
      ? t("todos.changedSkipped", { count, titles: kept.map((todo) => `「${todo.title}」`).join("") })
      : t("todos.changedMany", { count });
    if (count) undoable(batchId, text);
    else setNotice(text);
  };

  const cards = useCards()?.cards;
  /** The cards of the report this to-do is about, while any is left. */
  const cardOf = (todo: Todo) => {
    const automationId = todo.sourceKey?.match(/^report:(.+):[^:]+$/)?.[1];
    return automationId && cards?.some((card) => card.automationId === automationId) ? () => openCards({ automationId }) : undefined;
  };
  const openChat = (todo: Todo) => openNotificationTarget(dispatch, { threadId: todo.source!.thread_id!, messageId: todo.source!.message_id }, state, threadsShown);
  const menuOf = (todo: Todo): SidebarMenuItem[] => {
    const item = (key: string, label: LocaleKey, onSelect: () => void, more?: Partial<SidebarMenuItem>) => ({ key, label: t(label), onSelect, ...more });
    const trigger = () => rowElement(todo.id)?.querySelector<HTMLButtonElement>("[data-todo-when]")?.click();
    return [
      item("open", "todos.open", () => openTodo(todo.id)),
      item("rename", "todos.rename", () => openTodo(todo.id, true)),
      item("select", "todos.select", () => pickRow(todo.id, false)),
      item("reschedule", "todos.reschedule", () => window.setTimeout(trigger)),
      ...(ruleOf(todo) ? [] : [item("undate", "todos.noDate", () => void reschedule(todo, { fields: { planDate: null } }))]),
      ...(todo.source?.thread_id ? [item("chat", "todos.openChat", () => openChat(todo))] : []),
      ...(stuck(todo) ? [item("unmark", "todos.unmark", () => void unmark(todo))] : []),
      item("cancel", "todos.cancel", () => void remove(todo, "cancel"), { separatorBefore: true }),
      item("delete", "todos.delete", () => void remove(todo, "delete")),
    ];
  };

  const shown = inList(all).map((todo) => lingering.get(todo.id) ?? (moved.has(todo.id) ? { ...todo, sort: moved.get(todo.id)! } : todo));
  // A finished step is a row of its own only if it was given a day.
  const listed = (rows: Todo[]) => rows.filter((todo) => !todo.parentId || todo.planDate);
  const openGroups = groupTodos(shown, today);
  const overdue = (todo: Todo) => !!todo.dueDate && todo.dueDate < today;
  const current = (todo: Todo) => todo.planDate === today || todo.dueDate === today;
  const todayRows: TodoLine<Todo>[] = openGroups.today;
  // A step drawn under its todo stays in that todo's section.
  const sections = new Map<string, Todo[]>([["overdue", []], ["today", []], ["earlier", []]]);
  let section = "today";
  for (const todo of todayRows) {
    if (!todo.indented) section = overdue(todo) ? "overdue" : current(todo) ? "today" : "earlier";
    sections.get(section)!.push(todo);
  }
  const earlier = sections.get("earlier")!;
  const nextWeek = addDays(today, 7 - weekday(today)), after = addDays(nextWeek, 7);
  const bucket = (todo: Todo) => {
    const date = todo.planDate ?? todo.dueDate;
    return !date ? "undated" : date <= addDays(today, 1) ? "tomorrow" : date < nextWeek ? "thisWeek" : date < after ? "nextWeek" : "after";
  };
  const doneRows = listed(groupTodos(inList(all), today).done);
  const closedDay = (todo: Todo) => localDay(todo.closedAt ?? 0, zone);
  const dayName = (day: string) => day === today ? t("todos.today") : day === addDays(today, -1) ? t("todos.yesterday") : weekDate(day, today);
  const doneShown = doneRows.slice(0, limits.done ?? DONE_PAGE);
  const words = query?.trim().toLowerCase() ?? "";
  const matches = (todo: Todo) => [todo.title, todo.note, todo.source?.bot_name, lists.find((list) => list.id === listOf(todo))?.name, ...steps(todo.id).map((step) => step.title)].some((text) => text?.toLowerCase().includes(words));
  const found = words ? shown.filter((todo) => todo.deletedAt === null && !todo.parentId && matches(todo)) : [];
  const groups: Group[] = (words ? [
    { key: "search-open", title: t("todos.unfinished"), rows: found.filter((todo) => todo.state === "open") },
    { key: "search-done", title: t("todos.done"), rows: found.filter((todo) => todo.state === "done" || todo.state === "cancelled") },
  ] : view === "trash" ? [] : view === "today" ? [
    { key: "overdue", title: t("todos.overdue"), rows: sections.get("overdue")! },
    { key: "today", title: t("todos.today"), rows: sections.get("today")! },
    { key: "earlier", title: t("todos.earlier", { count: earlier.length }), rows: earlier },
  ] : view === "later" ? (["tomorrow", "thisWeek", "nextWeek", "after", "undated"] as const).map((key) => ({
    key, title: t(`todos.${key}`), rows: openGroups.later.filter((todo) => bucket(todo) === key),
  })) : [...new Set(doneShown.map(closedDay))].map((day) => ({
    key: day, title: dayName(day), rows: doneShown.filter((todo) => closedDay(todo) === day),
  }))).filter((group) => group.rows.length);

  // Every ring still to come, by the person's own clock: a todo can be planned in another zone's.
  const rings = (todos?.ringsHalted ? [] : todos?.rings ?? []).map((ring) => ({ ...ring, at: ring.dueAt ?? wallAt(ring.wall!, ring.zone ?? zone) }))
    .filter((ring) => ring.at > Date.now()).sort((a, b) => a.at - b.at);
  const clock = (at: number) => localDay(at, zone) === addDays(today, 1) ? `${t("todos.tomorrow")} ${localTime(at, zone)}` : todoWhen(localDay(at, zone), localTime(at, zone), today);
  const comingRings: ComingGroup[] = [];
  for (const ring of rings.filter((each) => each.at < Date.now() + DAY_MS)) {
    const group = comingRings.find((each) => each.when === clock(ring.at)) ?? comingRings[comingRings.push({ key: `${ring.at}`, when: clock(ring.at), lines: [] }) - 1]!;
    if (!group.lines.some((line) => line.id === ring.todoId)) group.lines.push({ id: ring.todoId, title: ring.title });
  }
  const comingLater: ComingGroup[] = [];
  for (const todo of (openGroups.later as Todo[]).filter((each) => each.planDate ?? each.dueDate).slice(0, 6)) {
    const day = (todo.planDate ?? todo.dueDate)!;
    const group = comingLater.find((each) => each.key === day) ?? comingLater[comingLater.push({ key: day, when: day === addDays(today, 1) ? t("todos.tomorrow") : weekDate(day, today), lines: [] }) - 1]!;
    group.lines.push({ id: todo.id, title: todo.title });
  }
  const left = todayRows.filter((todo) => todo.state === "open" && !lingering.has(todo.id) && !todo.indented).length;

  const tailOf = (todo: Todo, group: string): string => {
    if (todo.state === "cancelled") return t("todos.cancelled");
    if (todo.state !== "open") return "";
    const snooze = todos?.rings.find((ring) => ring.todoId === todo.id && ring.kind === "snooze" && ring.dueAt! > Date.now());
    if (snooze) return t("todos.snoozed", { time: localTime(snooze.dueAt!, zone) });
    if (todo.planTime && todo.planZone && todo.planZone !== zone) {
      const ring = rings.find((each) => each.todoId === todo.id);
      return clock(ring ? ring.at : wallAt(`${todo.planDate}T${todo.planTime}`, todo.planZone));
    }
    if (group === "overdue") return weekDate(todo.dueDate!, today);
    if (group === "earlier") return t("todos.was", { date: weekDate(todo.planDate!, today) });
    if (overdue(todo)) return t("todos.duePassed", { date: weekDate(todo.dueDate!, today) });
    if (todo.planTime && todo.planDate === today) return todo.planTime < now ? t("todos.passed", { time: todo.planTime }) : todo.planTime;
    if (todo.planTime) return todoWhen(todo.planDate!, todo.planTime, today);
    if (todo.dueDate === today) return todo.dueTime ? t("todos.due", { date: todo.dueTime }) : t("todos.dueToday");
    if (todo.dueDate) return t("todos.due", { date: weekDate(todo.dueDate, today) });
    return todo.planDate && todo.planDate !== today ? weekDate(todo.planDate, today) : "";
  };

  const first = groups[0]?.rows[0]?.id;
  const [focused, setFocused] = useState<string | null>(null);
  const tabbed = focused && groups.some((group) => group.rows.some((todo) => todo.id === focused)) ? focused : first;
  const [detail, setDetail] = useState<{ id: string; rename?: boolean } | null>(null);
  const opened = detail ? (todos?.byId.get(detail.id) as Todo | undefined) : undefined;
  // A new rule can cancel this occurrence and make another: the detail goes on to that one.
  useEffect(() => {
    if (!ruled) return;
    setRuled(null);
    const next = opened?.id === ruled && opened.state === "cancelled" ? openOccurrence(opened.seriesId) : undefined;
    if (!next) return;
    setFocused(next.id);
    setDetail({ id: next.id });
  });
  const openTodo = (id: string, rename?: boolean) => {
    // An open detail is not mounted again, so its title is reached from here.
    if (rename && detail?.id === id) document.querySelector<HTMLElement>(`[data-todo-detail] [aria-label="${CSS.escape(t("todos.field.title"))}"]`)?.focus();
    setFocused(id);
    setDetail({ id, rename });
  };
  // What a banner or the command palette asked for, once the list is here. No id asks for the input line.
  const { todoAsked } = state, ready = !!todos;
  useEffect(() => {
    if (!todoAsked || !todos) return;
    if (!todoAsked.id) {
      setChosenList(null);
      show("today");
      window.setTimeout(() => input.current?.focus());
      return;
    }
    const asked = todos.byId.get(todoAsked.id) as Todo | undefined;
    if (!asked) { setNotice(t("todos.refused.not_found")); return; }
    setChosenList(null);
    show(asked.deletedAt !== null ? "trash" : asked.state !== "open" ? "done" : openGroups.later.some((each) => each.id === asked.id) ? "later" : "today");
    openTodo(asked.id);
  }, [todoAsked, ready]);
  const closeDetail = () => {
    setDetail(null);
    rowElement(detail?.id ?? "")?.focus();
  };
  const overlaid = !!opened;
  // Where the detail lies over the list, a click outside closes it. A click comes after the blur that saves a field.
  useEffect(() => {
    if (!overlaid) return;
    const outside = (event: globalThis.MouseEvent) => {
      if (window.matchMedia("(max-width: 1279px)").matches && !(event.target as Element).closest('[data-todo-detail],[role="menu"],[role="dialog"]')) setDetail(null);
    };
    window.addEventListener("click", outside, true);
    return () => window.removeEventListener("click", outside, true);
  }, [overlaid]);

  // Folded-away earlier rows are not on screen, so the keyboard does not reach them.
  const visible = groups.flatMap((group) => (group.key === "earlier" && group.rows.length > 3 && !earlierOpen ? [] : group.rows));
  const picked = visible.filter((todo) => selected.has(todo.id));
  const pickRow = (id: string, range: boolean) => {
    if (offline) return;
    setSelected(clickRow(selected, visible.map((todo) => ({ threadId: todo.id })), anchor.current, id, range));
    anchor.current = id;
  };
  const manyPicked = async (what: Parameters<typeof many>[1]) => { if (offline) return; setSelected(new Set()); await many(picked, what); };

  // Only today's rows without a clock are in an order of the person's own.
  const movable = view === "today" && !words ? (groups.find((group) => group.key === "today")?.rows ?? []).filter((todo) => !todo.parentId && todo.planDate === today && !todo.planTime && todo.dueDate !== today) : [];
  const moveTo = async (id: string, to: number) => {
    const todo = movable.find((each) => each.id === id);
    if (!todo || offline || to < 0 || to >= movable.length || movable[to] === todo) return;
    const sorts = sortsFor(movable, todo, to);
    const ops = sorts.map(({ each, sort }) => ({ kind: "set", target: { id: each.id }, fields: each.seriesId ? { sort, scope: "this" } : { sort } }));
    setMoved(new Map(sorts.map(({ each, sort }) => [each.id, sort])));
    setSaid("");
    const done = ops.length === 1 ? saved(await act(todo, ops[0]!)) : (await sendAll(ops, randomUuid())) === ops.length;
    setMoved(new Map());
    if (done) setSaid(t("todos.place", { title: todo.title, place: to + 1, count: movable.length }));
  };
  const sortDrag = useSortDrag(movable, (id, to) => void moveTo(id, to));

  const rowElement = (id: string) => document.querySelector<HTMLElement>(`[data-todo-row="${CSS.escape(id)}"]`);
  const focusRow = (id: string | undefined) => {
    if (!id) return input.current?.focus();
    setFocused(id);
    rowElement(id)?.focus();
  };
  // The row that holds the focus. When it leaves the list, the focus goes to the next one, else the one before, else the input line.
  const held = useRef<HTMLElement | null>(null);
  const order = useRef({ page: "", ids: [] as string[] });
  useEffect(() => {
    const hold = (event: FocusEvent) => { held.current = (event.target as Element).closest?.<HTMLElement>("[data-todo-row]") ?? null; };
    window.addEventListener("focusin", hold);
    return () => window.removeEventListener("focusin", hold);
  }, []);
  useLayoutEffect(() => {
    const was = order.current, row = held.current;
    const ids = visible.map((todo) => todo.id);
    order.current = { page: `${view} ${query !== null}`, ids };
    if (!row || row.isConnected || (document.activeElement?.isConnected && document.activeElement !== document.body)) return;
    held.current = null;
    const id = row.dataset.todoRow!;
    if (was.page !== order.current.page || !was.ids.includes(id)) return;
    const at = was.ids.indexOf(id);
    const stays = (each: string) => ids.includes(each);
    focusRow(stays(id) ? id : was.ids.slice(at + 1).find(stays) ?? was.ids.slice(0, at).reverse().find(stays));
  });
  const onKey = (event: KeyboardEvent) => {
    if (imeComposing(event)) return;
    const from = event.target as HTMLElement;
    // A dialog has the keys to itself.
    if (event.defaultPrevented || from.closest?.('[role="menu"],[role="alertdialog"]') || document.querySelector('[role="dialog"]')) return;
    const editing = !!from.closest?.("input,textarea,select,[contenteditable]");
    const command = event.ctrlKey || event.metaKey;
    const claim = () => event.preventDefault();
    if (event.key === "Escape") {
      if (from.getAttribute("type") === "search") setQuery(null);
      else if (selected.size) setSelected(new Set());
      else if (query !== null) setQuery(null);
      else if (detail) closeDetail();
      else return;
      return claim();
    }
    if ((command && event.key.toLowerCase() === "f") || (event.key === "/" && !editing && !command)) {
      claim();
      if (view === "trash") setView("done");
      if (query === null) setQuery("");
      else document.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      return;
    }
    if (editing) return;
    // Left and right walk into a row's buttons and out again.
    const row = from.closest?.<HTMLElement>("[data-todo-row]");
    if (row && (event.key === "ArrowLeft" || event.key === "ArrowRight") && !command && !event.altKey && visible.some((each) => each.id === row.dataset.todoRow)) {
      const parts = [row, ...row.querySelectorAll<HTMLElement>("button")];
      const step = (event.key === "ArrowRight") === (getComputedStyle(row).direction !== "rtl") ? 1 : -1;
      parts[parts.indexOf(from) + step]?.focus();
      return claim();
    }
    if (command && event.key.toLowerCase() === "z" && toast && !offline) { claim(); toast.undo(); showToast(null); return; }
    if (command && event.key.toLowerCase() === "a") { claim(); setSelected(new Set(visible.map((todo) => todo.id))); return; }
    const todo = visible.find((each) => each.id === from.dataset?.todoRow);
    if (!command && !event.altKey && (todo || from === document.body)) {
      const next = ({ "1": "today", "2": "later", "3": "done" } as const)[event.key as "1" | "2" | "3"];
      if (next) { claim(); show(next); return; }
    }
    if (!todo || command) return;
    const at = visible.indexOf(todo);
    if (event.altKey) {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      claim();
      void moveTo(todo.id, movable.indexOf(todo) + (event.key === "ArrowUp" ? -1 : 1));
      return;
    }
    const to = ({ ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: visible.length - 1 } as Record<string, number>)[event.key];
    const press = (part: string) => from.querySelector<HTMLButtonElement>(part)?.click();
    if (to !== undefined) {
      const other = visible[to];
      if (other) {
        if (event.shiftKey) { setSelected(new Set([...selected, todo.id, other.id])); anchor.current = other.id; }
        focusRow(other.id);
      }
    } else if (event.key === " ") void toggle(todo);
    else if (event.key === "Enter") openTodo(todo.id);
    else if (event.key === "F2") openTodo(todo.id, true);
    else if (event.key.toLowerCase() === "n") input.current?.focus();
    else if (event.key.toLowerCase() === "d") press("[data-todo-when]");
    else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) press("[data-todo-more] button");
    else if (event.key === "Delete") {
      void (selected.size ? manyPicked("delete") : remove(todo, "delete"));
    } else return;
    claim();
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const hidden = (todos?.settings.hideContentUntil ?? "") > `${today}T${now}`;
  const settle = (fields: Record<string, string | null>) => void send({ kind: "meta_set", fields }, randomUuid());
  const upgrade = todos?.hints?.[0];
  const banner = todos?.halted
    ? { text: t("todos.halted.since", { date: weekDate(localDay(todos.halted.backupAt, zone), today) }), action: t("todos.halted.enable"), run: () => void send({ kind: "alerts_enable" }, randomUuid()) }
    : todos?.ringsHalted?.reason === "paused"
      ? { text: t("todos.halted.paused", { date: todos.ringsHalted.until ? weekDate(todos.ringsHalted.until.slice(0, 10), today) : "" }), action: t("todos.halted.resume"), run: () => settle({ ringsPausedUntil: null }) }
      : upgrade ? { text: upgrade.kind === "migrated" ? t("todos.hint.migrated", { count: upgrade.count }) : t("todos.hint.legacyUnread"), action: t("todos.hint.dismiss"), run: () => void send({ kind: "hint_dismiss", fields: { key: upgrade.key } }, randomUuid()) }
      : hidden ? { text: t("todos.hidden"), action: t("todos.restore"), run: () => settle({ hideContentUntil: null }) } : null;
  const pageMenu: SidebarMenuItem[] = [{ key: "hide", label: t("todos.hideToday"), checked: hidden, ...(hidden && { trailing: "✓" }), onSelect: () => settle({ hideContentUntil: hidden ? null : `${addDays(today, 1)}T00:00` }) },
    { key: "newList", label: t("todos.list.new"), onSelect: () => setListDialog("new") }];
  const trashed = all.filter((todo) => todo.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!);

  const rowOf = (todo: Todo, group: string): ReactNode => {
    const { step, parentTitle, indented } = todo as TodoLine<Todo>;
    const rule = ruleOf(todo);
    const missed = missedBefore(todo);
    return (
      <TodoRow key={todo.id} todo={todo} today={today} now={now} next={comingOf(todo, seriesOf(todo), today)} repeats={!!rule}
        checked={lingering.has(todo.id) || todo.state === "done"} tail={tailOf(todo, group)} strong={todo.planDate === today && !!todo.planTime}
        second={step}
        missed={missed && { text: t("todos.lastMissed", { date: monthDay(missed.occurrenceDate!, today) }), makeUp: () => void makeUp(todo, missed) }}
        note={[rule && ruleText(rule), !indented && parentTitle, lists.find((list) => list.id === todo.listId)?.name].filter(Boolean).join(" · ") || undefined}
        indent={indented}
        selected={selected.has(todo.id)} drag={!offline && movable.includes(todo) ? sortDrag(todo) : undefined} open={detail?.id === todo.id} tabIndex={todo.id === tabbed ? 0 : -1} failed={failures.get(todo.id)} menu={menuOf(todo)}
        disabled={offline} fading={fading && lingering.has(todo.id)} onToggle={() => void toggle(todo)} onPick={(pick) => void reschedule(todo, pick)} onChat={todo.source?.thread_id ? () => openChat(todo) : undefined} onCard={cardOf(todo)}
        onClick={(event: MouseEvent) => {
          if ((event.target as Element).closest("button,input,[role=menu]")) return;
          if (event.ctrlKey || event.metaKey || event.shiftKey) pickRow(todo.id, event.shiftKey);
          else openTodo(todo.id);
        }} />
    );
  };

  // A failure on a row that is not on screen (a step in the detail) is said by the detail, never twice by the page.
  const detailFailure = opened ? [opened, ...steps(opened.id)].map((each) => failures.get(each.id)?.why).find(Boolean) ?? null : null;
  const textButton = (label: string, onClick: () => void) => <button type="button" onClick={onClick} className="rounded-md px-1 text-[12px] font-medium text-ink-secondary hover:text-ink">{label}</button>;
  const beside = view === "today" && query === null && !opened && !!(comingRings.length || comingLater.length);
  const empty = !todos ? null : view === "later" ? t("todos.emptyLater") : view === "done" ? t("todos.emptyDone")
    : !all.some((todo) => todo.deletedAt === null) ? t("todos.empty")
    : openGroups.later.length && !openGroups.done.some((todo) => closedDay(todo) === today) ? t("todos.emptyToday") : t("todos.allDone");

  return (
    <ToolPage label={t("todos.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => (view === "trash" ? show("done") : dispatch({ type: "showChat" }))}>
        <h1 className={TOOL_PAGE_TITLE}>{view === "trash" ? t("todos.trash") : t("todos.title")}</h1>
        <div className="max-md:w-full md:w-60 [&>div]:grid [&>div]:w-full [&>div]:grid-cols-3 [:root:is([data-skin=midnight],[data-skin=classic-midnight])_&_[aria-checked=true]]:bg-ink/[0.14]">
          <Segmented label={t("todos.title")} value={view} onChange={show} options={(["today", "later", "done"] as const).map((value) => ({ value, label: t(`todos.${value}`) }))} />
        </div>
        {view !== "trash" && (
          <TodoLists lists={lists} filter={filter} dialog={listDialog} disabled={offline} onDialog={setListDialog}
            onFilter={(id) => { setChosenList(id); setSelected(new Set()); }}
            onCreate={async (name) => !!(await send({ kind: "list_create", target: { id: randomUuid() }, fields: { name } }))}
            failed={notice}
            onRename={async (list, name) => saved(await send({ kind: "list_rename", target: { id: list.id }, fields: { name } }, randomUuid()))}
            onDelete={(list) => void deleteList(list)} />
        )}
        <ToolPageActions>
          <button type="button" aria-label={t("todos.search")} onClick={() => { if (view === "trash") setView("done"); setQuery(query === null ? "" : null); }} className="flex size-8 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised"><Search size={16} aria-hidden /></button>
          <fieldset data-todo-page-menu disabled={offline} className="contents">
            <SidebarPopoverMenu ariaLabel={t("todos.more")} placement="below" align="end" triggerClassName="flex size-8 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised" items={pageMenu} renderTrigger={() => <Ellipsis size={16} aria-hidden />} />
          </fieldset>
        </ToolPageActions>
      </ToolPageHeader>
      <div className="relative flex min-h-0 flex-1">
      <div className="@container min-w-0 flex-1 overflow-y-auto pt-8 pb-16">
        <div className={cn("mx-auto px-6", beside ? "grid max-w-[1080px] gap-x-12 gap-y-10 @4xl:grid-cols-[minmax(0,1fr)_260px]" : "max-w-[720px]")}>
        <div className="min-w-0">
          {view === "today" && (
            <div className="mb-5">
              <h2 className="text-[28px] font-semibold leading-9 tracking-[-0.01em] text-ink">{longDate(today)}</h2>
              {!!left && <p className="mt-1 text-[13px] leading-[18px] text-ink-secondary">{[t("todos.leftToday", { count: left }), rings[0] && t("todos.nextRing", { time: clock(rings[0].at) })].filter(Boolean).join(" · ")}</p>}
            </div>
          )}
          {picked.length ? (
            <fieldset disabled={offline} className="contents">
              <TodoBulkBar count={picked.length} today={today} now={now} onDone={() => void manyPicked("done")} onDate={(date) => void manyPicked({ date })}
                onCancel={() => void manyPicked("cancel")} onDelete={() => void manyPicked("delete")} onClear={() => setSelected(new Set())} />
            </fieldset>
          ) : query !== null ? (
            <div className="flex min-h-12 items-center gap-3 rounded-xl border border-hairline/60 px-5">
              <Search size={16} aria-hidden className="shrink-0 text-ink-secondary" />
              <input type="search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("todos.search")} placeholder={t("todos.search")} className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none" />
              <button type="button" aria-label={t("todos.closeSearch")} onClick={() => setQuery(null)} className="flex size-6 items-center justify-center text-ink-secondary"><X size={14} aria-hidden /></button>
            </div>
          ) : null}
          {(view === "today" || view === "later") && (
            // Kept while the bar or the search takes its place, so half-typed words survive.
            <div hidden={!!picked.length || query !== null}>
              <TodoQuickAdd zone={zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} today={today} defaultDay={view === "today" ? today : null}
                todos={all} disabled={offline || (unreadable && !todos)} inputRef={input} onCreate={create} onOpen={openTodo} />
            </div>
          )}
          {banner && view === "today" && query === null && (
            <p role="status" className="mt-2 flex min-h-10 flex-wrap items-center gap-3 rounded-xl bg-ink/[0.04] px-3 text-[13px] text-ink">
              <span className="min-w-0 flex-1">{banner.text}</span>
              <button type="button" disabled={offline} onClick={banner.run} className="font-semibold">{banner.action}</button>
            </p>
          )}
          <p aria-live="polite" className="sr-only">{said}</p>
          {offline && <p role="status" className="mt-2 text-[13px] text-ink">{t("todos.offline")}</p>}
          {notice && !listDialog && <p role="alert" className="mt-2 text-[13px] text-ink">{notice}</p>}
          {unreadable && <p role="alert" className="mt-2 text-[13px] text-ink">{todos ? t("todos.unreadable") : t("todos.loadFailed")}</p>}
          {view === "done" && !words && <div className="flex justify-end">{textButton(t("todos.trash"), () => show("trash"))}</div>}
          {view === "trash" && <TodoTrash todos={trashed} failures={failures} disabled={offline}
            onRestore={(todo) => void act(todo, { kind: "restore", target: { id: todo.id } })} onPurge={(todo) => void act(todo, { kind: "purge", target: { id: todo.id } })} />}
          {view !== "trash" && !groups.length && (words ? (
            <p className="mt-24 text-center text-[13px] text-ink-secondary">{t("todos.nothingFound", { query: query!.trim() })} {textButton(t("todos.add"), () => { setQuery(null); if (view === "done") setView("today"); window.setTimeout(() => input.current?.focus()); })}</p>
          ) : <p className="mt-24 text-center text-[13px] text-ink-secondary">{empty}{view === "today" && !!openGroups.later.length && <> {textButton(t("todos.seeLater"), () => show("later"))}</>}</p>)}
          {groups.map((group) => {
            const collapsible = group.key === "earlier" && group.rows.length > 3;
            const open = !collapsible || earlierOpen;
            const limit = view === "done" && !words ? group.rows.length : limits[group.key] ?? GROUP_PAGE;
            return (
              <section key={group.key} data-todo-group={group.key} aria-label={group.title} className="mt-6">
                <div className={cn("mb-2 flex flex-wrap items-center justify-between gap-2", group.key === "today" && groups.length === 1 && "sr-only")}>
                  <h2 className="text-[13px] font-medium leading-6 text-ink-secondary">
                    {collapsible
                      ? <button type="button" aria-expanded={open} onClick={() => setEarlierOpen(!earlierOpen)} className="flex items-center gap-1">{group.title}<ChevronRight size={14} aria-hidden className={open ? "rotate-90" : "rtl:-scale-x-100"} /></button>
                      : group.title}
                  </h2>
                  {collapsible && open && (
                    <fieldset disabled={offline} className="flex items-center gap-3">
                      {textButton(t("todos.allTomorrow"), () => void many(group.rows, { date: addDays(today, 1) }))}
                      {textButton(t("todos.allNoDate"), () => void many(group.rows, { date: null }))}
                      {earlierDay === null
                        ? textButton(t("todos.pickDay"), () => setEarlierDay(""))
                        : <input type="date" min={today} value={earlierDay} autoFocus aria-label={t("todos.pickDay")} className="rounded-md border border-hairline bg-app px-1 text-[12px] text-ink"
                            onChange={(event) => setEarlierDay(event.target.value)}
                            onBlur={() => { if (earlierDay >= today) void many(group.rows, { date: earlierDay }); setEarlierDay(null); }}
                            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />}
                    </fieldset>
                  )}
                </div>
                {open && (
                  <ul className="divide-y divide-hairline/50 rounded-xl border border-hairline/60 [&>li:first-child]:rounded-t-xl [&>li:last-child]:rounded-b-xl">
                    {group.rows.slice(0, limit).map((todo) => rowOf(todo, group.key))}
                  </ul>
                )}
                {open && group.rows.length > limit && textButton(t("todos.showMore"), () => setLimits({ ...limits, [group.key]: limit + DONE_PAGE }))}
              </section>
            );
          })}
          {view === "done" && !words && doneRows.length > doneShown.length && textButton(t("todos.showMore"), () => setLimits({ ...limits, done: (limits.done ?? DONE_PAGE) + DONE_PAGE }))}
        </div>
        {beside && <TodoComing rings={comingRings} later={comingLater} onOpen={openTodo} onLater={() => show("later")} />}
        </div>
      </div>
      {opened && (
        <TodoDetail key={opened.id} todo={lingering.get(opened.id) ? { ...opened, state: "done" } : opened} today={today} now={now} zone={zone} lists={lists} rule={ruleOf(opened)} next={comingOf(opened, seriesOf(opened), today)}
          steps={steps(opened.id)} focusTitle={detail?.rename} failed={detailFailure} disabled={offline}
          onOp={async (op) => saved(await act(opened, op))} onPick={(todo, pick) => void reschedule(todo, pick)} onToggle={(todo) => void toggle(todo)}
          onRemove={(todo, kind) => void remove(todo, kind)} onUnmark={stuck(opened) ? () => void unmark(opened) : undefined} onOpenChat={() => openChat(opened)} onClose={closeDetail} />
      )}
      </div>
      <UndoToast toast={offline ? null : toast} onDone={() => showToast(null)} />
    </ToolPage>
  );
}
