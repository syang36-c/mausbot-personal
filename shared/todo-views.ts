// Which column each todo is in and in what order (todo-system-design/1-model.md §4.2), the same for every surface.
export interface TodoItem {
  id: string; title: string; state: string; sort: number;
  planDate: string | null; planTime: string | null; dueDate: string | null; dueTime: string | null;
  updatedAt: number; closedAt: number | null; deletedAt: number | null;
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

export function groupTodos<T extends TodoItem>(rows: readonly T[], day: string): { today: T[]; later: T[]; done: T[] } {
  const kept = rows.filter((todo) => todo.deletedAt === null);
  const open = kept.filter((todo) => todo.state === "open").map((todo) => ({ todo, ...place(todo, day) }))
    .sort(({ key: a }, { key: b }) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || a[2] - b[2]);
  return {
    today: open.filter((each) => each.today).map((each) => each.todo),
    later: open.filter((each) => !each.today).map((each) => each.todo),
    done: kept.filter((todo) => todo.state === "done" || todo.state === "cancelled").sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)),
  };
}
