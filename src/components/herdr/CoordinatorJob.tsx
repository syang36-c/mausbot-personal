import { useState, type ReactNode } from "react";
import { Check, Circle, CircleAlert, CircleHelp } from "lucide-react";
import type { PreviewImage } from "@/components/AttachmentPreview";
import { AgentBrandIcon, agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { itemOf, nameOf, PRESSABLE, SMALL_BUTTON, StoppedButtons, whyStopped, workerOf, type Desk } from "@/components/herdr/CoordinatorStopped";
import { StatusMark } from "@/components/StatusMark";
import { formatTime } from "@/lib/clock-time";
import { cn } from "@/lib/cn";
import { intlLocale, t } from "@/lib/i18n";
import { OVERVIEW_STEPS, plainSaid, type FlowEvent, type OverviewItem, type OverviewRow, type OverviewStep } from "../../../shared/coordinator-overview";

/** Name, how often it came back, the five steps, and whose turn it is. */
export const GRID = "grid w-full grid-cols-[minmax(0,1fr)_32px_repeat(5,30px)_36px] items-center px-2.5";

export function stepWord(step: OverviewStep): string {
  if (step === "ask") return t("externalAgents.coordinator.step.ask");
  if (step === "do") return t("externalAgents.coordinator.step.do");
  if (step === "review") return t("externalAgents.coordinator.step.review");
  return step === "install" ? t("externalAgents.coordinator.step.install") : t("externalAgents.coordinator.step.done");
}

export const dayWord = (day: string) => new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" }).format(new Date(`${day}T00:00`));
export const timesBack = (row: OverviewRow, desk: Desk) => itemOf(row, desk)?.reviews.filter(({ verdict }) => verdict === "fail").length ?? 0;

/** What a thing does at the step it is at: it goes on, waits for the person or for its turn, or has stopped. */
function markOf(row: OverviewRow, desk: Desk): "you" | "stopped" | "working" | "waiting" | "done" | "unclear" {
  if (row.state === "decide") return "you";
  if (row.state === "stopped" || row.state === "done" || row.state === "unclear") return row.state;
  const worker = workerOf(row, desk);
  return row.state === "doing" && (worker ? worker.attention === "working" : row.item) ? "working" : "waiting";
}
const waitsItsTurn = ({ state, item }: OverviewRow) => state === "queued" || state === "install" || (state === "review" && item !== undefined);

function Mark({ row, desk }: { row: OverviewRow; desk: Desk }) {
  const mark = markOf(row, desk);
  if (mark === "you") return <StatusMark mark="needs" size={14} label="" />;
  if (mark === "working") return <StatusMark mark="working" size={14} label="" />;
  if (mark === "stopped") return <CircleAlert size={14} className="text-warning" aria-hidden="true" />;
  if (mark === "done") return <Check size={14} className="text-success" aria-hidden="true" />;
  return mark === "unclear" ? <CircleHelp size={14} className="text-ink-tertiary" aria-hidden="true" /> : <Circle size={12} className="text-ink-tertiary" aria-hidden="true" />;
}

const ROAD = "before:absolute before:start-[calc(-50%+9px)] before:top-1/2 before:h-[1.5px] before:w-[calc(100%-18px)] before:-translate-y-1/2 before:content-['']";

/** The five steps in their columns: what a job has gone through, where it is and what is still to come. Of anything but a job and a question what came before is not known, so it begins where it is. */
function Road({ row, desk }: { row: OverviewRow; desk: Desk }) {
  const at = row.step ? OVERVIEW_STEPS.indexOf(row.step) : -1, known = row.asks ? OVERVIEW_STEPS : itemOf(row, desk)?.steps, steps = known ?? OVERVIEW_STEPS.slice(at), first = OVERVIEW_STEPS.findIndex((step) => steps.includes(step));
  return OVERVIEW_STEPS.map((step, index) => {
    if (at < 0 || index < first) return <span key={step} />;
    const isPast = index <= at, isSkipped = !steps.includes(step);
    return (
      <span key={step} data-step={step} data-at={index === at || undefined} aria-hidden="true" className={cn("relative grid h-4 place-items-center", index > first && ROAD, index > first && (isPast ? "before:bg-ink/70" : "before:bg-ink/30"))}>
        {index === at ? <Mark row={row} desk={desk} /> : isSkipped ? <span className={cn("h-[1.5px] w-[18px]", isPast ? "bg-ink/70" : "bg-ink/30")} />
          : <span className={cn("size-1.5 rounded-full", isPast ? "bg-ink/70" : "border-[1.5px] border-ink/55")} />}
      </span>
    );
  });
}

const engineOf = (row: OverviewRow, desk: Desk) => itemOf(row, desk)?.runs.at(-1)?.engine ?? workerOf(row, desk)?.program;

/** What its marks say, for whoever does not see them. */
function spoken(row: OverviewRow, desk: Desk): string {
  const mark = markOf(row, desk), engine = engineOf(row, desk), back = timesBack(row, desk);
  return [
    mark === "you" ? t(row.asks ? "externalAgents.coordinator.state.decide" : "externalAgents.coordinator.worker.waiting") : mark === "stopped" ? t("externalAgents.coordinator.state.stopped") : mark === "unclear" ? t("externalAgents.coordinator.state.unclear")
      : waitsItsTurn(row) ? t("externalAgents.coordinator.state.queued") : engine && agentBrandLabel(engine),
    row.step && stepWord(row.step), back > 0 && t("externalAgents.coordinator.timesBack", { count: back }),
  ].filter(Boolean).join(" · ");
}

export function JobRow({ row, desk, isOpen, note, ...opens }: { row: OverviewRow; desk: Desk; isOpen: boolean; /** What went wrong with it for the person. */ note?: string | undefined } & Record<`data-${string}`, string | undefined> & { onClick: () => void; "aria-expanded"?: boolean; "aria-controls"?: string | undefined }) {
  const name = nameOf(row, desk), back = timesBack(row, desk), mark = markOf(row, desk), engine = engineOf(row, desk);
  return (
    <li data-row={row.key}>
      <button type="button" title={name} {...opens} className={cn(GRID, "min-h-7 rounded-lg text-start text-[13px] leading-[18px] touch:min-h-11", PRESSABLE, isOpen && "bg-ink/[0.09]")}>
        <span className="flex min-w-0 items-baseline gap-1.5 pe-1.5 ps-3">
          <span dir="auto" className={cn("truncate", isOpen ? "text-ink" : "text-ink-secondary")}>{name}</span>
          {note && <span role="alert" className="shrink-0 text-[12px] text-danger">{note}</span>}
          <span className="sr-only">{spoken(row, desk)}</span>
        </span>
        <span aria-hidden="true" className={cn("pe-1 text-center text-[12px] tabular-nums", back > 1 ? "font-semibold text-warning" : "text-ink-secondary")}>{back || ""}</span>
        <Road row={row} desk={desk} />
        <span aria-hidden="true" className="grid place-items-center text-[12px]">
          {mark === "you" ? <span className="font-medium text-success">{t("externalAgents.coordinator.you")}</span> : mark === "unclear" ? <Mark row={row} desk={desk} />
            : waitsItsTurn(row) ? <span className="text-ink-tertiary">{t("externalAgents.coordinator.state.queued")}</span> : engine && <AgentBrandIcon program={engine} size={16} />}
        </span>
      </button>
    </li>
  );
}

export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-4 first:mt-0"><h4 className="mb-1 text-[12px] font-medium leading-4 text-ink-secondary">{title}</h4>{children}</section>;
}
export const Bullets = ({ lines }: { lines: readonly string[] }) => (
  <ul className="flex list-disc flex-col gap-1 ps-[18px] marker:text-ink-tertiary">{lines.map((line, index) => <li key={`${index}-${line}`} dir="auto" className="break-words">{line}</li>)}</ul>
);

/** The steps with their names and who was on each. */
function LongRoad({ row, item, desk }: { row: OverviewRow; item: OverviewItem; desk: Desk }) {
  const at = OVERVIEW_STEPS.indexOf(row.step!), roles = { do: "write", review: "review", install: "install" } as const;
  const by = (step: OverviewStep, index: number): ReactNode => {
    if (index > at || step === "ask") return null;
    if (step === "done") return row.at && dayWord(row.at);
    if (index === at && waitsItsTurn(row)) return t("externalAgents.coordinator.state.queued");
    const engine = item.runs.findLast(({ role }) => role === roles[step])?.engine;
    return engine && <AgentBrandIcon program={engine} size={14} title={agentBrandLabel(engine)} />;
  };
  return (
    <div className="mb-1 mt-3 grid grid-cols-5 text-center text-[12px] leading-4 text-ink-tertiary">
      <Road row={row} desk={desk} />
      {OVERVIEW_STEPS.map((step, index) => (
        <div key={step} aria-current={index === at ? "step" : undefined} className="mt-1">
          {item.steps.includes(step) && <><p className={cn(index === at && "font-semibold text-ink")}>{stepWord(step)}</p><p className="mt-0.5 flex min-h-4 items-center justify-center">{by(step, index)}</p></>}
        </div>
      ))}
    </div>
  );
}

function Shots({ paths, lead, onPicture }: { paths: readonly string[]; lead: string; onPicture: (pictures: PreviewImage[], at: number) => void }) {
  const [unread, setUnread] = useState<readonly string[]>([]);
  const pictures = paths.map((path, index) => ({ path, name: t("externalAgents.coordinator.shot", { index: index + 1 }), src: `/api/external-agents/${encodeURIComponent(lead)}/image?shot=${encodeURIComponent(path)}` })).filter(({ path }) => !unread.includes(path));
  if (!pictures.length) return null;
  return (
    <div className="mt-2.5 flex items-start gap-2 overflow-x-auto p-px">
      {pictures.map(({ path, name, src }, index) => (
        <button key={path} type="button" aria-label={name} title={name} onClick={() => onPicture(pictures, index)} className="h-[150px] shrink-0 cursor-zoom-in overflow-hidden rounded-lg ring-1 ring-edge">
          <img alt="" src={src} onError={() => setUnread((now) => [...now, path])} className="block h-full w-auto min-w-10" />
        </button>
      ))}
    </div>
  );
}

function eventWord({ what, engine, note, sameEngine }: FlowEvent): ReactNode {
  if (what === "back") return <><span className="font-medium text-warning">{t("externalAgents.coordinator.event.back")}</span>{note && `${t("externalAgents.coordinator.event.colon")}${note}`}</>;
  if (what === "passed" && sameEngine) return t("externalAgents.coordinator.event.passedSame", { away: engine === "claude" ? "agy" : "Claude", engine: engine === "claude" ? "Claude" : "agy" });
  const word = what === "handed" ? t("externalAgents.coordinator.event.handed") : what === "fixed" ? t("externalAgents.coordinator.event.fixed") : what === "found" ? t("externalAgents.coordinator.event.found")
    : what === "passed" ? t("externalAgents.coordinator.event.passed") : what === "installed" ? t("externalAgents.coordinator.event.installed") : what === "stopped" ? t("externalAgents.coordinator.event.stopped")
      : what === "resumed" ? t("externalAgents.coordinator.event.resumed") : what === "reviewing" ? t("externalAgents.coordinator.event.reviewing") : what === "reviewingAgain" ? t("externalAgents.coordinator.event.reviewingAgain") : t("externalAgents.coordinator.event.installing");
  return note ? `${word}${t("externalAgents.coordinator.event.colon")}${note}` : word;
}

function Log({ log }: { log: readonly FlowEvent[] }) {
  const dayOf = (at: number) => new Date(at).toDateString(), dates = new Intl.DateTimeFormat(intlLocale(), { month: "numeric", day: "numeric" });
  const isOneDay = log.every(({ at }) => dayOf(at) === dayOf(Date.now()));
  return (
    <ol aria-label={t("externalAgents.coordinator.log")} className="mt-4 border-t border-hairline/50 pt-2.5">
      {log.map((event, index) => (
        <li key={`${event.at}-${index}`} className={cn("grid gap-1 py-[3px]", isOneDay ? "grid-cols-[38px_20px_minmax(0,1fr)]" : "grid-cols-[76px_20px_minmax(0,1fr)]")}>
          <time dateTime={new Date(event.at).toISOString()} className="text-[12px] text-ink-tertiary tabular-nums">{!isOneDay && `${dates.format(event.at)} `}{formatTime(event.at)}</time>
          <span className="grid h-[18px] place-items-center">{event.engine && <AgentBrandIcon program={event.engine} size={14} title={agentBrandLabel(event.engine)} />}</span>
          <span dir="auto" className="whitespace-pre-line break-words">{eventWord(event)}</span>
        </li>
      ))}
    </ol>
  );
}

/** One thing with all there is on record of it. */
export function JobDetail({ row, desk, onPicture }: { row: OverviewRow; desk: Desk; onPicture: (pictures: PreviewImage[], at: number) => void }) {
  const item = itemOf(row, desk), worker = workerOf(row, desk), name = nameOf(row, desk), { report, asked, log = [] } = item ?? {};
  const answers = asked && "answers" in asked ? asked.answers : [], isOver = row.state === "done";
  const words = [!item && markWord(row), row.helpers && t("externalAgents.coordinator.worker.helpers", { count: row.helpers }), !item && isOver && row.at && dayWord(row.at)].filter(Boolean).join(" · ");
  const more = [row.details, ...(row.options ?? []).map((option) => `- ${option}`)].filter(Boolean).join("\n");
  return (
    <div data-job={row.key} className="text-[13px] leading-[18px] text-ink">
      <h3 dir="auto" className="break-words text-[17px] font-semibold leading-6 text-pretty">{name}</h3>
      {item && row.step && <LongRoad row={row} item={item} desk={desk} />}
      {words && <p className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{words}</p>}
      {row.state === "stopped" ? <p dir="auto" className="mt-2.5 break-words">{whyStopped(row)}</p> : row.note && <p dir="auto" className="mt-2.5 break-words">{row.note}</p>}
      {row.state === "stopped" ? <div className="mt-2.5 flex flex-wrap gap-1.5"><StoppedButtons rows={[row]} desk={desk} /></div>
        : worker && <button type="button" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => desk.onOpen(worker)} className={cn(SMALL_BUTTON, "mt-2.5")}>{t("externalAgents.coordinator.lookTerminal")}</button>}
      {report && <p dir="auto" className="mt-2.5 whitespace-pre-line break-words">{report.summary}</p>}
      {report && <Shots paths={report.shots} lead={desk.lead} onPicture={onPicture} />}
      {more && <p dir="auto" className="mt-2.5 whitespace-pre-line break-words">{more}</p>}
      {report && report.decided.length > 0 && <DetailSection title={t("externalAgents.coordinator.decidedForYou")}><Bullets lines={report.decided} /></DetailSection>}
      {answers.length > 0 && <DetailSection title={t("externalAgents.coordinator.decidedByYou")}><dl className="flex flex-col gap-1">{answers.map(({ question, answer }) => <div key={question} className="flex flex-wrap gap-x-2"><dt dir="auto" className="break-words text-ink-secondary">{question}</dt><dd dir="auto" className="break-words">{answer}</dd></div>)}</dl></DetailSection>}
      {!isOver && worker?.said && <DetailSection title={t("externalAgents.coordinator.said")}><p data-worker-said="" dir="auto" className="whitespace-pre-line break-words text-ink-secondary">{plainSaid(worker.said)}</p></DetailSection>}
      {log.length > 0 && <Log log={log} />}
    </div>
  );
}

function markWord({ state }: OverviewRow): string | undefined {
  if (state === "decide") return t("externalAgents.coordinator.state.decide");
  if (state === "doing") return t("externalAgents.coordinator.state.doing");
  if (state === "review") return t("externalAgents.coordinator.state.review");
  if (state === "install") return t("externalAgents.coordinator.state.install");
  if (state === "queued") return t("externalAgents.coordinator.state.queued");
  if (state === "unclear") return t("externalAgents.coordinator.state.unclear");
  return state === "done" ? t("externalAgents.coordinator.done") : undefined;
}
