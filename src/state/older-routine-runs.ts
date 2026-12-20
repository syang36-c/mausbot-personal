import { useEffect, useState } from "react";

import type { RoutineRun } from "@/lib/routines";
import { api } from "./store";
import { useStoreDispatch, useStoreSelector } from "./store-select";

/** The runs scheduled in a view's range `start` to `end` that fall before the app's window. They are the view's own,
 * not merged into the app's capped run list, which would evict them as the oldest. */
export function useRoutineRunsFrom(start: number, end: number): RoutineRun[] {
  const since = useStoreSelector((state) => state.routineRunsSince);
  const [viewed, setViewed] = useState<RoutineRun[]>([]);
  useEffect(() => {
    if (since === null || start >= since) { setViewed((current) => current.length ? [] : current); return; }
    let live = true;
    api(`/api/routines?from=${start}&to=${Math.min(end, since)}`)
      .then(({ runs }) => { if (live && Array.isArray(runs)) setViewed(runs); })
      .catch(() => {});
    return () => { live = false; };
  }, [start, end, since]);
  return viewed;
}

/** The run that worked in this conversation; one older than the app's window is loaded when the thread is a run's. */
export function useThreadRoutineRun(botId: string, threadId: string): RoutineRun | undefined {
  const dispatch = useStoreDispatch();
  const run = useStoreSelector((state) => state.routineRuns.find((candidate) => candidate.target === "bot" && candidate.botId === botId && candidate.threadId === threadId));
  const missing = useStoreSelector((state) => !run && state.routineRunsSince !== null &&
    Boolean(state.bots.find((bot) => bot.id === botId)?.tasks?.some((task) => task.threadId === threadId && task.routineRunId)));
  useEffect(() => {
    if (!missing) return;
    let live = true;
    api(`/api/routines?thread=${encodeURIComponent(threadId)}`)
      .then(({ runs }) => { if (live && Array.isArray(runs) && runs.length) dispatch({ type: "routineRunsLoaded", runs }); })
      .catch(() => {});
    return () => { live = false; };
  }, [missing, threadId, dispatch]);
  return run;
}
