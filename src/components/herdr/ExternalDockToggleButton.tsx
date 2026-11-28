import { useMemo } from "react";
import { ExternalDockHeaderButton } from "@/components/herdr/ExternalSessionsSideDock";
import {
  openExternalDock,
  setExternalDockOpen,
  setExternalDockOverlayOpen,
  useExternalAgentsStore,
  useExternalDockOpen,
  useExternalDockOverlayOpen,
  useSelectedExternalAgentId,
  useSelectedWorkspaceSpaceId,
} from "@/lib/external-agents-store";
import { closeSidePanels } from "@/lib/page-open";
import { useMediaQuery } from "@/lib/use-media-query";
import { closeInbox, useInboxPanel } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

/**
 * Isolated header toggle button for `ExternalSessionsSideDock` so `ChatView` and
 * `ExternalAgentCenterView` stay lean and never re-render on external-agent polls.
 */
export function ExternalDockToggleButton({ className }: { className?: string }) {
  const { agents, available } = useExternalAgentsStore();
  const externalDockOpen = useExternalDockOpen();
  const externalDockOverlayOpen = useExternalDockOverlayOpen();
  const selectedSpaceId = useSelectedWorkspaceSpaceId();
  const selectedAgentId = useSelectedExternalAgentId();
  const desktopDockFits = useMediaQuery("(min-width: 1200px)", true);
  const dispatch = useStoreDispatch();
  const inboxPanel = useInboxPanel();
  const hasOtherRightPanel = useStoreSelector((s) =>
    Boolean(s.computerOpen || s.settingsOpen || s.inspectorOpen || s.activityOpen || s.forkPanel),
  );

  const { runningCount, blockedCount, totalCount } = useMemo(() => {
    let running = 0;
    let blocked = 0;
    let total = 0;
    for (const a of agents) {
      if (a.attention === "working" || a.attention === "blocked") running++;
      if (a.attention === "blocked") blocked++;
      if (a.source === "agy-desktop" || a.source === "codex-standalone" || a.source === "claude-standalone") {
        total++;
      }
    }
    return { runningCount: running, blockedCount: blocked, totalCount: total };
  }, [agents]);

  if (!available && totalCount === 0 && runningCount === 0) return null;

  const hasWorkspaceTerminalStage = Boolean(selectedSpaceId || selectedAgentId?.startsWith("herdr:"));
  const anyBlockingPanel = hasOtherRightPanel || inboxPanel.open;
  const effectiveOpen =
    desktopDockFits && !hasWorkspaceTerminalStage
      ? externalDockOpen && !anyBlockingPanel
      : externalDockOverlayOpen;

  const handleClick = () => {
    if (effectiveOpen) {
      if (desktopDockFits && !hasWorkspaceTerminalStage) setExternalDockOpen(false);
      else setExternalDockOverlayOpen(false);
      return;
    }
    if (anyBlockingPanel) {
      closeSidePanels(dispatch);
      closeInbox();
    }
    openExternalDock();
  };

  return (
    <ExternalDockHeaderButton
      open={effectiveOpen}
      runningCount={runningCount}
      blockedCount={blockedCount}
      totalCount={totalCount}
      onClick={handleClick}
      className={className}
    />
  );
}
