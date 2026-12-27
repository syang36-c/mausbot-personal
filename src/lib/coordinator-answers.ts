import { useSyncExternalStore } from "react";
import type { CoordinatorOverview, OverviewRow } from "../../shared/coordinator-overview";

export interface CoordinatorAnswer {
  /** The question as it was asked when the person last touched its answer. */
  task: OverviewRow;
  draft: string;
  /** Sent a moment ago: the question is out of sight here until the coordinator's conversation shows the answer, or its list is written again. */
  sent?: string;
  /** The coordinator it was sent to. */
  to?: string;
  /** `writtenAt` of the overview the answer was sent on. */
  listAt?: string;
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

const publish = (space: string, answers: Answers) => {
  if (Object.keys(answers).length) bySpace.set(space, answers);
  else bySpace.delete(space);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(bySpace))); } catch { /* kept until the app closes */ }
  for (const listener of listeners) listener();
};

export function updateCoordinatorAnswer(space: string, task: OverviewRow, change: Partial<CoordinatorAnswer>): void {
  const answers = bySpace.get(space) ?? NONE;
  publish(space, { ...answers, [task.name]: { ...(answers[task.name] ?? { draft: "" }), task, ...change } });
}

/** Lets go of answers whose question is no longer asked, or was asked again by a list written since; words still being written
 * stay, and what an earlier coordinator was told and never took up is there to be sent again. */
export function settleCoordinatorAnswers(space: string, { rows, writtenAt }: Pick<CoordinatorOverview, "rows" | "writtenAt">, lead: string): void {
  const answers = bySpace.get(space) ?? NONE;
  const kept = Object.entries(answers).filter(([name, { draft, sent, listAt }]) => {
    const asked = rows.some((row) => row.asks && row.name === name);
    return sent === undefined ? asked || draft !== "" : asked && listAt === writtenAt;
  });
  const unheard = ({ sent, to }: CoordinatorAnswer) => sent !== undefined && to !== lead;
  if (kept.length < Object.keys(answers).length || kept.some(([, answer]) => unheard(answer))) {
    publish(space, Object.fromEntries(kept.map(([name, answer]) => [name, unheard(answer) ? { ...answer, sent: undefined, to: undefined, draft: answer.draft || answer.sent! } : answer])));
  }
}

/** What the person answered, or is writing, to the questions on a space's task list, by question; kept through a restart. */
export function useCoordinatorAnswers(space: string): Answers {
  const read = () => bySpace.get(space) ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
