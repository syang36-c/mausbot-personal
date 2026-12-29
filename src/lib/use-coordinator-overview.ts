import { useEffect, useRef, useState } from "react";
import { settleCoordinatorAnswers } from "@/lib/coordinator-answers";
import { useExternalAgentsStore } from "@/lib/external-agents-store";
import { api } from "@/state/api";
import type { CoordinatorOverview, OverviewAction, OverviewActionResult } from "../../shared/coordinator-overview";
import type { ExternalAgentRecord } from "../../shared/external-agents";

const POLL_MS = 15_000;
const NOTHING: CoordinatorOverview = { goal: "", rows: [], decisions: [] };

/** What a coordinator has in hand, as the server works it out: read again whenever a terminal changes, and on a timer while
 * the coordinator works or has an answer to read, since it writes its list and reads without telling. */
export function useCoordinatorOverview(agent: ExternalAgentRecord): { overview: CoordinatorOverview; act: (request: OverviewAction) => Promise<OverviewActionResult>; reread: () => void; readFailed: boolean } {
  const { agents, loadFailed } = useExternalAgentsStore();
  const [read, setRead] = useState<{ of: string; overview: CoordinatorOverview } | null>(null);
  const [failedOf, setFailedOf] = useState<string | null>(null);
  const terminals = agents.filter(({ source }) => source === "herdr")
    .map(({ id, attention, turn, title, said, parent, space, program, updatedAt }) => [id, attention, turn, title, said, parent, space, program, id === agent.id ? updatedAt : ""].join("\u0001")).join("\u0002");
  const reload = useRef(() => {});
  // A coordinator and its workers change every second while they work: a read that each change started over would never be shown.
  useEffect(() => {
    let alive = true, reading = false, again = false;
    setFailedOf((prev) => (prev === agent.id ? prev : null));
    const load = (): void => {
      if (reading) { again = true; return; }
      reading = true;
      const readFrom = Date.now();
      void api<CoordinatorOverview>(`/api/external-agents/${encodeURIComponent(agent.id)}/overview`, { background: true }).then((overview) => {
        if (!alive || !Array.isArray(overview?.rows)) return;
        setRead({ of: agent.id, overview });
        setFailedOf(null);
        // An overview without the list says nothing of which questions are still asked.
        if (agent.space && !overview.unread) settleCoordinatorAnswers(agent.space, overview, agent.id, readFrom);
      }, () => {
        if (alive) setFailedOf(agent.id);
      }).finally(() => {
        reading = false;
        if (alive && again) { again = false; load(); }
      });
    };
    reload.current = load;
    return () => { alive = false; };
  }, [agent.id, agent.space]);
  const waits = read?.of === agent.id && Boolean(read.overview.answered?.some((answer) => !answer.read));
  useEffect(() => { reload.current(); }, [agent.id, agent.space, agent.attention, terminals, loadFailed]);
  useEffect(() => {
    const timer = agent.attention === "working" || waits ? setInterval(() => reload.current(), POLL_MS) : null;
    return () => { if (timer) clearInterval(timer); };
  }, [agent.attention, waits]);
  const act = async (request: OverviewAction) => {
    const result = await api<OverviewActionResult>(`/api/external-agents/${encodeURIComponent(agent.id)}/overview`, { method: "POST", body: JSON.stringify(request) });
    setRead({ of: agent.id, overview: result.overview });
    setFailedOf(null);
    return result;
  };
  return { overview: read?.of === agent.id ? read.overview : NOTHING, act, reread: () => reload.current(), readFailed: failedOf === agent.id };
}
