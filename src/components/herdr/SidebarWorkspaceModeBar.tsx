import { useMemo } from "react";
import { Bot as BotIcon, Plus } from "lucide-react";
import {
  AgentBrandIcon,
  AgentStatusRing,
} from "@/components/herdr/AgentBrandIcon";
import { NewProjectSessionDialog } from "@/components/herdr/NewProjectSessionDialog";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus,
  clearWorkspaceSelection,
  closeNewProjectSessionDialog,
  compactSidebarRowTitle,
  compareExternalAgents,
  filterWorkspaceSidebarAgents,
  formatAgentDisplay,
  formatRelativeAge,
  hasWorkspaceSelection,
  openNewProjectSessionDialog,
  projectFolderForAgent,
  resolveSpaceForAgent,
  selectExternalAgent,
  selectWorkspaceSpace,
  setBotsSubFilter,
  setSidebarWorkspaceMode,
  useBotsSubFilter,
  useExternalAgentsStore,
  useProjectSessionDialogRequest,
  useSelectedExternalAgentId,
  useSidebarWorkspaceMode,
  type BotsSubFilter,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { ExternalAgentRecord } from "../../../shared/external-agents";

/**
 * Sticky F-Pattern Mode Switcher (`机器人 | 工作区`) + Prominent Live Running Strip +
 * `机器人 / Antigravity / Codex · CLI` entry pills + Project Session Dialog host.
 */
export function SidebarWorkspaceModeBar({
  density,
  query,
  onOpened,
}: {
  density: SidebarDensity;
  query: string;
  onOpened?: () => void;
}) {
  const advanced = useAdvancedMode();
  const mode = useSidebarWorkspaceMode();
  const subFilter = useBotsSubFilter();
  const projectDialogReq = useProjectSessionDialogRequest();
  const { agents, spaces, available } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const openWorkspaceAgents = useMemo(
    () => filterWorkspaceSidebarAgents(agents, spaces, null),
    [agents, spaces],
  );
  const activelyRunning = useMemo(
    () => agents.filter((a) => a.attention === "working" || a.attention === "blocked"),
    [agents],
  );
  const agyConversations = useMemo(
    () => agents.filter((a) => a.source === "agy-desktop").sort(compareExternalAgents),
    [agents],
  );
  const cliSessions = useMemo(
    () =>
      agents
        .filter((a) => a.source === "codex-standalone" || a.source === "claude-standalone")
        .sort(compareExternalAgents),
    [agents],
  );

  const overallStatus = aggregateAgentsStatus(openWorkspaceAgents);
  const workspaceCount = openWorkspaceAgents.length || spaces.length;

  const ensureChat = () => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  };

  const handleSelectBots = () => {
    clearWorkspaceSelection();
    setSidebarWorkspaceMode("bots");
  };

  const handleSelectWorkspace = () => {
    ensureChat();
    setSidebarWorkspaceMode("workspace");
    if (!hasWorkspaceSelection()) {
      const firstWorking = activelyRunning[0];
      if (firstWorking) {
        const sp = resolveSpaceForAgent(firstWorking, spaces);
        if (sp) selectWorkspaceSpace(sp.id, firstWorking.id);
        else selectExternalAgent(firstWorking.id);
      } else if (spaces[0]) {
        const match = openWorkspaceAgents.find((a) => resolveSpaceForAgent(a, spaces)?.id === spaces[0]!.id);
        selectWorkspaceSpace(spaces[0]!.id, match?.id ?? null);
      } else if (openWorkspaceAgents[0]) {
        selectExternalAgent(openWorkspaceAgents[0].id);
      }
    }
  };

  const openDiscoveredSession = (agent: ExternalAgentRecord) => {
    ensureChat();
    // Keep sidebar in "bots" mode while viewing AGY / CLI session from the sub-filter!
    selectExternalAgent(agent.id);
    setSidebarWorkspaceMode("bots");
    onOpened?.();
  };

  const showModeBar = density !== "icons" && !query.trim() && (available || mode === "workspace");

  return (
    <>
      {showModeBar && (
        <div className="sticky top-0 z-20 -mx-1 mb-1 bg-panel/95 px-2.5 py-1 backdrop-blur-md max-md:bg-app/95">
          {/* Prominent Live Running Strip when in Bots mode so active non-bot work is immediately visible */}
          {mode === "bots" && activelyRunning.length > 0 && (
            <div className="mb-1.5 flex flex-col gap-0.5 rounded-lg border border-hairline/70 bg-raised/50 p-1">
              {activelyRunning.slice(0, 2).map((agent) => {
                const info = formatAgentDisplay(agent, advanced);
                return (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => {
                      ensureChat();
                      const sp = agent.source === "herdr" ? resolveSpaceForAgent(agent, spaces) : undefined;
                      if (sp) selectWorkspaceSpace(sp.id, agent.id);
                      else selectExternalAgent(agent.id);
                      onOpened?.();
                    }}
                    className={cn(
                      "flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-start text-[11.5px] transition-colors hover:bg-card",
                      SIMPLE_ROW_FOCUS,
                    )}
                  >
                    <AgentBrandIcon program={agent.program} source={agent.source} size={13} className="shrink-0" />
                    <span dir="auto" className="min-w-0 flex-1 truncate font-medium text-ink">
                      {compactSidebarRowTitle(agent, info.title)}
                    </span>
                    <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={12} className="shrink-0" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Primary 2-Tab Switcher: 机器人 | 工作区 */}
          <div
            role="tablist"
            aria-label={t("externalAgents.mode.aria")}
            className="grid grid-cols-2 gap-0.5 rounded-lg border border-hairline/60 bg-raised/60 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "bots"}
              onClick={handleSelectBots}
              className={cn(
                "flex h-7 items-center justify-center rounded-[6px] px-2 text-[12px] font-medium transition-colors",
                SIMPLE_ROW_FOCUS,
                mode === "bots" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink",
              )}
            >
              <span className="truncate">{t("externalAgents.mode.bots")}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === "workspace"}
              onClick={handleSelectWorkspace}
              className={cn(
                "flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium transition-colors",
                SIMPLE_ROW_FOCUS,
                mode === "workspace" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink",
              )}
            >
              <span className="truncate">{t("externalAgents.mode.workspace")}</span>
              {overallStatus.attention === "blocked" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
              ) : overallStatus.attention === "working" ? (
                <span className="size-1.5 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              ) : workspaceCount > 0 ? (
                <span className="rounded-full bg-raised px-1.5 text-[10px] font-medium leading-4 text-ink-tertiary tabular-nums">
                  {workspaceCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Clean 3-Pill Entry Bar under Bots mode: 机器人 | Antigravity | Codex · CLI */}
          {mode === "bots" && (agyConversations.length > 0 || cliSessions.length > 0) && (
            <div className="mt-1.5 flex items-center gap-1">
              {(
                [
                  { id: "bots", label: t("externalAgents.subFilter.bots"), count: 0 },
                  { id: "agy", label: t("externalAgents.subFilter.agy"), count: agyConversations.length },
                  { id: "cli", label: t("externalAgents.subFilter.cli"), count: cliSessions.length },
                ] as ReadonlyArray<{ id: BotsSubFilter; label: string; count: number }>
              ).map((pill) => {
                const active = subFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => {
                      if (pill.id === "bots") clearWorkspaceSelection();
                      setBotsSubFilter(pill.id);
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors",
                      SIMPLE_ROW_FOCUS,
                      active
                        ? "bg-ink text-app"
                        : "bg-raised/60 text-ink-secondary hover:bg-raised hover:text-ink",
                    )}
                  >
                    <span className="truncate">{pill.label}</span>
                    {pill.count > 0 && pill.id !== "bots" && (
                      <span className={cn("text-[10px] tabular-nums", active ? "text-app/80" : "text-ink-tertiary")}>
                        {pill.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-filter lists for Antigravity Desktop or Codex/Claude CLI conversations */}
      {showModeBar && mode === "bots" && subFilter !== "bots" && (
        <div className="flex flex-col gap-1 px-1 pb-2">
          <div className="flex items-center justify-between px-2 py-0.5">
            <span className="text-[11px] font-medium text-ink-tertiary">
              {subFilter === "agy" ? t("externalAgents.herdr.agyDesktop") : t("externalAgents.subFilter.cli")}
            </span>
            <button
              type="button"
              onClick={() =>
                openNewProjectSessionDialog({ kind: subFilter === "agy" ? "agy" : "codex" })
              }
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
            >
              <Plus size={12} aria-hidden="true" />
              <span>{t("externalAgents.startToggle")}</span>
            </button>
          </div>

          {(subFilter === "agy" ? agyConversations : cliSessions).slice(0, 24).map((agent) => {
            const active = isChatView && selectedAgentId === agent.id;
            const info = formatAgentDisplay(agent, advanced);
            const folder = projectFolderForAgent(agent);
            const age = formatRelativeAge(agent.updatedAt);
            return (
              <div key={agent.id} className="group relative flex items-center">
                <button
                  type="button"
                  onClick={() => openDiscoveredSession(agent)}
                  className={cn(
                    "flex min-h-9 w-full items-center gap-2 rounded-lg py-1 ps-2.5 pe-9 text-start transition-colors",
                    SIMPLE_ROW_FOCUS,
                    active ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
                  )}
                >
                  <AgentBrandIcon program={agent.program} source={agent.source} size={15} className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="truncate text-[12.5px] leading-4 text-ink">
                      {compactSidebarRowTitle(agent, info.title)}
                    </div>
                    <div className="truncate text-[10.5px] leading-3.5 text-ink-tertiary tabular-nums">
                      {[folder, age].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {(agent.attention === "working" || agent.attention === "blocked") && (
                    <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={12} className="shrink-0" />
                  )}
                </button>
                {agent.cwd && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openNewProjectSessionDialog({
                        kind: "bot",
                        cwd: agent.cwd,
                        machine: agent.machine,
                        name: folder ?? undefined,
                      });
                    }}
                    title={t("externalAgents.projectDialog.makeBotAction")}
                    aria-label={t("externalAgents.projectDialog.makeBotAction")}
                    className="absolute end-1.5 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                  >
                    <BotIcon size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {projectDialogReq && (
        <NewProjectSessionDialog
          initialKind={projectDialogReq.kind ?? "bot"}
          initialCwd={projectDialogReq.cwd}
          initialMachine={projectDialogReq.machine}
          initialName={projectDialogReq.name}
          onClose={closeNewProjectSessionDialog}
          onOpened={onOpened}
        />
      )}
    </>
  );
}

