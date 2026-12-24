// Which column each todo is in and in what order (todo-system-design/1-model.md §4.2), the same for every surface.
export interface TodoItem {
  id: string; no?: number; title: string; state: string; sort: number; parentId?: string | null;
  planDate: string | null; planTime: string | null; dueDate: string | null; dueTime: string | null;
  updatedAt: number; closedAt: number | null; deletedAt: number | null;
  /** `report:…` on what an automation left for the person. */
  sourceKey?: string | null;
}

/** An open todo's column and place in it, as a key to sort by. A plan after today holds it in "later" whatever its due date. */
function place(todo: TodoItem, day: string): { today: boolean; key: [number, string, number] } {
  const { planDate, planTime, dueDate, dueTime, sort, updatedAt } = todo;
  if (!planDate || planDate <= day) {
    if (dueDate && dueDate < day) return { today: true, key: [1, dueDate, sort] };
    if (dueDate === day) return { today: true, key: [2, dueTime ?? "~", sort] };
    if (planDate === day) return { today: true, key: planTime ? [3, planTime, sort] : [4, "", sort] };
    // Earlier plans: the latest first.
    if (planDate) return { today: true, key: [5, "", -Date.parse(planDate)] };
  }
  const date = planDate ?? dueDate;
  const time = planDate ? planTime : dueTime;
  return { today: false, key: date ? [0, `${date} ${time ?? "~"}`, sort] : [1, "", -updatedAt] };
}

export type TodoLine<T> = T & { /** The next step to take: the first one not done. */ step?: string; parentTitle?: string; /** Drawn under its todo, the row above. */ indented?: boolean };

/** A step has a row of its own only with a date, under its todo when both fall in the same column. */
export function groupTodos<T extends TodoItem>(rows: readonly T[], day: string): { today: TodoLine<T>[]; later: TodoLine<T>[]; done: T[] } {
  const kept = rows.filter((todo) => todo.deletedAt === null);
  const open = kept.filter((todo) => todo.state === "open").map((todo) => ({ todo, ...place(todo, day) }))
    .sort(({ key: a }, { key: b }) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || a[2] - b[2]);
  const byId = new Map(open.map(({ todo }) => [todo.id, todo]));
  const steps = new Map<string, T[]>();
  for (const { todo } of open) {
    if (todo.parentId && byId.has(todo.parentId)) steps.set(todo.parentId, [...(steps.get(todo.parentId) ?? []), todo]);
  }
  for (const list of steps.values()) list.sort((a, b) => a.sort - b.sort || (a.no ?? 0) - (b.no ?? 0));
  const column = (today: boolean): TodoLine<T>[] => {
    const here = open.filter((each) => each.today === today).map((each) => each.todo);
    const inColumn = new Set(here.map((todo) => todo.id));
    const dated = (todo: T) => !!(todo.planDate || todo.dueDate);
    return here.flatMap((todo): TodoLine<T>[] => {
      const parent = todo.parentId ? byId.get(todo.parentId) : undefined;
      if (parent) return !dated(todo) || inColumn.has(parent.id) ? [] : [{ ...todo, parentTitle: parent.title }];
      const own = steps.get(todo.id);
      if (!own) return [todo];
      return [{ ...todo, step: own[0]!.title }, ...own.filter((each) => dated(each) && inColumn.has(each.id)).map((each) => ({ ...each, parentTitle: todo.title, indented: true }))];
    });
  };
  return {
    today: column(true),
    later: column(false),
    done: kept.filter((todo) => todo.state === "done" || todo.state === "cancelled").sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)),
  };
}

/** The open todos each range word means, as the page draws them; a step with a date of its own is among them. */
export function todoRanges<T extends TodoItem>(rows: readonly T[], day: string) {
  const { today, later } = groupTodos(rows, day);
  const earlier = (todo: T) => Boolean(todo.planDate && todo.planDate < day && !(todo.dueDate && todo.dueDate <= day));
  const all = [...today, ...later];
  return { today: today.filter((todo) => !earlier(todo)), earlier: today.filter(earlier), later, late: all.filter((todo) => todo.dueDate && todo.dueDate < day), all };
}

/** A step is part of its todo: where the todo is there too, a count or a change leaves the step to it. */
export const countedTodos = <T extends TodoItem>(found: readonly T[]): T[] => found.filter((todo) => !found.some((other) => other.id === todo.parentId));
