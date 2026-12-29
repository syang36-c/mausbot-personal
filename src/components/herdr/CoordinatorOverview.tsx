import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, CircleAlert, X } from "lucide-react";
import { AskError } from "@/components/AskCard";
import type { PreviewImage } from "@/components/AttachmentPreview";
import { AskNow, type PageRow } from "@/components/herdr/CoordinatorAsk";
import { Bullets, dayWord, DetailSection, GRID, JobDetail, JobRow, stepWord, timesBack } from "@/components/herdr/CoordinatorJob";
import { itemOf, nameOf, PRESSABLE, QUIET_BUTTON, SMALL_BUTTON, StoppedCard, useStopped, workerOf, type Desk } from "@/components/herdr/CoordinatorStopped";
import { FormerCoordinators } from "@/components/herdr/FormerCoordinators";
import { StatusMark } from "@/components/StatusMark";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { formatTime } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import type { CoordinatorAnswer } from "@/lib/coordinator-answers";
import { openCoordinatorTopics, useOpenTopics } from "@/lib/coordinator-topics";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { OVERVIEW_STEPS, type ArchivedOverview, type CoordinatorOverview, type OverviewAction, type OverviewActionResult, type OverviewRow, type OverviewState, type OverviewTrouble } from "../../../shared/coordinator-overview";
import type { FormerCoordinator } from "../../../shared/external-agents";

/** The server's rows as this person sees them: without the questions they answered a moment ago, with those they were still writing to. */
export function pageRows({ rows, leftover }: CoordinatorOverview, answers: Readonly<Record<string, CoordinatorAnswer>>): PageRow[] {
  const isKnown = (name: string) => [...rows, ...leftover?.rows ?? []].some((row) => row.asks && row.name === name);
  const left = Object.values(answers).filter(({ sent, task }) => sent === undefined && !isKnown(task.name))
    .map((answer): PageRow => ({ ...answer.task, state: "decide", asks: true, note: t("externalAgents.coordinator.question.gone"), answer }));
  return [...left, ...rows.flatMap((row): PageRow[] => (!row.asks ? [row] : answers[row.name]?.sent !== undefined ? [] : [{ ...row, answer: answers[row.name] }]))];
}

const isUndone = ({ state }: OverviewRow) => state !== "done" && state !== "other";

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

/** What is opened beside the list, or in its place where there is no room beside it; `from` is where it goes back to. */
type Group = { kind: "done" | "decisions" | "formers" | "leftover" | "other" } | { kind: "stopped"; trouble: OverviewTrouble };
type Opened = Group | { kind: "job"; key: string; from?: Group };
const idOf = (opened: Opened): string => (opened.kind === "job" ? `job:${opened.key}` : opened.kind === "stopped" ? `stopped:${opened.trouble}` : opened.kind);

/** Up to this many things stand open, whatever they are part of. */
const FEW = 12;
const LINE = cn(GRID, "min-h-[30px] rounded-lg text-start text-[13px] leading-[18px] text-ink-secondary touch:min-h-11", PRESSABLE);
const LISTED = `-mx-2 flex min-h-7 w-[calc(100%+16px)] items-center gap-2 rounded-lg px-2 text-start text-[13px] leading-[18px] text-ink touch:min-h-11 ${PRESSABLE}`;
const Go = ({ isOpen = false }: { isOpen?: boolean }) => <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 justify-self-center text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", isOpen && "rotate-90 rtl:-rotate-90")} />;
const topicWord = (name: string) => name || t("externalAgents.coordinator.topic.none");
const byTopic = (rows: readonly OverviewRow[]) => Map.groupBy(rows, ({ topic = "" }) => topic);

export function Overview({ overview, rows, formers, within = false, looking, className, readFailed = false, onRetry, onReply, onAct, onSay, onPicture, ...asked }: {
  overview: CoordinatorOverview; rows: readonly PageRow[]; formers: readonly FormerCoordinator[]; /** What is opened takes the list's place: there is no room beside it. */ within?: boolean; className?: string;
  readFailed?: boolean; onRetry?: () => void;
  /** A picture stands over the page. */ looking: boolean; onPicture: (pictures: PreviewImage[], at: number) => void;
  /** Whether the answer is on its way; the question tells why not. */ onReply: (question: OverviewRow, text: string) => boolean;
  onAct: (request: OverviewAction) => Promise<OverviewActionResult>; /** Says something to the coordinator as the person; false when it did not go. */ onSay: (text: string, about?: { leftover: true }) => Promise<boolean>;
} & Pick<Desk, "lead" | "space" | "spaceName" | "agents" | "onOpen">) {
  const { lead, space } = asked, { leftover, decisions, archived = 0, items = [] } = overview;
  const [opened, setOpened] = useState<Opened | null>(null), [old, setOld] = useState<ArchivedOverview | "failed">(), [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [turn, setTurn] = useState<{ key: string | undefined; at: number }>({ key: undefined, at: 0 }), [focus, setFocus] = useState(0);
  const root = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), detailId = useId(), headId = useId();
  const main = useStopped({ onAct, onSay }), desk: Desk = { ...asked, items, stopped: main };
  const openTopics = useOpenTopics(space);
  const waiting = rows.filter(({ state }) => state === "decide"), stopped = rows.filter(({ state }) => state === "stopped"), done = rows.filter(({ state }) => state === "done"), others = rows.filter(({ state }) => state === "other"), undone = rows.filter(isUndone);

  // The question in front stays there as others come and go around it; the one after it follows once it is gone.
  const found = waiting.findIndex(({ key }) => key === turn.key), at = found >= 0 ? found : Math.min(turn.at, waiting.length - 1), frontKey = waiting[at]?.key;
  if (waiting.length > 0 && (turn.key !== frontKey || turn.at !== at)) setTurn({ key: frontKey, at });

  const everything = [...rows, ...leftover?.rows ?? [], ...(typeof old === "object" ? old.rows : [])];
  const focusOpener = (id: string) => requestAnimationFrame(() => {
    const opener = root.current?.querySelector<HTMLElement>(`[data-opener="${CSS.escape(id)}"]`);
    (opener?.matches("button") ? opener : opener?.querySelector<HTMLElement>("[data-opens]"))?.focus();
  });
  const shownId = opened && idOf(opened), from = opened?.kind === "job" ? opened.from : undefined;
  const close = () => { if (opened) focusOpener(idOf(from ?? opened)); setOpened(null); };
  usePopoverDismiss(opened !== null && !within && !looking, root, () => setOpened(null));
  useEffect(() => {
    if (!shownId) return;
    body.current?.focus({ preventScroll: true });
    body.current?.scrollTo?.({ top: 0 });
  }, [shownId]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !opened || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    close();
  };
  const toggle = (next: Opened) => {
    if (shownId === idOf(next)) return close();
    if (next.kind === "done") {
      const keys = done.filter((row) => row.fresh).map(({ key }) => key);
      setFresh(new Set(keys));
      if (keys.length) void onAct({ action: "seen", keys }).catch(() => { /* still told of next time */ });
    }
    setOpened(next);
  };
  const opens = (next: Opened) => ({ "data-opener": idOf(next), "aria-expanded": shownId === idOf(next), "aria-controls": shownId === idOf(next) ? detailId : undefined, onClick: () => toggle(next) });
  const isOpen = (next: Opened) => shownId === idOf(next) && "bg-ink/[0.09]";
  const bringUp = (row: OverviewRow) => { setTurn({ key: row.key, at: 0 }); setOpened(null); setFocus(focus + 1); };
  const reply = (question: OverviewRow, text: string) => {
    if (!onReply(question, text)) return false;
    if (waiting.length > 1) setFocus(focus + 1);
    else requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("button")?.focus());
    return true;
  };

  const jobRow = (row: PageRow) => {
    const next: Opened = { kind: "job", key: row.key };
    return row.state === "decide" ? <JobRow key={row.key} row={row} desk={desk} isOpen={false} onClick={() => bringUp(row)} note={row.answer?.failed ? t("externalAgents.coordinator.notSent") : row.undelivered ? t("externalAgents.coordinator.undelivered") : undefined} />
      : <JobRow key={row.key} row={row} desk={desk} isOpen={shownId === idOf(next)} {...opens(next)} />;
  };
  const topics = [...byTopic(undone)].sort(([a, one], [b, other]) => Number(!a) - Number(!b) || other.length - one.length || a.localeCompare(b));
  const names = topics.map(([name]) => name), isPlain = names.length === 1 && !names[0], isFew = undone.length <= FEW, isAllOpen = names.every((name) => openTopics.includes(name));
  const topicRow = (name: string, group: readonly PageRow[]) => {
    const back = group.reduce((sum, row) => sum + timesBack(row, desk), 0), isUnfolded = openTopics.includes(name);
    const cells = (
      <>
        <span dir="auto" title={topicWord(name)} className="truncate font-medium text-ink">{topicWord(name)}</span>
        <span className="pe-1 text-center text-[12px] text-ink-secondary tabular-nums">{back > 0 && <>{back}<span className="sr-only"> {t("externalAgents.coordinator.back")}</span></>}</span>
        {OVERVIEW_STEPS.map((step) => {
          const here = group.filter((row) => row.step === step), hasStopped = here.some(({ state }) => state === "stopped");
          return (
            <span key={step} className={cn("flex items-center justify-center gap-[3px] text-[12px] tabular-nums", here.some(({ state }) => state === "decide") ? "font-semibold text-success" : "text-ink")}>
              {hasStopped && <><CircleAlert size={12} className="text-warning" aria-hidden="true" /><span className="sr-only">{t("externalAgents.coordinator.state.stopped")} </span></>}
              {here.length > 0 && <>{here.length}<span className="sr-only"> {stepWord(step)}</span></>}
            </span>
          );
        })}
      </>
    );
    return isFew ? <div className={cn(GRID, "h-8 text-[13px] leading-[18px]")}>{cells}</div> : (
      <button type="button" data-topic={name} aria-expanded={isUnfolded} onClick={() => openCoordinatorTopics(space, isUnfolded ? openTopics.filter((each) => each !== name) : [...openTopics, name])}
        className={cn(GRID, "min-h-8 rounded-lg text-start text-[13px] leading-[18px] touch:min-h-11", PRESSABLE)}>{cells}<Go isOpen={isUnfolded} /></button>
    );
  };

  /** A group in one line, with its count under the last step. */
  const line = (next: Group, label: string, count: number, hint?: ReactNode, isThere = count > 0) => isThere && (
    <button key={idOf(next)} type="button" {...opens(next)} className={cn(LINE, isOpen(next))}>
      <span className="col-span-6 min-w-0 truncate">{label}{hint}</span>
      <span className="text-center text-[12px] tabular-nums">{count}</span>
      <Go />
    </button>
  );
  const freshCount = done.filter((row) => row.fresh).length;
  const left = leftover?.rows.filter(isUndone) ?? [];
  const leftButtons = leftover && (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {leftover.carriedOn ? <span className="text-[12px] leading-4 text-ink-secondary">{t("externalAgents.coordinator.leftover.told")}</span>
        : <button type="button" disabled={main.busy} title={t("externalAgents.coordinator.leftover.carryOn.hint")} onClick={() => void main.say(t("externalAgents.coordinator.leftover.message"), { leftover: true })} className={SMALL_BUTTON}>{t("externalAgents.coordinator.leftover.carryOn")}</button>}
      <button type="button" disabled={main.busy} title={t("externalAgents.coordinator.putAway.hint")} onClick={() => { void main.act({ action: "putAway" }); if (opened?.kind === "leftover") close(); }} className={cn(QUIET_BUTTON, "ms-auto")}>{t("externalAgents.coordinator.putAway")}</button>
    </div>
  );

  /** Rows by what they are part of, each to be looked at more closely. */
  const listed = (group: readonly OverviewRow[], back: Group) => {
    const isFresh = (row: OverviewRow) => row.fresh === true || fresh.has(row.key), first = (is: (row: OverviewRow) => boolean) => (a: OverviewRow, b: OverviewRow) => Number(is(b)) - Number(is(a));
    const parts = [...byTopic(group)].sort(([a, one], [b, other]) => Number(other.some(isFresh)) - Number(one.some(isFresh)) || Number(!a) - Number(!b));
    return parts.map(([name, part]) => {
      const content = (
        <ul>
          {part.toSorted(first(isFresh)).map((row) => {
            const decided = itemOf(row, desk)?.report?.decided.length ?? 0;
            return (
              <li key={row.key}>
                <button type="button" {...opens({ kind: "job", key: row.key, from: back })} title={nameOf(row, desk)} className={LISTED}>
                  <span className="flex w-2 shrink-0">{isFresh(row) && <StatusMark mark="needs" size={8} label={t("externalAgents.coordinator.done.unseen")} />}</span>
                  <span dir="auto" className="min-w-0 flex-1 truncate">{nameOf(row, desk)}</span>
                  {decided > 0 && <span className="shrink-0 text-[12px] text-ink-secondary">{t("externalAgents.coordinator.decidedCount", { count: decided })}</span>}
                  {row.at && <time dateTime={row.at} className="shrink-0 text-[12px] text-ink-tertiary tabular-nums">{dayWord(row.at)}</time>}
                </button>
              </li>
            );
          })}
        </ul>
      );
      return parts.length === 1 && !name ? <div key={name}>{content}</div> : <DetailSection key={name} title={topicWord(name)}>{content}</DetailSection>;
    });
  };
  const lookBack = () => { api<ArchivedOverview>(`/api/external-agents/${encodeURIComponent(lead)}/overview?archived=1`).then(setOld, () => setOld("failed")); };
  const detail = ((): { title: string; content: ReactNode } | null => {
    if (!opened) return null;
    if (opened.kind === "job") {
      const row = everything.find(({ key }) => key === opened.key);
      return row ? { title: topicWord(row.topic ?? ""), content: <JobDetail key={row.key} row={row} desk={desk} onPicture={onPicture} /> } : null;
    }
    if (opened.kind === "stopped") {
      const group = stopped.filter(({ trouble }) => trouble === opened.trouble);
      return group.length ? { title: t("externalAgents.coordinator.count.stopped", { count: group.length }), content: <ul className="flex flex-col gap-1.5">{group.map((row) => <StoppedCard key={row.key} rows={[row]} desk={desk} onLook={() => toggle({ kind: "job", key: row.key, from: opened })} />)}</ul> } : null;
    }
    if (opened.kind === "decisions") return { title: t("externalAgents.coordinator.decisions"), content: <Bullets lines={decisions.toReversed()} /> };
    if (opened.kind === "formers") return { title: t("externalAgents.handover.formers"), content: <FormerCoordinators formers={formers} /> };
    if (opened.kind === "leftover") return leftover ? { title: t("externalAgents.coordinator.leftover", { count: left.length }), content: <>{leftButtons}<div className="mt-3">{listed(leftover.rows, { kind: "leftover" })}</div>{leftover.decisions.length > 0 && <DetailSection title={t("externalAgents.coordinator.decisions")}><Bullets lines={leftover.decisions} /></DetailSection>}</> } : null;
    if (opened.kind === "other") return others.length ? { title: t("externalAgents.coordinator.others"), content: <ul>{others.map((row) => { const worker = workerOf(row, desk); return <li key={row.key}><button type="button" onClick={() => worker && desk.onOpen(worker)} title={t("externalAgents.coordinator.openTerminal", { name: nameOf(row, desk) })} className={LISTED}><span dir="auto" className="truncate">{nameOf(row, desk)}</span></button></li>; })}</ul> } : null;
    if (!done.length && !archived) return null;
    return { title: t("externalAgents.coordinator.done"), content: (
      <>
        {listed(done, { kind: "done" })}
        {archived > 0 && (
          <div className="mt-3 border-t border-hairline/50 pt-2">
            {old === undefined ? <button type="button" onClick={lookBack} className={cn(LISTED, "text-ink-secondary")}><span className="flex-1">{t("externalAgents.coordinator.archived", { count: archived })}</span><Go /></button>
              : old === "failed" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <AskError>{t("externalAgents.coordinator.archived.failed")}</AskError>
                  <button type="button" onClick={lookBack} className={SMALL_BUTTON}>{t("chat.retry")}</button>
                </div>
              )
                : <><h4 className="pb-2 text-[13px] font-medium leading-[18px] text-ink">{t("externalAgents.coordinator.archived", { count: archived })}</h4>{listed(old.rows, { kind: "done" })}{old.decisions.length > 0 && <DetailSection title={t("externalAgents.coordinator.decisions")}><Bullets lines={old.decisions} /></DetailSection>}</>}
          </div>
        )}
      </>
    ) };
  })();
  const isEmpty = opened !== null && detail === null;
  useEffect(() => { if (isEmpty) setOpened(null); }, [isEmpty]);

  const unread = [overview.unread && t("externalAgents.coordinator.unread"), overview.itemsUnread && t("externalAgents.coordinator.itemsUnread")].filter((words): words is string => Boolean(words));
  const isBare = overview.rows.length + (overview.answered?.length ?? 0) === 0 && !leftover;
  const words = waiting.length ? stopped.length ? t("externalAgents.coordinator.verdict.askStuck", { count: waiting.length, stuck: stopped.length }) : t("externalAgents.coordinator.verdict.ask", { count: waiting.length })
    : stopped.length ? t("externalAgents.coordinator.verdict.stuck", { count: stopped.length }) : isBare ? t("externalAgents.coordinator.noTasks") : t("externalAgents.coordinator.verdict.clear");
  const list = (
    <div hidden={within && detail !== null} className="p-3">
      {readFailed && (
        <div role="alert" data-overview-failed="" className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[12px] leading-4 text-ink">
          <span className="flex min-w-0 items-center gap-1.5">
            <CircleAlert size={13} className="shrink-0 text-warning" aria-hidden="true" />
            <span className="truncate">{t(isBare && overview.goal === "" ? "externalAgents.coordinator.overview.failed" : "externalAgents.coordinator.overview.refreshFailed")}</span>
          </span>
          {onRetry && <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{t("chat.retry")}</button>}
        </div>
      )}
      {waiting.length > 0 ? <AskNow rows={waiting} at={at} words={words} goal={overview.goal} desk={desk} dim={detail !== null} focus={focus} onTurn={(row) => setTurn({ key: row.key, at: 0 })} onReply={reply} />
        : (stopped.length > 0 || unread.length === 0) && (
          <div role="status" title={overview.goal || undefined} data-verdict="" className="flex items-center gap-2 px-2.5 pb-2.5 pt-0.5">
            {stopped.length > 0 ? <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden="true" /> : !isBare && <Check size={16} className="shrink-0 text-success" aria-hidden="true" />}
            <h2 className="min-w-0 text-[17px] font-semibold leading-6 text-ink">{words}</h2>
          </div>
        )}
      {unread.map((each) => <p key={each} data-list-unread="" className="px-2.5 pb-2 text-[12px] leading-4 text-ink-secondary">{each}</p>)}
      {main.failure && <div className="px-2.5 pb-2"><AskError>{main.failure}</AskError></div>}
      {stopped.length > 0 && <ul className="mb-2.5 flex flex-col gap-1.5">{[...Map.groupBy(stopped, ({ trouble }) => trouble!)].map(([trouble, group]) => (
        <StoppedCard key={trouble} rows={group} desk={desk} onLook={() => toggle(group.length === 1 ? { kind: "job", key: group[0]!.key } : { kind: "stopped", trouble })} />
      ))}</ul>}
      {leftover && (
        <section data-leftover="" className="mb-2.5 rounded-xl bg-ink/[0.05] px-2.5 py-2">
          <button type="button" {...opens({ kind: "leftover" })} className={cn("flex w-full items-center gap-2 rounded-lg text-start text-[13px] font-medium leading-[18px] text-ink touch:min-h-11", PRESSABLE, isOpen({ kind: "leftover" }))}><span className="min-w-0 flex-1 truncate">{t("externalAgents.coordinator.leftover", { count: left.length })}</span><Go /></button>
          {leftButtons}
        </section>
      )}
      {undone.length > 0 && (
        <section data-undone="" aria-labelledby={headId} className="mb-1">
          <div className={cn(GRID, "sticky top-0 z-[2] h-7 text-center text-[12px] leading-4 text-ink-tertiary", within ? "bg-menu" : "bg-panel")}>
            <span className="flex items-center gap-1 text-start"><h3 id={headId}>{t("externalAgents.coordinator.undone")} <span className="tabular-nums">{undone.length}</span></h3>
              {!isFew && !isPlain && <button type="button" onClick={() => openCoordinatorTopics(space, isAllOpen ? [] : names)} className="ui-button ui-button-sm ui-button-ghost min-h-6! px-1.5! touch:min-h-11!">{t(isAllOpen ? "externalAgents.coordinator.foldAll" : "externalAgents.coordinator.unfoldAll")}</button>}</span>
            <span className="pe-1">{t("externalAgents.coordinator.back")}</span>
            {OVERVIEW_STEPS.map((step) => <span key={step}>{stepWord(step)}</span>)}
          </div>
          <ul>{topics.map(([name, group]) => (
            <li key={name} data-group={name} className="mb-1">{!isPlain && topicRow(name, group)}{(isPlain || isFew || openTopics.includes(name)) && <ul className="pb-1">{group.map(jobRow)}</ul>}</li>
          ))}</ul>
        </section>
      )}
      {line({ kind: "done" }, t("externalAgents.coordinator.done"), done.length, freshCount > 0 && <span className="ms-1.5 text-[12px] font-medium text-success">{t("externalAgents.coordinator.done.fresh", { count: freshCount })}</span>, done.length + archived > 0)}
      {line({ kind: "decisions" }, t("externalAgents.coordinator.decisions"), decisions.length)}
      {line({ kind: "other" }, t("externalAgents.coordinator.others"), others.length)}
      {line({ kind: "formers" }, t("externalAgents.handover.formers"), formers.length)}
      {overview.putAway && (
        <p className="flex items-center gap-2 px-2.5 pt-1 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.coordinator.putAway.done", { time: formatTime(Date.parse(overview.putAway)) })}
          <button type="button" disabled={main.busy} onClick={() => void main.act({ action: "putBack" })} className={QUIET_BUTTON}>{t("externalAgents.coordinator.putBack")}</button></p>
      )}
    </div>
  );

  return (
    <div ref={root} onKeyDown={onKeyDown} className={cn("relative", className)}>
      <div className={cn(!within && "h-full overflow-y-auto")}>{list}</div>
      {detail && (
        <div id={detailId} role="dialog" aria-label={detail.title} data-overview-detail={shownId}
          className={cn("flex flex-col", !within && "popover-surface absolute end-full top-2 z-20 me-2 max-h-[calc(100%-140px)] min-h-[min(240px,calc(100%-16px))] w-[400px] rounded-xl border border-hairline/50 bg-menu animate-pop-in motion-reduce:animate-none")}>
          <div className={cn("flex h-10 shrink-0 items-center gap-1 pe-1.5 ps-4", within && "sticky top-0 z-10 bg-menu touch:h-12")}>
            {(within || from) && <button type="button" onClick={() => { if (from) { setOpened(from); } else close(); }} className={cn(QUIET_BUTTON, "-ms-2.5 shrink-0")}><ChevronLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />{from?.kind === "done" ? t("externalAgents.coordinator.done") : t("externalAgents.coordinator.backToList")}</button>}
            <h3 dir="auto" className="min-w-0 flex-1 truncate text-[12px] leading-4 text-ink-secondary tabular-nums">{!from && detail.title}</h3>
            {!within && <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={close} className="ui-icon-button ui-button-ghost size-7! touch:size-11!"><X size={16} aria-hidden="true" /></button>}
          </div>
          <div ref={body} tabIndex={-1} className="min-h-0 overflow-y-auto px-4 pb-4 text-[13px] leading-[18px] text-ink outline-none!">{within && main.failure && <AskError>{main.failure}</AskError>}{detail.content}</div>
        </div>
      )}
    </div>
  );
}
