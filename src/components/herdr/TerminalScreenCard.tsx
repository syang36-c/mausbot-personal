import { useMemo, useState } from "react";
import { ELEVATED_CARD } from "@/components/elevated";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { bestEffortOpenPanel, PANEL_PROGRAMS } from "../../../shared/open-panel";
import { extractBlockedPrompt, extractOpenMenu, type ExternalAgentPromptOption } from "../../../shared/prompt-options";

const KEY_SIGNS: Readonly<Record<string, string>> = { Left: "←", Right: "→", Up: "↑", Down: "↓", Enter: "Enter" };

/** What a terminal shows that its conversation does not record: a prompt it waits on, or a panel such as `/model` or `/usage`. */
export function TerminalScreenCard({ agent, screenText = "", busy, onSendKeys, onSendText }: {
  agent: ExternalAgentRecord;
  screenText?: string;
  busy: boolean;
  onSendKeys?: (keys: string[], panel?: boolean) => void | Promise<void>;
  onSendText: (text: string) => Promise<void>;
}) {
  const [answering, setAnswering] = useState(false);
  const blocked = agent.attention === "blocked";
  const mayOpen = !blocked && agent.canKeys && PANEL_PROGRAMS.has(agent.program);
  const panel = useMemo(() => (mayOpen ? bestEffortOpenPanel(screenText) : null), [mayOpen, screenText]);
  const prompt = useMemo(() => (blocked ? extractBlockedPrompt(screenText) : { question: "", options: panel ? extractOpenMenu(screenText) : [] }), [blocked, panel, screenText]);
  if (!blocked && !panel) return null;

  const press = agent.canKeys && onSendKeys ? (keys: string[]) => void (blocked ? onSendKeys(keys) : onSendKeys(keys, true)) : undefined;
  const pick = async ({ action }: ExternalAgentPromptOption) => {
    if (action.type === "keys") return press?.(action.keys);
    setAnswering(true);
    await onSendText(action.text).finally(() => setAnswering(false));
  };
  // A slider's own arrows stay next to the options of a menu that has one.
  const keys = panel ? panel.keys.filter((key) => !prompt.options.length || key === "Left" || key === "Right") : prompt.options.length ? [] : ["Enter"];

  return (
    <div data-testid={blocked ? "blocked-decision-card" : "open-panel-card"} className={cn("flex w-full flex-col gap-2.5 rounded-xl px-4 py-3", ELEVATED_CARD)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {blocked && <span dir="auto" className="min-w-0 flex-1 text-[13px] font-medium leading-[18px] text-ink">{prompt.question || t("externalAgents.blockedPrompt")}</span>}
        {panel && <pre tabIndex={0} aria-label={t("externalAgents.view.screen")} className="max-h-80 w-full overflow-auto font-mono text-[12px] leading-[18px] text-ink">{panel.text}</pre>}
        {press && (
          <div className="flex flex-wrap items-center gap-1.5">
            {keys.map((key) => (
              <button key={key} type="button" disabled={busy} onClick={() => press([key])} className={cn("ui-button ui-button-sm ui-button-pill", blocked && "ui-button-primary")}>
                {blocked ? t("externalAgents.allowEnter") : KEY_SIGNS[key]}
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => press(["Escape"])} className="ui-button ui-button-sm ui-button-pill">
              {t(blocked ? "externalAgents.cancelEsc" : "common.close")}
            </button>
          </div>
        )}
      </div>

      {prompt.options.length > 0 && (
        <div role="group" aria-label={t("externalAgents.decisionAria")} className="flex flex-wrap items-center gap-1.5">
          {prompt.options.map((option, index) => (option.action.type === "keys" ? press : agent.canSend) && (
            <button key={option.id} type="button" dir="auto" disabled={busy || answering} onClick={() => void pick(option)}
              className={cn("ui-button ui-button-sm ui-button-pill max-w-full truncate", blocked && index === 0 && "ui-button-primary")}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
