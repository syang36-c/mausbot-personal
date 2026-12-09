import { useEffect, useMemo, useState } from "react";
import { Bot as BotIcon, Building2, ChevronRight, ChevronsDownUp, ChevronsUpDown, Folder, FolderOpen, PanelRight, Plus, Search, X } from "lucide-react";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "@/components/elevated";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { rowSelectedSurface } from "@/components/SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS } from "@/components/SidebarSimpleTop";
import { cn } from "@/lib/cn";
import {
  aggregateAgentsStatus, compactSidebarRowTitle, compareExternalAgents, EXTERNAL_ATTENTION_PRIORITY,
  formatRelativeAge, getSidebarWorkspaceMode, openAgentAtelier, openNewProjectSessionDialog, projectFolderForAgent,
  resolveSpaceForAgent, selectWorkspaceSpace, setSidebarWorkspaceMode, shortenAgentHomePath,
  statusLabelForAgent, useExternalAgentsStore, useSelectedExternalAgentId, type AggregatedWorkspaceStatus,
} from "@/lib/external-agents-store";
import { useAdvancedMode } from "@/lib/interface-mode";
import { sessionProjectKey, type SavedSessionProjects } from "@/lib/session-projects";
import { closeInbox } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { extractExternalAgentFolder, type ExternalAgentProject, type ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";

export type ExternalDockTab = "running" | "agy" | "cli";

export interface ProjectSessionFolderGroup {
  key: string; folderName: string; cwd?: string; machine?: string;
  agents: ExternalAgentRecord[]; status: AggregatedWorkspaceStatus; latestUpdatedAt: string;
}

function compactTokenLabel(tokens: number | undefined): string | null {
  if (typeof tokens !== "number" || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k tok` : `${tokens} tok`;
}

function machineBadgeLabel(agent: ExternalAgentRecord): string {
  return agent.source === "agy-desktop" ? "AGY" : agent.machine === "wsl" ? "WSL" : "Windows";
}

function isGroupActivelyRunning(group: ProjectSessionFolderGroup): boolean {
  return group.status.attention === "blocked" || group.status.attention === "working";
}

export function groupSessionsByProjectFolder(
  agents: readonly ExternalAgentRecord[],
  spaces: readonly HerdrSpace[],
): ProjectSessionFolderGroup[] {
  const buckets = new Map<string, { key: string; folderName: string; cwd?: string; machine?: string; agents: ExternalAgentRecord[] }>();
  for (const agent of agents) {
    const matchedSpace = resolveSpaceForAgent(agent, spaces);
    const folderName = matchedSpace?.name?.trim() || projectFolderForAgent(agent) || (agent.source === "agy-desktop" ? "一次性会话" : "未分组会话");
    const key = folderName.trim().toLowerCase();
    const candidateCwd = matchedSpace?.cwd?.trim() || agent.cwd?.trim() || undefined;
    const candidateMachine = matchedSpace?.machine || agent.machine || undefined;
    const existing = buckets.get(key);
    if (existing) {
      existing.agents.push(agent);
      if (!existing.cwd && candidateCwd) existing.cwd = candidateCwd;
      if (!existing.machine && candidateMachine) existing.machine = candidateMachine;
    } else {
      buckets.set(key, { key, folderName, cwd: candidateCwd, machine: candidateMachine, agents: [agent] });
    }
  }

  const groups: ProjectSessionFolderGroup[] = [];
  for (const bucket of buckets.values()) {
    const sortedAgents = [...bucket.agents].sort(compareExternalAgents);
    const primaryWithCwd = sortedAgents.find((a) => Boolean(a.cwd?.trim()));
    let latestUpdatedAt = "";
    for (const item of sortedAgents) if (item.updatedAt > latestUpdatedAt) latestUpdatedAt = item.updatedAt;
    groups.push({
      key: bucket.key, folderName: bucket.folderName,
      cwd: bucket.cwd ?? primaryWithCwd?.cwd?.trim(), machine: bucket.machine ?? primaryWithCwd?.machine,
      agents: sortedAgents, status: aggregateAgentsStatus(sortedAgents), latestUpdatedAt,
    });
  }

  return groups.sort((a, b) => {
    const activeDiff = Number(isGroupActivelyRunning(b)) - Number(isGroupActivelyRunning(a));
    if (activeDiff !== 0) return activeDiff;
    if (isGroupActivelyRunning(a) && isGroupActivelyRunning(b)) {
      const attDiff = EXTERNAL_ATTENTION_PRIORITY[a.status.attention] - EXTERNAL_ATTENTION_PRIORITY[b.status.attention];
      if (attDiff !== 0) return attDiff;
    }
    const timeDiff = b.latestUpdatedAt.localeCompare(a.latestUpdatedAt);
    return timeDiff !== 0 ? timeDiff : a.folderName.localeCompare(b.folderName);
  });
}

/** The projects tab, as Antigravity's own sidebar lists projects: each folder a conversation works in is a project, and
 * so is each folder the person added and each Antigravity project with no conversation yet; newest conversation first,
 * then the empty ones by name. A project the person removed is not listed: its conversations, a conversation in no
 * folder, and an Antigravity one in no project come back apart, newest first. A space is not a folder. */
export function groupSessionsIntoProjects(
  agents: readonly ExternalAgentRecord[],
  agyProjects: readonly ExternalAgentProject[],
  saved: SavedSessionProjects = { added: [], hidden: [] },
): { projects: ProjectSessionFolderGroup[]; loose: ExternalAgentRecord[] } {
  const hidden = new Set(saved.hidden);
  const buckets = new Map<string, { folderName: string; cwd?: string; machine?: string; agents: ExternalAgentRecord[] }>();
  const bucket = (folderName: string, cwd: string | undefined, machine: string | undefined) => {
    const key = sessionProjectKey(folderName);
    if (hidden.has(key)) return null;
    const found = buckets.get(key) ?? { folderName, agents: [] };
    buckets.set(key, found);
    found.cwd ??= cwd;
    found.machine ??= machine;
    return found;
  };
  for (const project of saved.added) bucket(project.name, project.cwd, project.machine);
  for (const project of agyProjects) bucket(project.name, project.cwd, "win32");
  const newestFirst = (a: ExternalAgentRecord, b: ExternalAgentRecord) => b.updatedAt.localeCompare(a.updatedAt);
  const loose: ExternalAgentRecord[] = [];
  for (const agent of agents) {
    const project = agent.source === "agy-desktop" ? agyProjects.find((p) => p.id === agent.projectId) : undefined;
    const folderName = agent.source === "agy-desktop" ? project?.name : extractExternalAgentFolder(agent.cwd, agent.workspace);
    const found = folderName ? bucket(folderName, project ? project.cwd : agent.cwd?.trim() || undefined, project ? "win32" : agent.machine) : null;
    if (found) found.agents.push(agent);
    else loose.push(agent);
  }
  const groups = [...buckets.entries()].map(([key, b]): ProjectSessionFolderGroup => {
    const sorted = [...b.agents].sort(newestFirst);
    return { key, folderName: b.folderName, cwd: b.cwd, machine: b.machine, agents: sorted, status: aggregateAgentsStatus(sorted), latestUpdatedAt: sorted[0]?.updatedAt ?? "" };
  });
  const projects = [
    ...groups.filter((g) => g.agents.length > 0).sort((a, b) => b.latestUpdatedAt.localeCompare(a.latestUpdatedAt)),
    ...groups.filter((g) => g.agents.length === 0).sort((a, b) => a.folderName.localeCompare(b.folderName, undefined, { sensitivity: "base" })),
  ];
  return { projects, loose: loose.sort(newestFirst) };
}

export interface ExternalDockHeaderButtonProps {
  open: boolean; runningCount: number; blockedCount?: number; totalCount?: number; onClick: () => void; className?: string;
}

export function ExternalDockHeaderButton({ open, runningCount, blockedCount = 0, totalCount = 0, onClick, className }: ExternalDockHeaderButtonProps) {
  const title = blockedCount > 0
    ? `外部会话面板 · ${blockedCount} 待确认`
    : runningCount > 0 ? `外部会话面板 · ${runningCount} 运行中` : totalCount > 0 ? `外部会话面板 · ${totalCount}` : "外部会话面板";

  return (
    <button
      type="button" data-testid="external-dock-header-button" aria-pressed={open} aria-label={title} title={title} onClick={onClick}
      className={cn("relative flex size-9 shrink-0 items-center justify-center rounded-full motion-reduce:transition-none", ELEVATED_FLOAT, ELEVATED_HOVER, open ? "text-accent" : "text-ink-secondary hover:text-ink", className)}
    >
      <PanelRight size={16} aria-hidden="true" />
      {blockedCount > 0 ? (
        <span aria-hidden="true" data-testid="external-dock-badge-blocked" className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[11px] font-semibold leading-none text-app tabular-nums">{blockedCount}</span>
      ) : runningCount > 0 ? (
        <span aria-hidden="true" data-testid="external-dock-badge-running" className="absolute end-1 top-1 size-2 animate-pulse rounded-full bg-success motion-reduce:animate-none" />
      ) : !open && totalCount > 0 ? (
        <span aria-hidden="true" className="absolute -end-1 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-raised px-1 text-[11px] font-medium leading-none text-ink-secondary ring-1 ring-edge tabular-nums">{totalCount > 99 ? "99+" : totalCount}</span>
      ) : null}
    </button>
  );
}

export interface ExternalSessionsSideDockProps {
  activeTab: ExternalDockTab; onTabChange: (tab: ExternalDockTab) => void; onClose: () => void;
  overlay?: boolean; agentsOverride?: readonly ExternalAgentRecord[]; spacesOverride?: readonly HerdrSpace[]; className?: string;
}

export function ExternalSessionsSideDock({ activeTab, onTabChange, onClose, overlay = false, agentsOverride, spacesOverride, className }: ExternalSessionsSideDockProps) {
  const advanced = useAdvancedMode();
  const storeSnapshot = useExternalAgentsStore();
  const agents = agentsOverride ?? storeSnapshot.agents;
  const spaces = spacesOverride ?? storeSnapshot.spaces;
  const providers = storeSnapshot.providers;
  const selectedAgentId = useSelectedExternalAgentId();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");

  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedByTab, setCollapsedByTab] = useState<Record<string, Record<string, boolean>>>({});

  useEffect(() => {
    if (!overlay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay, onClose]);

  const activelyRunning = useMemo(
    () => agents.filter((a) => a.attention === "blocked" || a.attention === "working").sort(compareExternalAgents),
    [agents],
  );
  const blockedRunning = useMemo(() => activelyRunning.filter((a) => a.attention === "blocked"), [activelyRunning]);
  const workingRunning = useMemo(() => activelyRunning.filter((a) => a.attention === "working"), [activelyRunning]);
  const agyConversations = useMemo(() => agents.filter((a) => a.source === "agy-desktop").sort(compareExternalAgents), [agents]);
  const cliSessions = useMemo(
    () => agents.filter((a) => a.source === "codex-standalone" || a.source === "claude-standalone").sort(compareExternalAgents),
    [agents],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const folderSourceAgents = useMemo(() => {
    const base = activeTab === "agy" ? agyConversations : cliSessions;
    if (!normalizedQuery) return base;
    return base.filter((agent) => {
      const folder = resolveSpaceForAgent(agent, spaces)?.name || projectFolderForAgent(agent) || "";
      return `${agent.title} ${folder} ${agent.cwd ?? ""} ${agent.program}`.toLowerCase().includes(normalizedQuery);
    });
  }, [activeTab, agyConversations, cliSessions, normalizedQuery, spaces]);

  const folderGroups = useMemo(
    () => (activeTab === "running" ? [] : groupSessionsByProjectFolder(folderSourceAgents, spaces)),
    [activeTab, folderSourceAgents, spaces],
  );

  const isFolderExpanded = (group: ProjectSessionFolderGroup): boolean => {
    if (normalizedQuery) return true;
    const explicit = collapsedByTab[activeTab]?.[group.key];
    return explicit !== undefined ? !explicit : false;
  };

  const anyExpanded = folderGroups.some((g) => isFolderExpanded(g));
  const handleToggleFolder = (key: string, currentlyExpanded: boolean) => {
    setCollapsedByTab((prev) => ({ ...prev, [activeTab]: { ...prev[activeTab], [key]: currentlyExpanded } }));
  };
  const handleToggleAllFolders = () => {
    const nextMap: Record<string, boolean> = {};
    for (const group of folderGroups) nextMap[group.key] = anyExpanded;
    setCollapsedByTab((prev) => ({ ...prev, [activeTab]: nextMap }));
  };

  const handleOpenAgent = (agent: ExternalAgentRecord) => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
    if (agent.source === "herdr") {
      const sp = resolveSpaceForAgent(agent, spaces);
      selectWorkspaceSpace(sp?.id ?? null, agent.id);
    } else {
      const priorMode = getSidebarWorkspaceMode();
      selectWorkspaceSpace(null, agent.id);
      if (priorMode === "bots") setSidebarWorkspaceMode("bots");
    }
    if (overlay) onClose();
  };

  const renderRunningRow = (agent: ExternalAgentRecord, highlightBlocked: boolean) => {
    const active = isChatView && selectedAgentId === agent.id;
    const folderLabel = resolveSpaceForAgent(agent, spaces)?.name || projectFolderForAgent(agent) || shortenAgentHomePath(agent.cwd);
    const metaParts = [
      machineBadgeLabel(agent),
      folderLabel,
      statusLabelForAgent(agent.attention),
      formatRelativeAge(agent.updatedAt),
      advanced ? compactTokenLabel(agent.tokensUsed) : null,
    ].filter(Boolean);

    return (
      <button
        key={agent.id}
        type="button"
        onClick={() => handleOpenAgent(agent)}
        className={cn(
          "flex min-h-12 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start transition-colors motion-reduce:transition-none",
          SIMPLE_ROW_FOCUS,
          highlightBlocked ? "bg-warning/10 ring-1 ring-warning/30 hover:bg-warning/15" : active ? rowSelectedSurface : "hover:bg-raised",
        )}
      >
        <AgentBrandIcon program={agent.program} source={agent.source} size={16} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div dir="auto" className="line-clamp-2 text-[14px] font-medium leading-[19px] text-ink">
            {compactSidebarRowTitle(agent, folderLabel ?? null)}
          </div>
          <div className="mt-0.5 truncate text-[12px] leading-4 text-ink-secondary tabular-nums">{metaParts.join(" · ")}</div>
        </div>
        <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={13} className="shrink-0" />
      </button>
    );
  };

  const showCliTab = providers.codexDesktop || providers.claudeDesktop || cliSessions.length > 0;
  const tabs: ReadonlyArray<{ id: ExternalDockTab; label: string; count: number }> = [
    { id: "running", label: "运行中", count: activelyRunning.length },
    { id: "agy", label: "Antigravity", count: agyConversations.length },
    ...(showCliTab ? [{ id: "cli" as const, label: "Codex · CLI", count: cliSessions.length }] : []),
  ];

  const dockPanel = (
    <aside
      aria-label="外部会话面板"
      data-testid="external-sessions-side-dock"
      className={cn(
        "flex h-full w-[352px] shrink-0 flex-col border-s border-edge bg-panel text-ink xl:w-[376px]",
        overlay && "fixed inset-y-0 end-0 z-40 max-w-[92vw] shadow-2xl",
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <PanelRight size={16} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <h2 className="truncate text-[14px] font-semibold text-ink">外部会话</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="dock-open-atelier-button"
            onClick={() => {
              if (!isChatView) dispatch({ type: "showChat" });
              closeInbox();
              openAgentAtelier();
              if (overlay) onClose();
            }}
            title="打开智能体工坊"
            className={cn("inline-flex h-7 items-center gap-1 rounded-lg border border-hairline/80 bg-raised/60 px-2 text-[13px] font-medium text-ink-secondary transition-colors motion-reduce:transition-none hover:bg-card hover:text-ink", SIMPLE_ROW_FOCUS)}
          >
            <Building2 size={13.5} aria-hidden="true" />
            <span>工坊</span>
          </button>
          <button
            type="button"
            onClick={() => openNewProjectSessionDialog({ kind: activeTab === "agy" ? "agy" : activeTab === "cli" ? "codex" : "bot" })}
            className={cn("inline-flex h-7 items-center gap-1 rounded-lg bg-raised px-2.5 text-[13px] font-medium text-ink transition-colors motion-reduce:transition-none hover:bg-card", SIMPLE_ROW_FOCUS)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>新建</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起外部会话面板"
            title="收起面板"
            className={cn("flex size-7 items-center justify-center rounded-lg text-ink-secondary transition-colors motion-reduce:transition-none hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="shrink-0 border-b border-hairline px-2.5 py-2">
        <div role="tablist" aria-label="外部会话分类" className="flex items-center gap-0.5 rounded-xl border border-hairline/70 bg-raised/60 p-0.5">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  "flex h-8 flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2 text-[13px] transition-colors motion-reduce:transition-none",
                  SIMPLE_ROW_FOCUS,
                  selected ? "bg-card font-semibold text-ink shadow-2xs" : "font-medium text-ink-secondary hover:text-ink",
                )}
              >
                {tab.id === "running" && tab.count > 0 && <AgentStatusRing attention={blockedRunning.length > 0 ? "blocked" : "working"} size={11} />}
                <span>{tab.label}</span>
                {tab.count > 0 && <span className={cn("text-[12px] tabular-nums", selected ? "text-ink-secondary" : "text-ink-tertiary")}>{tab.count}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "running" ? (
        <div data-testid="external-dock-running-list" className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5 [scrollbar-width:thin]">
          {activelyRunning.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
              <p className="text-[14px] font-medium text-ink-secondary">当前没有运行中的外部任务</p>
              <p className="mt-1 text-[12px] leading-5 text-ink-tertiary">当 Antigravity、Codex 或 Claude 会话正在工作或等待确认时，会实时汇总在此处。</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {blockedRunning.length > 0 && (
                <section aria-label="等待确认" className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-2">
                    <span className="text-[13px] font-semibold text-warning">等待确认</span>
                    <span className="text-[12px] font-medium text-warning tabular-nums">{blockedRunning.length}</span>
                  </div>
                  {blockedRunning.map((agent) => renderRunningRow(agent, true))}
                </section>
              )}
              {workingRunning.length > 0 && (
                <section aria-label="工作中" className="flex flex-col gap-1">
                  <div className="flex items-center justify-between px-2">
                    <span className="text-[13px] font-semibold text-ink-secondary">工作中</span>
                    <span className="text-[12px] font-medium text-ink-tertiary tabular-nums">{workingRunning.length}</span>
                  </div>
                  {workingRunning.map((agent) => renderRunningRow(agent, false))}
                </section>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1.5 px-3 pt-2.5 pb-1.5">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 text-ink-tertiary" />
              <input
                type="search"
                dir="auto"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={activeTab === "agy" ? "搜索 Antigravity 会话或目录" : "搜索 CLI 会话或项目目录"}
                aria-label="搜索外部会话"
                className="h-8 w-full rounded-lg border border-hairline bg-inset ps-8 pe-7 text-[13px] text-ink placeholder:text-ink-tertiary focus:border-accent focus:outline-none"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery("")} aria-label="清除搜索" className="absolute end-1.5 flex size-5 items-center justify-center rounded text-ink-tertiary hover:text-ink">
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleToggleAllFolders}
              title={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
              aria-label={anyExpanded ? "折叠全部文件夹" : "展开全部文件夹"}
              className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-raised/60 text-ink-secondary transition-colors motion-reduce:transition-none hover:bg-raised hover:text-ink", SIMPLE_ROW_FOCUS)}
            >
              {anyExpanded ? <ChevronsDownUp size={15} aria-hidden="true" /> : <ChevronsUpDown size={15} aria-hidden="true" />}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3 pt-1 [scrollbar-width:thin]">
            {folderGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
                <p className="text-[14px] font-medium text-ink-secondary">
                  {normalizedQuery ? "没有匹配的会话或项目文件夹" : "暂无发现的外部会话"}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {folderGroups.map((group) => {
                  const expanded = isFolderExpanded(group);
                  const launchKind = activeTab === "agy" ? "agy" : "codex";
                  return (
                    <section key={group.key} className="flex flex-col">
                      <div className="group/folder relative flex h-9 items-center">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => handleToggleFolder(group.key, expanded)}
                          className={cn("flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg ps-2 pe-9 text-start transition-colors motion-reduce:transition-none hover:bg-raised", SIMPLE_ROW_FOCUS)}
                        >
                          <ChevronRight size={13} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", expanded && "rotate-90 rtl:-rotate-90")} />
                          {expanded ? <FolderOpen size={15} aria-hidden="true" className="shrink-0 text-ink-secondary" /> : <Folder size={15} aria-hidden="true" className="shrink-0 text-ink-secondary" />}
                          <span dir="auto" className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{group.folderName}</span>
                          {group.status.hasActiveRing && <AgentStatusRing attention={group.status.attention} unreadDone={group.status.unreadDone} size={13} className="shrink-0" />}
                          <span className="rounded-full bg-raised px-2 py-0.5 text-[12px] font-medium leading-4 text-ink-secondary tabular-nums">{group.agents.length}</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openNewProjectSessionDialog({ kind: launchKind, cwd: group.cwd, machine: group.machine, name: group.folderName });
                          }}
                          title={`在 ${group.folderName} 中新建会话`}
                          aria-label={`在 ${group.folderName} 中新建会话`}
                          className="absolute end-1 flex size-7 items-center justify-center rounded-md text-ink-secondary opacity-0 transition-opacity motion-reduce:transition-none hover:bg-card hover:text-ink group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                        >
                          <Plus size={14} aria-hidden="true" />
                        </button>
                      </div>

                      {expanded && (
                        <div className="ms-3 mt-0.5 flex flex-col gap-0.5 border-s border-hairline ps-2">
                          {group.agents.map((agent) => {
                            const active = isChatView && selectedAgentId === agent.id;
                            const subParts = [
                              activeTab === "cli" ? machineBadgeLabel(agent) : null,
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
                                  className={cn("flex min-h-12 w-full items-center gap-2.5 rounded-lg py-1.5 ps-2.5 pe-9 text-start transition-colors motion-reduce:transition-none", SIMPLE_ROW_FOCUS, active ? rowSelectedSurface : "hover:bg-raised")}
                                >
                                  <AgentBrandIcon program={agent.program} source={agent.source} size={16} className="shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <div dir="auto" className="line-clamp-2 text-[14px] font-medium leading-[19px] text-ink">
                                      {compactSidebarRowTitle(agent, group.folderName)}
                                    </div>
                                    <div className="mt-0.5 truncate text-[12px] leading-4 text-ink-secondary tabular-nums">{subParts.join(" · ")}</div>
                                  </div>
                                  {showRing && <AgentStatusRing attention={agent.attention} unreadDone={agent.unreadDone} size={13} className="shrink-0" />}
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
                                    className="absolute end-1 flex size-7 items-center justify-center rounded-md text-ink-secondary opacity-0 transition-opacity motion-reduce:transition-none hover:bg-card hover:text-ink group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                                  >
                                    <BotIcon size={14} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );

  if (!overlay) return dockPanel;
  return (
    <>
      <div aria-hidden="true" data-testid="external-dock-scrim" onClick={onClose} className="fixed inset-0 z-30 bg-ink/25 backdrop-blur-[1px]" />
      {dockPanel}
    </>
  );
}
