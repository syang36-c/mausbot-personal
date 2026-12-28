import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Circle, CircleAlert, CircleDashed, CircleDot, CircleHelp, MessageSquareText, Terminal, X } from "lucide-react";
import { AskChoices, AskError, AskReply } from "@/components/AskCard";
import { Segmented } from "@/components/bot-panel/rows";
import { AgentBrandIcon, agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { FormerCoordinators } from "@/components/herdr/FormerCoordinators";
import { StatusMark } from "@/components/StatusMark";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { formatTime } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { updateCoordinatorAnswer, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { foldCoordinatorDoing, useCoordinatorFolds } from "@/lib/coordinator-folds";
import { compactSidebarRowTitle } from "@/lib/external-agents-store";
import { intlLocale, t } from "@/lib/i18n";
import { api } from "@/state/api";
import { plainSaid, type ArchivedOverview, type CoordinatorOverview, type OverviewAction, type OverviewActionResult, type OverviewRow, type OverviewState, type OverviewTopic, type OverviewTrouble } from "../../../shared/coordinator-overview";
import type { ExternalAgentRecord, FormerCoordinator } from "../../../shared/external-agents";

/** A row of the server's with what the person is writing to it, or a question they were answering that is no longer asked. */
export type PageRow = OverviewRow & { answer?: CoordinatorAnswer };

/** The server's rows as this person sees them: without the questions they answered a moment ago, with those they were still writing to. */
export function pageRows({ rows, leftover }: CoordinatorOverview, answers: Readonly<Record<string, CoordinatorAnswer>>): PageRow[] {
  const isKnown = (name: string) => [...rows, ...leftover?.rows ?? []].some((row) => row.asks && row.name === name);
  const left = Object.values(answers).filter(({ sent, task }) => sent === undefined && !isKnown(task.name))
    .map((answer): PageRow => ({ ...answer.task, state: "decide", asks: true, note: t("externalAgents.coordinator.question.gone"), answer }));
  return [...left, ...rows.flatMap((row): PageRow[] => (!row.asks ? [row] : answers[row.name]?.sent !== undefined ? [] : [{ ...row, answer: answers[row.name] }]))];
}

const isUndone = ({ state }: OverviewRow) => state !== "done" && state !== "other";
const namesOf = (rows: readonly OverviewRow[]) => new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(rows.map(({ name }) => name));

export function countsOf(rows: readonly PageRow[], { leftover }: CoordinatorOverview): string {
  const count = (state: OverviewState) => rows.filter((row) => row.state === state).length;
  const decide = count("decide"), stopped = count("stopped"), doing = count("doing"), install = count("install"), unclear = count("unclear"), left = leftover?.rows.filter(isUndone).length ?? 0;
  return [
    decide > 0 && t("externalAgents.coordinator.count.decide", { count: decide }),
    stopped > 0 && t("externalAgents.coordinator.count.stopped", { count: stopped }),
    doing > 0 && t("externalAgents.coordinator.count.doing", { count: doing }),
    install > 0 && t("externalAgents.coordinator.count.install", { count: install }),
    unclear > 0 && t("externalAgents.coordinator.count.unclear", { count: unclear }),
    left > 0 && t("externalAgents.coordinator.leftover", { count: left }),
  ].filter(Boolean).join(" · ");
}

function stateWord(state: OverviewState): string {
  if (state === "decide") return t("externalAgents.coordinator.state.decide");
  if (state === "stopped") return t("externalAgents.coordinator.state.stopped");
  if (state === "doing") return t("externalAgents.coordinator.state.doing");
  if (state === "review") return t("externalAgents.coordinator.state.review");
  if (state === "install") return t("externalAgents.coordinator.state.install");
  if (state === "queued") return t("externalAgents.coordinator.state.queued");
  if (state === "unclear") return t("externalAgents.coordinator.state.unclear");
  return state === "done" ? t("externalAgents.coordinator.done") : t("externalAgents.coordinator.others");
}

function troubleWord(trouble: OverviewTrouble): string {
  if (trouble === "restart") return t("externalAgents.coordinator.trouble.restart");
  if (trouble === "crash") return t("externalAgents.coordinator.trouble.crash");
  if (trouble === "ended") return t("externalAgents.coordinator.trouble.ended");
  if (trouble === "error") return t("externalAgents.coordinator.worker.error");
  return trouble === "shell" ? t("externalAgents.coordinator.worker.shell") : t("externalAgents.coordinator.worker.nobody");
}

function StateIcon({ row, working }: { row: OverviewRow; working: boolean }) {
  const quiet = { size: 14, className: "text-ink-tertiary", "aria-hidden": true } as const;
  if (row.state === "stopped") return <CircleAlert size={14} className={row.trouble === "error" || row.trouble === "crash" ? "text-danger" : "text-warning"} aria-hidden="true" />;
  if (row.state === "decide") return row.later ? <Circle {...quiet} /> : <StatusMark mark="needs" size={14} label="" />;
  if (row.state === "install") return <CircleDot size={14} className="text-ink-secondary" aria-hidden="true" />;
  if (row.state === "doing") return working ? <StatusMark mark="working" size={14} label="" /> : <CircleDashed {...quiet} />;
  if (row.state === "review") return <CircleDashed {...quiet} />;
  if (row.state === "queued") return <Circle {...quiet} />;
  if (row.state === "unclear") return <CircleHelp {...quiet} />;
  return row.state === "done" ? <Check size={14} className="text-success" aria-hidden="true" /> : <Terminal {...quiet} />;
}

const PRESSABLE = "transition-colors duration-[120ms] motion-reduce:transition-none hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:-outline-offset-2!";
const LINE = `flex w-full min-h-[30px] items-center gap-2 rounded-lg px-2.5 py-1 text-start text-[13px] leading-[18px] touch:min-h-11 ${PRESSABLE}`;
const QUIET_BUTTON = "ui-button ui-button-sm ui-button-ghost touch:min-h-11!";
const SMALL_BUTTON = "ui-button ui-button-sm shrink-0 touch:min-h-11!";

/** What is opened beside the list, or in its place where there is no room beside it. */
type Opened = { kind: "question"; key: string } | { kind: "said"; key: string } | { kind: "topic"; name: string } | { kind: "stopped"; trouble: OverviewTrouble } | { kind: "state"; state: OverviewState } | { kind: "decisions" } | { kind: "formers" } | { kind: "leftover" };
const idOf = (opened: Opened): string => Object.values(opened).join(":");

interface Asked {
  space: string;
  /** Stands for a worker nobody named, with its terminal's title. */
  spaceName: string;
  agents: readonly ExternalAgentRecord[];
  onOpen: (agent: ExternalAgentRecord) => void;
  /** Whether the answer is on its way; the question tells why not. */
  onReply: (question: OverviewRow, text: string) => boolean;
  onAct: (request: OverviewAction) => Promise<OverviewActionResult>;
  /** Says something to the coordinator as the person; false when it did not go. */
  onSay: (text: string, about?: { leftover: true }) => Promise<boolean>;
}
/** `stopped` outlives the row it is used from, which is gone once that is done. */
type Actions = Asked & { stopped: ReturnType<typeof useStopped> };

const workerOf = (row: OverviewRow, agents: readonly ExternalAgentRecord[]) => agents.find(({ id }) => id === row.worker);
const nameOf = (row: OverviewRow, { agents, spaceName }: Actions) => { const worker = workerOf(row, agents); return row.name || (worker ? compactSidebarRowTitle(worker, spaceName) : ""); };

const WorkerMarks = ({ worker }: { worker: ExternalAgentRecord }) => (
  <span className="flex shrink-0 items-center gap-1.5">
    <AgentBrandIcon program={worker.program} source={worker.source} size={16} title={agentBrandLabel(worker.program, worker.source)} />
    <ArrowUpRight size={14} className="text-ink-secondary rtl:-scale-x-100" aria-hidden="true" />
  </span>
);

/** Resuming, putting away and handing out again, with what came of the last of them. */
function useStopped({ onAct, onSay }: Pick<Asked, "onAct" | "onSay">) {
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<string>();
  const run = async (act: () => Promise<string | undefined>) => {
    setBusy(true);
    setFailure(undefined);
    try { setFailure(await act()); } catch (error) { setFailure(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  };
  const act = (request: OverviewAction) => run(async () => {
    const { failed = [], untold } = await onAct(request);
    return [
      failed.length > 0 && t("externalAgents.coordinator.resumeFailed", { count: failed.length, reason: [...new Set(failed.map(({ reason }) => reason))].join(" ") }),
      untold && t("externalAgents.coordinator.untold"),
    ].filter(Boolean).join(" ") || undefined;
  });
  const say = (text: string, about?: { leftover: true }) => run(async () => (await onSay(text, about) ? undefined : t("externalAgents.coordinator.untold")));
  return { busy, failure, act, say };
}

const goneOf = (rows: readonly OverviewRow[]) => rows.flatMap(({ gone = [] }) => gone);
const resumableOf = (rows: readonly OverviewRow[]) => rows.flatMap(({ resumable = [] }) => resumable);

/** What can be done next about things that stopped for one reason. */
function StoppedButtons({ rows, actions, onLook }: { rows: readonly OverviewRow[]; actions: Actions; onLook?: () => void }) {
  const { busy, act, say } = actions.stopped, resumable = rows.filter((row) => row.resumable), worker = rows.length === 1 ? workerOf(rows[0]!, actions.agents) : undefined;
  const lost = rows.filter((row) => !row.resumable && !row.worker), gone = goneOf(rows);
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {resumable.length > 0 && <button type="button" disabled={busy} title={t("externalAgents.coordinator.resume.hint")} onClick={() => void act({ action: "resume", gone: resumableOf(resumable) })} className={SMALL_BUTTON}>
        {busy ? t("externalAgents.coordinator.working") : rows.length > 1 ? t("externalAgents.coordinator.resume.all", { count: resumable.length }) : t("externalAgents.coordinator.resume")}
      </button>}
      {resumable.length === 0 && lost.length > 0 && <button type="button" disabled={busy} onClick={() => void say(t("externalAgents.coordinator.handOut.message", { names: namesOf(lost) }))} className={SMALL_BUTTON}>{t("externalAgents.coordinator.handOut")}</button>}
      {worker && <button type="button" onClick={() => actions.onOpen(worker)} className={SMALL_BUTTON}>{t("externalAgents.coordinator.lookTerminal")}</button>}
      {onLook && <button type="button" data-opens="" onClick={onLook} className={SMALL_BUTTON}>{t("externalAgents.coordinator.oneByOne")}</button>}
      {gone.length > 0 && <button type="button" disabled={busy} title={t("externalAgents.coordinator.putAway.hint")} onClick={() => void act({ action: "putAway", gone })} className={cn(QUIET_BUTTON, "ms-auto")}>{t("externalAgents.coordinator.putAway")}</button>}
    </div>
  );
}

/** Things that stopped for one reason, said once, with what can be done about them. */
function StoppedCard({ trouble, rows, actions, onLook, open }: { trouble: OverviewTrouble; rows: readonly OverviewRow[]; actions: Actions; onLook: () => void; open: boolean }) {
  const only = rows.length === 1 ? rows[0] : undefined, worker = only && workerOf(only, actions.agents);
  const gone = goneOf(rows).length, unrecorded = gone - resumableOf(rows).length;
  return (
    <li data-stopped={trouble} data-opener={`stopped:${trouble}`} className={cn("rounded-xl bg-ink/[0.03] px-2.5 py-2", open && "ring-1 ring-inset ring-ink/[0.14]")}>
      <div className="flex items-start gap-2">
        <span className="flex h-[18px] w-4 shrink-0 items-center justify-center"><StateIcon row={rows[0]!} working={false} /></span>
        <div className="min-w-0 flex-1 text-[13px] leading-[18px] text-ink">
          {only && <p dir="auto" className="truncate font-medium" title={nameOf(only, actions)}>{nameOf(only, actions)}</p>}
          <p className={cn(only && "text-[12px] leading-4 text-ink-secondary")}>
            {only ? troubleWord(trouble) : t("externalAgents.coordinator.trouble.many", { count: rows.length, reason: troubleWord(trouble) })}
            {gone > 0 && <>{" · "}{unrecorded === 0 ? t("externalAgents.coordinator.talks.all") : unrecorded === gone ? t("externalAgents.coordinator.talks.none") : t("externalAgents.coordinator.talks.some", { count: unrecorded })}</>}
          </p>
          {worker?.statusMessage && trouble === "error" && <p dir="auto" className="line-clamp-2 break-words text-[12px] leading-4 text-ink-tertiary">{worker.statusMessage}</p>}
        </div>
      </div>
      <StoppedButtons rows={rows} actions={actions} {...(only ? {} : { onLook })} />
    </li>
  );
}

/** One thing in the opened part: its name, what is said of it, and what is written below it once asked for. */
function DetailRow({ row, actions, day, said }: { row: OverviewRow; actions: Actions; day?: boolean; /** Why it stopped stands over it already. */ said?: boolean }) {
  const [more, setMore] = useState(false), moreId = useId(), { stopped } = actions;
  const worker = workerOf(row, actions.agents), name = nameOf(row, actions);
  const words = [!said && row.trouble && troubleWord(row.trouble), row.helpers && t("externalAgents.coordinator.worker.helpers", { count: row.helpers }), row.note ?? row.progress].filter(Boolean).join(" · ");
  const hidden = [row.details, ...(row.options ?? []).map((option) => `- ${option}`), worker?.said && plainSaid(worker.said)].filter(Boolean).join("\n");
  const body = (
    <>
      <span className="flex h-[18px] w-4 shrink-0 items-center justify-center"><StateIcon row={row} working={worker?.attention === "working"} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span dir="auto" className="min-w-0 flex-1 break-words font-medium text-ink">{name}</span>
          {day && row.at && <time dateTime={row.at} className="shrink-0 text-[12px] text-ink-tertiary tabular-nums">{dayWord(row.at)}</time>}
          {worker && <WorkerMarks worker={worker} />}
        </span>
        {words && <span dir="auto" className={cn("block text-[12px] leading-4 text-ink-tertiary", more ? "break-words" : "line-clamp-2")}>{words}</span>}
      </span>
    </>
  );
  const layout = "flex min-w-0 flex-1 items-start gap-2 rounded-lg px-1.5 py-1 text-start text-[13px] leading-[18px] touch:min-h-11";
  return (
    <li>
      <div className={cn("flex", row.gone ? "items-center" : "items-start")}>
        {worker ? <button type="button" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => actions.onOpen(worker)} className={cn(layout, PRESSABLE)}>{body}</button> : <div className={layout}>{body}</div>}
        {row.gone && <>
          {row.resumable ? <button type="button" disabled={stopped.busy} onClick={() => void stopped.act({ action: "resume", gone: row.resumable! })} className={QUIET_BUTTON}>{t("externalAgents.coordinator.resume")}</button>
            : <button type="button" disabled={stopped.busy} title={t("externalAgents.coordinator.handOut")} onClick={() => void stopped.say(t("externalAgents.coordinator.handOut.message", { names: name }))} className={QUIET_BUTTON}>{t("externalAgents.coordinator.handOut.short")}</button>}
          <button type="button" disabled={stopped.busy} aria-label={`${t("externalAgents.coordinator.putAway")}: ${name}`} title={t("externalAgents.coordinator.putAway")} onClick={() => void stopped.act({ action: "putAway", gone: row.gone! })} className="ui-icon-button ui-button-ghost size-7! touch:size-11!"><X size={14} aria-hidden="true" /></button>
        </>}
        {hidden && (
          <button type="button" aria-expanded={more} aria-controls={more ? moreId : undefined} aria-label={t("externalAgents.coordinator.more", { name })} title={t("externalAgents.coordinator.more", { name })} onClick={() => setMore(!more)}
            className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-tertiary touch:size-11", PRESSABLE)}>
            <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", more && "rotate-90 rtl:-rotate-90")} />
          </button>
        )}
      </div>
      {more && <p id={moreId} dir="auto" className="whitespace-pre-line break-words pb-2 pe-2 ps-[30px] text-[13px] leading-[18px] text-ink-secondary">{hidden}</p>}
    </li>
  );
}

const dayWord = (day: string) => new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" }).format(new Date(`${day}T00:00`));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-2 first:mt-0"><h4 className="px-1.5 pb-0.5 text-[12px] font-medium leading-4 text-ink-tertiary">{title}</h4>{children}</section>;
}
type RowsShown = { rows: readonly OverviewRow[]; actions: Actions; day?: boolean; said?: boolean };
const Rows = ({ rows, ...shown }: RowsShown) => <ul className="flex flex-col">{rows.map((row) => <DetailRow key={row.key} row={row} {...shown} />)}</ul>;
const topicWord = (name: string) => name || t("externalAgents.coordinator.topic.none");

/** Rows under a heading for each `part` they have, in the order they come. */
function Parted({ rows, part, word, ...shown }: RowsShown & { part: (row: OverviewRow) => string; word: (part: string) => string }) {
  const parts = Map.groupBy(rows, part);
  if (parts.size === 1 && parts.has("")) return <Rows rows={rows} {...shown} />;
  return <>{[...parts].map(([name, group]) => <Section key={name} title={`${word(name)} · ${group.length}`}><Rows rows={group} {...shown} /></Section>)}</>;
}

const byTopic = { part: ({ topic = "" }: OverviewRow) => topic, word: topicWord };
const byState = { part: ({ state }: OverviewRow) => state, word: (state: string) => stateWord(state as OverviewState) };
const byDay = { part: ({ at = "" }: OverviewRow) => at, word: (at: string) => (at ? dayWord(at) : t("externalAgents.coordinator.done.noDay")) };

const Decisions = ({ decisions }: { decisions: readonly string[] }) => (
  <ul className="flex list-disc flex-col gap-1.5 py-1 pe-1.5 ps-6 marker:text-ink-tertiary">
    {decisions.map((decision, index) => <li key={`${index}-${decision}`} dir="auto" className="break-words text-[13px] leading-[18px] text-ink-secondary">{decision}</li>)}
  </ul>
);

/** What is done: what the person has not looked at yet, then the rest by what it is part of or by day, then what the coordinator has moved out of its list. */
function Done({ rows, archived, lead, actions }: { rows: readonly OverviewRow[]; archived: number; lead: string; actions: Actions }) {
  const [by, setBy] = useState<"topic" | "day">("topic"), [old, setOld] = useState<ArchivedOverview | "failed">();
  const fresh = useRef(new Set(rows.filter((row) => row.fresh).map(({ key }) => key))).current, { onAct } = actions;
  useEffect(() => { if (fresh.size) void onAct({ action: "seen", keys: [...fresh] }).catch(() => { /* still told of next time */ }); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, for what was there when it was opened
  const isFresh = (row: OverviewRow) => fresh.has(row.key), looked = rows.filter((row) => !isFresh(row));
  const parted = (list: readonly OverviewRow[]) => by === "topic" ? <Parted rows={list} actions={actions} day {...byTopic} />
    : <Parted rows={list.toSorted((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))} actions={actions} {...byDay} />;
  const look = () => { api<ArchivedOverview>(`/api/external-agents/${encodeURIComponent(lead)}/overview?archived=1`).then(setOld, () => setOld("failed")); };
  return (
    <>
      <div className="mb-2"><Segmented attr="data-done-by" label={t("externalAgents.coordinator.done.by")} value={by} onChange={setBy} options={[{ value: "topic", label: t("externalAgents.coordinator.done.byTopic") }, { value: "day", label: t("externalAgents.coordinator.done.byDay") }]} /></div>
      {fresh.size > 0 && <Section title={t("externalAgents.coordinator.done.fresh", { count: fresh.size })}><Rows rows={rows.filter(isFresh)} actions={actions} day /></Section>}
      {looked.length > 0 && parted(looked)}
      {archived > 0 && (
        <div className="mt-3 border-t border-hairline pt-2">
          {old === undefined ? <button type="button" onClick={look} className={cn(LINE, "px-1.5 text-ink-secondary")}>{t("externalAgents.coordinator.archived", { count: archived })}<ChevronRight size={12} aria-hidden="true" className="ms-auto shrink-0 text-ink-tertiary rtl:-scale-x-100" /></button>
            : old === "failed" ? <AskError>{t("externalAgents.coordinator.archived.failed")}</AskError>
              : <><h4 className="px-1.5 pb-1 text-[13px] font-medium leading-[18px] text-ink">{t("externalAgents.coordinator.archived", { count: archived })}</h4>{parted(old.rows)}{old.decisions.length > 0 && <Section title={t("externalAgents.coordinator.decisions")}><Decisions decisions={old.decisions} /></Section>}</>}
        </div>
      )}
    </>
  );
}

/** A question with everything the coordinator wrote to it, its choices, and room for the person's own words. */
function Question({ row, actions, onReply }: { row: PageRow; actions: Actions; onReply: (text: string) => void }) {
  const { answer, ...question } = row, { name, options = [] } = question;
  return (
    <div className="px-1.5">
      <p dir="auto" className="break-words text-[15px] font-semibold leading-[22px] text-ink">{name}</p>
      {(row.topic || row.note) && <p dir="auto" className="break-words text-[12px] leading-4 text-ink-tertiary">{[row.topic, row.note].filter(Boolean).join(" · ")}</p>}
      {row.details && <p dir="auto" className="mt-2 whitespace-pre-line break-words text-[13px] leading-[18px] text-ink">{row.details}</p>}
      <div className="mt-3 flex flex-col gap-1.5">
        {options.length > 0 && <AskChoices label={name} choices={options.map((label) => ({ label }))} onPick={onReply} />}
        <AskReply label={name} placeholder={t("question.answerPlaceholder")} color={undefined} value={answer?.draft ?? ""} onChange={(draft) => updateCoordinatorAnswer(actions.space, question, { draft })} onSend={onReply} />
        {answer?.failed && <AskError>{answer.reason ?? t(answer.failed === "blocked" ? "externalAgents.coordinator.answerBlocked" : "ask.error")}</AskError>}
      </div>
    </div>
  );
}

/** Up to this many things being done have room for a line of what their worker last said. */
const FEW = 6;
const FIRST_CONTROL = "[data-ask-choice]:not(:disabled), textarea:not(:disabled), button:not(:disabled)";

export function Overview({ overview, rows, formers, lead, within = false, className, ...asked }: {
  overview: CoordinatorOverview; rows: readonly PageRow[]; formers: readonly FormerCoordinator[]; lead: string; /** What is opened takes the list's place: there is no room beside it. */ within?: boolean; className?: string;
} & Asked) {
  const { space, agents, onOpen, onReply } = asked;
  const { doingFolded } = useCoordinatorFolds(space);
  const [opened, setOpened] = useState<Opened | null>(null);
  const root = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), doingId = useId(), detailId = useId();
  const main = useStopped(asked), actions: Actions = { ...asked, stopped: main };
  const of = (state: OverviewState) => rows.filter((row) => row.state === state);
  const decide = of("decide"), questions = decide.filter(({ asks }) => asks), stopped = of("stopped"), doing = of("doing"), done = of("done");
  const { topics, leftover, decisions, archived = 0 } = overview;
  const at = opened?.kind === "question" ? questions.findIndex(({ key }) => key === opened.key) : -1;
  const shown = opened?.kind === "question" && at < 0 ? null : opened;
  const shownId = shown && idOf(shown);

  const focusOpener = (id: string) => requestAnimationFrame(() => {
    const opener = root.current?.querySelector<HTMLElement>(`[data-opener="${CSS.escape(id)}"]`);
    (opener?.matches("button") ? opener : opener?.querySelector<HTMLElement>("[data-opens]"))?.focus();
  });
  const close = () => { if (shownId) focusOpener(shownId); setOpened(null); };
  usePopoverDismiss(shown !== null && !within, root, () => setOpened(null));
  useEffect(() => {
    if (!shownId) return;
    const to = shownId.startsWith("question:") ? body.current?.querySelector<HTMLElement>(FIRST_CONTROL) : body.current;
    (to ?? body.current)?.focus({ preventScroll: true });
    body.current?.scrollTo?.({ top: 0 });
  }, [shownId]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !shown || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    close();
  };
  const toggle = (next: Opened) => { if (shownId === idOf(next)) close(); else setOpened(next); };
  const opens = (next: Opened) => ({ "data-opener": idOf(next), "data-opens": "", "aria-expanded": shownId === idOf(next), "aria-controls": shownId === idOf(next) ? detailId : undefined, onClick: () => toggle(next) });
  const isOpen = (next: Opened) => shownId === idOf(next) && "bg-ink/[0.08]";

  const reply = (question: PageRow, text: string) => {
    const { answer: _answer, ...asked } = question;
    if (!onReply(asked, text)) return;
    const next = questions[at + 1] ?? questions.find(({ key }) => key !== question.key);
    setOpened(next ? { kind: "question", key: next.key } : null);
    if (!next) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("button")?.focus());
  };

  const decideRow = (row: PageRow) => {
    const worker = row.asks ? undefined : workerOf(row, agents), name = nameOf(row, actions), next: Opened = { kind: "question", key: row.key };
    return (
      <li key={row.key} data-row={row.key}>
        <button type="button" title={worker ? t("externalAgents.coordinator.openTerminal", { name }) : name} {...(row.asks ? opens(next) : { onClick: () => worker && onOpen(worker) })} className={cn(LINE, row.asks && isOpen(next))}>
          <span className="flex w-4 shrink-0 justify-center"><StateIcon row={row} working={false} /></span>
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate font-medium text-ink">{name}</span>
            {!row.asks && <span className="block text-[12px] leading-4 text-ink-secondary">{t("externalAgents.coordinator.worker.waiting")}</span>}
          </span>
          {row.answer?.failed || row.undelivered ? <span role="alert" className="shrink-0 text-[12px] text-danger">{t(row.answer?.failed ? "externalAgents.coordinator.notSent" : "externalAgents.coordinator.undelivered")}</span>
            : row.answer?.draft ? <span className="shrink-0 text-[12px] text-ink-tertiary">{t("externalAgents.coordinator.writing")}</span> : null}
          {worker && <WorkerMarks worker={worker} />}
        </button>
      </li>
    );
  };
  const now = decide.filter(({ later }) => !later), later = decide.filter((row) => row.later);

  const doingRow = (row: PageRow) => {
    const worker = workerOf(row, agents), name = nameOf(row, actions), next: Opened = { kind: "said", key: row.key };
    const helpers = row.helpers ? t("externalAgents.coordinator.worker.helpers", { count: row.helpers }) : undefined;
    const words = <><span className="flex w-4 shrink-0 justify-center"><StateIcon row={row} working={worker?.attention === "working"} /></span><span className="min-w-0 flex-1"><span dir="auto" className="block truncate font-medium text-ink">{name}</span>{row.progress && doing.length <= FEW && <span data-worker-progress="" dir="auto" className="block truncate text-[12px] leading-4 text-ink-tertiary">{row.progress}</span>}</span>{helpers && <span title={helpers} className="shrink-0 text-[12px] text-ink-tertiary tabular-nums">+{row.helpers}<span className="sr-only"> {helpers}</span></span>}{worker && <WorkerMarks worker={worker} />}</>;
    return (
      <li key={row.key} data-row={row.key} className="flex items-stretch">
        {worker ? <button type="button" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => onOpen(worker)} className={cn(LINE, "min-w-0 flex-1")}>{words}</button> : <div className={cn(LINE, "hover:bg-transparent")}>{words}</div>}
        {worker?.said && <button type="button" {...opens(next)} title={t("externalAgents.coordinator.said")} aria-label={`${t("externalAgents.coordinator.said")}: ${name}`} className={cn("flex w-8 shrink-0 items-center justify-center rounded-lg text-ink-tertiary touch:w-11", PRESSABLE, isOpen(next))}><MessageSquareText size={14} aria-hidden="true" /></button>}
      </li>
    );
  };
  const topicCounts = ({ doing: working, stuck, done: finished }: OverviewTopic) => (
    <span className="block text-[12px] leading-4 text-ink-tertiary tabular-nums">
      {stuck > 0 && <><span className="font-medium text-warning">{t("externalAgents.coordinator.topic.stuck", { count: stuck })}</span>{(working > 0 || finished > 0) && " · "}</>}
      {[working > 0 && t("externalAgents.coordinator.topic.doing", { count: working }), finished > 0 && t("externalAgents.coordinator.topic.done", { count: finished })].filter(Boolean).join(" · ")}
    </span>
  );

  /** A group in one line: its name, how many, and a word of what is in it. */
  const line = (next: Opened, label: string, count: number, hint?: ReactNode, isThere = count > 0) => isThere && (
    <button key={idOf(next)} type="button" {...opens(next)} className={cn(LINE, isOpen(next))}>
      <span className="shrink-0 text-ink-secondary">{label} <span className="tabular-nums">{count}</span></span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-[12px] text-ink-tertiary">{hint}</span>
      <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
    </button>
  );
  const stateLine = (state: OverviewState) => { const group = of(state); return line({ kind: "state", state }, stateWord(state), group.length, group[0] && nameOf(group[0], actions)); };
  const fresh = done.filter((row) => row.fresh).length;

  const troubles = [...Map.groupBy(stopped, ({ trouble }) => trouble!)];
  const heading = "flex min-h-7 items-center px-2.5 text-[12px] font-medium leading-4 text-ink-tertiary";
  const undone = leftover?.rows.filter(isUndone) ?? [], leftParts = leftover && [
    [undone.filter(({ asks }) => asks).length, "asked"], [undone.filter(({ state }) => state === "stopped").length, "stopped"], [undone.filter(({ asks, state }) => !asks && state !== "stopped").length, "other"],
  ] as const;
  const leftButtons = leftover && (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {leftover.carriedOn ? <span className="text-[12px] leading-4 text-ink-secondary">{t("externalAgents.coordinator.leftover.told")}</span>
        : <button type="button" disabled={main.busy} title={t("externalAgents.coordinator.leftover.carryOn.hint")} onClick={() => void main.say(t("externalAgents.coordinator.leftover.message"), { leftover: true })} className={SMALL_BUTTON}>{t("externalAgents.coordinator.leftover.carryOn")}</button>}
      <button type="button" disabled={main.busy} title={t("externalAgents.coordinator.putAway.hint")} onClick={() => { void main.act({ action: "putAway" }); if (shown?.kind === "leftover") close(); }} className={cn(QUIET_BUTTON, "ms-auto")}>{t("externalAgents.coordinator.putAway")}</button>
    </div>
  );

  const detail = ((): { title: string; content: ReactNode } | null => {
    if (!shown) return null;
    if (shown.kind === "question") return { title: `${stateWord("decide")} ${at + 1}/${questions.length}`, content: <Question key={questions[at]!.name} row={questions[at]!} actions={actions} onReply={(text) => reply(questions[at]!, text)} /> };
    if (shown.kind === "said") {
      const row = rows.find(({ key }) => key === shown.key), worker = row && workerOf(row, agents);
      return row && worker?.said ? { title: t("externalAgents.coordinator.said"), content: <div className="px-1.5"><p dir="auto" className="break-words text-[15px] font-semibold leading-[22px] text-ink">{nameOf(row, actions)}</p><p data-worker-said="" dir="auto" className="mt-1 whitespace-pre-line break-words text-[13px] leading-[18px] text-ink">{plainSaid(worker.said)}</p></div> } : null;
    }
    if (shown.kind === "topic") return { title: topicWord(shown.name), content: <Parted rows={rows.filter((row) => (row.topic ?? "") === shown.name && (shown.name || row.state === "doing" || row.state === "stopped" || (row.state === "decide" && !row.asks)))} actions={actions} {...byState} /> };
    if (shown.kind === "stopped") return { title: `${troubleWord(shown.trouble)} ${stopped.filter(({ trouble }) => trouble === shown.trouble).length}`, content: <Parted said rows={stopped.filter(({ trouble }) => trouble === shown.trouble)} actions={actions} {...byTopic} /> };
    if (shown.kind === "decisions") return { title: `${t("externalAgents.coordinator.decisions")} ${decisions.length}`, content: <Decisions decisions={decisions.toReversed()} /> };
    if (shown.kind === "formers") return { title: t("externalAgents.handover.formers"), content: <FormerCoordinators formers={formers} /> };
    if (shown.kind === "leftover") return leftover ? { title: t("externalAgents.coordinator.leftover", { count: undone.length }), content: <>{leftButtons}<div className="mt-2"><Parted rows={leftover.rows} actions={actions} {...byState} /></div>{leftover.decisions.length > 0 && <Section title={t("externalAgents.coordinator.decisions")}><Decisions decisions={leftover.decisions} /></Section>}</> } : null;
    const group = of(shown.state);
    if (!group.length && !(shown.state === "done" && archived > 0)) return null;
    return { title: `${stateWord(shown.state)} ${group.length}`, content: shown.state === "done" ? <Done key={lead} rows={group} archived={archived} lead={lead} actions={actions} /> : <Parted rows={group} actions={actions} {...byTopic} /> };
  })();
  const isEmpty = shown !== null && detail === null;
  useEffect(() => { if (isEmpty) setOpened(null); }, [isEmpty]);
  const list = (
    <div hidden={within && detail !== null} className="flex flex-col px-3 py-2">
      {overview.goal && <h2 dir="auto" title={overview.goal} className="mb-1.5 line-clamp-2 break-words px-2.5 text-[15px] font-semibold leading-5 text-ink">{overview.goal}</h2>}
      {leftover && (
        <section data-leftover="" className="mb-2 rounded-xl bg-ink/[0.03] px-2.5 py-2">
          <button type="button" {...opens({ kind: "leftover" })} className={cn(LINE, "-mx-1.5 w-[calc(100%+12px)] px-1.5", isOpen({ kind: "leftover" }))}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{t("externalAgents.coordinator.leftover", { count: undone.length })}</span>
              <span className="block truncate text-[12px] leading-4 text-ink-tertiary">{leftParts!.filter(([count]) => count > 0).map(([count, what]) => what === "asked" ? t("externalAgents.coordinator.leftover.asked", { count }) : what === "stopped" ? t("externalAgents.coordinator.leftover.stopped", { count }) : t("externalAgents.coordinator.leftover.other", { count })).join(" · ")}</span>
            </span>
            <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
          </button>
          {leftButtons}
        </section>
      )}
      {main.failure && <div className="px-2.5 pb-2"><AskError>{main.failure}</AskError></div>}
      {rows.length === 0 && !leftover && !overview.unread && <p className="px-2.5 pt-0.5 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.noTasks")}</p>}
      {decide.length > 0 && (
        <section data-group="decide" className="mb-2 rounded-xl bg-success/10 py-1 ring-1 ring-inset ring-success/30">
          <h3 className="flex min-h-7 items-center px-2.5 text-[13px] font-semibold leading-[18px] text-ink"><span>{stateWord("decide")} <span className="tabular-nums">{decide.length}</span></span></h3>
          {now.length > 0 && <ul>{now.map(decideRow)}</ul>}
          {later.length > 0 && <><p className="px-2.5 pb-0.5 pt-1.5 text-[12px] leading-4 text-ink-secondary">{t("externalAgents.coordinator.later", { count: later.length })}</p><ul>{later.map(decideRow)}</ul></>}
        </section>
      )}
      {stopped.length > 0 && (
        <section data-group="stopped" className="mb-1">
          <h3 className={heading}><span>{stateWord("stopped")} <span className="tabular-nums">{stopped.length}</span></span></h3>
          <ul className="flex flex-col gap-1.5">{troubles.map(([trouble, group]) => <StoppedCard key={trouble} trouble={trouble} rows={group} actions={actions} open={shownId === `stopped:${trouble}`} onLook={() => toggle({ kind: "stopped", trouble })} />)}</ul>
        </section>
      )}
      {doing.length > 0 && (
        <section data-group="doing" className="mb-1">
          <h3><button type="button" aria-expanded={!doingFolded} aria-controls={doingId} onClick={() => foldCoordinatorDoing(space, !doingFolded)} className={cn(heading, "w-full gap-1 rounded-lg touch:min-h-11", PRESSABLE)}>
            <span>{stateWord("doing")} <span className="tabular-nums">{doing.length}</span></span>
            <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", !doingFolded && "rotate-90 rtl:-rotate-90")} />
          </button></h3>
          <ul id={doingId} hidden={doingFolded}>
            {topics ? topics.map((topic) => (
              <li key={topic.name}><button type="button" {...opens({ kind: "topic", name: topic.name })} className={cn(LINE, isOpen({ kind: "topic", name: topic.name }))}>
                <span className="min-w-0 flex-1"><span dir="auto" className="block truncate font-medium text-ink">{topicWord(topic.name)}</span>{topicCounts(topic)}</span>
                <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
              </button></li>
            )) : doing.map(doingRow)}
          </ul>
        </section>
      )}
      {(["review", "install", "unclear", "queued"] as const).map(stateLine)}
      {line({ kind: "state", state: "done" }, stateWord("done"), done.length, fresh > 0 && <span className="font-medium text-success">{t("externalAgents.coordinator.done.fresh", { count: fresh })}</span>, done.length + archived > 0)}
      {line({ kind: "decisions" }, t("externalAgents.coordinator.decisions"), decisions.length, decisions.at(-1))}
      {stateLine("other")}
      {line({ kind: "formers" }, t("externalAgents.handover.formers"), formers.length)}
      {overview.putAway && (
        <p className="flex items-center gap-2 px-2.5 pt-1 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.putAway.done", { time: formatTime(Date.parse(overview.putAway)) })}
          <button type="button" disabled={main.busy} onClick={() => void main.act({ action: "putBack" })} className={QUIET_BUTTON}>{t("externalAgents.coordinator.putBack")}</button></p>
      )}
      {(overview.unread || (overview.writtenAt && rows.length > 0)) && (
        <p data-list-written="" className="px-2.5 pt-2 text-[12px] leading-4 text-ink-tertiary">
          {overview.unread ? t("externalAgents.coordinator.unread") : t("externalAgents.coordinator.writtenAt", { time: formatTime(Date.parse(overview.writtenAt!)) })}
        </p>
      )}
    </div>
  );

  const step = (by: 1 | -1) => { const next = questions[at + by]; if (next) setOpened({ kind: "question", key: next.key }); };
  const icon = "ui-icon-button ui-button-ghost size-7! touch:size-11!";

  return (
    <div ref={root} onKeyDown={onKeyDown} className={cn("relative", className)}>
      <div className={cn(!within && "h-full overflow-y-auto")}>{list}</div>
      {detail && (
        <div id={detailId} role="dialog" aria-label={detail.title} data-overview-detail={shownId}
          className={cn("flex flex-col", !within && "popover-surface absolute end-full top-2 z-20 me-2 max-h-[calc(100%-16px)] w-[384px] rounded-xl border border-hairline/50 bg-menu animate-pop-in motion-reduce:animate-none")}>
          <div className={cn("flex h-10 shrink-0 items-center gap-1 ps-3 pe-1.5", within && "sticky top-0 z-10 bg-menu touch:h-12")}>
            {within && <button type="button" onClick={close} className={cn(QUIET_BUTTON, "-ms-1.5")}><ChevronLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />{t("externalAgents.coordinator.backToList")}</button>}
            <h3 dir="auto" className="min-w-0 flex-1 truncate text-[12px] font-medium leading-4 text-ink-secondary tabular-nums">{detail.title}</h3>
            {shown?.kind === "question" && questions.length > 1 && <>
              <button type="button" disabled={at === 0} aria-label={t("externalAgents.coordinator.question.previous")} title={t("externalAgents.coordinator.question.previous")} onClick={() => step(-1)} className={icon}><ChevronLeft size={16} aria-hidden="true" className="rtl:-scale-x-100" /></button>
              <button type="button" disabled={at === questions.length - 1} onClick={() => step(1)} className={QUIET_BUTTON}>{t("externalAgents.coordinator.question.next")}<ChevronRight size={14} aria-hidden="true" className="rtl:-scale-x-100" /></button>
            </>}
            {!within && <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={close} className={icon}><X size={16} aria-hidden="true" /></button>}
          </div>
          <div ref={body} tabIndex={-1} className="min-h-0 overflow-y-auto px-1.5 pb-3 outline-none!">{within && main.failure && <AskError>{main.failure}</AskError>}{detail.content}</div>
        </div>
      )}
    </div>
  );
}
