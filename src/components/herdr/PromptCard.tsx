import { useEffect, useMemo, useState } from "react";
import { Check, Terminal } from "lucide-react";
import { ELEVATED_CARD } from "@/components/elevated";
import { StatusMark } from "@/components/StatusMark";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { bestEffortPromptCard, type PromptCardOption } from "../../../shared/prompt-card";

/** An AI that loads takes about this long; one that waits for something its screen alone tells takes longer. */
const LOADS_WITHIN_MS = 15_000;

/** What a terminal waits for the person to answer, or what holds up an AI that has not started yet. */
export function PromptCard({ agent, screenText = "", busy, onSendKeys, onSendText, onOpenTerminal }: {
  agent: ExternalAgentRecord;
  screenText?: string;
  busy: boolean;
  onSendKeys?: (keys: string[]) => Promise<void> | void;
  onSendText: (text: string) => Promise<void> | void;
  onOpenTerminal?: () => void;
}) {
  const { program, starting, blockedKind } = agent;
  const waits = agent.attention === "blocked";
  const card = useMemo(() => (waits ? bestEffortPromptCard({ program, starting, blockedKind }, screenText) : null), [waits, program, starting, blockedKind, screenText]);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (waits) return;
    const timer = setTimeout(() => setSlow(true), LOADS_WITHIN_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [waits, agent.id]);

  if (!waits && !slow) {
    return <div role="status" className="my-12 flex items-center justify-center gap-2 text-[13px] leading-[18px] text-ink-tertiary"><StatusMark mark="working" label="" />{t(agent.coordinator ? "externalAgents.coordinator.preparing" : "externalAgents.prompt.starting")}</div>;
  }

  const pick = (option: PromptCardOption) => {
    if (option.action.type === "keys") return void onSendKeys?.(option.action.keys);
    // A refusal is shown by the caller.
    void Promise.resolve(onSendText(option.action.text)).catch(() => {});
  };
  const usable = (option: PromptCardOption) => (option.action.type === "keys" ? agent.canKeys && Boolean(onSendKeys) : agent.canSend);
  const terminal = onOpenTerminal && (!card || card.cut) && (
    <button type="button" onClick={onOpenTerminal} className={cn("ui-button ui-button-sm ui-button-pill", !card && "ui-button-primary")}>
      <Terminal size={13} aria-hidden="true" />{t("externalAgents.prompt.openTerminal")}
    </button>
  );
  const esc = waits && agent.canKeys && onSendKeys && (card ? card.esc : !starting) && (
    <button type="button" disabled={busy} onClick={() => void onSendKeys(["Escape"])} className="ui-button ui-button-sm ui-button-pill">
      {t(starting ? "externalAgents.prompt.skip" : "externalAgents.cancelEsc")}
    </button>
  );
  const title = card ? card.title ?? t("externalAgents.prompt.review") : t(waits ? "externalAgents.prompt.unreadable" : "externalAgents.prompt.slow");
  const body = card ? card.body : waits ? "" : screenText.trimEnd();
  const plain = card?.kind === "startup" || card?.kind === "question";
  const hint = card?.cut ? "externalAgents.prompt.cut" : starting && waits ? "externalAgents.prompt.notYet" : card?.typing ? "externalAgents.prompt.ownWords" : null;

  return (
    <section aria-label={t("externalAgents.blockedPrompt")} data-testid="blocked-decision-card" className={cn("flex w-full flex-col gap-2.5 rounded-xl px-4 py-3", ELEVATED_CARD)}>
      <h3 dir="auto" className="break-words text-[14px] font-semibold leading-5 text-ink">{title}</h3>
      {body && (plain
        ? <p dir="auto" className="whitespace-pre-line break-words text-[13px] leading-[18px] text-ink-secondary">{body}</p>
        : <pre tabIndex={0} aria-label={t("externalAgents.view.screen")} className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-ink/[0.05] px-3 py-2 font-mono text-[12px] leading-[18px] text-ink">{body}</pre>)}
      {card && (
        <div role="group" aria-label={t("externalAgents.decisionAria")} className="flex flex-col gap-1.5">
          {card.options.filter(usable).map((option) => {
            const primary = option.id === card.primary && !card.cut;
            const note = option.leaves ? t("externalAgents.prompt.leaves") : option.note;
            return (
              <button key={option.id} type="button" disabled={busy} onClick={() => pick(option)} data-primary={primary || undefined}
                {...(option.checked === undefined ? {} : { role: "checkbox", "aria-checked": option.checked })}
                className={cn("flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-start transition-colors disabled:opacity-50",
                  primary ? "border-ink bg-ink text-app hover:opacity-90" : "border-hairline text-ink hover:bg-ink/[0.05]")}>
                {option.checked !== undefined && (
                  <span aria-hidden="true" className={cn("mt-px flex size-4 shrink-0 items-center justify-center rounded border", option.checked ? "border-ink bg-ink text-app" : "border-ink-tertiary")}>
                    {option.checked && <Check size={12} />}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block break-words text-[13px] font-medium leading-[18px]">{option.moves ? t(`externalAgents.prompt.${option.moves}`) : option.label}</span>
                  {note && <span dir="auto" className={cn("block break-words text-[12px] leading-4", primary ? "opacity-80" : "text-ink-secondary")}>{note}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {hint && <p className="text-[12px] leading-4 text-ink-secondary">{t(hint)}</p>}
      {(terminal || esc) && <div className="flex flex-wrap items-center gap-1.5">{terminal}{esc}</div>}
    </section>
  );
}
