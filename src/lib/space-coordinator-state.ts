import { isCoordinatorDown, type ExternalAgentRecord } from "../../shared/external-agents";

export type SpaceCoordinatorState =
  | { kind: "none" }
  | { kind: "active"; lead: ExternalAgentRecord }
  | { kind: "down"; lead: ExternalAgentRecord }
  | { kind: "handover"; lead?: ExternalAgentRecord; next: ExternalAgentRecord }
  | { kind: "handover_failed"; lead: ExternalAgentRecord; reason: string };

export function spaceCoordinatorState(
  spaceAgents: readonly ExternalAgentRecord[],
): SpaceCoordinatorState {
  const next = spaceAgents.find((a) => Boolean(a.successorOf) && a.attention !== "finished");
  if (next) {
    const lead = spaceAgents.find((a) => a.id === next.successorOf) ?? spaceAgents.find((a) => Boolean(a.coordinator));
    return { kind: "handover", ...(lead ? { lead } : {}), next };
  }
  const activeLead = spaceAgents.find((a) => Boolean(a.coordinator) && !isCoordinatorDown(a));
  if (activeLead) {
    return activeLead.handoverFailed
      ? { kind: "handover_failed", lead: activeLead, reason: activeLead.handoverFailed }
      : { kind: "active", lead: activeLead };
  }
  const downLead = spaceAgents.find((a) => Boolean(a.coordinator));
  if (downLead) {
    return downLead.handoverFailed
      ? { kind: "handover_failed", lead: downLead, reason: downLead.handoverFailed }
      : { kind: "down", lead: downLead };
  }
  return { kind: "none" };
}
