import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { AgentBrandIcon, agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { conversationReading, UnifiedTranscriptView } from "@/components/herdr/UnifiedTranscriptView";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { intlLocale, t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { ExternalAgentDetail, FormerCoordinator } from "../../../shared/external-agents";

const endedAt = ({ endedAt: at }: FormerCoordinator) =>
  at && t("externalAgents.handover.ended", { time: new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(at)) });

/** The space's coordinators before this one; each opens what was said with it. */
export function FormerCoordinators({ formers }: { formers: readonly FormerCoordinator[] }) {
  const [shown, setShown] = useState<FormerCoordinator | null>(null);
  return (
    <>
      <ul className="flex flex-col gap-1.5">
        {formers.map((former) => (
          <li key={former.id}>
            <button type="button" aria-haspopup="dialog" onClick={() => setShown(former)}
              className="flex w-full items-center gap-2 rounded-xl bg-ink/[0.03] px-2.5 py-1.5 text-start text-[13px] leading-[18px] text-ink-secondary transition-colors duration-[120ms] hover:bg-ink/[0.06] active:bg-ink/[0.08] focus-visible:-outline-offset-2! motion-reduce:transition-none touch:min-h-11">
              <AgentBrandIcon program={former.program} source="herdr" size={16} />
              <span className="min-w-0 flex-1 truncate">{agentBrandLabel(former.program, "herdr")}</span>
              <span className="shrink-0 text-[12px] leading-4 text-ink-tertiary tabular-nums">{endedAt(former)}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown && <FormerDialog former={shown} onClose={() => setShown(null)} />}
    </>
  );
}

function FormerDialog({ former, onClose }: { former: FormerCoordinator; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [detail, setDetail] = useState<ExternalAgentDetail>();
  const [failed, setFailed] = useState(false);
  useModalDialog(ref, onClose);
  useEffect(() => {
    let left = false;
    api<ExternalAgentDetail>(`/api/external-agents/${encodeURIComponent(former.id)}/screen`).then((read) => { if (!left) setDetail(read); }, () => { if (!left) setFailed(true); });
    return () => { left = true; };
  }, [former.id]);
  return createPortal(
    <div className="ui-scrim fixed inset-0 z-[70] flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className="ui-modal flex h-full max-h-[760px] w-full max-w-[760px] flex-col overflow-hidden outline-none!">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline px-4">
          <AgentBrandIcon program={former.program} source="herdr" size={18} />
          <h2 id={titleId} className="min-w-0 truncate text-[15px] font-semibold leading-5 text-ink">{t("externalAgents.handover.formers")}</h2>
          <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-ink-tertiary">{endedAt(former)}</span>
          <button type="button" onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className="ui-icon-button flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary touch:size-11!"><X size={16} aria-hidden="true" /></button>
        </header>
        {detail ? <UnifiedTranscriptView agent={detail.agent} steps={detail.steps ?? []} reading={conversationReading(detail, false)} screenText={detail.screenText} hideComposer onSendMessage={() => {}} className="min-h-0 flex-1" />
          : <p role={failed ? "alert" : "status"} className="p-5 text-[13px] leading-[18px] text-ink-secondary">{t(failed ? "externalAgents.handover.unread" : "externalAgents.handover.reading")}</p>}
      </div>
    </div>,
    document.body,
  );
}
