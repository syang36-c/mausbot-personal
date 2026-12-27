import { useEffect, useState } from "react";
import { settleCoordinatorAnswers } from "@/lib/coordinator-answers";
import { parseCoordinatorPlan, type CoordinatorPlan } from "@/lib/coordinator-plan";
import { api } from "@/state/api";
import { externalAgentMachineName, type ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrFileContentResponse } from "../../shared/herdr-workspace-types";

const PLAN_POLL_MS = 15_000;
const EMPTY_PLAN: CoordinatorPlan = { goal: "", tasks: [], decisions: [] };

/** The list is written by the coordinator itself, so it is read again whenever that terminal reports, and on a timer while it works. */
export function useCoordinatorPlan(agent: ExternalAgentRecord): CoordinatorPlan {
  const file = agent.space?.split("/").at(-1);
  const machine = externalAgentMachineName(agent);
  const [read, setRead] = useState<{ file: string; plan: CoordinatorPlan } | null>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    const load = () => void api<HerdrFileContentResponse>(
      `/api/external-agents/fs/file?${new URLSearchParams({ machine, path: `~/.local/share/herdr-coordinator/${file}.md` })}`,
      { background: true },
    ).then((res) => {
      if (!alive) return;
      const plan = parseCoordinatorPlan(res.content);
      setRead({ file, plan });
      if (plan.tasks.length > 0) settleCoordinatorAnswers(agent.space!, plan.tasks);
    }, () => { /* not written yet */ });
    load();
    const timer = agent.attention === "working" ? setInterval(load, PLAN_POLL_MS) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [file, machine, agent.space, agent.attention, agent.turn, agent.updatedAt]);
  return read && read.file === file ? read.plan : EMPTY_PLAN;
}
