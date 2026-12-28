import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AskError, AskReply, moveChoiceFocus } from "@/components/AskCard";
import { nameOf, SMALL_BUTTON, workerOf, type Desk } from "@/components/herdr/CoordinatorStopped";
import { cn } from "@/lib/cn";
import { updateCoordinatorAnswer, type CoordinatorAnswer } from "@/lib/coordinator-answers";
import { t } from "@/lib/i18n";
import { choiceOf, type OverviewRow } from "../../../shared/coordinator-overview";

/** A row of the server's with what the person is writing to it, or a question they were answering that is no longer asked. */
export type PageRow = OverviewRow & { answer?: CoordinatorAnswer };

const FIRST_CONTROL = "[data-ask-choice]:not(:disabled), textarea:not(:disabled), [data-open-terminal]";
/** A second click of a double click must not answer the question that has come in the place of the first. */
const DOUBLE_CLICK_MS = 500;
const ICON = "ui-icon-button ui-button-ghost size-7! touch:size-11!";

function Choices({ label, options, onPick }: { label: string; options: readonly string[]; onPick: (option: string) => void }) {
  const choices = options.map((written) => ({ written, ...choiceOf(written) })), longest = Math.max(...choices.map((choice) => choice.label.length));
  const columns = longest > 60 ? 1 : choices.length === 3 && longest <= 24 ? 3 : Math.min(choices.length, 2);
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={moveChoiceFocus} className={cn("grid gap-2", columns === 2 && "grid-cols-2", columns === 3 && "grid-cols-2 @min-[400px]:grid-cols-3")}>
      {choices.map((choice, index) => (
        <button key={choice.written} type="button" role="radio" aria-checked={false} data-ask-choice="" onClick={() => onPick(choice.written)}
          className={cn("flex min-h-15 flex-col items-start justify-center gap-0.5 rounded-xl bg-app px-3 py-2 text-start text-[13px] leading-[18px] text-ink border border-ink/50 transition-colors duration-[120ms] hover:bg-raised active:bg-raised focus-visible:outline-2 focus-visible:outline-focus motion-reduce:transition-none",
            index === 0 && choice.recommended && choices.length === 3 && columns > 1 && "col-span-full @min-[400px]:col-span-1", columns === 2 && choices.length % 2 === 1 && index === choices.length - 1 && "col-span-full")}>
          <span dir="auto" className="break-words text-balance [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{choice.label}</span>
          {choice.recommended && <span className="text-[12px] font-semibold leading-4 text-success">{t("externalAgents.coordinator.recommended")}</span>}
        </button>
      ))}
    </div>
  );
}

/** One thing that waits for the person at a time, with all it takes to deal with it. */
export function AskNow({ rows, at, words, goal, desk, dim, focus, onTurn, onReply }: {
  rows: readonly PageRow[]; at: number; /** How much there is, in a sentence. */ words: string; goal: string; desk: Desk; /** Something else is looked at. */ dim: boolean;
  /** Takes the focus each time this changes. */ focus: number; onTurn: (to: PageRow) => void; /** Whether the answer is on its way. */ onReply: (question: OverviewRow, text: string) => boolean;
}) {
  const root = useRef<HTMLElement>(null), answeredAt = useRef(-Infinity), focused = useRef(focus);
  const { answer, ...row } = rows[at]!, { options = [] } = row, name = nameOf(row, desk), worker = row.asks ? undefined : workerOf(row, desk);
  const unsent = rows.find((each, index) => index !== at && (each.answer?.failed ?? each.undelivered));
  useEffect(() => {
    if (focused.current === focus) return;
    focused.current = focus;
    root.current?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus();
  }, [focus]);
  const reply = (text: string) => { if (onReply(row, text)) answeredAt.current = performance.now(); };
  const pick = (option: string) => { if (performance.now() - answeredAt.current > DOUBLE_CLICK_MS) reply(option); };
  const turn = (by: 1 | -1) => { const to = rows[at + by]; if (to) onTurn(to); };
  return (
    <section ref={root} data-ask-now={row.key} aria-label={words} className={cn("mb-2.5 rounded-xl px-2.5 pb-2.5 pt-1.5 border @container", dim ? "border-ink/[0.12]" : "bg-success/10 border-success/30")}>
      <div className="flex min-h-7 items-center gap-0.5">
        <h2 role="status" title={goal || undefined} className="min-w-0 flex-1 text-[17px] font-semibold leading-6 text-ink">{words}</h2>
        {unsent && <button type="button" onClick={() => onTurn(unsent)} className="ui-button ui-button-sm ui-button-ghost text-danger! touch:min-h-11!">{t(unsent.answer?.failed ? "externalAgents.coordinator.notSent" : "externalAgents.coordinator.undelivered")}</button>}
        {rows.length > 1 && <>
          <span className="px-1 text-[12px] leading-4 text-ink-secondary tabular-nums">{at + 1}/{rows.length}</span>
          <button type="button" disabled={at === 0} aria-label={t("externalAgents.coordinator.question.previous")} title={t("externalAgents.coordinator.question.previous")} onClick={() => turn(-1)} className={ICON}><ChevronLeft size={16} aria-hidden="true" className="rtl:-scale-x-100" /></button>
          <button type="button" disabled={at === rows.length - 1} aria-label={t("externalAgents.coordinator.question.next")} title={t("externalAgents.coordinator.question.next")} onClick={() => turn(1)} className={ICON}><ChevronRight size={16} aria-hidden="true" className="rtl:-scale-x-100" /></button>
        </>}
      </div>
      <div key={row.key}>
        <h3 dir="auto" className="mt-1 break-words text-[15px] leading-[22px] text-ink text-pretty">{name}</h3>
        <p dir="auto" className="break-words text-[12px] leading-4 text-ink-secondary">{[row.topic, row.later && t("externalAgents.coordinator.notUrgent"), row.asks ? row.note : t("externalAgents.coordinator.worker.waiting")].filter(Boolean).join(" · ")}</p>
        {row.asks && row.details && <p dir="auto" tabIndex={0} className="mt-1.5 max-h-27 overflow-y-auto whitespace-pre-line break-words text-[13px] leading-[18px] text-ink">{row.details}</p>}
        {row.undelivered && <AskError>{t("externalAgents.coordinator.undelivered")}</AskError>}
        <div className="mt-2.5 flex flex-col gap-2">
          {worker && <button type="button" data-open-terminal="" title={t("externalAgents.coordinator.openTerminal", { name })} onClick={() => desk.onOpen(worker)} className={cn(SMALL_BUTTON, "self-start")}>{t("externalAgents.coordinator.lookTerminal")}</button>}
          {row.asks && options.length > 0 && <Choices label={name} options={options} onPick={pick} />}
          {row.asks && <AskReply label={name} placeholder={t("externalAgents.coordinator.ownWords")} color={undefined} value={answer?.draft ?? ""} onChange={(draft) => updateCoordinatorAnswer(desk.space, row, { draft })} onSend={reply} />}
        </div>
        {answer?.failed && <AskError>{answer.reason ?? t(answer.failed === "blocked" ? "externalAgents.coordinator.answerBlocked" : "ask.error")}</AskError>}
      </div>
    </section>
  );
}
