/** `unclear` is a line without a state known here, which is not to be taken for any of them. */
export type CoordinatorTaskState = "decide" | "install" | "doing" | "unclear" | "queued" | "done";
export interface CoordinatorTask {
  name: string;
  state: CoordinatorTaskState;
  terminal?: string;
  note?: string;
  /** The indented lines under the task. */
  details?: string;
  /** The indented bullets under a question: its choices. */
  options?: string[];
}
export interface CoordinatorPlan { goal: string; tasks: CoordinatorTask[]; decisions: string[] }

const STATES = new Map<string, CoordinatorTaskState>([
  ["等你定", "decide"], ["待安装", "install"], ["正在做", "doing"], ["排队", "queued"], ["已完成", "done"],
  // Ways a coordinator writes them that its rules do not name.
  ["需要你定", "decide"], ["待定", "decide"], ["进行中", "doing"], ["在做", "doing"], ["待办", "queued"], ["", "queued"],
  ["完成", "done"], ["已安装", "done"], ["已装好", "done"], ["x", "done"], ["X", "done"], ["✓", "done"], ["√", "done"], ["✅", "done"],
]);
const ITEM = /^(?:[-*+]\s+|\d+[.)]\s+|\d+、\s*)(.+)$/;
const TERMINAL = /^(?:[\w.-]+\/)?t[0-9][0-9a-z]*$/;

/** Reads the task list a space's coordinator keeps (its format is set in ~/.config/herdr-core/coordinator.md). */
export function parseCoordinatorPlan(markdown: string): CoordinatorPlan {
  const plan: CoordinatorPlan = { goal: "", tasks: [], decisions: [] };
  let deciding = false;
  let above: CoordinatorTask | undefined;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const item = ITEM.exec(line)?.[1];
    if (item) {
      const tagged = /^\[([^\]]+)\]\s*(.+)$/.exec(item);
      const state = tagged ? STATES.get(tagged[1]!.trim()) : undefined;
      if (above && !state && /^\s/.test(raw)) {
        if (above.state !== "decide") above.details = [above.details, item].filter(Boolean).join("\n");
        else if (!above.options?.includes(item)) above.options = [...above.options ?? [], item];
        continue;
      }
      if (deciding && !state) {
        plan.decisions.push(item);
        continue;
      }
      const [name = "", ...rest] = (state ? tagged![2]! : item).split(" · ").map((part) => part.trim()).filter(Boolean);
      const terminal = rest.find((part) => TERMINAL.test(part));
      const note = rest.filter((part) => !TERMINAL.test(part)).join(" · ");
      above = { name, state: state ?? "unclear", ...(terminal ? { terminal } : {}), ...(note ? { note } : {}) };
      plan.tasks.push(above);
    } else if (line.startsWith("# ")) {
      plan.goal ||= line.slice(2).trim();
    } else if (line.startsWith("## ")) {
      deciding = line.slice(3).trim() === "决定";
      above = undefined;
    } else if (above && line && /^\s/.test(raw)) {
      above.details = [above.details, line].filter(Boolean).join("\n");
    }
  }
  return plan;
}
