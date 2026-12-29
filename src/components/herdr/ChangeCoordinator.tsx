import { useEffect, useState } from "react";
import { ArrowLeftRight, CircleAlert, LoaderCircle } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { agentBrandLabel } from "@/components/herdr/AgentBrandIcon";
import { workersLeft } from "@/components/herdr/CloseAgentsDialog";
import { ModelDialog } from "@/components/herdr/ModelDialog";
import { compactSidebarRowTitle, resolveSpaceForAgent, revealWorkspaceAgent, useExternalAgentsStore } from "@/lib/external-agents-store";
import { failureText } from "@/lib/failure-text";
import { t } from "@/lib/i18n";
import type { SpaceCoordinatorState } from "@/lib/space-coordinator-state";
import { api } from "@/state/api";
import { externalAgentMachineName, isCoordinatorDown, isMidTurn, type CoordinatorHandoverRequest, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { CoordinatorEngine, HerdrSpace } from "../../../shared/herdr-workspace-types";

const handoverPath = (id: string) => `/api/external-agents/${encodeURIComponent(id)}/handover`;

/** Begins to replace a coordinator, and shows its page, which tells how far that is. */
export async function beginHandover(lead: ExternalAgentRecord, request: CoordinatorHandoverRequest, spaces: readonly HerdrSpace[]): Promise<void> {
  await api(handoverPath(lead.id), { method: "POST", body: JSON.stringify(request) });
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

function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/** At the top of a space: how far its coordinator replacement is, or why it failed. Works even when the old coordinator is gone. */
export function HandoverBar({ state }: { state: SpaceCoordinatorState }) {
  const { spaces } = useExternalAgentsStore();
  const [failed, setFailed] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const next = state.kind === "handover" ? state.next : undefined;
  const lead = state.kind === "handover" ? state.lead : state.kind === "handover_failed" ? state.lead : undefined;
  const startedMs = next?.startedAt ? Date.parse(next.startedAt) : NaN;
  const [originMs, setOriginMs] = useState(() => (Number.isFinite(startedMs) ? startedMs : Date.now()));
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setFailed(null);
    setCancelling(false);
    const base = next?.startedAt ? Date.parse(next.startedAt) : NaN;
    setOriginMs(Number.isFinite(base) ? base : Date.now());
    setNowMs(Date.now());
  }, [next?.id, state.kind]);

  useEffect(() => {
    if (state.kind !== "handover") return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [state.kind]);

  if (state.kind !== "handover" && state.kind !== "handover_failed") return null;

  const cancelTargetId = state.kind === "handover" ? (lead?.id ?? state.next.id) : state.lead.id;
  const end = async () => {
    if (cancelling) return;
    setCancelling(true);
    setFailed(null);
    try {
      await api(handoverPath(cancelTargetId), { method: "DELETE" });
    } catch (cause) {
      setFailed(failureText(cause));
    } finally {
      setCancelling(false);
    }
  };

  const name = next && agentBrandLabel(next.coordinatorEngine ?? next.program, next.source);
  const asks = next?.attention === "blocked";
  const ended = !lead || isCoordinatorDown(lead);
  const words = state.kind === "handover_failed"
    ? t(ended ? "externalAgents.handover.failedEnded" : "externalAgents.handover.failed", { reason: state.reason })
    : asks
      ? t("externalAgents.handover.blocked", { name: name! })
      : t(lead && isMidTurn(lead) && !isMidTurn(next!) && !next!.takesOverAtOnce
        ? "externalAgents.handover.waiting"
        : ended
          ? "externalAgents.handover.preparingEnded"
          : "externalAgents.handover.preparing", { name: name! });
  const elapsed = state.kind === "handover" ? formatElapsed((nowMs - originMs) / 1_000) : null;

  return (
    <div role={next && !asks ? "status" : "alert"} data-handover="" className={`flex shrink-0 flex-wrap items-center gap-2 border-b border-edge px-4 py-2.5 text-[13px] leading-[18px] text-ink ${next && !asks ? "bg-panel" : "bg-warning/10"}`}>
      {next && !asks ? <LoaderCircle size={16} className="shrink-0 animate-spin text-ink-tertiary motion-reduce:animate-none" aria-hidden="true" />
        : <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden="true" />}
      <div dir="auto" className="min-w-48 flex-1 break-words">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span>{words}</span>
          {elapsed !== null && <span data-handover-elapsed="" className="text-[12px] text-ink-tertiary tabular-nums">{elapsed}</span>}
        </p>
        {failed && <p className="text-danger">{failed}</p>}
      </div>
      {next && (
        <button
          type="button"
          onClick={() => revealWorkspaceAgent(resolveSpaceForAgent(next, spaces)?.id ?? null, next.id)}
          className={asks ? "ui-button ui-button-sm ui-button-pill ui-button-primary touch:h-11!" : "ui-button ui-button-sm ui-button-pill touch:h-11!"}
        >
          {t(asks ? "externalAgents.handover.open" : "externalAgents.handover.viewNext")}
        </button>
      )}
      <button type="button" disabled={cancelling} onClick={() => void end()} className="ui-button ui-button-sm ui-button-pill touch:h-11! disabled:opacity-50">
        {cancelling ? t("externalAgents.handover.cancelling") : t(next ? "externalAgents.handover.cancel" : "teamsNew.gotIt")}
      </button>
    </div>
  );
}
