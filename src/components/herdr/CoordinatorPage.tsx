import { useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Circle, CircleAlert, CircleDashed, CircleDot, CircleHelp, Cpu, MessageSquareText, ScrollText, Terminal } from "lucide-react";
import { AskChoices, AskError, AskReply } from "@/components/AskCard";
import { AgentBrandIcon, agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { HandoverBar } from "@/components/herdr/ChangeCoordinator";
import { CoordinatorRules } from "@/components/herdr/CoordinatorRules";
import { FormerCoordinators } from "@/components/herdr/FormerCoordinators";
import { ModelButton, ModelMenu, ModelNote, useModelSwitch, type ModelInUse } from "@/components/herdr/ModelMenu";
import type { SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { StatusMark } from "@/components/StatusMark";
import { usePointerUse } from "@/hooks/use-pointer-use";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { updateCoordinatorAnswer, useCoordinatorAnswers, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { foldCoordinatorGroup, showCoordinatorSaid, useCoordinatorFolds } from "@/lib/coordinator-folds";
import { type CoordinatorPlan, type CoordinatorTask, type CoordinatorTaskState } from "@/lib/coordinator-plan";
import {
  agentMark, compactSidebarRowTitle, compareExternalAgents, coordinatorOf, resolveSpaceForAgent, revealWorkspaceAgent,
  useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { inTurn, moveTerminalDraft, updateTerminalComposer, type SendsMessage } from "@/lib/terminal-composer";
import { useCoordinatorPlan } from "@/lib/use-coordinator-plan";
import { ApiError } from "@/state/api";
import { externalAgentMachineName, isCoordinatorDown, type ExternalAgentRecord, type ExternalAgentStep, type FormerCoordinator } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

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
function Row({ row, said, onSaid, onOpen, space, onReply }: { row: OverviewRow } & RowActions) {
  const { name, state, worker, live } = row;
  const word = workerWord(row);
  const lastSaid = live ? worker!.said : undefined, saidShown = said.includes(row.key), saidId = useId();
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
        {saidShown && lastSaid && <span id={saidId} data-worker-said="" dir="auto" className="mt-1 block whitespace-pre-line">{plainSaid(lastSaid)}</span>}
      </span>
    </>
  );
  return (
    <li>
      {worker ? (
        <div className="flex rounded-xl bg-ink/[0.03]">
          <button type="button" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => onOpen(worker)} className={cn(layout, "min-w-0 flex-1 py-1.5 touch:min-h-11", lastSaid && "rounded-e-none", PRESSABLE)}>{words}</button>
          {lastSaid && (
            <button type="button" aria-expanded={saidShown} aria-controls={saidShown ? saidId : undefined} title={t("externalAgents.coordinator.said")} onClick={() => onSaid(row.key)}
              className={cn("flex w-8 shrink-0 justify-center rounded-e-xl border-s border-ink/[0.06] pt-2 touch:w-11", saidShown ? "text-ink" : "text-ink-tertiary", PRESSABLE)}>
              <MessageSquareText size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      ) : <div className={cn(layout, "py-1")}>{words}</div>}
      {row.question && <div className="pb-1 pe-2.5 ps-[34px] pt-1"><QuestionAnswer question={row.question} answer={row.answer} space={space} onReply={onReply} /></div>}
    </li>
  );
}

const FOLDERS = /(?<![\w:/\\.])(?:~|[A-Za-z]:)?[\\/](?:[\w.@%+-]+[\\/])+(?=[\w.@%+-])/g;
const TERMINAL_COMMAND = /`hc [^`]*`|\bhc send \S+(?: "[^"]*")?/g;

/** A worker's words to its coordinator, without the folders and commands that say nothing to the person. */
const plainSaid = (said: string) => said.replace(TERMINAL_COMMAND, "").replace(FOLDERS, "").trim();

interface RowActions { space: string; /** The rows whose worker's last words are shown. */ said: readonly string[]; onSaid: (row: string) => void; onOpen: (agent: ExternalAgentRecord) => void; onReply: Reply }

interface Group {
  name: string;
  label: string;
  count: number;
  /** Never folded away. */
  needsPerson?: boolean;
  foldedAtFirst?: boolean;
  /** Those nobody is on, counted on its heading while it is folded. */
  idle?: readonly OverviewRow[];
  content: ReactNode;
}

function GroupSection({ group: { label, count, needsPerson, idle = [], content }, folded, onFold }: { group: Group; folded: boolean; onFold: (folded: boolean) => void }) {
  const id = useId();
  const failed = idle.some((row) => row.trouble === "error");
  const title = <>{label} <span className="tabular-nums">{count}</span></>;
  return (
    <section className={cn("mt-4", needsPerson ? "rounded-xl bg-success/10 py-2 ring-1 ring-inset ring-success/30" : "touch:mt-1")}>
      <h3 className={cn("mb-1", needsPerson ? "px-2.5 text-[14px] font-semibold leading-5 text-ink" : "text-[12px] font-medium leading-4 text-ink-tertiary")}>
        {needsPerson ? title : (
          <button type="button" aria-expanded={!folded} aria-controls={id}
            onClick={({ currentTarget }) => { flushSync(() => onFold(!folded)); if (folded) currentTarget.closest("section")!.scrollIntoView({ block: "nearest" }); }}
            className={cn("-my-1 flex w-full items-center gap-1 rounded-lg px-2.5 py-1 text-start touch:my-0 touch:h-11", PRESSABLE)}>
            <span>{title}</span>
            <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", !folded && "rotate-90 rtl:-rotate-90")} />
            {folded && idle.length > 0 && <><span className="sr-only"> · </span><span className={cn("ms-auto flex items-center gap-1 font-normal", failed ? "text-danger" : "text-ink")}>
              <CircleAlert size={12} aria-hidden="true" className={cn("shrink-0", !failed && "text-warning")} />{t("externalAgents.coordinator.count.idle", { count: idle.length })}
            </span></>}
          </button>
        )}
      </h3>
      <div id={id} hidden={!needsPerson && folded}>{content}</div>
    </section>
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

function Overview({ plan, formers, rows, space, onOpen, onReply }: { plan: CoordinatorPlan; formers: readonly FormerCoordinator[]; rows: ReturnType<typeof overviewRows> } & Pick<RowActions, "space" | "onOpen" | "onReply">) {
  const { folded, said } = useCoordinatorFolds(space);
  const listed = [...rows.open, ...rows.done, ...rows.others];
  const onSaid = (row: string) => {
    const others = said.filter((each) => each !== row && listed.some(({ key }) => key === each));
    showCoordinatorSaid(space, said.includes(row) ? others : [...others, row]);
  };
  const of = (name: string, label: string, group: OverviewRow[], more?: Partial<Group>): Group => ({
    name, label, count: group.length, idle: group.filter((row) => row.trouble), ...more,
    content: <ul className="flex flex-col gap-1.5">{group.map((row) => <Row key={row.key} row={row} space={space} said={said} onSaid={onSaid} onOpen={onOpen} onReply={onReply} />)}</ul>,
  });
  const groups: Group[] = [
    ...OPEN_STATES.map((state) => of(state, stateWord(state), rows.open.filter((row) => row.state === state), { needsPerson: state === "decide" })),
    of("done", t("externalAgents.coordinator.done"), rows.done, { foldedAtFirst: true }),
    of("others", t("externalAgents.coordinator.others"), rows.others, { foldedAtFirst: true }),
    { name: "decisions", label: t("externalAgents.coordinator.decisions"), count: plan.decisions.length, foldedAtFirst: true, content: (
      <ul className="flex list-disc flex-col gap-1.5 py-1.5 pe-2.5 ps-7 marker:text-ink-tertiary">
        {plan.decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="break-words text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
      </ul>
    ) },
    { name: "formers", label: t("externalAgents.handover.formers"), count: formers.length, foldedAtFirst: true, content: <FormerCoordinators formers={formers} /> },
  ];
  return (
    <div className="px-3 py-4">
      {plan.goal && <h2 dir="auto" className="break-words px-2.5 text-[17px] font-semibold leading-6 tracking-[-0.01em] text-ink">{plan.goal}</h2>}
      {plan.tasks.length + rows.open.length === 0 && <p className="px-2.5 pt-0.5 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.noTasks")}</p>}
      {groups.filter((group) => group.count > 0).map((group) => (
        <GroupSection key={group.name} group={group} folded={folded[group.name] ?? Boolean(group.foldedAtFirst)} onFold={(next) => foldCoordinatorGroup(space, group.name, next)} />
      ))}
    </div>
  );
}

/** A space's coordinator: the conversation with it, beside its task list and the terminals it started. */
export function CoordinatorPage({ agent, runsOn, space, steps, drag, controls, nameField, onSendMessage, children }: {
  agent: ExternalAgentRecord; /** What its session file last names. */ runsOn: ModelInUse; space: HerdrSpace | null; steps: readonly ExternalAgentStep[]; drag: HTMLAttributes<HTMLElement>; controls: (lead: SidebarMenuItem[]) => ReactNode; /** Stands in for its name while that is changed. */ nameField?: ReactNode;
  onSendMessage: SendsMessage; children: ReactNode;
}) {
  const { agents, spaces, herdrConnected, loading, loadFailed } = useExternalAgentsStore();
  const plan = useCoordinatorPlan(agent);
  const listOf = agent.space ?? "";
  const answers = useCoordinatorAnswers(listOf);
  const { formers = [] } = agent, replaced = formers[0]?.id;
  useEffect(() => { if (replaced) moveTerminalDraft(replaced, agent.id); }, [replaced, agent.id]);
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const model = useModelSwitch(agent, runsOn);
  const modelName = model.now.name ?? t("externalAgents.model.default");
  const modelButton = useRef<HTMLButtonElement>(null), header = useRef<HTMLElement>(null);
  const anchors = { button: modelButton, header };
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
  const started = plan.goal !== "" || rows.open.length + rows.done.length + rows.others.length + formers.length > 0;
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
    updateCoordinatorAnswer(listOf, question, { sent: answer, to: agent.id, draft: "", failed: undefined, reason: undefined });
    const failed = await tell(t("externalAgents.coordinator.answer", { question: question.name, answer }));
    if (failed) updateCoordinatorAnswer(listOf, question, { sent: undefined, draft, ...failed });
  };
  const overview = <Overview plan={plan} formers={formers} rows={rows} space={listOf} onReply={(question, answer) => void reply(question, answer)} onOpen={(peer) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); }} />;

  return (
    <div data-coordinator-page="" className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header ref={header} {...drag} className="flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b border-hairline px-4 @container @[860px]:h-14">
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
            {!isCoordinatorDown(agent) && <ModelButton ref={modelButton} name={modelName} switching={model.switching} open={modelOpen} onToggle={() => { model.forget(); setModelOpen(!modelOpen); }}
              className="max-w-24 shrink-0 touch:h-11! @max-[448px]:hidden! @[608px]:max-w-40" />}
          </div>
          {controls([
            { key: "rules", label: t("externalAgents.coordinator.rules"), icon: <ScrollText aria-hidden="true" />, onSelect: () => setRulesOpen(true) },
            ...(isCoordinatorDown(agent) ? [] : [{ key: "model", label: t("model.simple.model"), subtitle: modelName, icon: <Cpu aria-hidden="true" />, onSelect: () => { model.forget(); setModelOpen(true); } }]),
          ])}
        </header>

        {modelOpen && <ModelMenu {...anchors} agent={agent} now={model.now} switching={model.switching} onPick={(choice, name) => void model.change(choice, name)} onClose={() => setModelOpen(false)} />}
        {!modelOpen && (model.failed || (model.switching && !modelButton.current?.offsetWidth)) && <ModelNote key={model.failed ?? ""} {...anchors} failed={Boolean(model.failed)} onClose={model.forget}>{model.failed ?? t("externalAgents.model.switching", { name: modelName })}</ModelNote>}
        {rulesOpen && <CoordinatorRules machine={externalAgentMachineName(agent)} onTell={tell} onClose={() => setRulesOpen(false)} />}
        {started && <div ref={stripRef} {...pointerUse} className="relative shrink-0 border-b border-hairline @[860px]:hidden">
          <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-full items-center gap-2 px-4 text-start text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.06] focus-visible:-outline-offset-2! motion-reduce:transition-none touch:h-11">
            <span dir="auto" className="min-w-0 flex-1 truncate tabular-nums">{(!open && (countsOf(rows.open) || plan.goal)) || t("externalAgents.coordinator.overview")}</span>
            <ChevronDown size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          <div id={panelId} hidden={!open} className="popover-surface absolute inset-x-2 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-hairline/50 bg-menu">{overview}</div>
        </div>}
        <HandoverBar key={agent.id} lead={agent} />

        {children}
      </div>
      {started && <aside {...pointerUse} aria-label={t("externalAgents.coordinator.overview")} className="hidden w-[312px] shrink-0 overflow-y-auto border-s border-hairline bg-panel @[860px]:block">
        {overview}
      </aside>}
    </div>
  );
}
