import { useMemo } from "react";
import { Building2 } from "lucide-react";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { useUrgentMark } from "@/components/herdr/WorkspaceUrgentChip";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus, clearWorkspaceSelection, closeAgentAtelier,
  filterWorkspaceSidebarAgents, hasWorkspaceSelection, openAgentAtelier,
  resolveSpaceForAgent, selectExternalAgent, selectWorkspaceSpace,
  setSidebarWorkspaceMode, useAgentAtelierOpen, useExternalAgentsStore,
  useSidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/** The atelier's one entry, at the right end of the window's top bar beside settings: the atelier shows the bots and
 * the machines' agents together and closes from its own top right, so it belongs to neither sidebar tab. Its dot is
 * the agents' live state: amber while one is blocked, green while one works. */
export function AtelierFrameButton({ className }: { className: string }) {
  const atelierOpen = useAgentAtelierOpen();
  const { agents } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");
  const hasBlocked = agents.some((a) => a.attention === "blocked");
  const working = hasBlocked || agents.some((a) => a.attention === "working");

  const handleOpen = () => {
    if (atelierOpen) {
      closeAgentAtelier();
      return;
    }
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    openAgentAtelier();
  };

  return (
    <button
      type="button"
      data-frame-atelier
      onClick={handleOpen}
      aria-pressed={atelierOpen}
      aria-label={t("externalAgents.atelier.openAria")}
      title={t("sidebar.nav.agentAtelier")}
      className={cn(className, "relative", atelierOpen && "bg-ink/[0.07] text-ink")}
    >
      <Building2 size={14} aria-hidden="true" />
      {working && <span aria-hidden="true" className={cn("absolute end-0.5 top-0.5 size-1.5 rounded-full", hasBlocked ? "bg-warning" : "bg-success")} />}
    </button>
  );
}

/**
 * Sticky F-Pattern 3-Mode Switcher (`机器人 | 项目 | 空间`).
 * Live status dots and counts are embedded directly in the mode tabs without redundant banner chrome.
 */
export function SidebarWorkspaceModeBar({
  density,
  query,
}: {
  density: SidebarDensity;
  query: string;
}) {
  const mode = useSidebarWorkspaceMode();
  const urgent = useUrgentMark(mode !== "bots");
  const { agents, spaces, available } = useExternalAgentsStore();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(() => filterWorkspaceSidebarAgents(agents, spaces), [agents, spaces]);

  const overallWorkspaceStatus = useMemo(() => aggregateAgentsStatus(openWorkspaceAgents), [openWorkspaceAgents]);
  const workspaceCount = spaces.length || openWorkspaceAgents.length;

  const ensureChat = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const handleSelectBots = () => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectWorkspace = () => {
    closeAgentAtelier();
    ensureChat();
    setSidebarWorkspaceMode("workspace");
    if (!hasWorkspaceSelection()) {
      const firstWorking = openWorkspaceAgents.find((a) => a.attention === "working" || a.attention === "blocked");
      const sp = firstWorking && resolveSpaceForAgent(firstWorking, spaces);
      if (firstWorking && sp) {
        selectWorkspaceSpace(sp.id, firstWorking.id);
      } else if (spaces[0]) {
        const match = openWorkspaceAgents.find((a) => resolveSpaceForAgent(a, spaces)?.id === spaces[0]!.id);
        selectWorkspaceSpace(spaces[0]!.id, match?.id ?? null);
      } else if (openWorkspaceAgents[0]) {
        selectExternalAgent(openWorkspaceAgents[0].id);
      }
    }
  };

  const showModeBar = density !== "icons" && !query.trim() && (available || mode !== "bots");

  return (
    <>
      {showModeBar && (
        <div className="sticky top-0 z-20 -mx-1 mb-1 bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
          <div role="tablist" aria-label={t("externalAgents.mode.aria")} className="grid grid-cols-2 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5">
            <button
              type="button" role="tab" aria-selected={mode === "bots"} onClick={handleSelectBots}
              className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "bots" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.bots")}</span>
              {urgent && <span data-bots-urgent={urgent} className={cn("size-1.5 shrink-0 rounded-full", urgent === "waiting" ? "bg-warning" : "bg-accent")} aria-hidden="true" />}
            </button>

            <button
              type="button" role="tab" aria-selected={mode === "workspace"} onClick={handleSelectWorkspace}
              className={cn("flex h-7.5 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[13px] font-medium transition-colors", SIMPLE_ROW_FOCUS, mode === "workspace" ? "bg-card font-semibold text-ink shadow-2xs" : "text-ink-secondary hover:text-ink")}
            >
              <span className="truncate">{t("externalAgents.mode.workspace")}</span>
              {overallWorkspaceStatus.attention === "blocked" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              ) : overallWorkspaceStatus.attention === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              ) : overallWorkspaceStatus.unreadDone || overallWorkspaceStatus.attention === "done" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              ) : workspaceCount > 0 ? (
                <span className="text-[11px] font-normal text-ink-tertiary tabular-nums">{workspaceCount}</span>
              ) : null}
            </button>
          </div>
        </div>
      )}

    </>
  );
}
