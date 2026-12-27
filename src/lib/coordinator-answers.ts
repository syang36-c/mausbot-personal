import { useSyncExternalStore } from "react";
import type { CoordinatorTask } from "@/lib/coordinator-plan";

export interface CoordinatorAnswer {
  /** The question as the list asked it when the person last touched its answer. */
  task: CoordinatorTask;
  draft: string;
  sent?: string;
  failed?: "send" | "blocked";
  /** Why it did not go, in the words of what refused it. */
  reason?: string;
}
type Answers = Readonly<Record<string, CoordinatorAnswer>>;

const NONE: Answers = {};
const STORAGE_KEY = "omb-coordinator-answers";
const stored = (): Record<string, Answers> => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, Answers>; } catch { return {}; }
};
const bySpace = new Map<string, Answers>(Object.entries(stored()));
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const asked = ({ note, details, options }: CoordinatorTask) => JSON.stringify([note, details, options]);
const publish = (space: string, answers: Answers) => {
  if (Object.keys(answers).length) bySpace.set(space, answers);
  else bySpace.delete(space);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(bySpace))); } catch { /* kept until the app closes */ }
  for (const listener of listeners) listener();
};

export function updateCoordinatorAnswer(space: string, task: CoordinatorTask, change: Partial<CoordinatorAnswer>): void {
  const answers = bySpace.get(space) ?? NONE;
  publish(space, { ...answers, [task.name]: { ...(answers[task.name] ?? { draft: "" }), task, ...change } });
}

/** Lets go of answers whose question left the list or was asked anew; words still being written stay. */
export function settleCoordinatorAnswers(space: string, tasks: readonly CoordinatorTask[]): void {
  const answers = bySpace.get(space) ?? NONE;
  const kept = Object.entries(answers).filter(([name, { task, draft, sent }]) => {
    const now = tasks.find((each) => each.state === "decide" && each.name === name);
    return sent === undefined ? Boolean(now) || draft !== "" : now !== undefined && asked(now) === asked(task);
  });
  if (kept.length < Object.keys(answers).length) publish(space, Object.fromEntries(kept));
}

/** What the person answered, or is writing, to the questions on a space's task list, by question; kept through a restart. */
export function useCoordinatorAnswers(space: string): Answers {
  const read = () => bySpace.get(space) ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
