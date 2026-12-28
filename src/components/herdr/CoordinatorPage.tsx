import { useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Circle, CircleAlert, CircleDashed, CircleDot, CircleHelp, Cpu, MessageSquareText, ScrollText, Terminal } from "lucide-react";
import { AskChoices, AskError, AskReply } from "@/components/AskCard";
import { AgentBrandIcon, agentBrandLabel, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { HandoverBar } from "@/components/herdr/ChangeCoordinator";
import { CoordinatorRules } from "@/components/herdr/CoordinatorRules";
import { FormerCoordinators } from "@/components/herdr/FormerCoordinators";
import { ModelButton, ModelMenu, ModelNote, useModelSwitch, type ModelInUse } from "@/components/herdr/ModelMenu";
import { LimitBar } from "@/components/herdr/LimitBar";
import type { SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { StatusMark } from "@/components/StatusMark";
import { usePointerUse } from "@/hooks/use-pointer-use";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { updateCoordinatorAnswer, useCoordinatorAnswers, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { foldCoordinatorGroup, showCoordinatorSaid, useCoordinatorFolds } from "@/lib/coordinator-folds";
import { formatTime } from "@/lib/clock-time";
import { agentMark, compactSidebarRowTitle, resolveSpaceForAgent, revealWorkspaceAgent, useExternalAgentsStore } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { inTurn, moveTerminalDraft, updateTerminalComposer, type SendsMessage } from "@/lib/terminal-composer";
import { useCoordinatorOverview } from "@/lib/use-coordinator-overview";
import { ApiError } from "@/state/api";
import { plainSaid, type CoordinatorOverview, type OverviewRow, type OverviewState } from "../../../shared/coordinator-overview";
import { externalAgentMachineName, isCoordinatorDown, type ExternalAgentRecord, type ExternalAgentStep, type FormerCoordinator } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

/** A row of the server's with what the person is writing to it, or a question they were answering that is no longer asked. */
type PageRow = OverviewRow & { answer?: CoordinatorAnswer };

/** In the order the overview shows them: first what needs the person. */
const STATES: OverviewState[] = ["decide", "doing", "install", "unclear", "queued", "answered", "before", "done", "other"];
const FOLDED_AT_FIRST: OverviewState[] = ["answered", "before", "done", "other"];

/** The server's rows as this person sees them: without the questions they answered a moment ago, with those they were still writing to. */
function pageRows({ rows }: CoordinatorOverview, answers: Readonly<Record<string, CoordinatorAnswer>>): PageRow[] {
  const isAsked = (name: string) => rows.some((row) => row.asks && row.name === name);
  const left = Object.values(answers).filter(({ sent, task }) => sent === undefined && !isAsked(task.name))
    .map((answer): PageRow => ({ ...answer.task, state: "decide", asks: true, note: t("externalAgents.coordinator.question.gone"), answer }));
  return [...left, ...rows.flatMap((row): PageRow[] => (!row.asks ? [row] : answers[row.name]?.sent !== undefined ? [] : [{ ...row, answer: answers[row.name] }]))];
}

function stateWord(state: OverviewState): string {
  if (state === "decide") return t("externalAgents.coordinator.state.decide");
  if (state === "install") return t("externalAgents.coordinator.state.install");
  if (state === "doing") return t("externalAgents.coordinator.state.doing");
  if (state === "queued") return t("externalAgents.coordinator.state.queued");
  if (state === "unclear") return t("externalAgents.coordinator.state.unclear");
  if (state === "answered") return t("externalAgents.coordinator.state.answered");
  if (state === "before") return t("externalAgents.coordinator.state.before");
  return state === "done" ? t("externalAgents.coordinator.done") : t("externalAgents.coordinator.others");
}

/** What keeps the row from going on. */
function workerWord({ state, trouble, stopped, asks, worker }: PageRow): string | undefined {
  if (trouble === "error") return t("externalAgents.coordinator.worker.error");
  if (trouble === "lost") return t("externalAgents.coordinator.worker.gone");
  if (trouble === "shell") return t("externalAgents.coordinator.worker.shell");
  if (trouble === "nobody") return t("externalAgents.coordinator.worker.nobody");
  if (state === "decide" && !asks && worker) return t("externalAgents.coordinator.worker.waiting");
  return stopped ? t("externalAgents.coordinator.worker.stopped") : undefined;
}

function StateIcon({ row, working }: { row: PageRow; working: boolean }) {
  const quiet = { size: 14, className: "text-ink-tertiary", "aria-hidden": true } as const;
  if (row.trouble) return <CircleAlert size={14} className={row.trouble === "error" ? "text-danger" : "text-warning"} aria-hidden="true" />;
  if (row.state === "decide") return <StatusMark mark="needs" size={14} label="" />;
  if (row.state === "install") return <CircleDot size={14} className="text-ink-secondary" aria-hidden="true" />;
  if (row.state === "doing") return working ? <StatusMark mark="working" size={14} label="" /> : <CircleDashed {...quiet} />;
  if (row.state === "queued" || row.state === "before") return <Circle {...quiet} />;
  if (row.state === "unclear" || row.state === "answered") return <CircleHelp {...quiet} />;
  return row.state === "done" ? <Check size={14} className="text-success" aria-hidden="true" /> : <Terminal {...quiet} />;
}

const PRESSABLE = "transition-colors duration-[120ms] motion-reduce:transition-none hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:-outline-offset-2!";

type Reply = (question: OverviewRow, text: string) => void;

function QuestionAnswer({ question, answer, space, onReply }: { question: OverviewRow; answer?: CoordinatorAnswer; space: string; onReply: Reply }) {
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

/** One task, or a terminal that is none: a block that opens its worker's terminal, or plain words when it has none. */
function Row({ row, worker, said, onSaid, onOpen, space, spaceName, onReply }: { row: PageRow; /** The terminal on it, while it is open. */ worker?: ExternalAgentRecord } & RowActions) {
  const { answer, ...asked } = row, { state } = row;
  const name = row.name || (worker ? compactSidebarRowTitle(worker, spaceName) : "");
  const word = workerWord(row), helpers = row.helpers ? t("externalAgents.coordinator.worker.helpers", { count: row.helpers }) : undefined;
  const lastSaid = worker?.said, saidShown = said.includes(row.key), saidId = useId();
  const layout = "flex w-full items-start gap-2 rounded-xl px-2.5 text-start text-[12px] leading-4 text-ink-tertiary";
  const words = (
    <>
      <span className="flex h-[18px] w-4 shrink-0 items-center justify-center"><StateIcon row={row} working={worker?.attention === "working"} /></span>
      <span className="min-w-0 flex-1 break-words">
        <span className="flex items-start gap-2">
          <span dir="auto" className={cn("min-w-0 flex-1 text-[13px] leading-[18px]", state === "decide" || state === "doing" || state === "install" || state === "unclear" ? "font-medium text-ink" : "text-ink-secondary")}>{name}</span>
          {worker && (
            <span className="flex h-[18px] shrink-0 items-center gap-1.5">
              <AgentBrandIcon program={worker.program} source={worker.source} size={16} title={agentBrandLabel(worker.program, worker.source)} />
              <ArrowUpRight size={14} className="text-ink-secondary rtl:-scale-x-100" aria-hidden="true" />
            </span>
          )}
        </span>
        {(word || helpers || row.note) && (
          <span data-task-note="" className="mt-0.5 block">{word && <span className={cn(row.trouble === "error" ? "text-danger" : row.trouble && "text-ink")}>{word}</span>}{word && (helpers || row.note) && " · "}{helpers}{helpers && row.note && " · "}{row.note && <bdi>{row.note}</bdi>}</span>
        )}
        {row.details && <span data-task-details="" dir="auto" className="mt-1.5 block whitespace-pre-line text-[13px] leading-[18px] text-ink">{row.details}</span>}
        {saidShown && lastSaid ? <span id={saidId} data-worker-said="" dir="auto" className="mt-1 block whitespace-pre-line">{plainSaid(lastSaid)}</span>
          : row.progress && <span data-worker-progress="" dir="auto" className="mt-0.5 block truncate">{row.progress}</span>}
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
      {row.asks && <div className="pb-1 pe-2.5 ps-[34px] pt-1"><QuestionAnswer question={asked} answer={answer} space={space} onReply={onReply} /></div>}
    </li>
  );
}

interface RowActions { space: string; /** Stands for a worker nobody named, with its terminal's title. */ spaceName: string; /** The rows whose worker's last words are shown. */ said: readonly string[]; onSaid: (row: string) => void; onOpen: (agent: ExternalAgentRecord) => void; onReply: Reply }

interface Group {
  name: string;
  label: string;
  count: number;
  /** Never folded away. */
  needsPerson?: boolean;
  foldedAtFirst?: boolean;
  /** Those nobody is on, counted on its heading while it is folded. */
  idle?: readonly PageRow[];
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

function countsOf(rows: readonly PageRow[]): string {
  const count = (state: OverviewState) => rows.filter((row) => row.state === state).length;
  const decide = count("decide"), install = count("install"), unclear = count("unclear"), idle = rows.filter((row) => row.trouble).length, doing = rows.filter((row) => row.state === "doing" && !row.trouble).length;
  return [
    decide > 0 && t("externalAgents.coordinator.count.decide", { count: decide }),
    idle > 0 && t("externalAgents.coordinator.count.idle", { count: idle }),
    doing > 0 && t("externalAgents.coordinator.count.doing", { count: doing }),
    install > 0 && t("externalAgents.coordinator.count.install", { count: install }),
    unclear > 0 && t("externalAgents.coordinator.count.unclear", { count: unclear }),
  ].filter(Boolean).join(" · ");
}

function Overview({ overview, formers, rows, agents, space, spaceName, onOpen, onReply }: { overview: CoordinatorOverview; formers: readonly FormerCoordinator[]; rows: readonly PageRow[]; agents: readonly ExternalAgentRecord[] } & Pick<RowActions, "space" | "spaceName" | "onOpen" | "onReply">) {
  const { folded, said } = useCoordinatorFolds(space);
  const onSaid = (row: string) => {
    const others = said.filter((each) => each !== row && rows.some(({ key }) => key === each));
    showCoordinatorSaid(space, said.includes(row) ? others : [...others, row]);
  };
  const of = (state: OverviewState): Group => {
    const group = rows.filter((row) => row.state === state);
    return {
      name: state, label: stateWord(state), count: group.length, idle: group.filter((row) => row.trouble), needsPerson: state === "decide", foldedAtFirst: FOLDED_AT_FIRST.includes(state),
      content: <ul className="flex flex-col gap-1.5">{group.map((row) => <Row key={row.key} row={row} worker={agents.find(({ id }) => id === row.worker)} space={space} spaceName={spaceName} said={said} onSaid={onSaid} onOpen={onOpen} onReply={onReply} />)}</ul>,
    };
  };
  const groups: Group[] = [
    ...STATES.map(of),
    { name: "decisions", label: t("externalAgents.coordinator.decisions"), count: overview.decisions.length, foldedAtFirst: true, content: (
      <ul className="flex list-disc flex-col gap-1.5 py-1.5 pe-2.5 ps-7 marker:text-ink-tertiary">
        {overview.decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="break-words text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
      </ul>
    ) },
    { name: "formers", label: t("externalAgents.handover.formers"), count: formers.length, foldedAtFirst: true, content: <FormerCoordinators formers={formers} /> },
  ];
  return (
    <div className="px-3 py-4">
      {overview.goal && <h2 dir="auto" className="break-words px-2.5 text-[17px] font-semibold leading-6 tracking-[-0.01em] text-ink">{overview.goal}</h2>}
      {rows.length === 0 && !overview.unread && <p className="px-2.5 pt-0.5 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.noTasks")}</p>}
      {groups.filter((group) => group.count > 0).map((group) => (
        <GroupSection key={group.name} group={group} folded={folded[group.name] ?? Boolean(group.foldedAtFirst)} onFold={(next) => foldCoordinatorGroup(space, group.name, next)} />
      ))}
      {(overview.unread || (overview.writtenAt && rows.length > 0)) && (
        <p data-list-written="" className={cn("px-2.5 text-[12px] leading-4 text-ink-tertiary", rows.length > 0 && "mt-4")}>
          {overview.unread ? t("externalAgents.coordinator.unread") : t("externalAgents.coordinator.writtenAt", { time: formatTime(Date.parse(overview.writtenAt!)) })}
        </p>
      )}
    </div>
  );
}

/** A space's coordinator: the conversation with it, beside its task list and the terminals it started. */
export function CoordinatorPage({ agent, runsOn, space, steps, drag, controls, nameField, onSendMessage, children }: {
  agent: ExternalAgentRecord; /** Undefined until the server has told. */ runsOn: ModelInUse | undefined; space: HerdrSpace | null; steps: readonly ExternalAgentStep[]; drag: HTMLAttributes<HTMLElement>; controls: (lead: SidebarMenuItem[]) => ReactNode; /** Stands in for its name while that is changed. */ nameField?: ReactNode;
  onSendMessage: SendsMessage; children: ReactNode;
}) {
  const { agents, spaces } = useExternalAgentsStore();
  const inHand = useCoordinatorOverview(agent);
  const listOf = agent.space ?? "";
  const answers = useCoordinatorAnswers(listOf);
  const { formers = [] } = agent, replaced = formers[0]?.id;
  useEffect(() => { if (replaced) moveTerminalDraft(replaced, agent.id); }, [replaced, agent.id]);
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const model = useModelSwitch(agent, runsOn);
  const modelName = model.label, limit = steps.at(-1)?.limit;
  const modelButton = useRef<HTMLButtonElement>(null), header = useRef<HTMLElement>(null);
  const anchors = { button: modelButton, header };
  const panelId = useId();
  const stripRef = useRef<HTMLDivElement>(null);
  const pointerUse = usePointerUse();
  usePopoverDismiss(open, stripRef, () => setOpen(false));
  const home = space ?? resolveSpaceForAgent(agent, spaces) ?? null;
  const spaceName = home?.name ?? "";
  const rows = pageRows(inHand, answers);
  const busy = agent.attention === "error" ? t("externalAgents.coordinator.worker.error")
    : agent.attention === "working" ? t(agent.helping ? "externalAgents.coordinator.busy.workers" : "externalAgents.coordinator.busy.self") : undefined;
  const started = inHand.goal !== "" || rows.length + formers.length > 0 || Boolean(inHand.unread);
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
  const reply = async (question: OverviewRow, answer: string) => {
    const draft = answers[question.name]?.draft ?? "";
    updateCoordinatorAnswer(listOf, question, { sent: answer, to: agent.id, listAt: inHand.writtenAt, draft: "", failed: undefined, reason: undefined });
    const failed = await tell(t("externalAgents.coordinator.answer", { question: question.name, answer }));
    if (failed) updateCoordinatorAnswer(listOf, question, { sent: undefined, listAt: undefined, draft, ...failed });
  };
  const overview = <Overview overview={inHand} formers={formers} rows={rows} agents={agents} space={listOf} spaceName={spaceName} onReply={(question, answer) => void reply(question, answer)} onOpen={(peer) => { setOpen(false); if (home) revealWorkspaceAgent(home.id, peer.id); }} />;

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
            <span dir="auto" className="min-w-0 flex-1 truncate tabular-nums">{(!open && (countsOf(rows) || inHand.goal)) || t("externalAgents.coordinator.overview")}</span>
            <ChevronDown size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
          </button>
          <div id={panelId} hidden={!open} className="popover-surface absolute inset-x-2 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-hairline/50 bg-menu">{overview}</div>
        </div>}
        <HandoverBar key={agent.id} lead={agent} />
        {limit && !isCoordinatorDown(agent) && <LimitBar limit={limit} onChange={() => { model.forget(); setModelOpen(true); }} />}

        {children}
      </div>
      {started && <aside {...pointerUse} aria-label={t("externalAgents.coordinator.overview")} className="hidden w-[312px] shrink-0 overflow-y-auto border-s border-hairline bg-panel @[860px]:block">
        {overview}
      </aside>}
    </div>
  );
}
