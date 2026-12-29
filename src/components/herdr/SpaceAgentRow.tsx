import { memo } from "react";
import { MoreHorizontal, PanelBottomClose } from "lucide-react";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import { AgentAge } from "@/components/herdr/SidebarExternalSessions";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS, watchSidebarSelection } from "@/components/SidebarSimpleTop";
import { StatusMark } from "@/components/StatusMark";
import { cn } from "@/lib/cn";
import { agentMark, compactSidebarRowTitle, formatAgentDisplay } from "@/lib/external-agents-store";
import { endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

/** A terminal under its space in the sidebar. */
export const SpaceAgentRow = memo(function SpaceAgentRow({ agent, spaceId, spaceName, led = false, minimized, waitedOn, handingOver = false, active, shown, advanced, menuOpen, openAgent, setMenu, setPaneDropSpaceId }: {
  agent: ExternalAgentRecord;
  spaceId: string;
  spaceName: string;
  /** Its coordinator started it: it stands under that one, while it is on screen. */
  led?: boolean;
  minimized: boolean;
  /** A terminal it started, which has no row, waits for the person. */
  waitedOn: boolean;
  /** Part of an active coordinator handover (outgoing lead or incoming successor). */
  handingOver?: boolean;
  /** Its pane has the focus. */
  active: boolean;
  /** Its pane is on screen. */
  shown: boolean;
  advanced: boolean;
  locale: string;
  menuOpen: boolean;
  openAgent: (agent: ExternalAgentRecord, spaceId: string) => void;
  setMenu: (menu: { kind: "agent"; spaceId: string; agentId: string; x: number; y: number }) => void;
  setPaneDropSpaceId: (id: string | null) => void;
}) {
  const title = compactSidebarRowTitle(agent, spaceName);
  const info = formatAgentDisplay(agent, advanced);
  const mark = waitedOn ? "needs" : agentMark(agent);
  const canClose = agent.source === "herdr" && Boolean(agent.terminalId);

  return (
    <div className="group relative flex items-center">
      <button
        type="button"
        draggable={canClose}
        onDragStart={(e) => startHerdrPaneDrag(e, agent)}
        onDragEnd={() => { endHerdrPaneDrag(); setPaneDropSpaceId(null); }}
        data-sidebar-external-agent={agent.id}
        data-pane-shown={shown ? "" : undefined}
        ref={active ? watchSidebarSelection : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => openAgent(agent, spaceId)}
        title={[info.title, handingOver && t("externalAgents.handover.inProgress"), minimized && t("externalAgents.herdr.minimized"), info.subtitle].filter(Boolean).join(" — ")}
        className={cn(
          "flex min-h-8 w-full scroll-mt-12 items-center gap-2 rounded-lg py-1 pe-2.5 text-start transition-colors", led ? "ps-[62px]" : "ps-10",
          canClose && "touch:pe-11",
          SIMPLE_ROW_FOCUS,
          active ? rowSelectedSurface : shown ? "bg-ink/[0.04] hover:bg-raised" : "hover:bg-raised",
        )}
      >
        <AgentBrandIcon program={agent.program} source={agent.source} size={14} className={cn("shrink-0", minimized && !active && "opacity-60")} />
        <span dir="auto" className={cn("min-w-0 flex-1 truncate text-[13px] leading-[18px]",
          active ? "font-semibold text-ink" : minimized ? "text-ink-tertiary" : agent.coordinator || shown ? "font-medium text-ink" : "text-ink/90")}>
          {title}
        </span>
        {handingOver && (
          <span data-handover-badge="" className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium leading-3 text-accent">
            {t("externalAgents.handover.inProgress")}
          </span>
        )}
        <span className={cn("flex shrink-0 items-center gap-1.5", canClose && "transition-[margin] group-hover:me-6 group-focus-within:me-6 touch:me-0")}>
          {minimized && <PanelBottomClose size={13} role="img" aria-label={t("externalAgents.herdr.minimized")} className="text-ink-tertiary" />}
          {mark ? <StatusMark mark={mark} size={13} label={waitedOn ? undefined : agent.helping ? t("externalAgents.coordinator.busy.workers") : t(`externalAgents.status.${agent.attention}`)} />
            : <span className={cn("text-[12px] text-ink-tertiary tabular-nums", canClose && "group-hover:hidden group-focus-within:hidden touch:inline")}><AgentAge updatedAt={agent.updatedAt} /></span>}
        </span>
      </button>

      {canClose && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ kind: "agent", spaceId, agentId: agent.id, x: rect.left, y: rect.bottom + 4 });
          }}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={t("sidebar.bot.more")}
          aria-label={`${title} · ${t("sidebar.bot.more")}`}
          className="absolute end-1 flex size-6 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
        >
          <MoreHorizontal size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
});
