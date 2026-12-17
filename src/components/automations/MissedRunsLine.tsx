import { useMemo, useState } from "react";
import { t } from "@/lib/i18n";
import { MISSED_RUNS_NOTICE, missedRunsCount } from "@/lib/missed-runs";
import { dismissNotice, noticeSeen } from "@/lib/notices";
import type { Routine, RoutineRun } from "@/lib/routines";
import { api } from "@/state/store";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { localDesktopPage } from "../onboarding/WelcomeGate";

type RunsFacts = { runs: readonly RoutineRun[]; routines: readonly Routine[]; bots: readonly { id: string; computer?: string }[] };
export function MissedRunsLine({ runs, routines, bots }: RunsFacts) {
  const { config } = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const dispatch = useStoreDispatch();
  const [closed, setClosed] = useState(false);
  const record = config?.onboarding;
  const open = localDesktopPage() && !config?.cloudHome && !config?.team && !closed && !noticeSeen(record, MISSED_RUNS_NOTICE);
  const missed = useMemo(() => open ? missedRunsCount({ runs, routines, bots, now: Date.now() }) : 0, [open, runs, routines, bots]);
  const notNow = () => {
    setClosed(true);
    const patch = dismissNotice(record, MISSED_RUNS_NOTICE);
    if (patch) void api("/api/config", { method: "PUT", body: JSON.stringify(patch) }).then((next) => dispatch({ type: "configStatus", config: next })).catch(() => {});
  };
  if (!missed) return null;
  return <p data-missed-runs-line="" className="mt-3 px-1 text-[11px] leading-relaxed text-ink-secondary">
    {missed === 1 ? t("automations.missedRuns.one") : t("automations.missedRuns.many", { count: missed })}{" "}
    <button type="button" data-missed-runs-not-now="" className="text-left underline underline-offset-2 hover:text-ink" onClick={notNow}>{t("automations.missedRuns.notNow")}</button>
  </p>;
}
