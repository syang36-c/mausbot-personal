import { useState } from "react";
import { ArrowLeftRight, CircleAlert, LoaderCircle } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { workersLeft } from "@/components/herdr/CloseAgentsDialog";
import { ModelDialog } from "@/components/herdr/ModelDialog";
import { compactSidebarRowTitle, resolveSpaceForAgent, revealWorkspaceAgent, useExternalAgentsStore } from "@/lib/external-agents-store";
import { failureText } from "@/lib/failure-text";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { externalAgentMachineName, isCoordinatorDown, isMidTurn, type CoordinatorHandoverRequest, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { CoordinatorEngine, HerdrSpace } from "../../../shared/herdr-workspace-types";

const handover = (lead: ExternalAgentRecord) => `/api/external-agents/${encodeURIComponent(lead.id)}/handover`;

/** Begins to replace a coordinator, and shows its page, which tells how far that is. */
export async function beginHandover(lead: ExternalAgentRecord, request: CoordinatorHandoverRequest, spaces: readonly HerdrSpace[]): Promise<void> {
  await api(handover(lead), { method: "POST", body: JSON.stringify(request) });
  revealWorkspaceAgent(resolveSpaceForAgent(lead, spaces)?.id ?? null, lead.id);
}

/** Asks how a space's coordinator is to be replaced by a new AI, or by a terminal that is open, and begins it. */
export function ChangeCoordinator({ lead, to, onClose }: { lead: ExternalAgentRecord; to: { engine: CoordinatorEngine } | { agent: ExternalAgentRecord }; onClose: () => void }) {
  const { agents, spaces } = useExternalAgentsStore();
  const [busy] = useState(() => isMidTurn(lead));
  const [now, setNow] = useState<boolean | undefined>(busy ? undefined : false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { stops } = workersLeft(lead, agents);
  const note = [t("externalAgents.handover.note"), stops && t("externalAgents.coordinator.close.stops", stops)].filter(Boolean).join(" ");

  if ("engine" in to && now !== undefined) {
    return <ModelDialog machine={externalAgentMachineName(lead)} program={to.engine} title={`${t("externalAgents.handover.title")} · ${agentBrandLabel(to.engine, "herdr")}`} note={note} onClose={onClose}
      onPick={(choice) => beginHandover(lead, { coordinator: to.engine, ...choice, now }, spaces)} />;
  }
  const answer = async (at: boolean) => {
    if ("engine" in to) { setNow(at); return; }
    setPending(true);
    setFailed(null);
    try {
      await beginHandover(lead, { agentId: to.agent.id, now: at }, spaces);
      onClose();
    } catch (cause) {
      setFailed(failureText(cause));
      setPending(false);
    }
  };
  return (
    <ConfirmDialog open tone="neutral" icon={<ArrowLeftRight size={18} aria-hidden="true" />} title={t("externalAgents.handover.title")} pending={pending}
      body={<>
        {"agent" in to && <span className="mb-1.5 block">{t("externalAgents.handover.toTerminal", { name: compactSidebarRowTitle(to.agent, null) })} {note}</span>}
        {busy && <span className="block">{t("externalAgents.handover.busy")}</span>}
        {failed && <span role="alert" className="mt-1.5 block text-danger">{failed}</span>}
      </>}
      confirmLabel={t(busy ? "externalAgents.handover.wait" : "externalAgents.handover.confirm")}
      alternative={busy ? { label: t("externalAgents.handover.now"), onClick: () => void answer(true) } : undefined}
      onCancel={onClose} onConfirm={() => void answer(false)} />
  );
}

/** On a coordinator's page: how far the one that is to replace it is, or why it did not. */
export function HandoverBar({ lead }: { lead: ExternalAgentRecord }) {
  const { agents, spaces } = useExternalAgentsStore();
  const [failed, setFailed] = useState<string | null>(null);
  const next = agents.find((agent) => agent.successorOf === lead.id);
  if (!next && !lead.handoverFailed) return null;
  const end = async () => {
    setFailed(null);
    try { await api(handover(lead), { method: "DELETE" }); } catch (cause) { setFailed(failureText(cause)); }
  };
  const name = next && agentBrandLabel(next.coordinatorEngine ?? next.program, next.source);
  const asks = next?.attention === "blocked";
  const ended = isCoordinatorDown(lead);
  const words = !next ? t(ended ? "externalAgents.handover.failedEnded" : "externalAgents.handover.failed", { reason: lead.handoverFailed! })
    : asks ? t("externalAgents.handover.blocked", { name: name! })
    : t(isMidTurn(lead) && !isMidTurn(next) && !next.takesOverAtOnce ? "externalAgents.handover.waiting" : ended ? "externalAgents.handover.preparingEnded" : "externalAgents.handover.preparing", { name: name! });
  return (
    <div role={next && !asks ? "status" : "alert"} data-handover="" className={`flex shrink-0 flex-wrap items-center gap-2 border-b border-edge px-4 py-2.5 text-[13px] leading-[18px] text-ink ${next && !asks ? "bg-panel" : "bg-warning/10"}`}>
      {next && !asks ? <LoaderCircle size={16} className="shrink-0 animate-spin text-ink-tertiary motion-reduce:animate-none" aria-hidden="true" />
        : <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden="true" />}
      <div dir="auto" className="min-w-48 flex-1 break-words">
        <p>{words}</p>
        {failed && <p className="text-danger">{failed}</p>}
      </div>
      {asks && <button type="button" onClick={() => revealWorkspaceAgent(resolveSpaceForAgent(next, spaces)?.id ?? null, next.id)} className="ui-button ui-button-sm ui-button-pill ui-button-primary touch:h-11!">{t("externalAgents.handover.open")}</button>}
      <button type="button" onClick={() => void end()} className="ui-button ui-button-sm ui-button-pill touch:h-11!">{t(next ? "externalAgents.handover.cancel" : "teamsNew.gotIt")}</button>
    </div>
  );
}
