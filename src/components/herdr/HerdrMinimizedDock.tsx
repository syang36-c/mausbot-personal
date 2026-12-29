import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { StatusMark } from "@/components/StatusMark";
import { endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { agentMark, compactSidebarRowTitle } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { AgentBrandIcon } from "./AgentBrandIcon";

/** The sessions minimized out of the split, as a bar of buttons that put each one back, or where it is dragged. */
export function HerdrMinimizedDock({ agents, spaceName, onRestore }: { agents: readonly ExternalAgentRecord[]; spaceName: string; onRestore: (agent: ExternalAgentRecord) => void }) {
  if (agents.length === 0) return null;
  return (
    <div role="toolbar" aria-label={t("externalAgents.herdr.minimized")}
      className="touch-room flex h-8 touch:h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-t border-edge bg-panel px-2 text-[12px]">
      <span className="shrink-0 px-1 text-ink-tertiary">{t("externalAgents.herdr.minimized")}</span>
      {agents.map((agent) => {
        const name = compactSidebarRowTitle(agent, spaceName);
        return (
          <button key={agent.id} type="button" onClick={() => onRestore(agent)}
            draggable onDragStart={(e) => startHerdrPaneDrag(e, agent)} onDragEnd={endHerdrPaneDrag}
            title={t("externalAgents.herdr.restorePane", { name })}
            className="inline-flex h-6 max-w-[16rem] shrink-0 items-center gap-1.5 rounded-md border border-hairline bg-card px-2 text-ink transition-colors hover:bg-raised animate-pop-in motion-reduce:animate-none">
            <AgentBrandIcon program={agent.program} source={agent.source} size={13} className="shrink-0" />
            <span dir="auto" className="truncate">{name}</span>
            <StatusMark mark={agentMark(agent)} size={12} label={t(`externalAgents.status.${agent.attention}`)} />
          </button>
        );
      })}
    </div>
  );
}
