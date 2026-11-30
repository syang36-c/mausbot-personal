import { useMemo, useState } from "react";
import {
  Bot as BotIcon,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderOpen,
  Plus,
} from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import {
  groupSessionsByProjectFolder,
  type ExternalDockTab,
  type ProjectSessionFolderGroup,
} from "@/components/herdr/ExternalSessionsSideDock";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  compactSidebarRowTitle,
  compareExternalAgents,
  formatRelativeAge,
  openNewProjectSessionDialog,
  projectFolderForAgent,
  resolveSpaceForAgent,
  selectWorkspaceSpace,
  setExternalDockTab,
  shortenAgentHomePath,
  statusLabelForAgent,
  useExternalAgentsStore,
  useExternalDockTab,
  useSelectedExternalAgentId,
  type SidebarWorkspaceMode,
} from "@/lib/external-agents-store";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

function compactTokenLabel(tokens: number | undefined): string | null {
  if (typeof tokens !== "number" || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k tok` : `${tokens} tok`;
}

function machineBadgeLabel(agent: ExternalAgentRecord): string {
  return agent.source === "agy-desktop" ? "AGY" : agent.machine === "wsl" ? "WSL" : "Windows";
}

export interface SidebarExternalSessionsProps {
  density: SidebarDensity;
  query: string;
  mode: SidebarWorkspaceMode;
  onOpened?: () => void;
  agentsOverride?: readonly ExternalAgentRecord[];
  spacesOverride?: readonly HerdrSpace[];
}

export function SidebarExternalSessions({
  density,
  query,
  mode,
  onOpened,
  agentsOverride,
  spacesOverride,
}: SidebarExternalSessionsProps) {
  const advanced = useAdvancedMode();
  const storeSnapshot = useExternalAgentsStore();
  const agents = agentsOverride ?? storeSnapshot.agents;
  const spaces = spacesOverride ?? storeSnapshot.spaces;
  const activeTab = useExternalDockTab();
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  // Progressive disclosure: ALL folders default to collapsed (false) unless explicitly opened or searched
  const [expandedByTab, setExpandedByTab] = useState<Record<string, Record<string, boolean>>>({});

  const normalizedQuery = query.trim().toLowerCase();
  const isSearchMode = Boolean(normalizedQuery);
  const visible = mode === "sessions" || isSearchMode;

  const activelyRunning = useMemo(
    () => agents.filter((a) => a.attention === "blocked" || a.attention === "working").sort(compareExternalAgents),
    [agents],
  );
  const blockedRunning = useMemo(() => activelyRunning.filter((a) => a.attention === "blocked"), [activelyRunning]);
  const workingRunning = useMemo(() => activelyRunning.filter((a) => a.attention === "working"), [activelyRunning]);
  const agyConversations = useMemo(
    () => agents.filter((a) => a.source === "agy-desktop").sort(compareExternalAgents),
    [agents],
  );
  const cliSessions = useMemo(
    () => agents.filter((a) => a.source === "codex-standalone" || a.source === "claude-standalone").sort(compareExternalAgents),
    [agents],
  );

  const folderSourceAgents = useMemo(() => {
    if (isSearchMode) {
      return [...agyConversations, ...cliSessions].filter((agent) => {
        const folder = resolveSpaceForAgent(agent, spaces)?.name || projectFolderForAgent(agent) || "";
        return `${agent.title} ${folder} ${agent.cwd ?? ""} ${agent.program}`.toLowerCase().includes(normalizedQuery);
      });
    }
    return activeTab === "agy" ? agyConversations : cliSessions;
  }, [activeTab, agyConversations, cliSessions, isSearchMode, normalizedQuery, spaces]);

  const folderGroups = useMemo(
    () => (!isSearchMode && activeTab === "running" ? [] : groupSessionsByProjectFolder(folderSourceAgents, spaces)),
    [activeTab, folderSourceAgents, isSearchMode, spaces],
  );

  if (!visible) return null;
  if (isSearchMode && folderGroups.length === 0) return null;

  const handleOpenAgent = (agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    if (agent.source === "herdr") {
      const sp = resolveSpaceForAgent(agent, spaces);
      selectWorkspaceSpace(sp?.id ?? null, agent.id);
    } else {
      selectWorkspaceSpace(null, agent.id);
    }
    onOpened?.();
  };

  if (density === "icons") {
    const iconItems = (activelyRunning.length > 0 ? activelyRunning : [...agyConversations, ...cliSessions]).slice(0, 6);
    return (
      <div className="flex flex-col items-center gap-1.5 pt-2">
        {iconItems.map((agent) => {
          const active = isChatView && selectedAgentId === agent.id;
          return (
            <button
              key={agent.id}
              type="button"
              title={agent.title}
              aria-label={agent.title}
              onClick={() => handleOpenAgent(agent)}
              className={cn(
                "relative flex size-9 items-center justify-center rounded-xl transition-colors",
                SIMPLE_ROW_FOCUS,
                active ? rowSelectedSurface : "hover:bg-raised",
              )}
            >
              <AgentBrandIcon program={agent.program} source={agent.source} size={17} />
              {(agent.attention === "working" || agent.attention === "blocked") && (
                <span className={cn("absolute end-1 top-1 size-2 rounded-full", agent.attention === "blocked" ? "bg-warning" : "bg-success")} />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const isFolderExpanded = (group: ProjectSessionFolderGroup): boolean => {
    if (isSearchMode) return true;
    return Boolean(expandedByTab[activeTab]?.[group.key]);
  };

  const anyExpanded = folderGroups.some((g) => isFolderExpanded(g));
  const handleToggleFolder = (key: string, currentlyExpanded: boolean) => {
    setExpandedByTab((prev) => ({
      ...prev,
      [activeTab]: { ...prev[activeTab], [key]: !currentlyExpanded },
    }));
  };
  const handleToggleAllFolders = () => {
    const nextState = !anyExpanded;
    const nextMap: Record<string, boolean> = {};
    for (const group of folderGroups) nextMap[group.key] = nextState;
    setExpandedByTab((prev) => ({ ...prev, [activeTab]: nextMap }));
  };

  const renderRunningRow = (agent: ExternalAgentRecord, highlightBlocked: boolean) => {
    const active = isChatView && selectedAgentId === agent.id;
    const folderLabel = resolveSpaceForAgent(agent, spaces)?.name || projectFolderForAgent(agent) || shortenAgentHomePath(agent.cwd);
    const metaParts = [
      machineBadgeLabel(agent),
      folderLabel,
      statusLabelForAgent(agent.attention),
      formatRelativeAge(agent.updatedAt),
    ].filter(Boolean);

    return (
      <button
        key={agent.id}
        type="button"
        onClick={() => handleOpenAgent(agent)}
        className={cn(
          "flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition-colors motion-reduce:transition-none",
          SIMPLE_ROW_FOCUS,
          highlightBlocked ? "bg-warning/10 ring-1 ring-warning/30 hover:bg-warning/15" : active ? rowSelectedSurface : "hover:bg-raised",
        )}
      >
        <AgentBrandIcon program={agent.program} source={agent.source} size={15} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div dir="auto" className="truncate text-[13px] font-medium leading-[18px] text-ink">
            {compactSidebarRowTitle(agent, folderLabel ?? null)}
          </div>
          <div className="truncate text-[11.5px] leading-4 text-ink-secondary tabular-nums">{metaParts.join(" · ")}</div>
        </div>
        <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={12} className="shrink-0" />
      </button>
    );
  };

  const subTabs: ReadonlyArray<{ id: ExternalDockTab; label: string; count: number }> = [
    { id: "agy", label: "AGY", count: agyConversations.length },
    { id: "cli", label: "CLI", count: cliSessions.length },
    { id: "running", label: "运行", count: activelyRunning.length },
  ];

  return (
    <div data-sidebar-external-sessions="" className="flex flex-col gap-1.5 pt-0.5">
      {!isSearchMode && (
        <div className="flex items-center gap-1 px-1">
          <div role="tablist" aria-label="外部会话分类" className="flex min-w-0 flex-1 items-center gap-0.5 rounded-lg border border-hairline/65 bg-raised/55 p-0.5">
            {subTabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setExternalDockTab(tab.id)}
                  className={cn(
                    "flex h-7 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[12px] transition-colors motion-reduce:transition-none",
                    SIMPLE_ROW_FOCUS,
                    selected ? "bg-card font-semibold text-ink shadow-2xs" : "font-medium text-ink-secondary hover:text-ink",
                  )}
                >
                  {tab.id === "running" && tab.count > 0 && (
                    <AgentStatusRing attention={blockedRunning.length > 0 ? "blocked" : "working"} size={10} />
                  )}
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span className={cn("text-[11px] tabular-nums", selected ? "text-ink-secondary" : "text-ink-tertiary")}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeTab !== "running" && folderGroups.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllFolders}
              title={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
              aria-label={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
              className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline/70 bg-raised/55 text-ink-secondary transition-colors hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}
            >
              {anyExpanded ? <ChevronsDownUp size={13} aria-hidden="true" /> : <ChevronsUpDown size={13} aria-hidden="true" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => openNewProjectSessionDialog({ kind: activeTab === "cli" ? "codex" : "agy" })}
            title="新建项目会话"
            aria-label="新建项目会话"
            className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline/70 bg-raised/55 text-ink-secondary transition-colors hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {!isSearchMode && activeTab === "running" ? (
        <div data-testid="sidebar-sessions-running-list" className="flex flex-col gap-2 px-0.5 pt-0.5">
          {activelyRunning.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12.5px] leading-5 text-ink-tertiary">
              当前没有运行中的外部会话
            </div>
          ) : (
            <>
              {blockedRunning.length > 0 && (
                <section aria-label="等待确认" className="flex flex-col gap-1">
                  <div className="flex items-center justify-between px-2 text-[11.5px] font-semibold text-warning">
                    <span>等待确认</span>
                    <span className="tabular-nums">{blockedRunning.length}</span>
                  </div>
                  {blockedRunning.map((agent) => renderRunningRow(agent, true))}
                </section>
              )}
              {workingRunning.length > 0 && (
                <section aria-label="工作中" className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between px-2 text-[11.5px] font-medium text-ink-secondary">
                    <span>工作中</span>
                    <span className="text-ink-tertiary tabular-nums">{workingRunning.length}</span>
                  </div>
                  {workingRunning.map((agent) => renderRunningRow(agent, false))}
                </section>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          {isSearchMode && (
            <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">
              外部会话
            </div>
          )}
          {folderGroups.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12.5px] text-ink-tertiary">
              暂无发现的外部会话
            </div>
          ) : (
            folderGroups.map((group) => {
              const expanded = isFolderExpanded(group);
              const launchKind = activeTab === "cli" ? "codex" : "agy";
              return (
                <section key={group.key} className="flex flex-col">
                  <div className="group/folder relative flex h-8.5 items-center">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => handleToggleFolder(group.key, expanded)}
                      className={cn(
                        "flex h-8.5 min-w-0 flex-1 items-center gap-1.5 rounded-lg ps-2 pe-8 text-start transition-colors hover:bg-raised",
                        SIMPLE_ROW_FOCUS,
                      )}
                    >
                      <ChevronRight
                        size={12}
                        aria-hidden="true"
                        className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", expanded && "rotate-90 rtl:-rotate-90")}
                      />
                      {expanded ? (
                        <FolderOpen size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                      ) : (
                        <Folder size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                      )}
                      <span dir="auto" className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                        {group.folderName}
                      </span>
                      {group.status.hasActiveRing && (
                        <AgentStatusRing attention={group.status.attention} unreadDone={group.status.unreadDone} size={12} className="shrink-0" />
                      )}
                      <span className="rounded-full bg-raised px-1.5 py-0.5 text-[11px] font-medium leading-3.5 text-ink-tertiary tabular-nums">
                        {group.agents.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openNewProjectSessionDialog({ kind: launchKind, cwd: group.cwd, machine: group.machine, name: group.folderName });
                      }}
                      title={`在 ${group.folderName} 中新建会话`}
                      aria-label={`在 ${group.folderName} 中新建会话`}
                      className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                    >
                      <Plus size={13} aria-hidden="true" />
                    </button>
                  </div>

                  {expanded && (
                    <div className="ms-2.5 mt-0.5 mb-1 flex flex-col gap-0.5 border-s border-hairline ps-1.5">
                      {group.agents.map((agent) => {
                        const active = isChatView && selectedAgentId === agent.id;
                        const subParts = [
                          activeTab === "cli" || isSearchMode ? machineBadgeLabel(agent) : null,
                          statusLabelForAgent(agent.attention),
                          formatRelativeAge(agent.updatedAt),
                          advanced ? compactTokenLabel(agent.tokensUsed) : null,
                        ].filter(Boolean);
                        const bindCwd = agent.cwd ?? group.cwd;
                        const showRing = agent.attention === "working" || agent.attention === "blocked" || agent.attention === "error" || Boolean(agent.unreadDone);

                        return (
                          <div key={agent.id} className="group/row relative flex items-center">
                            <button
                              type="button"
                              onClick={() => handleOpenAgent(agent)}
                              className={cn(
                                "flex min-h-10 w-full items-center gap-2 rounded-lg py-1.5 ps-2 pe-8 text-start transition-colors",
                                SIMPLE_ROW_FOCUS,
                                active ? rowSelectedSurface : "hover:bg-raised",
                              )}
                            >
                              <AgentBrandIcon program={agent.program} source={agent.source} size={15} className="shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div dir="auto" className={cn("truncate text-[13px] leading-[18px]", active ? "font-semibold text-ink" : "font-medium text-ink")}>
                                  {compactSidebarRowTitle(agent, group.folderName)}
                                </div>
                                <div className="truncate text-[11.5px] leading-4 text-ink-secondary tabular-nums">
                                  {subParts.join(" · ")}
                                </div>
                              </div>
                              {showRing && <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={12} className="shrink-0" />}
                            </button>
                            {bindCwd && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openNewProjectSessionDialog({ kind: "bot", cwd: bindCwd, machine: agent.machine ?? group.machine, name: group.folderName });
                                }}
                                title="绑定为项目机器人"
                                aria-label="绑定为项目机器人"
                                className="absolute end-1 flex size-6 items-center justify-center rounded-md text-ink-tertiary opacity-0 transition-opacity hover:bg-card hover:text-ink group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                              >
                                <BotIcon size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
