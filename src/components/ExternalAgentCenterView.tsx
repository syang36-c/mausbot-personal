import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  FolderTree,
  GitBranch,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import {
  AgentBrandIcon,
  AgentStatusRing,
  SpaceBadge,
} from "@/components/herdr/AgentBrandIcon";
import { HerdrSideInspector, type HerdrInspectorMode } from "@/components/herdr/HerdrSideInspector";
import { HerdrSplitStage } from "@/components/herdr/HerdrSplitStage";
import { UnifiedTranscriptView } from "@/components/herdr/UnifiedTranscriptView";
import { cn } from "@/lib/cn";
import {
  clearWorkspaceSelection,
  formatAgentDisplay,
  selectExternalAgent,
  selectWorkspaceSpace,
  shortenAgentHomePath,
  upsertWorkspaceSpace,
  useExternalAgentsStore,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import {
  isLiveExternalAgent,
  type ExternalAgentAdoptResult,
  type ExternalAgentDetail,
  type ExternalAgentRecord,
  type ExternalAgentSpawnResult,
} from "../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  findHerdrPane,
  removeHerdrPane,
  splitHerdrPane,
  updateHerdrSplitRatio,
  type HerdrCreateWorktreeResult,
  type HerdrLeafPane,
  type HerdrPaneNode,
  type HerdrSpace,
  type HerdrTab,
} from "../../shared/herdr-workspace-types";

function mapPaneNodeLeaves(
  node: HerdrPaneNode,
  fn: (leaf: HerdrLeafPane) => HerdrLeafPane,
): HerdrPaneNode {
  if (node.kind === "leaf") return fn(node);
  return {
    ...node,
    first: mapPaneNodeLeaves(node.first, fn),
    second: mapPaneNodeLeaves(node.second, fn),
  };
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function ExternalAgentCenterView({
  spaceId,
  agentId,
  onOpenDrawer,
}: {
  spaceId?: string | null;
  agentId?: string | null;
  onOpenDrawer?: () => void;
}) {
  const advanced = useAdvancedMode();
  const dispatch = useStoreDispatch();
  const bots = useStoreSelector((s) => s.bots);
  const chiefBot = useMemo(() => bots.find((b) => Boolean(b.chiefOfStaff)) ?? bots[0], [bots]);

  const { agents, spaces, refresh } = useExternalAgentsStore();

  const agentsById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const agentsByTerminal = useMemo(() => {
    const map = new Map<string, ExternalAgentRecord>();
    for (const a of agents) {
      if (a.terminalId) map.set(a.terminalId, a);
    }
    return map;
  }, [agents]);

  const activeSpace = useMemo<HerdrSpace | null>(() => {
    if (spaceId) {
      const found = spaces.find((s) => s.id === spaceId);
      if (found) return found;
    }
    if (agentId) {
      const target = agentsById.get(agentId);
      if (target?.source === "herdr") {
        const byPane = spaces.find((s) =>
          s.tabs.some((tab) =>
            collectHerdrLeafPanes(tab.root).some(
              (leaf) => leaf.agentId === agentId || (target.terminalId && leaf.terminalId === target.terminalId),
            ),
          ),
        );
        if (byPane) return byPane;
      }
    }
    return null;
  }, [spaceId, agentId, spaces, agentsById]);

  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<HerdrInspectorMode | null>(null);
  const [detailsById, setDetailsById] = useState<Record<string, ExternalAgentDetail | undefined>>({});
  const [busyActionAgentId, setBusyActionAgentId] = useState<string | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [adoptedFlash, setAdoptedFlash] = useState(false);
  const [spawningPane, setSpawningPane] = useState(false);

  const activeTab = useMemo<HerdrTab | null>(() => {
    if (!activeSpace || activeSpace.tabs.length === 0) return null;
    if (agentId) {
      const tabWithAgent = activeSpace.tabs.find((tab) =>
        collectHerdrLeafPanes(tab.root).some((leaf) => {
          const a = leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined;
          return leaf.agentId === agentId || a?.id === agentId;
        }),
      );
      if (tabWithAgent) return tabWithAgent;
    }
    if (activeSpace.activeTabId) {
      const matched = activeSpace.tabs.find((tab) => tab.id === activeSpace.activeTabId);
      if (matched) return matched;
    }
    return activeSpace.tabs[0] ?? null;
  }, [activeSpace, agentId, agentsById, agentsByTerminal]);

  useEffect(() => {
    if (!activeTab) {
      setFocusedPaneId(null);
      return;
    }
    const leaves = collectHerdrLeafPanes(activeTab.root);
    if (agentId) {
      const matchedLeaf = leaves.find((leaf) => {
        const a = leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined;
        return leaf.agentId === agentId || a?.id === agentId;
      });
      if (matchedLeaf) {
        setFocusedPaneId(matchedLeaf.id);
        return;
      }
    }
    if (!focusedPaneId || !leaves.some((l) => l.id === focusedPaneId)) {
      setFocusedPaneId(leaves[0]?.id ?? null);
    }
  }, [activeTab, agentId, agentsById, agentsByTerminal, focusedPaneId]);

  const focusedLeaf = useMemo<HerdrLeafPane | null>(() => {
    if (!activeTab) return null;
    const leaves = collectHerdrLeafPanes(activeTab.root);
    return leaves.find((l) => l.id === focusedPaneId) ?? leaves[0] ?? null;
  }, [activeTab, focusedPaneId]);

  const activeAgent = useMemo<ExternalAgentRecord | null>(() => {
    if (focusedLeaf) {
      const byId = focusedLeaf.agentId ? agentsById.get(focusedLeaf.agentId) : undefined;
      if (byId) return byId;
      const byTerm = focusedLeaf.terminalId ? agentsByTerminal.get(focusedLeaf.terminalId) : undefined;
      if (byTerm) return byTerm;
    }
    if (agentId && agentsById.has(agentId)) return agentsById.get(agentId)!;
    return null;
  }, [focusedLeaf, agentId, agentsById, agentsByTerminal]);

  const syntheticTab = useMemo<HerdrTab | null>(() => {
    if (activeTab) return activeTab;
    if (activeAgent?.source === "herdr") {
      return {
        id: `tab-${activeAgent.id}`,
        title: activeAgent.title || "Terminal",
        root: {
          kind: "leaf",
          id: `pane-${activeAgent.id}`,
          terminalId: activeAgent.terminalId,
          agentId: activeAgent.id,
          viewMode: "terminal",
        },
      };
    }
    return null;
  }, [activeTab, activeAgent]);

  const detailAgentIds = useMemo(() => {
    const ids = new Set<string>();
    if (!syntheticTab && activeAgent?.id) ids.add(activeAgent.id);
    if (syntheticTab) {
      for (const leaf of collectHerdrLeafPanes(syntheticTab.root)) {
        const a = leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined;
        const resolvedId = a?.id ?? leaf.agentId;
        if (resolvedId && (leaf.viewMode === "chat" || (!leaf.terminalId && !a?.terminalId))) {
          ids.add(resolvedId);
        }
      }
    }
    return [...ids];
  }, [syntheticTab, activeAgent, agentsById, agentsByTerminal]);

  const fetchAgentDetail = useCallback(async (targetId: string) => {
    try {
      const d = await api<ExternalAgentDetail>(
        `/api/external-agents/${encodeURIComponent(targetId)}/screen`,
        { background: true },
      );
      if (d) setDetailsById((prev) => ({ ...prev, [targetId]: d }));
    } catch {
      // ignore transient poll failures
    }
  }, []);

  useEffect(() => {
    if (detailAgentIds.length === 0) return;
    for (const id of detailAgentIds) void fetchAgentDetail(id);
    const timer = setInterval(() => {
      for (const id of detailAgentIds) void fetchAgentDetail(id);
    }, 3_000);
    return () => clearInterval(timer);
  }, [detailAgentIds, fetchAgentDetail]);

  const persistSpaceTabs = useCallback(
    async (space: HerdrSpace, nextTabs: HerdrTab[], nextActiveTabId?: string) => {
      const optimistic: HerdrSpace = {
        ...space,
        tabs: nextTabs,
        activeTabId: nextActiveTabId ?? space.activeTabId,
      };
      upsertWorkspaceSpace(optimistic);
      try {
        const res = (await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
          method: "PUT",
          body: JSON.stringify({
            tabs: nextTabs,
            ...(nextActiveTabId ? { activeTabId: nextActiveTabId } : {}),
          }),
          background: true,
        })) as { space?: HerdrSpace };
        if (res?.space) upsertWorkspaceSpace(res.space);
      } catch {
        // keep optimistic layout
      }
    },
    [],
  );

  const spawnInWorkspace = useCallback(
    async (program = "claude"): Promise<ExternalAgentRecord | null> => {
      const machine = activeSpace?.machine ?? activeAgent?.machine ?? "wsl";
      const cwd = activeSpace?.cwd ?? activeAgent?.cwd;
      const spaceName = activeSpace?.rawName || activeSpace?.name || activeAgent?.space;
      setSpawningPane(true);
      try {
        const created = (await api("/api/external-agents/spawn", {
          method: "POST",
          body: JSON.stringify({
            ...(machine === "wsl" || machine === "win32" || machine === "local"
              ? { machine: machine === "local" ? "win32" : machine }
              : { machine: "wsl", on: machine }),
            program,
            ...(cwd ? { cwd } : {}),
            ...(spaceName ? { space: spaceName } : {}),
            keep: true,
          }),
        })) as ExternalAgentSpawnResult;
        await refresh();
        return created?.agent ?? null;
      } catch {
        return null;
      } finally {
        setSpawningPane(false);
      }
    },
    [activeSpace, activeAgent, refresh],
  );

  const handleAddTab = useCallback(
    async (program = "claude") => {
      const spawned = await spawnInWorkspace(program);
      if (!spawned) return;
      if (!activeSpace) {
        selectExternalAgent(spawned.id);
        return;
      }
      const newLeaf: HerdrLeafPane = {
        kind: "leaf",
        id: makeLocalId("pane"),
        terminalId: spawned.terminalId,
        agentId: spawned.id,
        viewMode: "terminal",
      };
      const newTab: HerdrTab = {
        id: makeLocalId("tab"),
        title: spawned.title || program,
        root: newLeaf,
      };
      await persistSpaceTabs(activeSpace, [...activeSpace.tabs, newTab], newTab.id);
      setFocusedPaneId(newLeaf.id);
      selectWorkspaceSpace(activeSpace.id, spawned.id);
    },
    [activeSpace, spawnInWorkspace, persistSpaceTabs],
  );

  const handleCloseTab = useCallback(
    async (tab: HerdrTab) => {
      if (!activeSpace) return;
      for (const leaf of collectHerdrLeafPanes(tab.root)) {
        const a = leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined;
        const targetId = a?.id ?? leaf.agentId ?? (leaf.terminalId ? `herdr:${leaf.terminalId}` : null);
        if (targetId) {
          void api(`/api/external-agents/${encodeURIComponent(targetId)}/close`, {
            method: "POST",
            body: "{}",
            background: true,
          }).catch(() => {});
        }
      }
      const remaining = activeSpace.tabs.filter((item) => item.id !== tab.id);
      const nextActiveId = activeSpace.activeTabId === tab.id ? remaining[0]?.id : activeSpace.activeTabId;
      await persistSpaceTabs(activeSpace, remaining, nextActiveId);
      await refresh();
    },
    [activeSpace, agentsById, agentsByTerminal, persistSpaceTabs, refresh],
  );

  const handleSplitPane = useCallback(
    async (paneId: string, direction: "row" | "col") => {
      const spawned = await spawnInWorkspace("shell");
      if (!spawned || !activeSpace || !activeTab) {
        if (spawned) selectExternalAgent(spawned.id);
        return;
      }
      const newLeaf: HerdrLeafPane = {
        kind: "leaf",
        id: makeLocalId("pane"),
        terminalId: spawned.terminalId,
        agentId: spawned.id,
        viewMode: "terminal",
      };
      const nextTabs = activeSpace.tabs.map((tab) =>
        tab.id === activeTab.id
          ? {
              ...tab,
              zoomedPaneId: undefined,
              root: splitHerdrPane(tab.root, paneId, direction, newLeaf, makeLocalId("split")),
            }
          : tab,
      );
      await persistSpaceTabs(activeSpace, nextTabs, activeTab.id);
      setFocusedPaneId(newLeaf.id);
      selectWorkspaceSpace(activeSpace.id, spawned.id);
    },
    [activeSpace, activeTab, spawnInWorkspace, persistSpaceTabs],
  );

  const handleToggleZoom = useCallback(
    async (paneId: string) => {
      if (!activeSpace || !activeTab) return;
      const nextTabs = activeSpace.tabs.map((tab) =>
        tab.id === activeTab.id
          ? { ...tab, zoomedPaneId: tab.zoomedPaneId === paneId ? undefined : paneId }
          : tab,
      );
      await persistSpaceTabs(activeSpace, nextTabs, activeTab.id);
    },
    [activeSpace, activeTab, persistSpaceTabs],
  );

  const handleRenamePane = useCallback(
    async (_paneId: string, targetAgentId: string | null, newTitle: string) => {
      if (!targetAgentId || !newTitle.trim()) return;
      try {
        await api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/label`, {
          method: "POST",
          body: JSON.stringify({ title: newTitle.trim() }),
        });
        await refresh();
      } catch {
        // ignore
      }
    },
    [refresh],
  );

  const handleClosePane = useCallback(
    async (paneId: string, targetAgentId: string | null) => {
      if (targetAgentId) {
        void api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/close`, {
          method: "POST",
          body: "{}",
          background: true,
        }).catch(() => {});
      }
      if (!activeSpace || !activeTab) {
        clearWorkspaceSelection();
        await refresh();
        return;
      }
      const nextRoot = removeHerdrPane(activeTab.root, paneId);
      const nextTabs = nextRoot
        ? activeSpace.tabs.map((tab) =>
            tab.id === activeTab.id
              ? { ...tab, root: nextRoot, zoomedPaneId: tab.zoomedPaneId === paneId ? undefined : tab.zoomedPaneId }
              : tab,
          )
        : activeSpace.tabs.filter((tab) => tab.id !== activeTab.id);
      const nextActiveTabId = nextRoot ? activeTab.id : nextTabs[0]?.id;
      await persistSpaceTabs(activeSpace, nextTabs, nextActiveTabId);
      await refresh();
    },
    [activeSpace, activeTab, persistSpaceTabs, refresh],
  );

  const handleToggleViewMode = useCallback(
    async (paneId: string, mode: "terminal" | "chat") => {
      if (!activeSpace || !activeTab) return;
      const nextTabs = activeSpace.tabs.map((tab) =>
        tab.id === activeTab.id
          ? { ...tab, root: mapPaneNodeLeaves(tab.root, (leaf) => (leaf.id === paneId ? { ...leaf, viewMode: mode } : leaf)) }
          : tab,
      );
      await persistSpaceTabs(activeSpace, nextTabs, activeTab.id);
    },
    [activeSpace, activeTab, persistSpaceTabs],
  );

  const handleCommitSplitRatio = useCallback(
    async (splitId: string, ratio: number) => {
      if (!activeSpace || !activeTab) return;
      const nextTabs = activeSpace.tabs.map((tab) =>
        tab.id === activeTab.id ? { ...tab, root: updateHerdrSplitRatio(tab.root, splitId, ratio) } : tab,
      );
      await persistSpaceTabs(activeSpace, nextTabs, activeTab.id);
    },
    [activeSpace, activeTab, persistSpaceTabs],
  );

  const handleSendMessage = useCallback(
    async (targetAgentId: string, text: string, options?: { force?: boolean }) => {
      setBusyActionAgentId(targetAgentId);
      try {
        await api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/send`, {
          method: "POST",
          body: JSON.stringify({ text, ...(options?.force ? { force: true } : {}) }),
        });
        await fetchAgentDetail(targetAgentId);
        await refresh();
      } finally {
        setBusyActionAgentId(null);
      }
    },
    [fetchAgentDetail, refresh],
  );

  const handleSendKeys = useCallback(
    async (targetAgentId: string, keys: string[]) => {
      setBusyActionAgentId(targetAgentId);
      try {
        await api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/keys`, {
          method: "POST",
          body: JSON.stringify({ keys }),
        });
        await fetchAgentDetail(targetAgentId);
        await refresh();
      } finally {
        setBusyActionAgentId(null);
      }
    },
    [fetchAgentDetail, refresh],
  );

  const handleInterrupt = useCallback(
    async (targetAgentId: string) => {
      setBusyActionAgentId(targetAgentId);
      try {
        await api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/interrupt`, {
          method: "POST",
          body: "{}",
        });
        await fetchAgentDetail(targetAgentId);
        await refresh();
      } finally {
        setBusyActionAgentId(null);
      }
    },
    [fetchAgentDetail, refresh],
  );

  const handleAdopt = useCallback(async () => {
    const target = activeAgent;
    if (!target || adopting) return;
    setAdopting(true);
    try {
      const payload = chiefBot?.id ? { botId: chiefBot.id } : {};
      const res = (await api(`/api/external-agents/${encodeURIComponent(target.id)}/adopt`, {
        method: "POST",
        body: JSON.stringify(payload),
      })) as ExternalAgentAdoptResult;
      if (res?.botId && res?.threadId) {
        setAdoptedFlash(true);
        clearWorkspaceSelection();
        dispatch({ type: "showChat" });
        dispatch({ type: "select", id: res.botId }); dispatch({ type: "revealThread", threadId: res.threadId });
      }
    } finally {
      setAdopting(false);
    }
  }, [activeAgent, adopting, chiefBot?.id, dispatch]);

  const handleCreateWorktree = useCallback(
    async (branchName: string) => {
      const cwd = activeSpace?.cwd ?? activeAgent?.cwd;
      const machine = activeSpace?.machine ?? activeAgent?.machine ?? "wsl";
      if (!cwd || !branchName.trim()) return;
      const res = (await api("/api/external-agents/git/worktree", {
        method: "POST",
        body: JSON.stringify({ machine, cwd, branch: branchName.trim(), program: "claude" }),
      })) as HerdrCreateWorktreeResult;
      if (res?.space) {
        upsertWorkspaceSpace(res.space);
        await refresh();
        selectWorkspaceSpace(res.space.id, null);
      }
    },
    [activeSpace, activeAgent, refresh],
  );

  const effectiveCwd = activeSpace?.cwd ?? activeAgent?.cwd ?? null;
  const effectiveMachine = activeSpace?.machine ?? activeAgent?.machine ?? "wsl";
  const isWorkspaceMode = Boolean(activeSpace || activeAgent?.source === "herdr");

  // MODE 1: HERDR WORKSPACE (Spaces · Multi-Tabs · Binary Split PTY Panes)
  if (isWorkspaceMode) {
    const spaceLiveAgents = agents.filter(
      (a) =>
        isLiveExternalAgent(a) &&
        (activeSpace
          ? activeSpace.tabs.some((tab) =>
              collectHerdrLeafPanes(tab.root).some(
                (leaf) => leaf.agentId === a.id || (a.terminalId && leaf.terminalId === a.terminalId),
              ),
            )
          : a.id === activeAgent?.id),
    );
    const focusedPaneNode = syntheticTab && focusedPaneId ? findHerdrPane(syntheticTab.root, focusedPaneId) : null;
    const focusedViewMode = focusedPaneNode?.kind === "leaf" ? (focusedPaneNode.viewMode ?? "terminal") : "terminal";

    return (
      <main data-herdr-workspace="" className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel px-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {onOpenDrawer && (
              <button
                type="button"
                aria-label={t("app.openBotList")}
                onClick={onOpenDrawer}
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink md:hidden"
              >
                <Menu size={16} aria-hidden="true" />
              </button>
            )}

            {activeSpace && (
              <div className="flex shrink-0 items-center gap-1.5 pe-1">
                <SpaceBadge name={activeSpace.name} color={activeSpace.color} size="sm" />
                <span dir="auto" className="max-w-[140px] truncate text-[12.5px] font-semibold text-ink">
                  {activeSpace.name}
                </span>
                {activeSpace.detached && (
                  <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-ink-tertiary">detached</span>
                )}
              </div>
            )}

            {activeSpace && activeSpace.tabs.length > 0 && (
              <div role="tablist" aria-label={activeSpace.name} className="flex items-center gap-1">
                {activeSpace.tabs.map((tab) => {
                  const isTabActive = syntheticTab?.id === tab.id;
                  const leaves = collectHerdrLeafPanes(tab.root);
                  const leadLeaf = leaves[0];
                  const leadAgent = leadLeaf
                    ? (leadLeaf.agentId ? agentsById.get(leadLeaf.agentId) : undefined) ??
                      (leadLeaf.terminalId ? agentsByTerminal.get(leadLeaf.terminalId) : undefined)
                    : undefined;
                  const tabTitle = leadAgent?.title || tab.title || "Terminal";
                  return (
                    <div
                      key={tab.id}
                      className={cn(
                        "group flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
                        isTabActive
                          ? "border-edge bg-app font-medium text-ink shadow-2xs"
                          : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                      )}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isTabActive}
                        onClick={() => {
                          void persistSpaceTabs(activeSpace, activeSpace.tabs, tab.id);
                          if (leadAgent) selectWorkspaceSpace(activeSpace.id, leadAgent.id);
                        }}
                        className="flex min-w-0 items-center gap-1.5 outline-none"
                      >
                        <AgentBrandIcon program={leadAgent?.program} source={leadAgent?.source ?? "herdr"} size={13} className="shrink-0" />
                        <span dir="auto" className="max-w-[150px] truncate">{tabTitle}</span>
                        {leaves.length > 1 && (
                          <span className="rounded bg-raised px-1 text-[10px] text-ink-tertiary tabular-nums">{leaves.length}</span>
                        )}
                        {leadAgent && (
                          <AgentStatusRing attention={leadAgent.attention} unreadDone={leadAgent.unreadDone} size={12} className="shrink-0" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCloseTab(tab)}
                        title={t("externalAgents.pane.close")}
                        aria-label={t("externalAgents.pane.close")}
                        className="flex size-4 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={spawningPane}
              onClick={() => void handleAddTab("claude")}
              title={t("externalAgents.herdr.newTab")}
              aria-label={t("externalAgents.herdr.newTab")}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
            >
              <Plus size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {focusedLeaf && activeSpace && (
              <div className="flex items-center rounded-md border border-hairline/70 bg-raised/60 p-0.5">
                <button
                  type="button"
                  onClick={() => void handleToggleViewMode(focusedLeaf.id, "terminal")}
                  title={t("externalAgents.center.terminal")}
                  className={cn(
                    "flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors",
                    focusedViewMode === "terminal" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink",
                  )}
                >
                  <Terminal size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">{t("externalAgents.center.terminal")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleViewMode(focusedLeaf.id, "chat")}
                  title={t("externalAgents.center.steps")}
                  className={cn(
                    "flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors",
                    focusedViewMode === "chat" ? "bg-card text-ink shadow-2xs" : "text-ink-secondary hover:text-ink",
                  )}
                >
                  <MessageSquare size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">{t("externalAgents.center.steps")}</span>
                </button>
              </div>
            )}

            {effectiveCwd && (
              <>
                <button
                  type="button"
                  aria-pressed={inspectorMode === "files"}
                  onClick={() => setInspectorMode((m) => (m === "files" ? null : "files"))}
                  className={cn(
                    "flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium transition-colors",
                    inspectorMode === "files" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                  )}
                >
                  <FolderTree size={13} aria-hidden="true" />
                  <span>{t("externalAgents.herdr.files")}</span>
                </button>

                <button
                  type="button"
                  aria-pressed={inspectorMode === "changes"}
                  onClick={() => setInspectorMode((m) => (m === "changes" ? null : "changes"))}
                  className={cn(
                    "flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium transition-colors",
                    inspectorMode === "changes" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                  )}
                >
                  <GitBranch size={13} aria-hidden="true" />
                  <span>{t("externalAgents.herdr.changes")}</span>
                </button>
              </>
            )}

            {activeAgent && (
              <button
                type="button"
                disabled={adopting}
                onClick={() => void handleAdopt()}
                title={t("externalAgents.openInChat")}
                className="flex h-7 items-center gap-1 rounded-md border border-hairline bg-card px-2 text-[11.5px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
              >
                {adoptedFlash ? <Check size={12} aria-hidden="true" /> : <MessageSquarePlus size={12} aria-hidden="true" />}
                <span className="hidden lg:inline">
                  {adoptedFlash ? t("externalAgents.openedInChat") : t("externalAgents.openInChat")}
                </span>
              </button>
            )}
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {syntheticTab ? (
            <HerdrSplitStage
              space={activeSpace}
              tab={syntheticTab}
              agentsById={agentsById}
              agentsByTerminal={agentsByTerminal}
              detailsById={detailsById}
              focusedPaneId={focusedPaneId}
              busyActionAgentId={busyActionAgentId}
              bubbleColor={chiefBot?.color}
              onFocusPane={(paneId, aId) => {
                setFocusedPaneId(paneId);
                if (activeSpace) selectWorkspaceSpace(activeSpace.id, aId ?? null);
                else if (aId) selectExternalAgent(aId);
              }}
              onSplitPane={(paneId, dir) => void handleSplitPane(paneId, dir)}
              onToggleZoom={(paneId) => void handleToggleZoom(paneId)}
              onRenamePane={(paneId, aId, title) => void handleRenamePane(paneId, aId, title)}
              onClosePane={(paneId, aId) => void handleClosePane(paneId, aId)}
              onToggleViewMode={(paneId, mode) => void handleToggleViewMode(paneId, mode)}
              onCommitSplitRatio={(splitId, ratio) => void handleCommitSplitRatio(splitId, ratio)}
              onSendMessage={(aId, text, opts) => handleSendMessage(aId, text, opts)}
              onSendKeys={(aId, keys) => handleSendKeys(aId, keys)}
              onInterrupt={(aId) => handleInterrupt(aId)}
            />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              {activeSpace && <SpaceBadge name={activeSpace.name} color={activeSpace.color} size="md" />}
              <div className="space-y-1">
                <h2 dir="auto" className="text-[16px] font-semibold text-ink">
                  {activeSpace?.name ?? t("externalAgents.mode.workspace")}
                </h2>
                {effectiveCwd && (
                  <p className="font-mono text-[12px] text-ink-tertiary">{shortenAgentHomePath(effectiveCwd) ?? effectiveCwd}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {(["claude", "codex", "gemini", "shell"] as const).map((prog) => (
                  <button
                    key={prog}
                    type="button"
                    disabled={spawningPane}
                    onClick={() => void handleAddTab(prog)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-card px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-raised disabled:opacity-50"
                  >
                    <AgentBrandIcon program={prog} source="herdr" size={14} />
                    <span>{prog === "claude" ? "Claude Code" : prog === "codex" ? "Codex" : prog === "gemini" ? "Gemini" : "Shell"}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {inspectorMode && effectiveCwd && (
            <HerdrSideInspector
              mode={inspectorMode}
              cwd={effectiveCwd}
              spaceName={activeSpace?.name}
              machine={effectiveMachine}
              onModeChange={setInspectorMode}
              onClose={() => setInspectorMode(null)}
              onCreateWorktree={handleCreateWorktree}
            />
          )}
        </div>

        <footer className="flex h-6 shrink-0 items-center justify-between gap-3 border-t border-edge bg-panel px-3 text-[11px] text-ink-tertiary select-none">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-medium text-ink-secondary">
              {effectiveMachine === "win32" || effectiveMachine === "local" ? t("externalAgents.herdr.thisComputer") : effectiveMachine}
            </span>
            <span>·</span>
            <span className="tabular-nums">{t("externalAgents.herdr.agentsCount", { count: spaceLiveAgents.length })}</span>
            {effectiveCwd && (
              <>
                <span>·</span>
                <span className="truncate font-mono">{shortenAgentHomePath(effectiveCwd) ?? effectiveCwd}</span>
              </>
            )}
          </div>
          <div className="hidden shrink-0 font-mono text-[10.5px] sm:block">Ctrl+Shift+D/E split · Ctrl+Shift+Z zoom</div>
        </footer>
      </main>
    );
  }

  // MODE 2: UNIFIED TRANSCRIPT VIEW (Antigravity Desktop / Standalone CLI)
  if (!activeAgent) {
    return (
      <main className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-app p-6 text-ink-secondary">
        <p className="text-[14px]">{t("externalAgents.emptyTitle")}</p>
        <button type="button" onClick={() => clearWorkspaceSelection()} className="ui-button ui-button-outline h-8 px-3 text-[13px]">
          {t("externalAgents.mode.bots")}
        </button>
      </main>
    );
  }

  const display = formatAgentDisplay(activeAgent, advanced);
  const agentDetail = detailsById[activeAgent.id];

  return (
    <main data-unified-external-chat="" className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-edge bg-app px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {onOpenDrawer && (
            <button
              type="button"
              aria-label={t("app.openBotList")}
              onClick={onOpenDrawer}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink md:hidden"
            >
              <Menu size={18} aria-hidden="true" />
            </button>
          )}
          <AgentBrandIcon program={activeAgent.program} source={activeAgent.source} size={18} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 dir="auto" className="truncate text-[15px] font-semibold leading-5 text-ink">{display.title}</h1>
              <AgentStatusRing attention={activeAgent.attention} unreadDone={activeAgent.unreadDone} size={14} />
            </div>
            {display.subtitle && <p dir="auto" className="truncate text-[11.5px] leading-4 text-ink-tertiary">{display.subtitle}</p>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {effectiveCwd && (
            <>
              <button
                type="button"
                aria-pressed={inspectorMode === "files"}
                onClick={() => setInspectorMode((m) => (m === "files" ? null : "files"))}
                className={cn(
                  "flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                  inspectorMode === "files" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                )}
              >
                <FolderTree size={13} aria-hidden="true" />
                <span className="hidden sm:inline">{t("externalAgents.herdr.files")}</span>
              </button>

              <button
                type="button"
                aria-pressed={inspectorMode === "changes"}
                onClick={() => setInspectorMode((m) => (m === "changes" ? null : "changes"))}
                className={cn(
                  "flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                  inspectorMode === "changes" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                )}
              >
                <GitBranch size={13} aria-hidden="true" />
                <span className="hidden sm:inline">{t("externalAgents.herdr.changes")}</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={adopting}
            onClick={() => void handleAdopt()}
            className="flex h-7.5 items-center gap-1.5 rounded-lg border border-hairline bg-card px-2.5 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
          >
            {adoptedFlash ? <Check size={13} aria-hidden="true" /> : <MessageSquarePlus size={13} aria-hidden="true" />}
            <span>{adoptedFlash ? t("externalAgents.openedInChat") : t("externalAgents.openInChat")}</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchAgentDetail(activeAgent.id)}
            title={t("externalAgents.refresh")}
            aria-label={t("externalAgents.refresh")}
            className="flex size-7.5 items-center justify-center rounded-lg text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <UnifiedTranscriptView
          agent={activeAgent}
          steps={agentDetail?.steps ?? []}
          screenText={agentDetail?.screenText}
          busyAction={busyActionAgentId === activeAgent.id ? "send" : null}
          bubbleColor={chiefBot?.color}
          onSendMessage={(text, opts) => handleSendMessage(activeAgent.id, text, opts)}
          onSendKeys={(keys) => handleSendKeys(activeAgent.id, keys)}
          onInterrupt={() => handleInterrupt(activeAgent.id)}
          className="min-h-0 flex-1"
        />

        {inspectorMode && effectiveCwd && (
          <HerdrSideInspector
            mode={inspectorMode}
            cwd={effectiveCwd}
            spaceName={display.title}
            machine={effectiveMachine}
            onModeChange={setInspectorMode}
            onClose={() => setInspectorMode(null)}
            onCreateWorktree={handleCreateWorktree}
          />
        )}
      </div>
    </main>
  );
}
