import { ArrowLeft } from "lucide-react";
import { compactSidebarRowTitle, coordinatorOf, resolveSpaceForAgent, revealWorkspaceAgent } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { collectHerdrLeafPanes, type HerdrSpace, type HerdrTab } from "../../../shared/herdr-workspace-types";

/** The coordinator of this space that started `agent`. */
export function leadInSpace(agent: ExternalAgentRecord | null | undefined, space: HerdrSpace | null | undefined, agents: ExternalAgentRecord[], spaces: HerdrSpace[]): ExternalAgentRecord | undefined {
  const lead = agent && space && coordinatorOf(agent, agents);
  return lead && resolveSpaceForAgent(lead, spaces)?.id === space.id ? lead : undefined;
}

/** Over a terminal a coordinator started: the way back to it. Nothing while the coordinator stands in the same tab. */
export function BackToCoordinator({ lead, space, beside }: { lead: ExternalAgentRecord; space: HerdrSpace; beside: HerdrTab | null | undefined }) {
  if (beside && collectHerdrLeafPanes(beside.root).some((leaf) => leaf.agentId === lead.id)) return null;
  const back = t("externalAgents.coordinator.backTo", { name: compactSidebarRowTitle(lead, null) });
  return (
    <nav aria-label={back} className="flex h-9 shrink-0 items-center px-1.5 pt-1.5 touch:h-12">
      <button type="button" onClick={() => revealWorkspaceAgent(space.id, lead.id)} className="ui-button ui-button-sm min-w-0 shrink-0 gap-1.5 touch:h-11!">
        <ArrowLeft size={14} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
        <span dir="auto" className="max-w-[24ch] truncate">{back}</span>
      </button>
    </nav>
  );
}
