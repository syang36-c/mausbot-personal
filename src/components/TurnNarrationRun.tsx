// Providers such as Grok narrate before tools.
import { memo, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { sameItems } from "@/state/store-select";
import { turnStepsLabel } from "@/lib/activity-runs";
import { useStepGroup } from "./ActivityRun";

type Props = {
  label: string;
  elapsed?: number;
  title?: string;
  forceOpen?: boolean;
} & ({ children: ReactNode; steps?: never; step?: never } | { steps: readonly Message[]; step: (message: Message) => ReactNode; children?: never });

const sameProps = (a: Props, b: Props) =>
  a.label === b.label && a.elapsed === b.elapsed && a.title === b.title && a.forceOpen === b.forceOpen && a.children === b.children && a.step === b.step &&
  (a.steps === b.steps || (a.steps !== undefined && b.steps !== undefined && sameItems(a.steps, b.steps)));

export const TurnNarrationRun = memo(function TurnNarrationRun({ label, elapsed, title, forceOpen = false, children, steps, step }: Props) {
  const { open, toggle, details } = useStepGroup(steps, forceOpen);
  const summary = details && steps && elapsed !== undefined ? turnStepsLabel(elapsed, steps.length) : label;
  const action = details && steps && open ? t("chat.run.hideSteps") : title ?? t(open ? "chat.narration.hide" : "chat.narration.show");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-start">
        <button
          type="button"
          data-transcript-toggle=""
          onClick={toggle}
          aria-expanded={open}
          aria-label={details ? `${action} · ${summary}` : undefined}
          title={action}
          className="ui-pill"
        >
          <Check size={13} className="text-success" />
          <span>{summary}</span>
          <ChevronRight size={13} className={open ? "chevron-turn rotate-90" : "chevron-turn"} />
        </button>
      </div>
      {open && (steps ? steps.map(step) : children)}
    </div>
  );
}, sameProps);
