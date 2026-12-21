import { use, useEffect, useState } from "react";
import { ChevronRight, Check } from "lucide-react";
import type { Message } from "@/state/store";
import { describeRun } from "@/lib/activity-runs";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { toolStepLabel } from "@/lib/tool-step-label";
import { StepDetailsContext } from "@/lib/transcript-follow";

export function useStepGroup(steps: readonly Message[] | undefined, forceOpen: boolean) {
  const details = use(StepDetailsContext);
  const remembered = steps?.some(({ id }) => details?.openGroups.has(id)) ?? false;
  const [open, setOpen] = useState(forceOpen || remembered);
  useEffect(() => {
    if (forceOpen || remembered) setOpen(true);
  }, [forceOpen, remembered]);
  const toggle = () => {
    if (details && steps) {
      for (const { id } of steps) {
        if (open) details.openGroups.delete(id);
        else details.openGroups.add(id);
      }
    }
    setOpen(!open);
  };
  return { open, toggle, details };
}

export function ActivityRun({
  messages,
  forceOpen = false,
  children,
}: {
  messages: Message[];
  forceOpen?: boolean;
  children: React.ReactNode;
}) {
  const { open, toggle, details } = useStepGroup(messages, forceOpen);
  const advanced = useAdvancedMode();
  const summary = advanced ? describeRun(messages) : describeRun(messages, toolStepLabel);
  const action = t(open ? "chat.run.hideSteps" : "chat.run.showSteps");
  return (
    <div className={open ? "flex flex-col gap-1" : "contents"}>
      <div className="flex min-w-0 justify-start">
        <button
          type="button"
          data-transcript-toggle=""
          onClick={toggle}
          aria-expanded={open}
          aria-label={details ? `${action} · ${summary}` : undefined}
          title={details || !open ? action : undefined}
          className="flex min-w-0 max-w-full items-center gap-2 rounded-full border border-hairline/40 bg-panel px-3 py-1.5 text-[13px] text-ink-secondary hover:bg-control"
        >
          {!open && <Check size={13} className="shrink-0 text-success" aria-hidden="true" />}
          <span className="min-w-0 max-w-[480px] truncate font-medium leading-5">{summary}</span>
          <ChevronRight size={13} className={open ? "shrink-0 rotate-90" : "shrink-0"} aria-hidden="true" />
        </button>
      </div>
      {open && children}
    </div>
  );
}
