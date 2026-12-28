import { ConfirmDialog } from "@/components/ConfirmDialog";
import { compactSidebarRowTitle, coordinatorOf, useExternalAgentsStore } from "@/lib/external-agents-store";
import { intlLocale, t } from "@/lib/i18n";
import { useCoordinatorOverview } from "@/lib/use-coordinator-overview";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

const NAMES_SHOWN = 5;

const isBusy = ({ attention }: ExternalAgentRecord) => attention === "working" || attention === "blocked";
const isLead = (agent: ExternalAgentRecord) => Boolean(agent.coordinator) && agent.attention !== "finished";
const listed = (names: readonly string[]) => new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(names.slice(0, NAMES_SHOWN)) + (names.length > NAMES_SHOWN ? "…" : "");
const titles = (agents: readonly ExternalAgentRecord[]) => ({ count: agents.length, names: listed(agents.map((agent) => compactSidebarRowTitle(agent, null))) });

/** Closing it loses work in progress, or leaves workers without the one who gives them work. */
export const asksBeforeClosing = (agent: ExternalAgentRecord): boolean => isBusy(agent) || isLead(agent);

/** A coordinator's workers that are busy: those that end with it and those that go on. */
export function workersLeft(lead: ExternalAgentRecord, agents: readonly ExternalAgentRecord[], closing: readonly ExternalAgentRecord[] = []) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const ends = (agent: ExternalAgentRecord | undefined): boolean =>
    agent !== undefined && (agent.id === lead.id || (Boolean(agent.endsWithParent) && ends(byId.get(agent.parent ?? ""))));
  const workers = agents.filter((agent) => isBusy(agent) && !closing.some(({ id }) => id === agent.id) && coordinatorOf(agent, agents)?.id === lead.id);
  const stopped = workers.filter(ends), kept = workers.filter((agent) => !ends(agent));
  return { stops: stopped.length > 0 && titles(stopped), keeps: kept.length > 0 && titles(kept) };
}

/** What closing a coordinator does to the terminals it started, and what its list still holds. */
function CoordinatorLoss({ lead, closing }: { lead: ExternalAgentRecord; closing: readonly ExternalAgentRecord[] }) {
  const { agents } = useExternalAgentsStore();
  const left = [...new Set(useCoordinatorOverview(lead).overview.rows.filter(({ state, name, worker }) => state !== "done" && state !== "other" && name && !worker).map(({ name }) => name))];
  const { stops, keeps } = workersLeft(lead, agents, closing);
  return (
    <>
      {stops && <span className="mb-1.5 block">{t("externalAgents.coordinator.close.stops", stops)}</span>}
      {keeps && <span className="mb-1.5 block">{t("externalAgents.coordinator.close.keeps", keeps)}</span>}
      {!stops && !keeps && <span className="mb-1.5 block">{t("externalAgents.coordinator.close.noWorkers")}</span>}
      {left.length > 0 && <span className="mb-1.5 block">{t("externalAgents.coordinator.close.left", { count: left.length, names: listed(left) })}</span>}
      <span className="block">{t("externalAgents.coordinator.close.final")}</span>
    </>
  );
}

/** Asked before terminals that are at work, or that coordinate others, are closed. */
export function CloseAgentsDialog({ closing, onCancel, onConfirm }: { closing: readonly ExternalAgentRecord[] | null; onCancel: () => void; onConfirm: () => void }) {
  const lead = closing?.find(isLead);
  const busy = closing?.filter((agent) => isBusy(agent) && agent !== lead) ?? [];
  return (
    <ConfirmDialog
      open={closing !== null}
      title={t(lead ? "externalAgents.coordinator.close.title" : "externalAgents.pane.closeBusyTitle")}
      body={<>
        {busy.length > 0 && <span className={lead && "mb-1.5 block"}>{t("externalAgents.pane.closeBusyBody", titles(busy))}</span>}
        {lead && <CoordinatorLoss lead={lead} closing={closing!} />}
      </>}
      confirmLabel={t(lead ? "externalAgents.coordinator.close.confirm" : "externalAgents.closeTerminal")}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
