import { useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Circle, CircleDashed, CircleDot, CircleHelp, Terminal } from "lucide-react";
import { agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { StatusMark } from "@/components/StatusMark";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { parseCoordinatorPlan, type CoordinatorPlan, type CoordinatorTask, type CoordinatorTaskState } from "@/lib/coordinator-plan";
import {
  agentMark, compactSidebarRowTitle, compareExternalAgents, coordinatorOf, resolveSpaceForAgent, revealWorkspaceAgent,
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

interface OverviewRow {
  key: string;
  name: string;
  note?: string;
  /** Absent on a terminal no task names, once it is neither working nor waiting. */
  state?: CoordinatorTaskState;
  worker?: ExternalAgentRecord;
  /** What the worker is up to belongs to this row, not to another task it was given. */
  live?: boolean;
}

const OPEN_STATES: CoordinatorTaskState[] = ["decide", "install", "doing", "unclear", "queued"];

/** The open tasks, first what needs the person; the installed ones; and the quiet terminals no task speaks for. */
function overviewRows(plan: CoordinatorPlan, peers: readonly ExternalAgentRecord[], started: readonly ExternalAgentRecord[], spaceName: string) {
  const address = (terminal?: string) => terminal?.split("/").at(-1);
  const workerOf = (task: CoordinatorTask) => task.terminal ? peers.find((peer) => address(peer.terminalId) === address(task.terminal)) : undefined;
  const open: OverviewRow[] = [], installed: OverviewRow[] = [], others: OverviewRow[] = [];
  const pending = plan.tasks.filter((task) => task.state !== "installed");
  const speaker = (worker: ExternalAgentRecord) => {
    const given = pending.filter((task) => workerOf(task) === worker);
    return given.find((task) => task.state === "doing") ?? given[0];
  };
  plan.tasks.forEach((task, index) => {
    const { name, note, state } = task, worker = workerOf(task);
    const live = Boolean(worker) && speaker(worker!) === task;
    (state === "installed" ? installed : open).push({ key: `${index}-${name}`, name, note, worker, live, state: live && worker!.attention === "blocked" ? "decide" : state });
  });
  for (const worker of started) {
    if (speaker(worker)) continue;
    const state = worker.attention === "blocked" ? "decide" : worker.attention === "working" ? "doing" : undefined;
    if (!state && installed.some((row) => row.worker === worker)) continue;
    (state ? open : others).push({ key: worker.id, name: compactSidebarRowTitle(worker, spaceName), worker, live: true, state, note: state && t("externalAgents.coordinator.unlisted") });
  }
  return { open: open.sort((a, b) => OPEN_STATES.indexOf(a.state!) - OPEN_STATES.indexOf(b.state!)), installed, others };
}

/** Its turn is over. A plain command never takes one. */
const hasStopped = ({ attention, turn = 0 }: ExternalAgentRecord) => attention === "done" || attention === "error" || (attention === "idle" && turn > 0);

function workerWords(worker: ExternalAgentRecord): string | undefined {
  if (worker.attention === "blocked") return t("externalAgents.coordinator.worker.waiting");
  if (worker.attention === "working") return t("externalAgents.coordinator.worker.working");
  return hasStopped(worker) ? t("externalAgents.coordinator.worker.stopped") : undefined;
}

function stateWord({ state, worker, live }: OverviewRow): string | undefined {
  if (state === "decide") return t("externalAgents.coordinator.state.decide");
  if (state === "install") return t("externalAgents.coordinator.state.install");
  if (state === "doing") return live && hasStopped(worker!) ? t("externalAgents.coordinator.state.stopped") : t("externalAgents.coordinator.state.doing");
  if (state === "queued") return t("externalAgents.coordinator.state.queued");
  if (state === "unclear") return t("externalAgents.coordinator.state.unclear");
  return undefined;
}

function StateIcon({ row }: { row: OverviewRow }) {
  const quiet = { size: 14, className: "text-ink-tertiary", "aria-hidden": true } as const;
  if (row.state === "decide") return <StatusMark mark="needs" size={14} label="" />;
  if (row.state === "install") return <CircleDot size={14} className="text-ink-secondary" aria-hidden="true" />;
  if (row.state === "doing") return row.live && row.worker!.attention === "working" ? <StatusMark mark="working" size={14} label="" /> : <CircleDashed {...quiet} />;
  if (row.state === "queued") return <Circle {...quiet} />;
  if (row.state === "unclear") return <CircleHelp {...quiet} />;
  return row.state === "installed" ? <Check size={14} className="text-success" aria-hidden="true" /> : <Terminal {...quiet} />;
}

const PRESSABLE = "transition-colors duration-[120ms] motion-reduce:transition-none hover:bg-ink/[0.06] active:bg-ink/[0.08]";

function Row({ row, onOpen }: { row: OverviewRow; onOpen: (agent: ExternalAgentRecord) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { name, state, worker, live } = row;
  const word = state === "installed" ? undefined : stateWord(row);
  const about = live && !(state && hasStopped(worker!)) ? workerWords(worker!) : undefined;
  const waiting = live && worker!.attention === "blocked";
  const note = [waiting && about, row.note].filter(Boolean).join(" · ");
  const quiet = !word || state === "queued";
  return (
    <li className="col-span-full grid grid-cols-subgrid items-start">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
        className={cn(worker ? "col-span-3" : "col-span-full", "grid grid-cols-subgrid items-start rounded-lg py-1.5 pe-1 ps-2 text-start text-[13px] leading-[18px] touch:py-[13px]", PRESSABLE)}>
        <span className="flex h-[18px] w-4 items-center justify-center"><StateIcon row={row} /></span>
        {word && <span className={cn("whitespace-nowrap text-[12px]", state === "decide" ? "font-medium text-ink" : "text-ink-tertiary")}>{word}</span>}
        <span className={cn("-col-end-1 flex min-w-0 items-start gap-2", word ? "col-start-3" : "col-start-2", quiet ? "text-ink-secondary" : "font-medium text-ink")}>
          <span dir="auto" title={open ? undefined : [name, note].filter(Boolean).join(" · ")} className={cn("min-w-0 flex-1", open ? "break-words" : "truncate")}>
            {name}{!open && note && <span className="text-[12px] font-normal text-ink-tertiary"> · {note}</span>}
          </span>
          {live && state !== "doing" && worker!.attention === "working" && <StatusMark mark="working" size={14} label={about} className="mt-0.5" />}
        </span>
      </button>
      {worker && (
        <button type="button" aria-label={t("externalAgents.coordinator.openTerminal", { name })} title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => onOpen(worker)}
          className={cn("mt-px flex size-7 items-center justify-center rounded-lg text-ink-tertiary hover:text-ink touch:mt-0 touch:size-11", PRESSABLE)}>
          <ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden="true" />
        </button>
      )}
      <div id={id} hidden={!open} className={cn("-mt-1 min-w-0 space-y-0.5 pb-2 text-[12px] leading-4 touch:-mt-2.5", "-col-end-1", word ? "col-start-3" : "col-start-2")}>
        {note && <p dir="auto" className="break-words text-ink-secondary">{note}</p>}
        {about && !waiting && <p className="text-ink-tertiary">{about}</p>}
      </div>
    </li>
  );
}

function Rows({ rows, onOpen }: { rows: OverviewRow[]; onOpen: (agent: ExternalAgentRecord) => void }) {
  return (
    <ul className="grid grid-cols-[auto_auto_minmax(0,1fr)_auto] gap-x-2">
      {rows.map((row) => <Row key={row.key} row={row} onOpen={onOpen} />)}
    </ul>
  );
}

type FoldName = "installed" | "others" | "decisions";

function Folds({ rows, decisions, onOpen }: { rows: ReturnType<typeof overviewRows>; decisions: string[]; onOpen: (agent: ExternalAgentRecord) => void }) {
  const [open, setOpen] = useState<FoldName | null>(null);
  const id = useId();
  const folds: { name: FoldName; label: string; count: number; content: ReactNode }[] = [
    { name: "installed", label: t("externalAgents.coordinator.installed"), count: rows.installed.length, content: <Rows rows={rows.installed} onOpen={onOpen} /> },
    { name: "others", label: t("externalAgents.coordinator.others"), count: rows.others.length, content: <Rows rows={rows.others} onOpen={onOpen} /> },
    { name: "decisions", label: t("externalAgents.coordinator.decisions"), count: decisions.length, content: (
      <ul className="flex list-disc flex-col gap-1.5 py-1.5 pe-2 ps-6 marker:text-ink-tertiary">
        {decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="break-words text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
      </ul>
    ) },
  ];
  const shown = folds.filter((fold) => fold.count > 0);
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-x-1">
        {shown.map(({ name, label, count }) => (
          <button key={name} type="button" aria-expanded={open === name} aria-controls={`${id}-${name}`} onClick={() => setOpen(open === name ? null : name)}
            className={cn("flex items-center gap-1 rounded-lg px-2 py-1.5 text-[12px] leading-4 text-ink-tertiary touch:h-11", PRESSABLE)}>
            {label}<span className="tabular-nums">{count}</span>
            <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", open === name && "rotate-90 rtl:-rotate-90")} />
          </button>
        ))}
      </div>
      {shown.map(({ name, content }) => <div key={name} id={`${id}-${name}`} hidden={open !== name}>{content}</div>)}
    </>
  );
}

function countsOf(rows: readonly OverviewRow[]): string {
  const count = (state: CoordinatorTaskState) => rows.filter((row) => row.state === state).length;
  const decide = count("decide"), install = count("install"), doing = count("doing"), unclear = count("unclear");
  return [
    decide > 0 && t("externalAgents.coordinator.count.decide", { count: decide }),
    install > 0 && t("externalAgents.coordinator.count.install", { count: install }),
    doing > 0 && t("externalAgents.coordinator.count.doing", { count: doing }),
    unclear > 0 && t("externalAgents.coordinator.count.unclear", { count: unclear }),
  ].filter(Boolean).join(" · ");
}

function Overview({ plan, rows, onOpen }: {
  plan: CoordinatorPlan; rows: ReturnType<typeof overviewRows>; onOpen: (agent: ExternalAgentRecord) => void;
}) {
  const [whole, setWhole] = useState(false);
  const counts = countsOf(rows.open);
  return (
    <div className="px-3 py-4">
      {plan.goal && (
        <h2 className="text-[17px] font-semibold leading-6 tracking-[-0.01em] text-ink">
          <button type="button" dir="auto" aria-expanded={whole} title={whole ? undefined : plan.goal} onClick={() => setWhole((v) => !v)}
            className={cn("block w-full rounded-lg px-2 text-start touch:py-2.5", whole ? "break-words" : "truncate", PRESSABLE)}>{plan.goal}</button>
        </h2>
      )}
      {counts && <p className="px-2 pt-0.5 text-[12px] leading-4 tabular-nums text-ink-secondary">{counts}</p>}
      {plan.tasks.length + rows.open.length === 0 && <p className="px-2 pt-0.5 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.noTasks")}</p>}
      {rows.open.length > 0 && <div className="mt-2"><Rows rows={rows.open} onOpen={onOpen} /></div>}
      <Folds rows={rows} decisions={plan.decisions} onOpen={onOpen} />
    </div>
  );
}

/** A space's coordinator: the conversation with it, beside its task list and the terminals it started. */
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
  const rows = overviewRows(plan, peers, peers.filter((peer) => coordinatorOf(peer, agents)?.id === agent.id), spaceName);
  const started = plan.goal !== "" || rows.open.length + rows.installed.length + rows.others.length > 0;
  const overview = <Overview plan={plan} rows={rows} onOpen={(peer) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); }} />;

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
            <span dir="auto" className="min-w-0 flex-1 truncate tabular-nums">{(!open && (countsOf(rows.open) || plan.goal)) || t("externalAgents.coordinator.overview")}</span>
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
