import { useEffect, useMemo, useRef } from "react";
import { ELEVATED_CARD } from "@/components/elevated";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { bestEffortOpenPanel, PANEL_PROGRAMS } from "../../../shared/open-panel";
import { extractOpenMenu } from "../../../shared/prompt-options";
import { PromptCard } from "./PromptCard";

const KEY_SIGNS: Readonly<Record<string, string>> = { Left: "←", Right: "→", Up: "↑", Down: "↓", Enter: "Enter" };

interface ScreenCardProps {
  agent: ExternalAgentRecord;
  screenText?: string;
  busy: boolean;
  onSendKeys?: (keys: string[], panel?: boolean) => void | Promise<void>;
  onSendText: (text: string) => Promise<void>;
  onOpenTerminal?: () => void;
}

/** What a terminal shows that its conversation does not record: a prompt it waits on, or a panel such as `/model` or `/usage`. */
export function TerminalScreenCard(props: ScreenCardProps) {
  const { agent, screenText } = props, asks = agent.starting || agent.attention === "blocked";
  // Once answered, the prompt stays on the screen last read, where it would pass for a panel.
  const asked = useRef<string>(undefined);
  useEffect(() => { if (asks) asked.current = screenText; }, [asks, screenText]);
  if (asks) return <PromptCard key={agent.id} {...props} />;
  return screenText && screenText === asked.current ? null : <OpenPanelCard {...props} />;
}

function OpenPanelCard({ agent, screenText = "", busy, onSendKeys }: ScreenCardProps) {
  const mayOpen = agent.canKeys && PANEL_PROGRAMS.has(agent.program);
  const panel = useMemo(() => (mayOpen ? bestEffortOpenPanel(screenText) : null), [mayOpen, screenText]);
  const options = useMemo(() => (panel ? extractOpenMenu(screenText) : []), [panel, screenText]);
  if (!panel) return null;

  // A slider's own arrows stay next to the options of a menu that has one.
  const keys = panel.keys.filter((key) => !options.length || key === "Left" || key === "Right");
  return (
    <div data-testid="open-panel-card" className={cn("flex w-full flex-col gap-2.5 rounded-xl px-4 py-3", ELEVATED_CARD)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <pre tabIndex={0} aria-label={t("externalAgents.view.screen")} className="max-h-80 w-full overflow-auto font-mono text-[12px] leading-[18px] text-ink">{panel.text}</pre>
        {onSendKeys && (
          <div className="flex flex-wrap items-center gap-1.5">
            {[...keys, "Escape"].map((key) => (
              <button key={key} type="button" disabled={busy} onClick={() => void onSendKeys([key], true)} className="ui-button ui-button-sm ui-button-pill">
                {key === "Escape" ? t("common.close") : KEY_SIGNS[key]}
              </button>
            ))}
          </div>
        )}
      </div>

      {onSendKeys && options.length > 0 && (
        <div role="group" aria-label={t("externalAgents.decisionAria")} className="flex flex-wrap items-center gap-1.5">
          {options.map(({ id, label, action }) => action.type === "keys" && (
            <button key={id} type="button" dir="auto" disabled={busy} onClick={() => void onSendKeys(action.keys, true)} className="ui-button ui-button-sm ui-button-pill max-w-full truncate">{label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
