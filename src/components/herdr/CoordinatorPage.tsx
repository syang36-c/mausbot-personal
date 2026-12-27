import { useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Circle } from "lucide-react";
import { AgentBrandIcon, agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { StatusMark } from "@/components/StatusMark";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { parseCoordinatorPlan, type CoordinatorPlan, type CoordinatorTask } from "@/lib/coordinator-plan";
import {
  agentMark, compactSidebarRowTitle, compareExternalAgents, resolveSpaceForAgent, revealWorkspaceAgent, statusLabelForAgent,
  useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { externalAgentMachineName, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrFileContentResponse, HerdrSpace } from "../../../shared/herdr-workspace-types";

const PLAN_POLL_MS = 15_000;
const EMPTY_PLAN: CoordinatorPlan = { goal: "", tasks: [], decisions: [] };

/** The list is written by the coordinator itself, so it is read again whenever that terminal reports, and on a timer while it works. */
function useCoordinatorPlan(agent: ExternalAgentRecord): CoordinatorPlan {
  const file = agent.space?.split("/").at(-1);
  const machine = externalAgentMachineName(agent);
  const [read, setRead] = useState<{ file: string; plan: CoordinatorPlan } | null>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    const load = () => void api<HerdrFileContentResponse>(
      `/api/external-agents/fs/file?${new URLSearchParams({ machine, path: `~/.local/share/herdr-coordinator/${file}.md` })}`,
      { background: true },
    ).then((res) => { if (alive) setRead({ file, plan: parseCoordinatorPlan(res.content) }); }, () => { /* not written yet */ });
    load();
    const timer = agent.attention === "working" ? setInterval(load, PLAN_POLL_MS) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [file, machine, agent.attention, agent.turn, agent.updatedAt]);
  return read && read.file === file ? read.plan : EMPTY_PLAN;
}

const ROW = "flex w-full min-w-0 items-start gap-2.5 rounded-lg px-2 py-1.5 text-start transition-colors duration-[120ms] motion-reduce:transition-none";
const ROW_BUTTON = "hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

function Row({ icon, title, detail, muted, end, onOpen }: {
  icon: ReactNode; title: string; detail?: string; muted?: boolean; end?: ReactNode; onOpen?: () => void;
}) {
  const content = (
    <>
      <span className="flex h-[18px] w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span dir="auto" title={title} className={cn("block truncate text-[13px] leading-[18px]", muted ? "text-ink-secondary" : "font-medium text-ink")}>{title}</span>
        {detail && <span dir="auto" title={detail} className="block truncate text-[12px] leading-4 text-ink-tertiary">{detail}</span>}
      </span>
      {end && <span className="flex h-[18px] shrink-0 items-center">{end}</span>}
    </>
  );
  return onOpen
    ? <button type="button" onClick={onOpen} className={cn(ROW, ROW_BUTTON)}>{content}</button>
    : <div className={ROW}>{content}</div>;
}

function Fold({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (count === 0) return null;
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
        className={cn(ROW, ROW_BUTTON, "items-center text-[12px] leading-4 text-ink-tertiary")}>
        <span className="flex w-4 shrink-0 justify-center">
          <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")} />
        </span>
        {label}<span className="tabular-nums">{count}</span>
      </button>
      <div id={id} hidden={!open}>{children}</div>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <h3 className="px-2 pb-1 text-[12px] font-medium leading-4 text-ink-tertiary">{children}</h3>;
}

const detailOf = (agent: ExternalAgentRecord) => [statusLabelForAgent(agent.attention), agent.statusMessage].filter(Boolean).join(" · ");

function Overview({ plan, peers, spaceName, onOpen }: {
  plan: CoordinatorPlan; peers: readonly ExternalAgentRecord[]; spaceName: string; onOpen: (agent: ExternalAgentRecord) => void;
}) {
  const workerOf = (task: CoordinatorTask) => {
    const address = task.terminal?.split("/").at(-1);
    return address ? peers.find((peer) => peer.terminalId?.split("/").at(-1) === address) : undefined;
  };
  const open = plan.tasks.filter((task) => !task.done).map((task) => ({ task, worker: workerOf(task) }))
    .sort((a, b) => Number(b.worker?.attention === "blocked") - Number(a.worker?.attention === "blocked"));
  const done = plan.tasks.filter((task) => task.done);
  const assigned = new Set(open.map(({ worker }) => worker?.id));
  const others = peers.filter((peer) => !assigned.has(peer.id));

  return (
    <div className="flex flex-col gap-5 px-3 py-4">
      <section>
        <h2 dir="auto" className={cn("line-clamp-3 px-2 text-[17px] leading-6 tracking-[-0.01em]", plan.goal ? "font-semibold text-ink" : "text-ink-tertiary")}>
          {plan.goal || t("externalAgents.coordinator.noTasks")}
        </h2>
        {plan.tasks.length > 0 && (
          <div className="mt-3 flex items-center gap-2.5 px-2">
            <span role="progressbar" aria-label={t("externalAgents.coordinator.progress")} aria-valuemin={0} aria-valuemax={plan.tasks.length} aria-valuenow={done.length}
              className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/10">
              <span className="block h-full rounded-full bg-success" style={{ width: `${(done.length / plan.tasks.length) * 100}%` }} />
            </span>
            <span className="text-[12px] font-medium leading-4 tabular-nums text-ink-tertiary">{done.length}/{plan.tasks.length}</span>
          </div>
        )}
        <div className="mt-2 flex flex-col">
          {open.map(({ task, worker }, index) => (
            <Row key={`${index}-${task.name}`} title={task.name}
              icon={worker ? <AgentBrandIcon program={worker.program} source={worker.source} size={14} /> : <Circle size={12} className="text-ink-tertiary" aria-hidden="true" />}
              detail={worker ? detailOf(worker) : task.note}
              end={worker && <StatusMark mark={agentMark(worker)} size={13} label="" />}
              onOpen={worker && (() => onOpen(worker))} />
          ))}
          <Fold label={t("externalAgents.coordinator.done")} count={done.length}>
            {done.map((task, index) => (
              <Row key={`${index}-${task.name}`} title={task.name} detail={task.note} muted
                icon={<Check size={14} className="text-success" aria-hidden="true" />} />
            ))}
          </Fold>
          <Fold label={t("externalAgents.coordinator.decisions")} count={plan.decisions.length}>
            <ul className="flex list-disc flex-col gap-1.5 py-1 pe-2 ps-12 marker:text-ink-tertiary">
              {plan.decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
            </ul>
          </Fold>
        </div>
      </section>

      {others.length > 0 && (
        <section>
          <SectionLabel>{t(assigned.size > 0 ? "externalAgents.coordinator.otherTerminals" : "externalAgents.coordinator.terminals")}</SectionLabel>
          {others.map((peer) => (
            <Row key={peer.id} title={compactSidebarRowTitle(peer, spaceName)} detail={detailOf(peer)}
              icon={<AgentBrandIcon program={peer.program} source={peer.source} size={14} />}
              end={<StatusMark mark={agentMark(peer)} size={13} label="" />} onOpen={() => onOpen(peer)} />
          ))}
        </section>
      )}
    </div>
  );
}

/** A space's coordinator: the conversation with it, beside its task list and every other terminal of the space. */
export function CoordinatorPage({ agent, space, drag, controls, children }: {
  agent: ExternalAgentRecord; space: HerdrSpace | null; drag: HTMLAttributes<HTMLElement>; controls: ReactNode; children: ReactNode;
}) {
  const { agents, spaces } = useExternalAgentsStore();
  const plan = useCoordinatorPlan(agent);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(open, stripRef, () => setOpen(false));
  const home = space ?? resolveSpaceForAgent(agent, spaces) ?? null;
  const peers = useMemo(() => agents
    .filter((peer) => peer.source === "herdr" && peer.id !== agent.id && peer.attention !== "finished"
      && Boolean(home) && resolveSpaceForAgent(peer, spaces)?.id === home!.id)
    .sort(compareExternalAgents), [agents, spaces, agent.id, home]);
  const spaceName = home?.name ?? "";
  const started = plan.goal !== "" || plan.tasks.length > 0 || peers.length > 0;
  const working = peers.filter((peer) => agentMark(peer) === "working").length;
  const waiting = peers.filter((peer) => agentMark(peer) === "needs").length;
  const overview = <Overview plan={plan} peers={peers} spaceName={spaceName} onOpen={(peer) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); }} />;

  return (
    <div data-coordinator-page="" className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header {...drag} className="flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b border-hairline px-4 @[860px]:h-14">
          <div className="flex min-w-0 items-center gap-3">
            {home && <SpaceBadge name={home.name} color={home.color} size="md" className="size-7 text-[14px]" />}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[15px] font-semibold leading-5 text-ink">{t("externalAgents.coordinator.name")}</h1>
                <StatusMark mark={agentMark(agent)} size={13} />
              </div>
              <p dir="auto" className="truncate text-[12px] leading-4 text-ink-tertiary">{[spaceName, agentBrandLabel(agent.program, agent.source)].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          {controls}
        </header>

        {started && <div ref={stripRef} className="relative shrink-0 border-b border-hairline @[860px]:hidden">
          <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-full items-center gap-2 px-4 text-start text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.06] motion-reduce:transition-none touch:h-11">
            <span dir="auto" className="min-w-0 flex-1 truncate">{(!open && plan.goal) || t("externalAgents.coordinator.overview")}</span>
            {plan.tasks.length > 0 && <span className="shrink-0 tabular-nums text-ink-tertiary">{plan.tasks.filter((task) => task.done).length}/{plan.tasks.length}</span>}
            {waiting > 0 && <span title={statusLabelForAgent("blocked")} className="flex shrink-0 items-center gap-1 tabular-nums"><StatusMark mark="needs" size={12} />{waiting}</span>}
            {working > 0 && <span title={statusLabelForAgent("working")} className="flex shrink-0 items-center gap-1 tabular-nums"><StatusMark mark="working" size={12} />{working}</span>}
            <ChevronDown size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          <div id={panelId} hidden={!open} className="popover-surface absolute inset-x-2 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-hairline/50 bg-menu">{overview}</div>
        </div>}

        {children}
      </div>
      {started && <aside aria-label={t("externalAgents.coordinator.overview")} className="hidden w-[312px] shrink-0 overflow-y-auto border-s border-hairline bg-panel @[860px]:block">
        {overview}
      </aside>}
    </div>
  );
}
