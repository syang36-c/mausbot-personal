import { useSyncExternalStore } from "react";
import type { CoordinatorOverview, OverviewRow } from "../../shared/coordinator-overview";

export interface CoordinatorAnswer {
  /** The question as it was asked when the person last touched its answer. */
  task: OverviewRow;
  draft: string;
  /** Sent a moment ago: the question is out of sight here until an overview read after the server took the answer tells what became of it. */
  sent?: string;
  /** The coordinator it was sent to. */
  to?: string;
  /** When the server had taken it. */
  arrived?: number;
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
/** One that was on its way when the app closed: the first overview read tells whether it arrived. */
const landed = (answers: Answers): Answers => Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, answer.sent === undefined ? answer : { ...answer, arrived: 0 }]));
const bySpace = new Map<string, Answers>(Object.entries(stored()).map(([space, answers]) => [space, landed(answers)]));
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

/** Says that the server has taken what was sent. */
export function coordinatorAnswerArrived(space: string, question: string): void {
  const answers = bySpace.get(space) ?? NONE, answer = answers[question];
  if (answer?.sent !== undefined) publish(space, { ...answers, [question]: { ...answer, arrived: Date.now() } });
}

/** Lets go of answers whose question is no longer asked, or is by an overview asked for at `readFrom`, after the server had the
 * answer; words still being written stay unless the question was answered elsewhere, and what an earlier coordinator was told and never took up is there to be sent again. */
export function settleCoordinatorAnswers(space: string, { rows, answered = [] }: Pick<CoordinatorOverview, "rows" | "answered">, lead: string, readFrom: number): void {
  const answers = bySpace.get(space) ?? NONE;
  const kept = Object.entries(answers).filter(([name, { draft, sent, to, arrived = Infinity }]) => {
    const asked = rows.some((row) => row.asks && row.name === name);
    return sent === undefined ? asked || (draft !== "" && !answered.some(({ question }) => question === name)) : asked && (to !== lead || arrived >= readFrom);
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
