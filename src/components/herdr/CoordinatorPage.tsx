import { useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Circle, CircleAlert, CircleDashed, CircleDot, CircleHelp, Cpu, ScrollText, Terminal } from "lucide-react";
import { AskChoices, AskError, AskReply } from "@/components/AskCard";
import { AgentBrandIcon, agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { CoordinatorRules } from "@/components/herdr/CoordinatorRules";
import { ModelDialog } from "@/components/herdr/ModelDialog";
import type { SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { StatusMark } from "@/components/StatusMark";
import { usePointerUse } from "@/hooks/use-pointer-use";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { updateCoordinatorAnswer, useCoordinatorAnswers, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { type CoordinatorPlan, type CoordinatorTask, type CoordinatorTaskState } from "@/lib/coordinator-plan";
import {
  agentMark, compactSidebarRowTitle, compareExternalAgents, coordinatorOf, resolveSpaceForAgent, revealWorkspaceAgent,
  useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { inTurn, updateTerminalComposer } from "@/lib/terminal-composer";
import { useCoordinatorPlan } from "@/lib/use-coordinator-plan";
import { api, ApiError } from "@/state/api";
import { externalAgentMachineName, isCoordinatorDown, type ExternalAgentRecord, type ExternalAgentStep } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

const SAID_SHOWN_KEY = "omb-coordinator-said";

interface OverviewRow {
  key: string;
  name: string;
  note?: string;
  details?: string;
  /** A question the list asks the person, answered on its row. */
  question?: CoordinatorTask;
  answer?: CoordinatorAnswer;
  /** Absent on a terminal no task names, once it is neither working nor waiting. */
  state?: CoordinatorTaskState;
  worker?: ExternalAgentRecord;
  /** What the worker is up to belongs to this row, not to another task it was given. */
  live?: boolean;
  /** Why nobody is on it. */
  trouble?: Trouble;
  /** The list says it is being done, not by whom. */
  unnamed?: boolean;
}

type Trouble = "error" | "gone" | "shell";

/** In the order the overview shows them: first what needs the person. */
const OPEN_STATES: CoordinatorTaskState[] = ["decide", "doing", "install", "unclear", "queued"];

/** A terminal shows a shell while the AI in it starts. */
const STARTING_MS = 60_000;

const address = (terminal?: string) => terminal?.split("/").at(-1);

/** The open tasks; the finished ones; and the quiet terminals no task speaks for. */
function overviewRows(plan: CoordinatorPlan, answers: Readonly<Record<string, CoordinatorAnswer>>, peers: readonly ExternalAgentRecord[], started: readonly ExternalAgentRecord[], spaceName: string, isGone: (terminal: string) => boolean) {
  const named = new Map<string, number>();
  /** By the terminal the list names; until it names one, by the title its coordinator gave the terminal. */
  const workerOf = (task: CoordinatorTask) => task.terminal ? peers.find((peer) => address(peer.terminalId) === address(task.terminal))
    : task.state === "done" || task.state === "decide" ? undefined
    : started.find((peer) => compactSidebarRowTitle(peer, spaceName) === task.name && !plan.tasks.some((each) => each.terminal && address(each.terminal) === address(peer.terminalId)));
  const open: OverviewRow[] = [], done: OverviewRow[] = [], others: OverviewRow[] = [];
  const pending = plan.tasks.filter((task) => task.state !== "done");
  const speaker = (worker: ExternalAgentRecord) => {
    const given = pending.filter((task) => workerOf(task) === worker);
    return given.find((task) => task.state === "doing") ?? given[0];
  };
  const isAsked = (name: string) => plan.tasks.some((task) => task.state === "decide" && task.name === name);
  for (const answer of Object.values(answers)) {
    if (answer.sent !== undefined || isAsked(answer.task.name)) continue;
    const { name, details } = answer.task;
    open.push({ key: name, name, note: t("externalAgents.coordinator.question.gone"), details, state: "decide", question: answer.task, answer });
  }
  for (const task of plan.tasks) {
    const { name, details } = task, worker = workerOf(task);
    const live = Boolean(worker) && speaker(worker!) === task;
    const answered = task.state === "decide" && answers[name]?.sent !== undefined;
    // Its answer is in the conversation; the list still asks until the coordinator writes it anew.
    if (answered && !(live && worker!.attention === "blocked")) continue;
    // A worker that started since the list was written.
    const begun = live && task.state === "queued" && (worker!.attention === "working" || worker!.attention === "error" || (!task.terminal && hasStopped(worker!)));
    const state = live && worker!.attention === "blocked" ? "decide" : begun ? "doing" : task.state;
    const trouble = task.state !== "done" && live && worker!.attention === "error" ? "error"
      : task.state !== "doing" ? undefined
      : task.terminal && isGone(task.terminal) ? "gone"
      : live && worker!.program === "shell" && Date.now() - Date.parse(worker!.startedAt ?? "") > STARTING_MS ? "shell" : undefined;
    // Words written before its worker stopped or went say the opposite of what is so.
    const outdated = begun || trouble || (live && state === "doing" && hasStopped(worker!));
    const note = outdated ? undefined : task.note;
    const nth = named.get(name) ?? 0;
    named.set(name, nth + 1);
    (state === "done" ? done : open).push({
      key: nth ? `${name} ${nth}` : name, name, note, details, worker, live, state, trouble, unnamed: task.state === "doing" && !task.terminal && !worker,
      ...(task.state === "decide" && !answered ? { question: task, answer: answers[name] } : {}),
    });
  }
  for (const worker of started) {
    if (speaker(worker)) continue;
    const failed = worker.attention === "error", state = worker.attention === "blocked" ? "decide" : failed || worker.attention === "working" ? "doing" : undefined;
    if ((!state || failed) && done.some((row) => row.worker === worker)) continue;
    (state ? open : others).push({ key: worker.id, name: compactSidebarRowTitle(worker, spaceName), worker, live: true, state, trouble: failed ? "error" : undefined, note: state && t("externalAgents.coordinator.unlisted") });
  }
  open.sort((a, b) => Number(!a.trouble) - Number(!b.trouble));
  return { open, done, others };
}

/** Its turn is over. A plain command never takes one. */
const hasStopped = ({ attention, turn = 0 }: ExternalAgentRecord) => attention === "done" || attention === "error" || (attention === "idle" && turn > 0);

function stateWord(state: CoordinatorTaskState): string {
  if (state === "decide") return t("externalAgents.coordinator.state.decide");
  if (state === "install") return t("externalAgents.coordinator.state.install");
  if (state === "doing") return t("externalAgents.coordinator.state.doing");
  if (state === "queued") return t("externalAgents.coordinator.state.queued");
  if (state === "unclear") return t("externalAgents.coordinator.state.unclear");
  return t("externalAgents.coordinator.done");
}

/** Where its worker's state is not the task's own. */
function workerWord({ state, worker, live, trouble, unnamed }: OverviewRow): string | undefined {
  if (trouble === "error") return t("externalAgents.coordinator.worker.error");
  if (trouble === "gone") return t("externalAgents.coordinator.worker.gone");
  if (trouble === "shell") return t("externalAgents.coordinator.worker.shell");
  if (unnamed) return t("externalAgents.coordinator.worker.nobody");
  if (live && worker!.attention === "blocked") return t("externalAgents.coordinator.worker.waiting");
  return live && state === "doing" && hasStopped(worker!) ? t("externalAgents.coordinator.worker.stopped") : undefined;
}

function StateIcon({ row }: { row: OverviewRow }) {
  const quiet = { size: 14, className: "text-ink-tertiary", "aria-hidden": true } as const;
  if (row.trouble) return <CircleAlert size={14} className={row.trouble === "error" ? "text-danger" : "text-warning"} aria-hidden="true" />;
  if (row.state === "decide") return <StatusMark mark="needs" size={14} label="" />;
  if (row.state === "install") return <CircleDot size={14} className="text-ink-secondary" aria-hidden="true" />;
  if (row.state === "doing") return row.live && row.worker!.attention === "working" ? <StatusMark mark="working" size={14} label="" /> : <CircleDashed {...quiet} />;
  if (row.state === "queued") return <Circle {...quiet} />;
  if (row.state === "unclear") return <CircleHelp {...quiet} />;
  return row.state === "done" ? <Check size={14} className="text-success" aria-hidden="true" /> : <Terminal {...quiet} />;
}

const PRESSABLE = "transition-colors duration-[120ms] motion-reduce:transition-none hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:-outline-offset-2!";

type Reply = (question: CoordinatorTask, text: string) => void;

function QuestionAnswer({ question, answer, space, onReply }: { question: CoordinatorTask; answer?: CoordinatorAnswer; space: string; onReply: Reply }) {
  const { name, options = [] } = question;
  return (
    <div className="flex flex-col gap-1.5">
      {options.length > 0 && <AskChoices label={name} choices={options.map((label) => ({ label }))} onPick={(label) => onReply(question, label)} />}
      <AskReply label={name} placeholder={t("question.answerPlaceholder")} color={undefined} value={answer?.draft ?? ""}
        onChange={(draft) => updateCoordinatorAnswer(space, question, { draft })} onSend={(text) => onReply(question, text)} />
      {answer?.failed && <AskError>{answer.reason ?? t(answer.failed === "blocked" ? "externalAgents.coordinator.answerBlocked" : "ask.error")}</AskError>}
    </div>
  );
}

/** One task, or a terminal no task names: a block that opens its worker's terminal, or plain words when it has none. */
function Row({ row, saidShown, onOpen, space, onReply }: { row: OverviewRow } & RowActions) {
  const { name, state, worker, live } = row;
  const word = workerWord(row);
  const layout = "flex w-full items-start gap-2 rounded-xl px-2.5 text-start text-[12px] leading-4 text-ink-tertiary";
  const words = (
    <>
      <span className="flex h-[18px] w-4 shrink-0 items-center justify-center"><StateIcon row={row} /></span>
      <span className="min-w-0 flex-1 break-words">
        <span className="flex items-start gap-2">
          <span dir="auto" className={cn("min-w-0 flex-1 text-[13px] leading-[18px]", !state || state === "queued" || state === "done" ? "text-ink-secondary" : "font-medium text-ink")}>{name}</span>
          {worker && (
            <span className="flex h-[18px] shrink-0 items-center gap-1.5">
              {live && state !== "doing" && worker.attention === "working" && <StatusMark mark="working" size={14} />}
              <AgentBrandIcon program={worker.program} source={worker.source} size={16} title={agentBrandLabel(worker.program, worker.source)} />
              <ArrowUpRight size={14} className="text-ink-secondary rtl:-scale-x-100" aria-hidden="true" />
            </span>
          )}
        </span>
        {(word || row.note) && (
          <span data-task-note="" className="mt-0.5 block">{word && <span className={cn(row.trouble === "error" ? "text-danger" : row.trouble && "text-ink")}>{word}</span>}{word && row.note && " · "}{row.note && <bdi>{row.note}</bdi>}</span>
        )}
        {row.details && <span data-task-details="" dir="auto" className="mt-1.5 block whitespace-pre-line text-[13px] leading-[18px] text-ink">{row.details}</span>}
        {saidShown && live && worker!.said && <span data-worker-said="" dir="auto" title={worker!.said} className="mt-1 line-clamp-2">{plainSaid(worker!.said)}</span>}
      </span>
    </>
  );
  return (
    <li>
      {worker ? (
        <button type="button" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => onOpen(worker)} className={cn(layout, "bg-ink/[0.03] py-1.5 touch:min-h-11", PRESSABLE)}>{words}</button>
      ) : <div className={cn(layout, "py-1")}>{words}</div>}
      {row.question && <div className="pb-1 pe-2.5 ps-[34px] pt-1"><QuestionAnswer question={row.question} answer={row.answer} space={space} onReply={onReply} /></div>}
    </li>
  );
}

const FOLDERS = /(?<![\w:/\\.])(?:~|[A-Za-z]:)?[\\/](?:[\w.@%+-]+[\\/])+(?=[\w.@%+-])/g;
const TERMINAL_COMMAND = /`hc [^`]*`|\bhc send \S+(?: "[^"]*")?/g;

/** A worker's words to its coordinator, without the folders and commands that say nothing to the person. */
const plainSaid = (said: string) => said.replace(TERMINAL_COMMAND, "").replace(FOLDERS, "").trim();

interface RowActions { space: string; saidShown: boolean; onOpen: (agent: ExternalAgentRecord) => void; onReply: Reply }

function Rows({ rows, ...actions }: { rows: OverviewRow[] } & RowActions) {
  return <ul className="flex flex-col gap-1.5">{rows.map((row) => <Row key={row.key} row={row} {...actions} />)}</ul>;
}

type FoldName = "done" | "others" | "decisions";

function Folds({ rows, decisions, ...actions }: { rows: ReturnType<typeof overviewRows>; decisions: string[] } & RowActions) {
  const [open, setOpen] = useState<FoldName | null>(null);
  const id = useId();
  const folds: { name: FoldName; label: string; count: number; content: ReactNode }[] = [
    { name: "done", label: t("externalAgents.coordinator.done"), count: rows.done.length, content: <Rows rows={rows.done} {...actions} /> },
    { name: "others", label: t("externalAgents.coordinator.others"), count: rows.others.length, content: <Rows rows={rows.others} {...actions} /> },
    { name: "decisions", label: t("externalAgents.coordinator.decisions"), count: decisions.length, content: (
      <ul className="flex list-disc flex-col gap-1.5 py-1.5 pe-2.5 ps-7 marker:text-ink-tertiary">
        {decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="break-words text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
      </ul>
    ) },
  ];
  const shown = folds.filter((fold) => fold.count > 0);
  useEffect(() => { if (open) document.getElementById(`${id}-${open}`)?.scrollIntoView({ block: "nearest" }); }, [id, open]);
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-x-1">
        {shown.map(({ name, label, count }) => (
          <button key={name} type="button" aria-expanded={open === name} aria-controls={`${id}-${name}`} onClick={() => setOpen(open === name ? null : name)}
            className={cn("flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] leading-4 text-ink-tertiary touch:h-11", PRESSABLE)}>
            {label}<span className="tabular-nums">{count}</span>
            <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", open === name && "rotate-90 rtl:-rotate-90")} />
          </button>
        ))}
      </div>
      {shown.map(({ name, content }) => <div key={name} id={`${id}-${name}`} hidden={open !== name}>{content}</div>)}
    </>
  );
}

const countIn = (rows: readonly OverviewRow[], state: CoordinatorTaskState) => rows.filter((row) => row.state === state).length;

function countsOf(rows: readonly OverviewRow[]): string {
  const count = (state: CoordinatorTaskState) => countIn(rows, state);
  const decide = count("decide"), install = count("install"), doing = count("doing"), unclear = count("unclear"), idle = rows.filter((row) => row.trouble).length;
  return [
    decide > 0 && t("externalAgents.coordinator.count.decide", { count: decide }),
    idle > 0 && t("externalAgents.coordinator.count.idle", { count: idle }),
    doing > 0 && t("externalAgents.coordinator.count.doing", { count: doing }),
    install > 0 && t("externalAgents.coordinator.count.install", { count: install }),
    unclear > 0 && t("externalAgents.coordinator.count.unclear", { count: unclear }),
  ].filter(Boolean).join(" · ");
}

function Overview({ plan, rows, onToggleSaid, ...actions }: { plan: CoordinatorPlan; rows: ReturnType<typeof overviewRows>; onToggleSaid: () => void } & RowActions) {
  return (
    <div className="px-3 py-4">
      {plan.goal && <h2 dir="auto" className="break-words px-2.5 text-[17px] font-semibold leading-6 tracking-[-0.01em] text-ink">{plan.goal}</h2>}
      {plan.tasks.length + rows.open.length === 0 && <p className="px-2.5 pt-0.5 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.noTasks")}</p>}
      {OPEN_STATES.map((state) => {
        const group = rows.open.filter((row) => row.state === state);
        const title = <>{stateWord(state)} <span className="tabular-nums">{group.length}</span></>;
        return group.length > 0 && (
          <section key={state} className={cn("mt-4", state === "decide" && "rounded-xl bg-success/10 py-2 ring-1 ring-inset ring-success/30")}>
            <h3 className={cn("mb-1", state === "decide" ? "text-[14px] font-semibold leading-5 text-ink" : "text-[12px] font-medium leading-4 text-ink-tertiary")}>
              {state === "doing" && group.some((row) => row.live && row.worker!.said) ? (
                <button type="button" aria-expanded={actions.saidShown} title={t("externalAgents.coordinator.said")} onClick={onToggleSaid}
                  className={cn("-my-1 flex items-center gap-1 rounded-lg px-2.5 py-1 touch:my-0 touch:h-11", PRESSABLE)}>
                  <span>{title}</span>
                  <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", actions.saidShown && "rotate-90 rtl:-rotate-90")} />
                </button>
              ) : <span className="px-2.5">{title}</span>}
            </h3>
            <Rows rows={group} {...actions} />
          </section>
        );
      })}
      <Folds rows={rows} decisions={plan.decisions} {...actions} />
    </div>
  );
}

/** A space's coordinator: the conversation with it, beside its task list and the terminals it started. */
export function CoordinatorPage({ agent, model, space, steps, drag, controls, nameField, onSendMessage, children }: {
  agent: ExternalAgentRecord; /** What its session file last names. */ model?: string; space: HerdrSpace | null; steps: readonly ExternalAgentStep[]; drag: HTMLAttributes<HTMLElement>; controls: (lead: SidebarMenuItem[]) => ReactNode; /** Stands in for its name while that is changed. */ nameField?: ReactNode;
  onSendMessage: (text: string) => Promise<void> | void; children: ReactNode;
}) {
  const { agents, spaces, herdrConnected, loading, loadFailed } = useExternalAgentsStore();
  const plan = useCoordinatorPlan(agent);
  const listOf = agent.space ?? "";
  const answers = useCoordinatorAnswers(listOf);
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const chosen = agent.chosenModel;
  const modelName = (chosen && (agent.turn ?? 0) <= chosen.turn ? chosen.name : undefined) ?? model ?? chosen?.name ?? t("externalAgents.model.default");
  const [saidShown, setSaidShown] = useState(() => { try { return localStorage.getItem(SAID_SHOWN_KEY) === "1"; } catch { return false; } });
  const toggleSaid = () => {
    setSaidShown(!saidShown);
    try { localStorage.setItem(SAID_SHOWN_KEY, saidShown ? "0" : "1"); } catch { /* kept until the page closes */ }
  };
  const panelId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const pointerUse = usePointerUse();
  usePopoverDismiss(open, stripRef, () => setOpen(false));
  const home = space ?? resolveSpaceForAgent(agent, spaces) ?? null;
  const peers = useMemo(() => agents
    .filter((peer) => peer.source === "herdr" && peer.id !== agent.id && peer.attention !== "finished"
      && Boolean(home) && resolveSpaceForAgent(peer, spaces)?.id === home!.id)
    .sort(compareExternalAgents), [agents, spaces, agent.id, home]);
  const spaceName = home?.name ?? "";
  const isGone = (terminal: string) => herdrConnected && !loading && !loadFailed && !agents.some((each) => each.attention !== "finished"
    && address(each.terminalId) === address(terminal) && (each.machine === agent.machine || terminal.includes("/")));
  const rows = overviewRows(plan, answers, peers, peers.filter((peer) => coordinatorOf(peer, agents)?.id === agent.id), spaceName, isGone);
  const busy = agent.attention === "error" ? t("externalAgents.coordinator.worker.error")
    : agent.attention === "working" ? t(agent.helping ? "externalAgents.coordinator.busy.workers" : "externalAgents.coordinator.busy.self") : undefined;
  const started = plan.goal !== "" || rows.open.length + rows.done.length + rows.others.length > 0;
  /** Says something to the coordinator as the person, shown in the conversation at once and taken back when it does not go. */
  const tell = async (text: string): Promise<Pick<CoordinatorAnswer, "failed" | "reason"> | undefined> => {
    // Its terminal would take the words as the answer to the prompt that is open there.
    if (agent.attention === "blocked") return { failed: "blocked" };
    const message = { id: Date.now(), text, at: new Date().toISOString(), after: steps.at(-1)?.index ?? -1 };
    updateTerminalComposer(agent.id, (now) => ({ sent: [...now.sent, message] }));
    try {
      await inTurn(agent.id, () => onSendMessage(text));
    } catch (cause) {
      updateTerminalComposer(agent.id, (now) => ({ sent: now.sent.filter((each) => each.id !== message.id) }));
      return { failed: "send", ...(cause instanceof ApiError && cause.status === 409 ? { reason: cause.message } : {}) };
    }
  };
  const reply = async (question: CoordinatorTask, answer: string) => {
    const draft = answers[question.name]?.draft ?? "";
    updateCoordinatorAnswer(listOf, question, { sent: answer, draft: "", failed: undefined, reason: undefined });
    const failed = await tell(t("externalAgents.coordinator.answer", { question: question.name, answer }));
    if (failed) updateCoordinatorAnswer(listOf, question, { sent: undefined, draft, ...failed });
  };
  const overview = <Overview plan={plan} rows={rows} space={listOf} saidShown={saidShown} onToggleSaid={toggleSaid} onReply={(question, answer) => void reply(question, answer)} onOpen={(peer) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); }} />;

  return (
    <div data-coordinator-page="" className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header {...drag} className="flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b border-hairline px-4 @container @[860px]:h-14">
          <div className="flex min-w-0 items-center gap-3">
            {home && <SpaceBadge name={home.name} color={home.color} size="md" className="size-7 text-[14px]" />}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {nameField || <h1 dir="auto" className="truncate text-[15px] font-semibold leading-5 text-ink">{compactSidebarRowTitle(agent, null)}</h1>}
                {!agent.helping && <StatusMark mark={agentMark(agent)} size={13} label={busy && ""} />}
                {busy && <span data-coordinator-busy="" className={cn("shrink-0 text-[12px] leading-4 @min-[448px]:@max-[608px]:hidden", agent.attention === "error" ? "text-danger" : "text-ink-secondary")}>{busy}</span>}
              </div>
              <p dir="auto" className="truncate text-[12px] leading-4 text-ink-tertiary">{[agent.named && t("externalAgents.coordinator.name"), spaceName, agentBrandLabel(agent.program, agent.source)].filter(Boolean).join(" · ")}</p>
            </div>
            <button type="button" aria-haspopup="dialog" onClick={() => setRulesOpen(true)} className="ui-button ui-button-sm ms-1 shrink-0 gap-1.5 touch:h-11! @max-[448px]:hidden!">
              <ScrollText size={14} aria-hidden="true" />
              {t("externalAgents.coordinator.rules")}
            </button>
            {!isCoordinatorDown(agent) && <button type="button" aria-haspopup="dialog" aria-label={`${t("model.simple.model")} · ${modelName}`} onClick={() => setModelOpen(true)} className="ui-button ui-button-sm max-w-24 shrink-0 gap-1 touch:h-11! @max-[448px]:hidden! @[608px]:max-w-40">
              <span dir="auto" className="truncate">{modelName}</span>
              <ChevronDown size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
            </button>}
          </div>
          {controls([
            { key: "rules", label: t("externalAgents.coordinator.rules"), icon: <ScrollText aria-hidden="true" />, onSelect: () => setRulesOpen(true) },
            ...(isCoordinatorDown(agent) ? [] : [{ key: "model", label: t("model.simple.model"), subtitle: modelName, icon: <Cpu aria-hidden="true" />, onSelect: () => setModelOpen(true) }]),
          ])}
        </header>

        {modelOpen && <ModelDialog changing machine={externalAgentMachineName(agent)} program={agent.program} title={t("externalAgents.model.title")} onClose={() => setModelOpen(false)}
          note={t(agent.program === "antigravity" ? "externalAgents.model.noteAgy" : "externalAgents.model.note")}
          onPick={async (choice) => { await api(`/api/external-agents/${encodeURIComponent(agent.id)}/model`, { method: "POST", body: JSON.stringify(choice) }); }} />}
        {rulesOpen && <CoordinatorRules machine={externalAgentMachineName(agent)} onTell={tell} onClose={() => setRulesOpen(false)} />}
        {started && <div ref={stripRef} {...pointerUse} className="relative shrink-0 border-b border-hairline @[860px]:hidden">
          <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-full items-center gap-2 px-4 text-start text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.06] focus-visible:-outline-offset-2! motion-reduce:transition-none touch:h-11">
            <span dir="auto" className="min-w-0 flex-1 truncate tabular-nums">{(!open && (countsOf(rows.open) || plan.goal)) || t("externalAgents.coordinator.overview")}</span>
            <ChevronDown size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          <div id={panelId} hidden={!open} className="popover-surface absolute inset-x-2 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-hairline/50 bg-menu">{overview}</div>
        </div>}

        {children}
      </div>
      {started && <aside {...pointerUse} aria-label={t("externalAgents.coordinator.overview")} className="hidden w-[312px] shrink-0 overflow-y-auto border-s border-hairline bg-panel @[860px]:block">
        {overview}
      </aside>}
    </div>
  );
}
