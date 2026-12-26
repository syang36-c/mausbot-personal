export interface CoordinatorTask { name: string; done: boolean; terminal?: string; note?: string }
export interface CoordinatorPlan { goal: string; tasks: CoordinatorTask[]; decisions: string[] }

/** Reads the task list a space's coordinator keeps (its format is set in ~/.config/herdr-core/coordinator.md). */
export function parseCoordinatorPlan(markdown: string): CoordinatorPlan {
  const plan: CoordinatorPlan = { goal: "", tasks: [], decisions: [] };
  let deciding = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const task = /^[-*] \[([ xX])\]\s+(.+)$/.exec(line);
    if (task) {
      const [name = "", ...rest] = task[2]!.split(" · ").map((part) => part.trim()).filter(Boolean);
      const terminal = rest.find((part) => /^(?:[\w.-]+\/)?t[0-9][0-9a-z]*$/.test(part));
      const note = rest.filter((part) => part !== terminal).join(" · ");
      plan.tasks.push({ name, done: task[1] !== " ", ...(terminal ? { terminal } : {}), ...(note ? { note } : {}) });
    } else if (/^# /.test(line)) {
      plan.goal ||= line.slice(2).trim();
    } else if (/^## /.test(line)) {
      deciding = line.slice(3).trim() === "决定";
    } else if (deciding && /^[-*] /.test(line)) {
      plan.decisions.push(line.slice(2).trim());
    }
  }
  return plan;
}
