import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeftRight, Check, FolderTree, GitBranch, LoaderCircle, Menu, MessageSquarePlus, MessageSquareText, Network, RefreshCw, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { agentBrandLabel, AgentBrandIcon, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { StatusMark } from "@/components/StatusMark";
import { asksBeforeClosing, CloseAgentsDialog } from "@/components/herdr/CloseAgentsDialog";
import { BackToCoordinator, leadInSpace } from "@/components/herdr/BackToCoordinator";
import { SpacesPage } from "@/components/herdr/SpacesPage";
import { AgySwarmView } from "@/components/herdr/AgySwarmView";
import { discardDocDraft, HerdrDocumentViewer, hasDocDraft, type WorkspaceDocItem } from "@/components/herdr/HerdrDocumentViewer";
import { useStageDocs } from "@/components/herdr/stage-docs";
import { canRevealOnHostClient, HerdrSideInspector, type HerdrInspectorMode } from "@/components/herdr/HerdrSideInspector";
import { HerdrMinimizedDock } from "@/components/herdr/HerdrMinimizedDock";
import { hasReadableSteps, HerdrSplitStage, herdrStageLayout, paneGridKey, type PaneSize } from "@/components/herdr/HerdrSplitStage";
import { HerdrWorkspaceHeader, WorkspaceDocTabPills } from "@/components/herdr/HerdrWorkspaceHeader";
import { ChangeCoordinator, HandoverBar } from "@/components/herdr/ChangeCoordinator";
import { ModelDialog } from "@/components/herdr/ModelDialog";
import { conversationReading, UnifiedTranscriptView } from "@/components/herdr/UnifiedTranscriptView";
import { WorkspaceFileContext } from "@/components/herdr/UniversalFilePreview";
import { cn } from "@/lib/cn";
import { coordinatorChoices, openedTerminal, startCoordinator } from "@/lib/coordinator-start";
import { useTerminalDetails } from "@/lib/use-terminal-details";
import { failureText as errorText, isUnreachedText } from "@/lib/failure-text";
import { keepZoomedPanes, newLayoutId, newTerminalPane, newTerminalTab, readZoomedPanes } from "@/lib/herdr-layout";
import { agentMark, agentRestored, agentRevealed, clearWorkspaceSelection, closeExternalAgent, compactSidebarRowTitle, coordinatorOf, formatAgentDisplay, getSelectedWorkspaceSpaceId, normalizeWorkspaceMachineBucket, openedConversation, removeWorkspaceSpace, renameExternalAgent, resolveSpaceForAgent, revealWorkspaceAgent, saveWorkspaceSpaceTabs, selectExternalAgent, selectWorkspaceSpace, setStagePanes, shortenAgentHomePath, upsertExternalAgentSnapshot, upsertWorkspaceSpace, useAgentToRestore, useAgentToReveal, useExternalAgentsStore, useTerminalsListed } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { usePageVisible } from "@/lib/page-visible";
import { spaceCoordinatorState } from "@/lib/space-coordinator-state";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { useAdvancedMode } from "@/lib/interface-mode";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { externalAgentMachineName, isCoordinatorDown, isLiveExternalAgent, type ExternalAgentAdoptResult, type ExternalAgentDetail, type ExternalAgentRecord, type ExternalAgentSendRequest, type ExternalAgentSendResult, type ExternalAgentSpawnResult, type TerminalModelChoice } from "../../shared/external-agents";
import { collectHerdrLeafPanes, findHerdrAgentPane, findHerdrPane, herdrSpaceTerminals, mapHerdrLeaves, minimizeHerdrPane, placeHerdrAgentPane, shownHerdrTabs, splitHerdrPane, swapHerdrPanes, updateHerdrSplitRatio, withoutHerdrPanes, type CoordinatorEngine, type HerdrCreateWorktreeResult, type HerdrFileEntry, type HerdrGitChange, type HerdrLeafPane, type HerdrPaneSide, type HerdrSpace, type HerdrTab } from "../../shared/herdr-workspace-types";

/** The tab a space shows: the one holding the chosen agent, none for a chosen terminal kept out of every tab (minimized,
 * so it shows on its own), else the space's active tab. */
export function activeHerdrTab(
  space: HerdrSpace | null,
  agentId: string | null | undefined,
  agentsById: ReadonlyMap<string, ExternalAgentRecord>,
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>,
): HerdrTab | null {
  if (!space || space.tabs.length === 0) return null;
  if (agentId) {
    const tabWithAgent = space.tabs.find((tab) =>
      collectHerdrLeafPanes(tab.root).some((leaf) => {
        const a = leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined;
        return leaf.agentId === agentId || a?.id === agentId;
      }),
    );
    if (tabWithAgent) return tabWithAgent;
    if (agentsById.get(agentId)?.source === "herdr") return null;
  }
  return space.tabs.find((tab) => tab.id === space.activeTabId) ?? space.tabs[0] ?? null;
}

const QUICK_LAUNCH = [
  ["shell", "Shell"], ["claude", "Claude Code"], ["codex", "Codex"], ["agy", "Antigravity"], ["gemini", "Gemini"],
] as const;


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
  const activeSpace = useMemo<HerdrSpace | null>(
    () => (spaceId ? spaces.find((s) => s.id === spaceId) ?? null : null),
    [spaceId, spaces],
  );
  const [focusedPaneByTab, setFocusedPaneByTab] = useState<Readonly<Record<string, string>>>({});
  const [terminalBesideFocused, setTerminalBesideFocused] = useState(false);
  const [inspectorMode, setInspectorModeState] = useState<HerdrInspectorMode | null>(null);
  const [swarmOpen, setSwarmOpen] = useState(false);
  /** The space as it is on screen. What is saved starts from `activeSpace`, whose minimized panes keep their places. */
  const shownSpace = useMemo(() => activeSpace && { ...activeSpace, tabs: shownHerdrTabs(activeSpace.tabs) }, [activeSpace]);
  // Which pane each tab shows alone: a view state of this window, not part of the layout herdr keeps.
  const [zoomedPaneByTab, setZoomedPaneByTab] = useState(readZoomedPanes);
  useEffect(() => keepZoomedPanes(zoomedPaneByTab), [zoomedPaneByTab]);
  const setTabZoom = useCallback((tabId: string, paneId: string | undefined) => {
    setZoomedPaneByTab((prev) => {
      const { [tabId]: _old, ...rest } = prev;
      return paneId ? { ...rest, [tabId]: paneId } : rest;
    });
  }, []);
  const setInspectorMode = useCallback((next: HerdrInspectorMode | null | ((m: HerdrInspectorMode | null) => HerdrInspectorMode | null)) => {
    setInspectorModeState(next);
    setSwarmOpen(false);
  }, []);
  const { openDocs, setOpenDocs, activeDocId, setActiveDocId } = useStageDocs(spaceId ? `space:${spaceId}` : `ext:${agentId ?? ""}`);
  const phone = useMediaQuery(PHONE_LAYOUT);
  const [split, setSplitDocBeside] = useState(false);
  const [detailsById, setDetailsById] = useState<Record<string, ExternalAgentDetail | undefined>>({});
  const [failedReads, setFailedReads] = useState<ReadonlySet<string>>(new Set());
  const [busyActionAgentId, setBusyActionAgentId] = useState<string | null>(null);
  const [adopting, setAdopting] = useState(false);
  const [adoptedFlash, setAdoptedFlash] = useState(false);
  const [spawningPane, setSpawningPane] = useState(false);
  /** The AI picked for a new coordinator, until its model is settled too. */
  const [startingOn, setStartingOn] = useState<CoordinatorEngine | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const storeError = useStoreSelector(s => s.error);
  const [actionError, setActionError] = useState<{ agentId: string; message: string } | null>(null);
  const [closing, setClosing] = useState<{ agents: ExternalAgentRecord[]; run: () => void } | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<{ title: string; body: string; confirmLabel: string; run: () => void } | null>(null);
  const reportError = useCallback((err: unknown) => dispatch({ type: "error", message: errorText(err) }), [dispatch]);
  const connected = useStoreSelector((s) => s.connected);
  const reachedAgain = useCallback(() => {
    setActionError((now) => isUnreachedText(now?.message) ? null : now);
    setWorkspaceError((now) => isUnreachedText(now) ? null : now);
  }, []);
  useEffect(() => { if (connected) { reachedAgain(); if (isUnreachedText(storeError)) dispatch({ type: "error", message: null }); } }, [connected, reachedAgain]);
  useEffect(() => {
    if (!adoptedFlash) return;
    const timer = setTimeout(() => setAdoptedFlash(false), 2_000);
    return () => clearTimeout(timer);
  }, [adoptedFlash]);
  const selection = useRef(0);
  const chosen = useRef(agentId);
  chosen.current = agentId;
  const [focusRequest, setFocusRequest] = useState(0);
  const [restoring, setRestoring] = useState<ExternalAgentRecord | null>(null);
  const terminalsListed = useTerminalsListed();
  const noteSelection = useCallback(() => {
    selection.current++;
    setRestoring(null);
  }, []);
  useLayoutEffect(() => () => { selection.current++; }, [spaceId, agentId]);
  const activeTab = useMemo(
    () => activeHerdrTab(shownSpace, agentId, agentsById, agentsByTerminal)
      ?? (restoring ? activeHerdrTab(shownSpace, null, agentsById, agentsByTerminal) : null),
    [shownSpace, agentId, agentsById, agentsByTerminal, restoring],
  );
  const selectedTab = useRef(activeTab?.id);
  useLayoutEffect(() => { selectedTab.current = activeTab?.id; }, [activeTab?.id]);
  const focusedLeaf = useMemo<HerdrLeafPane | null>(() => {
    if (!activeTab) return null;
    const leaves = collectHerdrLeafPanes(activeTab.root);
    const terminal = agentId && agentsById.get(agentId)?.terminalId;
    return leaves.find(l => l.id === zoomedPaneByTab[activeTab.id])
      ?? leaves.find(l => (agentId && l.agentId === agentId) || (terminal && l.terminalId === terminal))
      ?? leaves.find(l => l.id === focusedPaneByTab[activeTab.id])
      ?? leaves.find(l => agentsById.has(l.agentId ?? "") || agentsByTerminal.has(l.terminalId ?? "")) ?? leaves[0] ?? null;
  }, [activeTab, focusedPaneByTab, zoomedPaneByTab, agentId, agentsById, agentsByTerminal]);
  useEffect(() => {
    if (activeTab && focusedLeaf && focusedPaneByTab[activeTab.id] !== focusedLeaf.id) {
      setFocusedPaneByTab(prev => ({ ...prev, [activeTab.id]: focusedLeaf.id }));
    }
  }, [activeTab, focusedLeaf, focusedPaneByTab]);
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
  // The focused pane's folder: panes in one space can work in different repos.
  const effectiveCwd = activeAgent?.cwd ?? activeSpace?.cwd ?? null;
  const effectiveMachine = activeSpace?.machine ?? (activeAgent ? externalAgentMachineName(activeAgent) : "wsl");
  const visibleDocs = useMemo(
    () => (effectiveCwd ? openDocs.filter((d) => d.cwd === effectiveCwd && (d.machine ?? "wsl") === effectiveMachine) : []),
    [openDocs, effectiveCwd, effectiveMachine],
  );
  const activeDoc = useMemo(
    () => (activeDocId ? visibleDocs.find((d) => d.id === activeDocId) ?? null : null),
    [visibleDocs, activeDocId],
  );
  const lead = leadInSpace(activeAgent, activeSpace, agents, spaces);
  /** A coordinator opens on its page and what it started on the conversation; the person's own terminals on their screens. */
  const opensAsChat = useCallback((agent: ExternalAgentRecord | undefined) =>
    Boolean(agent && (agent.coordinator || (hasReadableSteps(agent) && coordinatorOf(agent, agents)))), [agents]);
  /** Terminals shown the other way than they open. */
  const [flippedTerminals, setFlippedTerminals] = useState(() => new Set<string>());
  const loneAgent = !activeTab && activeAgent?.source === "herdr" ? activeAgent : null;
  const [loneIds, setLoneIds] = useState({ agentId: "", tab: "", pane: "" });
  if (loneAgent && loneIds.agentId !== loneAgent.id) setLoneIds({ agentId: loneAgent.id, tab: newLayoutId(activeSpace, "tab"), pane: newLayoutId(activeSpace, "pane") });
  /** The tab on screen as it is saved: the space's own, or for a terminal in none (minimized, then opened from the sidebar) the tab a layout action saves it in. */
  const openTab = useMemo<HerdrTab | null>(() => activeTab ?? (loneAgent && {
    id: loneIds.tab,
    title: loneAgent.title || "Terminal",
    named: false,
    root: { kind: "leaf", id: loneIds.pane, terminalId: loneAgent.terminalId, agentId: loneAgent.id, viewMode: "terminal" },
  }), [activeTab, loneAgent, loneIds]);
  const openTabs = useMemo(() => {
    const tabs = activeSpace?.tabs ?? [];
    return activeTab || !openTab ? tabs : [...tabs, openTab];
  }, [activeSpace, activeTab, openTab]);
  const syntheticTab = useMemo<HerdrTab | null>(() => openTab && !restoring ? {
    ...openTab, root: mapHerdrLeaves(openTab.root, leaf =>
      leaf.terminalId && flippedTerminals.has(leaf.terminalId) !== opensAsChat(agentsByTerminal.get(leaf.terminalId))
        ? { ...leaf, viewMode: "chat" } : leaf),
  } : openTab, [openTab, flippedTerminals, agentsByTerminal, opensAsChat, restoring]);
  const isWorkspaceMode = Boolean(activeSpace || activeAgent?.source === "herdr");
  const workbench = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [grids, setGrids] = useState<Record<string, PaneSize>>({});
  const recordMinimum = useCallback((key: string, size: PaneSize) => {
    setGrids(prev => prev[key]?.width === size.width && prev[key]?.height === size.height
      ? prev : { ...prev, [key]: size });
  }, []);
  useLayoutEffect(() => {
    const node = workbench.current;
    if (!node) return;
    const measure = () => {
      const { width, height } = node.getBoundingClientRect();
      setRoom({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [isWorkspaceMode]);
  const zoomedPaneId = activeTab && !restoring ? zoomedPaneByTab[activeTab.id] : undefined;
  const layout = herdrStageLayout(syntheticTab?.root, room, grids, Boolean(activeDoc && split && !phone), zoomedPaneId);
  const canSplitDoc = !phone && (!isWorkspaceMode || layout.canPlaceBeside);
  const splitDocBeside = canSplitDoc && split;
  const toggleSplit = canSplitDoc ? () => setSplitDocBeside(v => !v) : undefined;
  /** In the bar: a pane the person minimized, or a terminal no tab ever held, unless the space's coordinator started it or it is a handover successor. */
  const isMinimized = useCallback((agent: ExternalAgentRecord) => {
    if (!activeSpace || !shownSpace || agent.source !== "herdr" || !isLiveExternalAgent(agent) || Boolean(agent.successorOf) || findHerdrAgentPane(shownSpace.tabs, agent)) return false;
    const lead = coordinatorOf(agent, agents);
    return Boolean(findHerdrAgentPane(activeSpace.tabs, agent)) || !lead || resolveSpaceForAgent(lead, spaces)?.id !== activeSpace.id;
  }, [activeSpace, shownSpace, agents, spaces]);
  const restoreAgent = useCallback((agent: ExternalAgentRecord) => {
    selection.current++;
    if (phone) setInspectorMode(null);
    setActiveDocId(null);
    const pane = activeSpace && findHerdrAgentPane(activeSpace.tabs, agent);
    if (!pane && !agent.dispatched && !agent.successorOf) { setRestoring(agent); return; }
    setRestoring(null);
    if (!pane) { setFocusRequest(n => n + 1); selectWorkspaceSpace(activeSpace?.id ?? null, agent.id); return; }
    setTabZoom(pane.tab.id, undefined);
    void saveWorkspaceSpaceTabs(activeSpace, minimizeHerdrPane(activeSpace.tabs, pane.leaf.id, false), pane.tab.id).catch(reportError);
    selectWorkspaceSpace(activeSpace.id, agent.id);
  }, [activeSpace, phone, setInspectorMode, setActiveDocId, setTabZoom, reportError]);
  const agentToReveal = useAgentToReveal();
  useEffect(() => {
    if (!agentToReveal || agentToReveal !== agentId) return;
    agentRevealed();
    const revealed = agentsById.get(agentId);
    if (revealed && isMinimized(revealed)) { restoreAgent(revealed); return; }
    noteSelection();
    setFocusRequest(n => n + 1);
    if (phone) setInspectorMode(null);
    if (!splitDocBeside) setActiveDocId(null);
    else setTerminalBesideFocused(true);
    if (!activeTab || !zoomedPaneId) return;
    const zoomedLeaf = collectHerdrLeafPanes(activeTab.root).find((leaf) => leaf.id === zoomedPaneId);
    const terminalId = agentsById.get(agentId)?.terminalId;
    if (zoomedLeaf?.agentId !== agentId && !(terminalId && zoomedLeaf?.terminalId === terminalId)) setTabZoom(activeTab.id, undefined);
  }, [agentToReveal, agentId, activeTab, zoomedPaneId, agentsById, splitDocBeside, phone, setInspectorMode, setActiveDocId, setTabZoom, noteSelection, isMinimized, restoreAgent]);
  const agentToRestore = useAgentToRestore();
  useEffect(() => {
    if (!agentToRestore) return;
    agentRestored();
    const agent = agentsById.get(agentToRestore);
    if (agent) restoreAgent(agent);
  }, [agentToRestore, agentsById, restoreAgent]);
  const terminalHasFocus = !activeDoc || terminalBesideFocused;
  const terminalsVisible = Boolean(activeSpace && syntheticTab) && (!activeDoc || splitDocBeside) && !(phone && inspectorMode);
  useLayoutEffect(() => {
    const idOf = (leaf: HerdrLeafPane) => (agentsById.get(leaf.agentId ?? "") ?? agentsByTerminal.get(leaf.terminalId ?? ""))?.id ?? leaf.agentId ?? "";
    const zoomed = zoomedPaneId && syntheticTab ? findHerdrPane(syntheticTab.root, zoomedPaneId) : null;
    setStagePanes(terminalsVisible && syntheticTab ? {
      shown: collectHerdrLeafPanes(zoomed ?? syntheticTab.root).map(idOf),
      focused: !terminalHasFocus ? null : focusedLeaf ? idOf(focusedLeaf) : activeAgent?.id ?? null,
    } : { shown: [], focused: null });
  }, [terminalsVisible, terminalHasFocus, syntheticTab, zoomedPaneId, focusedLeaf, activeAgent, agentsById, agentsByTerminal]);
  useLayoutEffect(() => () => setStagePanes(null), []);
  const handleOpenWorkbenchDoc = useCallback((doc: WorkspaceDocItem) => {
    noteSelection();
    if (phone) setInspectorMode(null);
    setOpenDocs((prev) => {
      const idx = prev.findIndex((d) => d.id === doc.id);
      return idx === -1 ? [...prev, doc] : prev.map((d, i) => (i === idx ? doc : d));
    });
    setTerminalBesideFocused(false);
    setActiveDocId(doc.id);
  }, [phone, setInspectorMode, setOpenDocs, setActiveDocId, noteSelection]);
  const workspaceFileCtx = useMemo(
    () => ({ enabled: true, cwd: effectiveCwd, machine: effectiveMachine, onOpenInWorkbench: handleOpenWorkbenchDoc }),
    [effectiveCwd, effectiveMachine, handleOpenWorkbenchDoc],
  );
  const agentVisible = usePageVisible() && (!activeDoc || splitDocBeside) && !(phone && inspectorMode) && !swarmOpen;
  const handleOpenFileDoc = useCallback(
    (entry: HerdrFileEntry) => {
      if (entry.isDir || !effectiveCwd) return;
      const id = `file:${effectiveMachine}:${effectiveCwd}:${entry.path}`;
      handleOpenWorkbenchDoc({ id, kind: "file", path: entry.path, title: entry.name || entry.path.split(/[\\/]/).pop() || entry.path,
        cwd: effectiveCwd, machine: effectiveMachine, status: entry.gitStatus });
    },
    [effectiveCwd, effectiveMachine, handleOpenWorkbenchDoc],
  );
  const handleOpenDiffDoc = useCallback(
    (change: HerdrGitChange) => {
      if (!effectiveCwd) return;
      const id = `diff:${change.group}:${effectiveMachine}:${effectiveCwd}:${change.path}`;
      const name = change.path.split(/[\\/]/).pop() || change.path;
      const title = change.group === "index" ? t("externalAgents.inspector.diffIndex", { name }) : change.group === "workingTree" ? t("externalAgents.inspector.diffWorkingTree", { name }) : name;
      handleOpenWorkbenchDoc({ id, kind: "diff", path: change.path, title, cwd: effectiveCwd, machine: effectiveMachine,
        status: change.status, group: change.group });
    },
    [effectiveCwd, effectiveMachine, handleOpenWorkbenchDoc],
  );
  const closeDoc = useCallback(
    (docId: string) => {
      discardDocDraft(docId);
      setOpenDocs((prev) => prev.filter((d) => d.id !== docId));
      setActiveDocId((curr) => {
        if (curr !== docId) return curr;
        const remaining = visibleDocs.filter((d) => d.id !== docId);
        return remaining.length > 0 ? remaining[remaining.length - 1]!.id : null;
      });
    },
    [visibleDocs],
  );
  const handleCloseDoc = useCallback(
    (docId: string) => {
      if (!hasDocDraft(docId)) { closeDoc(docId); return; }
      const doc = openDocs.find((d) => d.id === docId);
      setConfirmRequest({
        title: t("externalAgents.doc.discardTitle"),
        body: t("externalAgents.doc.discardBody", { name: doc?.title ?? docId }),
        confirmLabel: t("externalAgents.doc.discardConfirm"),
        run: () => closeDoc(docId),
      });
    },
    [closeDoc, openDocs],
  );
  const detailIdsKey = useMemo(() => {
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
    return [...ids].sort().join("\n");
  }, [syntheticTab, activeAgent, agentsById, agentsByTerminal]);
  const detailAgentIds = useMemo(() => (detailIdsKey ? detailIdsKey.split("\n") : []), [detailIdsKey]);
  const conversations = useMemo(
    () => Object.fromEntries(detailAgentIds.map((id) => [id, detailsById[id] ?? openedConversation(id)])),
    [detailAgentIds, detailsById],
  );
  useEffect(() => {
    if (!agentVisible || !activeAgent || (!activeAgent.unreadDone && activeAgent.attention !== "done")) return;
    // A conversation shown from its steps counts as seen only once those steps, for its latest turn, have been read.
    const shown = detailAgentIds.includes(activeAgent.id);
    const read = detailsById[activeAgent.id];
    if (shown && (!read || read.stepsUnread || read.conversationUnknown || (read.agent.turn ?? 0) < (activeAgent.turn ?? 0))) return;
    const targetId = activeAgent.id;
    const targetTurn = activeAgent.turn;
    const timer = setTimeout(() => {
      upsertExternalAgentSnapshot({
        ...activeAgent,
        unreadDone: false,
        attention: activeAgent.attention === "done" ? "idle" : activeAgent.attention,
      });
      void api(`/api/external-agents/${encodeURIComponent(targetId)}/seen`, {
        method: "POST", background: true, body: JSON.stringify(typeof targetTurn === "number" ? { seenTurn: targetTurn } : {}),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [activeAgent, agentVisible, detailAgentIds, detailsById]);
  const fetchAgentDetail = useTerminalDetails({ ids: detailAgentIds, agentsById, setDetailsById, setFailedReads, onRead: reachedAgain });
  const persistSpaceTabs = useCallback(
    (space: HerdrSpace, nextTabs: HerdrTab[], nextActiveTabId?: string) =>
      saveWorkspaceSpaceTabs(space, nextTabs, nextActiveTabId).catch(reportError),
    [reportError],
  );
  const spawnInWorkspace = useCallback(
    async (program = "shell", source = activeAgent): Promise<ExternalAgentRecord | null> => {
      const machine = effectiveMachine;
      const rawCwd = source?.cwd ?? activeSpace?.cwd;
      const cwd = rawCwd && rawCwd !== "~" ? rawCwd : undefined;
      const spaceTarget = activeSpace?.id || activeSpace?.rawName || activeSpace?.name || activeAgent?.space;
      setSpawningPane(true);
      setWorkspaceError(null);
      try {
        const created = (await api("/api/external-agents/spawn", {
          method: "POST",
          body: JSON.stringify({
            source: "herdr",
            ...(machine === "wsl" || machine === "win32" || machine === "local"
              ? { machine: machine === "local" ? "win32" : machine }
              : { machine: "wsl", on: machine }),
            program,
            ...(cwd ? { cwd } : {}),
            ...(spaceTarget ? { space: spaceTarget } : {}),
            keep: true,
          }),
        })) as ExternalAgentSpawnResult;
        await refresh();
        return created?.agent ?? null;
      } catch (err) {
        setWorkspaceError(errorText(err));
        return null;
      } finally {
        setSpawningPane(false);
      }
    },
    [activeSpace, activeAgent, effectiveMachine, refresh],
  );
  const handleAddTab = useCallback(
    async (program = "shell") => {
      if (!activeSpace) return;
      setActiveDocId(null);
      setWorkspaceError(null);
      const request = ++selection.current;
      const spawned = await spawnInWorkspace(program);
      if (!spawned) return;
      const newTab = newTerminalTab(activeSpace, spawned);
      await persistSpaceTabs(activeSpace, [...activeSpace.tabs, newTab], request === selection.current ? newTab.id : selectedTab.current);
      if (request === selection.current) selectWorkspaceSpace(activeSpace.id, spawned.id);
    },
    [activeSpace, spawnInWorkspace, persistSpaceTabs],
  );
  const handleAddCoordinator = useCallback(async (engine: CoordinatorEngine, choice: TerminalModelChoice) => {
    if (!activeSpace) return;
    setActiveDocId(null);
    setWorkspaceError(null);
    setSpawningPane(true);
    const request = ++selection.current;
    try {
      const led = await startCoordinator(activeSpace, engine, choice);
      await refresh();
      if (request === selection.current) selectWorkspaceSpace(activeSpace.id, openedTerminal(led));
    } catch (err) {
      setWorkspaceError(errorText(err));
    } finally {
      setSpawningPane(false);
    }
  }, [activeSpace, refresh]);
  /** Closes the agents' terminals; false, with the error shown and the list read again, when one could not be closed. */
  const closeAgents = useCallback(async (ids: readonly string[]): Promise<boolean> => {
    const results = await Promise.allSettled(ids.map(closeExternalAgent));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (!failed) return true;
    reportError(failed.reason);
    return false;
  }, [reportError]);
  /** Runs `close` at once, or after the person confirms when that loses work or leaves a coordinator's workers alone. */
  const confirmCloseIfBusy = useCallback((targets: ReadonlyArray<ExternalAgentRecord | undefined>, close: () => void) => {
    const known = targets.filter((agent) => agent !== undefined);
    if (known.some(asksBeforeClosing)) setClosing({ agents: known, run: close }); else close();
  }, []);
  const handleCloseTab = useCallback(
    (tab: HerdrTab) => {
      if (!activeSpace) return;
      const space = activeSpace;
      const leaves = collectHerdrLeafPanes(tab.root);
      const tabAgents = leaves.map((leaf) => (leaf.agentId ? agentsById.get(leaf.agentId) : leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined));
      confirmCloseIfBusy(tabAgents, () => void (async () => {
        const ids = leaves
          .map((leaf, i) => tabAgents[i]?.id ?? leaf.agentId ?? (leaf.terminalId ? `herdr:${leaf.terminalId.replace(/\//g, ":")}` : null))
          .filter((id): id is string => Boolean(id));
        if (!(await closeAgents(ids))) return;
        const remaining = withoutHerdrPanes(space.tabs, leaves.map((leaf) => leaf.id));
        const nextActiveId = space.activeTabId === tab.id ? remaining[0]?.id : space.activeTabId;
        await persistSpaceTabs(space, remaining, nextActiveId);
        await refresh();
      })());
    },
    [activeSpace, agentsById, agentsByTerminal, closeAgents, confirmCloseIfBusy, persistSpaceTabs, refresh],
  );
  const handleSplitPane = useCallback(
    async (paneId: string, direction: "row" | "col") => {
      if (!activeSpace || !openTab) return;
      const pane = findHerdrPane(openTab.root, paneId);
      if (pane?.kind !== "leaf") return;
      const source = agentsById.get(pane.agentId ?? "") ?? agentsByTerminal.get(pane.terminalId ?? "");
      const request = ++selection.current;
      const spawned = await spawnInWorkspace("shell", source ?? null);
      if (!spawned) return;
      const nextTabs = openTabs.map((tab) =>
        tab.id === openTab.id
          ? {
              ...tab,
              root: splitHerdrPane(tab.root, paneId, direction, newTerminalPane(activeSpace, spawned), newLayoutId(activeSpace, "split")),
            }
          : tab,
      );
      if (request === selection.current) setTabZoom(openTab.id, undefined);
      await persistSpaceTabs(activeSpace, nextTabs, request === selection.current ? openTab.id : selectedTab.current);
      if (request === selection.current) selectWorkspaceSpace(activeSpace.id, spawned.id);
    },
    [activeSpace, openTab, openTabs, agentsById, agentsByTerminal, spawnInWorkspace, persistSpaceTabs, setTabZoom],
  );
  const handleToggleZoom = useCallback(
    (paneId: string) => {
      if (!syntheticTab) return;
      setTabZoom(syntheticTab.id, zoomedPaneByTab[syntheticTab.id] === paneId ? undefined : paneId);
    },
    [syntheticTab, zoomedPaneByTab, setTabZoom],
  );
  const handleRenamePane = useCallback(
    async (_paneId: string, targetAgentId: string | null, newTitle: string) => {
      const agent = targetAgentId && agentsById.get(targetAgentId);
      if (agent) await renameExternalAgent(agent, newTitle).catch(reportError);
    },
    [agentsById, reportError],
  );
  const handleClosePane = useCallback(
    (paneId: string, targetAgentId: string | null) => {
      const space = activeSpace;
      const tab = activeTab;
      const back = lead?.id ?? null;
      confirmCloseIfBusy([targetAgentId ? agentsById.get(targetAgentId) : undefined], () => void (async () => {
        const request = selection.current;
        if (targetAgentId && !(await closeAgents([targetAgentId]))) return;
        if (!space || !tab) {
          if (request === selection.current || (space && getSelectedWorkspaceSpaceId() === space.id && !chosen.current)) { if (space) selectWorkspaceSpace(space.id, back); else clearWorkspaceSelection(); }
          await refresh();
          return;
        }
        const nextTabs = withoutHerdrPanes(space.tabs, [paneId]);
        if (zoomedPaneByTab[tab.id] === paneId) setTabZoom(tab.id, undefined);
        await persistSpaceTabs(space, nextTabs, (nextTabs.find((item) => item.id === tab.id) ?? nextTabs[0])?.id);
        await refresh();
      })());
    },
    [activeSpace, activeTab, lead?.id, agentsById, closeAgents, confirmCloseIfBusy, persistSpaceTabs, refresh, zoomedPaneByTab, setTabZoom],
  );
  const handleMinimizePane = useCallback(
    (paneId: string) => {
      const space = activeSpace;
      const tab = activeTab;
      if (!space) return;
      if (!tab) { selectWorkspaceSpace(space.id, lead?.id ?? null); return; }
      const left = collectHerdrLeafPanes(tab.root).filter((leaf) => leaf.id !== paneId);
      const next = left.find((leaf) => leaf.id === focusedLeaf?.id) ?? left[0];
      if (zoomedPaneByTab[tab.id] === paneId) setTabZoom(tab.id, undefined);
      selectWorkspaceSpace(space.id, next ? next.agentId ?? null : lead?.id ?? null);
      void persistSpaceTabs(space, minimizeHerdrPane(space.tabs, paneId, true), tab.id);
    },
    [activeSpace, activeTab, focusedLeaf, lead?.id, persistSpaceTabs, zoomedPaneByTab, setTabZoom],
  );
  const placePane = (agent: ExternalAgentRecord, paneId: string, side: HerdrPaneSide | "swap") => {
    const target = openTab && findHerdrPane(openTab.root, paneId);
    if (!target || !activeSpace || agent.dispatched || loneAgent?.dispatched || resolveSpaceForAgent(agent, spaces)?.id !== activeSpace.id) return null;
    const next = side === "swap" ? swapHerdrPanes(openTabs, agent, paneId)
      : placeHerdrAgentPane(openTabs, agent, paneId, side, { paneId: newLayoutId(activeSpace, "pane"), splitId: newLayoutId(activeSpace, "split") });
    if (!next) return null;
    const unmeasured = grids[paneGridKey(target)] ?? { width: 0, height: 0 };
    const placed = herdrStageLayout(shownHerdrTabs(next.tabs).find(tab => tab.id === next.activeTabId)!.root, room,
      { [agent.terminalId ?? agent.id]: unmeasured, ...grids }, splitDocBeside);
    return placed.fits && (!splitDocBeside || placed.canPlaceBeside) ? next : null;
  };
  const handlePlacePane = (agent: ExternalAgentRecord, paneId: string, side: HerdrPaneSide | "swap") => {
    const next = placePane(agent, paneId, side);
    if (!activeSpace || !next) return;
    noteSelection();
    setTabZoom(next.activeTabId, undefined);
    void persistSpaceTabs(activeSpace, next.tabs, next.activeTabId);
    selectWorkspaceSpace(activeSpace.id, agent.id);
  };
  useLayoutEffect(() => {
    if (!restoring || !activeSpace || !room.width || !room.height) return;
    const leaves = activeTab ? collectHerdrLeafPanes(activeTab.root) : [];
    if (leaves.some(leaf => (leaf.terminalId || agentsById.get(leaf.agentId ?? "")?.terminalId) && !grids[paneGridKey(leaf)])) return;
    const near = leaves.find(leaf => leaf.id === focusedLeaf?.id) ?? leaves.at(-1);
    const roomy = (near ? [near, ...leaves] : []).find(leaf => layout.splits.get(leaf.id)?.row || layout.splits.get(leaf.id)?.col);
    const own = newTerminalTab(activeSpace, restoring);
    const next = (roomy && placeHerdrAgentPane(activeSpace.tabs, restoring, roomy.id, layout.splits.get(roomy.id)?.row ? "right" : "bottom",
      { paneId: own.root.id, splitId: newLayoutId(activeSpace, "split") }))
      ?? { tabs: [...activeSpace.tabs, own], activeTabId: own.id };
    setRestoring(null);
    setTabZoom(next.activeTabId, undefined);
    void persistSpaceTabs(activeSpace, next.tabs, next.activeTabId);
    selectWorkspaceSpace(activeSpace.id, restoring.id);
  }, [restoring, activeSpace, room, activeTab, agentsById, grids, focusedLeaf, agentId, layout, setTabZoom, persistSpaceTabs]);
  const handleToggleViewMode = useCallback(
    (paneId: string, mode: "terminal" | "chat") => {
      const pane = openTab && findHerdrPane(openTab.root, paneId);
      const terminal = pane?.kind === "leaf" && pane.terminalId;
      if (!terminal) return;
      setFlippedTerminals(prev => {
        const next = new Set(prev);
        if ((mode === "chat") !== opensAsChat(agentsByTerminal.get(terminal))) next.add(terminal);
        else next.delete(terminal);
        return next;
      });
    },
    [openTab, agentsByTerminal, opensAsChat],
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
  const handleRenameSpace = useCallback(
    async (space: HerdrSpace, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed || trimmed === space.name) return;
      upsertWorkspaceSpace({ ...space, name: trimmed, rawName: trimmed });
      try {
        const res = (await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
          method: "PUT",
          body: JSON.stringify({ name: trimmed }),
        })) as { space?: HerdrSpace };
        if (res?.space) upsertWorkspaceSpace(res.space);
        await refresh();
      } catch (err) {
        upsertWorkspaceSpace(space);
        reportError(err);
      }
    },
    [refresh, reportError],
  );
  const handleRevealSpace = useCallback(async (space: HerdrSpace) => {
    try {
      await api("/api/external-agents/fs/reveal", {
        method: "POST",
        body: JSON.stringify({ machine: space.machine, cwd: space.cwd || "~", path: "" }),
      });
    } catch (err) {
      reportError(err);
    }
  }, [reportError]);
  const deleteSpace = useCallback(
    async (space: HerdrSpace) => {
      try {
        await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}?closeTerminals=true`, {
          method: "DELETE",
        });
        removeWorkspaceSpace(space.id);
      } catch (err) {
        reportError(err);
      }
      await refresh();
    },
    [refresh, reportError],
  );
  const handleDeleteSpace = useCallback(
    (space: HerdrSpace) => {
      const count = herdrSpaceTerminals(space.id, space.machine, spaces, agents).size;
      setConfirmRequest({
        title: t("externalAgents.spaceMenu.deleteTitle", { name: space.name }),
        body: t("externalAgents.spaceMenu.deleteBody", { count }),
        confirmLabel: t("externalAgents.spaceMenu.delete"),
        run: () => void deleteSpace(space),
      });
    },
    [deleteSpace, spaces, agents],
  );
  /** Posts a send, keys or stop. A failure shows in the agent's conversation view; a failed send also rejects, so the composer keeps the draft. */
  const looksAhead = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => { const ahead = looksAhead.current; return () => ahead.forEach(clearTimeout); }, []);
  const runAgentAction = useCallback(
    async (targetAgentId: string, action: "send" | "keys" | "interrupt", body: unknown) => {
      const look = (ms: number) => { const timer = setTimeout(() => void fetchAgentDetail(targetAgentId), ms); looksAhead.current.push(timer); return timer; };
      // herdr-core answers a send up to 5 s later, when no turn starts.
      const looks = action === "send" ? [look(800), look(2_500)] : (setBusyActionAgentId(targetAgentId), []);
      setActionError(null);
      let result: ExternalAgentSendResult | undefined;
      try {
        result = await api(`/api/external-agents/${encodeURIComponent(targetAgentId)}/${action}`, { method: "POST", body: JSON.stringify(body) });
      } catch (err) {
        looks.forEach(clearTimeout);
        setActionError({ agentId: targetAgentId, message: errorText(err, action === "send") });
        if (action === "send") throw err;
        return;
      } finally {
        if (action !== "send") setBusyActionAgentId(null);
      }
      if (action === "keys") look(400);
      if (result?.opened === false) { look(1_500); look(5_000); }
      await fetchAgentDetail(targetAgentId);
      void refresh();
      return result;
    },
    [fetchAgentDetail, refresh],
  );
  const handleSendMessage = useCallback(
    (targetAgentId: string, text: string, options?: Pick<ExternalAgentSendRequest, "force" | "now" | "about">) =>
      runAgentAction(targetAgentId, "send", { text, ...(options?.force ? { force: true } : {}), ...(options?.now ? { now: options.now } : {}), ...(options?.about ? { about: options.about } : {}) }),
    [runAgentAction],
  );
  const handleSendKeys = useCallback(async (targetAgentId: string, keys: string[], panel?: boolean) => { await runAgentAction(targetAgentId, "keys", { keys, ...(panel ? { panel } : {}) }); }, [runAgentAction]);
  const handleInterrupt = useCallback(async (targetAgentId: string) => { await runAgentAction(targetAgentId, "interrupt", {}); }, [runAgentAction]);
  const handleAdopt = useCallback(async () => {
    const target = activeAgent;
    if (!target || adopting) return;
    setAdopting(true);
    try {
      const { botId, threadId } = await api<ExternalAgentAdoptResult>(`/api/external-agents/${encodeURIComponent(target.id)}/adopt`, { method: "POST", body: "{}" });
      setAdoptedFlash(true);
      clearWorkspaceSelection();
      // The conversation may be too new for the bot's loaded list, which openThread goes by: the switch asks the server for it.
      dispatch({ type: "switchTask", botId, threadId });
    } catch (err) {
      const message = `${t("externalAgents.openInChat")}: ${errorText(err)}`;
      if (isWorkspaceMode) reportError(message);
      else setActionError({ agentId: target.id, message });
    } finally {
      setAdopting(false);
    }
  }, [activeAgent, adopting, dispatch, isWorkspaceMode, reportError]);
  const handleCreateWorktree = useCallback(
    async (branchName: string) => {
      if (!effectiveCwd || !branchName.trim()) return;
      const res = (await api("/api/external-agents/git/worktree", {
        method: "POST",
        body: JSON.stringify({ machine: effectiveMachine, cwd: effectiveCwd, branch: branchName.trim(), program: "shell" }),
      })) as HerdrCreateWorktreeResult;
      if (res?.space) {
        upsertWorkspaceSpace(res.space);
        await refresh();
        selectWorkspaceSpace(res.space.id, null);
      }
    },
    [effectiveCwd, effectiveMachine, refresh],
  );
  const spaceAllAgents = useMemo(() => {
    if (!activeSpace) return [] as ExternalAgentRecord[];
    const directIds = new Set<string>();
    const direct: ExternalAgentRecord[] = [];
    for (const a of agents) {
      if (resolveSpaceForAgent(a, spaces)?.id === activeSpace.id) {
        directIds.add(a.id);
        direct.push(a);
      }
    }
    for (const a of agents) {
      if (!directIds.has(a.id) && a.successorOf && directIds.has(a.successorOf)) direct.push(a);
    }
    return direct;
  }, [activeSpace, agents, spaces]);
  const spaceCoordState = useMemo(() => spaceCoordinatorState(spaceAllAgents), [spaceAllAgents]);
  const isHandover = spaceCoordState.kind === "handover";
  const activeLead = (spaceCoordState.kind === "active" || spaceCoordState.kind === "handover_failed") && !isCoordinatorDown(spaceCoordState.lead)
    ? spaceCoordState.lead
    : undefined;
  const confirmDialog = (<>
    {startingOn && activeSpace && !isHandover && (activeLead ? <ChangeCoordinator lead={activeLead} to={{ engine: startingOn }} onClose={() => setStartingOn(null)} />
      : <ModelDialog machine={activeSpace.machine} program={startingOn} title={t("externalAgents.coordinator.new")} onClose={() => setStartingOn(null)} onPick={(choice) => { void handleAddCoordinator(startingOn, choice); }} />)}
    <CloseAgentsDialog closing={closing?.agents ?? null} onCancel={() => setClosing(null)} onConfirm={() => { setClosing(null); closing?.run(); }} />
    <ConfirmDialog
      open={Boolean(confirmRequest)}
      title={confirmRequest?.title ?? ""}
      body={confirmRequest?.body ?? ""}
      confirmLabel={confirmRequest?.confirmLabel ?? ""}
      onCancel={() => setConfirmRequest(null)}
      onConfirm={() => { const request = confirmRequest; setConfirmRequest(null); request?.run(); }}
    />
  </>);
  if (isWorkspaceMode) {
    const spaceLiveAgents = agents.filter(
      (a) =>
        isLiveExternalAgent(a) &&
        (activeSpace ? resolveSpaceForAgent(a, spaces)?.id === activeSpace.id : a.id === activeAgent?.id),
    );
    const canCoordinate = activeSpace !== null && normalizeWorkspaceMachineBucket(activeSpace.machine) !== "win32";
    const focusedPaneId = !restoring && agentVisible && terminalHasFocus
      ? focusedLeaf?.id ?? syntheticTab?.root.id ?? null : null;
    const led = spaceLiveAgents.filter((a) => spaceLiveAgents.includes(coordinatorOf(a, agents)!));
    const minimizedAgents = spaceLiveAgents.filter((a) => a.id !== loneAgent?.id && isMinimized(a));
    const shortenedCwd = effectiveCwd ? (shortenAgentHomePath(effectiveCwd) ?? effectiveCwd) : null;
    const emptySpaceSubtitle =
      effectiveCwd && effectiveCwd !== "~"
        ? shortenedCwd === activeSpace?.name
          ? effectiveCwd
          : shortenedCwd
        : null;
    return (
      <WorkspaceFileContext.Provider value={workspaceFileCtx}>
      <main data-herdr-workspace="" className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
        <HerdrWorkspaceHeader
          activeSpace={activeSpace}
          led={led}
          terminalsListed={terminalsListed}
          syntheticTab={syntheticTab}
          focusedPaneByTab={focusedPaneByTab}
          zoomedPaneByTab={zoomedPaneByTab}
          agentsById={agentsById}
          agentsByTerminal={agentsByTerminal}
          visibleDocs={visibleDocs}
          activeDocId={activeDoc?.id ?? null}
          splitDocBeside={splitDocBeside}
          spawningPane={spawningPane}
          effectiveCwd={effectiveCwd}
          inspectorMode={inspectorMode}
          hasActiveAgent={Boolean(activeAgent)}
          adopting={adopting}
          adoptedFlash={adoptedFlash}
          onOpenDrawer={onOpenDrawer}
          onSelectTerminalTab={(tabAgentId) => {
            noteSelection();
            setFocusRequest(n => n + 1);
            setActiveDocId(null);
            if (activeSpace && tabAgentId) selectWorkspaceSpace(activeSpace.id, tabAgentId);
          }}
          onCloseTerminalTab={(tab) => void handleCloseTab(tab)}
          onSelectDoc={(id) => { noteSelection(); setTerminalBesideFocused(false); setActiveDocId(id); }}
          onCloseDoc={handleCloseDoc}
          onAddTab={activeSpace ? () => void handleAddTab("shell") : undefined}
          coordinated={Boolean(activeLead)} onAddCoordinator={canCoordinate && !isHandover ? setStartingOn : undefined}
          onToggleInspector={(mode) => setInspectorMode((m) => (m === mode ? null : mode))}
          onAdopt={() => void handleAdopt()}
          onRenameSpace={handleRenameSpace}
          onRevealSpace={canRevealOnHostClient() ? handleRevealSpace : undefined}
          onDeleteSpace={handleDeleteSpace}
        />

        {(storeError || workspaceError) && (
          <div role="alert" className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-3.5 py-1.5 text-[12px] text-danger">
            <span className="flex items-center gap-1.5 min-w-0 truncate">
              <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{storeError || workspaceError}</span>
            </span>
            <button type="button" onClick={() => storeError ? dispatch({ type: "error", message: null }) : setWorkspaceError(null)} className="shrink-0 rounded p-0.5 hover:bg-danger/15" aria-label={t("chat.error.dismiss")}>
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        )}

        {activeSpace && <HandoverBar key={activeSpace.id} state={spaceCoordState} />}
        {lead && activeSpace && <BackToCoordinator lead={lead} space={activeSpace} beside={activeTab && zoomedPaneByTab[activeTab.id] ? null : activeTab} />}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div ref={workbench} className="flex min-w-0 flex-1">
            <div
              className={cn(
                "flex min-h-0 min-w-0 overflow-hidden",
                activeDoc && !splitDocBeside ? "hidden" : "flex-1",
              )}
            >
              {syntheticTab ? (
                <HerdrSplitStage
                  space={activeSpace}
                  tab={syntheticTab}
                  agentsById={agentsById}
                  agentsByTerminal={agentsByTerminal}
                  detailsById={conversations}
                  failedReads={failedReads}
                  focusedPaneId={focusedPaneId}
                  focusRequest={focusRequest}
                  layout={layout}
                  onMinimumSize={recordMinimum}
                  busyActionAgentId={busyActionAgentId}
                  bubbleColor={chiefBot?.color}
                  onFocusPane={(paneId, aId) => {
                    noteSelection();
                    setTerminalBesideFocused(true);
                    if (activeTab && !aId) setFocusedPaneByTab(prev => ({ ...prev, [activeTab.id]: paneId }));
                    if (activeSpace) selectWorkspaceSpace(activeSpace.id, aId ?? null);
                    else if (aId) selectExternalAgent(aId);
                  }}
                  onSplitPane={activeSpace && !loneAgent?.dispatched ? (paneId, dir) => void handleSplitPane(paneId, dir) : undefined}
                  zoomedPaneId={zoomedPaneId}
                  onToggleZoom={handleToggleZoom}
                  onRenamePane={(paneId, aId, title) => void handleRenamePane(paneId, aId, title)}
                  onClosePane={handleClosePane}
                  onMinimizePane={activeSpace ? handleMinimizePane : undefined}
                  canPlacePane={activeSpace ? (agent, paneId, side) => Boolean(placePane(agent, paneId, side)) : undefined}
                  onPlacePane={activeSpace ? handlePlacePane : undefined}
                  onToggleViewMode={activeSpace ? handleToggleViewMode : undefined}
                  onCommitSplitRatio={(splitId, ratio) => void handleCommitSplitRatio(splitId, ratio)}
                  onSendMessage={(aId, text, opts) => handleSendMessage(aId, text, opts)}
                  onSendKeys={handleSendKeys}
                  onInterrupt={(aId) => handleInterrupt(aId)}
                  actionError={actionError}
                />
              ) : (
                <div data-empty-space="" className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
                  {activeSpace && <SpaceBadge name={activeSpace.name} color={activeSpace.color} size="md" />}
                  <div className="space-y-1">
                    <h2 dir="auto" className="text-[16px] font-semibold text-ink">
                      {activeSpace?.name ?? t("externalAgents.mode.workspace")}
                    </h2>
                    {emptySpaceSubtitle && (
                      <p className="font-mono text-[12px] text-ink-tertiary">{emptySpaceSubtitle}</p>
                    )}
                  </div>

                  {spaceCoordState.kind === "handover" ? (
                    <div data-empty-state="handover" className="flex w-full max-w-md flex-col items-center gap-3 rounded-xl border border-edge bg-panel p-4">
                      <div className="flex items-center gap-2 text-[14px] font-medium text-ink">
                        <ArrowLeftRight size={15} className="shrink-0 text-accent" aria-hidden="true" />
                        <span>{t("externalAgents.handover.emptyCardTitle", { name: agentBrandLabel(spaceCoordState.next.coordinatorEngine ?? spaceCoordState.next.program, spaceCoordState.next.source) })}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => revealWorkspaceAgent(activeSpace?.id ?? null, spaceCoordState.next.id)}
                        className="ui-button ui-button-primary"
                      >
                        {t("externalAgents.handover.openCoordinator")}
                      </button>
                    </div>
                  ) : minimizedAgents.length > 0 ? (
                    <div data-empty-state="minimized" className="flex w-full max-w-md flex-col items-center gap-3">
                      <p className="text-[13px] text-ink-secondary">
                        {t("externalAgents.herdr.minimizedCount", { count: minimizedAgents.length })}
                      </p>
                      <button
                        type="button"
                        onClick={() => restoreAgent(minimizedAgents[0]!)}
                        className="ui-button ui-button-primary gap-1.5"
                      >
                        <AgentBrandIcon program={minimizedAgents[0]!.program} source={minimizedAgents[0]!.source} size={14} />
                        <span>{t("externalAgents.herdr.restoreLatest", { name: compactSidebarRowTitle(minimizedAgents[0]!, activeSpace?.name ?? null) })}</span>
                      </button>
                      {minimizedAgents.length > 1 && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {minimizedAgents.slice(1).map((agent) => (
                            <button
                              key={agent.id}
                              type="button"
                              onClick={() => restoreAgent(agent)}
                              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-hairline bg-card px-2.5 text-[12px] text-ink transition-colors hover:bg-raised"
                            >
                              <AgentBrandIcon program={agent.program} source={agent.source} size={13} />
                              <span dir="auto" className="max-w-[140px] truncate">{compactSidebarRowTitle(agent, activeSpace?.name ?? null)}</span>
                              <StatusMark mark={agentMark(agent)} size={11} />
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                        {QUICK_LAUNCH.map(([prog, label]) => (
                          <button
                            key={prog}
                            type="button"
                            disabled={spawningPane}
                            onClick={() => void handleAddTab(prog)}
                            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-hairline/70 bg-transparent px-2.5 text-[12px] text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
                          >
                            <AgentBrandIcon program={prog} source="herdr" size={13} />
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div data-empty-state="empty" className="flex flex-col items-center gap-3">
                      {canCoordinate ? (
                        <>
                          {coordinatorChoices(Boolean(activeLead)).slice(0, 1).map(({ engine, label }) => (
                            <button
                              key="coordinator"
                              type="button"
                              disabled={spawningPane}
                              onClick={() => setStartingOn(engine)}
                              className="ui-button ui-button-primary gap-1.5 disabled:opacity-50"
                            >
                              <AgentBrandIcon program={engine} source="herdr" size={14} />
                              <span>{label}</span>
                            </button>
                          ))}
                          <div className="flex flex-wrap items-center justify-center gap-1.5">
                            {QUICK_LAUNCH.map(([prog, label]) => (
                              <button
                                key={prog}
                                type="button"
                                disabled={spawningPane}
                                onClick={() => void handleAddTab(prog)}
                                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-hairline/70 bg-card px-2.5 text-[12px] text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
                              >
                                <AgentBrandIcon program={prog} source="herdr" size={13} />
                                <span>{label}</span>
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            key="shell"
                            type="button"
                            disabled={spawningPane}
                            onClick={() => void handleAddTab("shell")}
                            className="ui-button ui-button-primary gap-1.5 disabled:opacity-50"
                          >
                            <AgentBrandIcon program="shell" source="herdr" size={14} />
                            <span>Shell</span>
                          </button>
                          <div className="flex flex-wrap items-center justify-center gap-1.5">
                            {QUICK_LAUNCH.filter(([prog]) => prog !== "shell").map(([prog, label]) => (
                              <button
                                key={prog}
                                type="button"
                                disabled={spawningPane}
                                onClick={() => void handleAddTab(prog)}
                                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-hairline/70 bg-card px-2.5 text-[12px] text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
                              >
                                <AgentBrandIcon program={prog} source="herdr" size={13} />
                                <span>{label}</span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {spawningPane && (
                    <p role="status" data-spawning-status="" className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
                      <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      <span>{t("externalAgents.herdr.starting")}</span>
                    </p>
                  )}
                </div>
              )}
            </div>

            {activeDoc && (
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-col overflow-hidden",
                  splitDocBeside ? "flex-1 border-s border-edge" : "flex-1",
                )}
                onMouseDownCapture={() => setTerminalBesideFocused(false)}
                onFocusCapture={() => setTerminalBesideFocused(false)}
              >
                <HerdrDocumentViewer
                  doc={activeDoc}
                  splitBeside={splitDocBeside}
                  onToggleSplitBeside={toggleSplit}
                  onClose={() => handleCloseDoc(activeDoc.id)}
                />
              </div>
            )}
          </div>

          {inspectorMode && effectiveCwd && (
            <HerdrSideInspector
              mode={inspectorMode}
              cwd={effectiveCwd}
              spaceName={activeSpace?.name}
              machine={effectiveMachine}
              activeFilePath={activeDoc?.kind === "file" ? activeDoc.path : null}
              activeDiffKey={activeDoc?.kind === "diff" ? `${activeDoc.group}:${activeDoc.path}` : null}
              onOpenFile={handleOpenFileDoc}
              onOpenDiff={handleOpenDiffDoc}
              onModeChange={setInspectorMode}
              onClose={() => setInspectorMode(null)}
              onCreateWorktree={handleCreateWorktree}
            />
          )}
        </div>

        <HerdrMinimizedDock agents={minimizedAgents} spaceName={activeSpace?.name ?? ""} onRestore={restoreAgent} />
        {confirmDialog}
      </main>
      </WorkspaceFileContext.Provider>
    );
  }

  if (!activeAgent) return <SpacesPage onOpenDrawer={onOpenDrawer} />;

  const display = formatAgentDisplay(activeAgent, advanced);
  const agentDetail = conversations[activeAgent.id];
  return (
    <WorkspaceFileContext.Provider value={workspaceFileCtx}>
    <main data-unified-external-chat="" className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-edge bg-app px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-x-auto [scrollbar-width:none]">
          {onOpenDrawer && (
            <button type="button" aria-label={t("app.openBotList")} onClick={onOpenDrawer} className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink md:hidden">
              <Menu size={18} aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={() => setActiveDocId(null)} className="flex min-w-0 items-center gap-2.5 text-start outline-none">
            <AgentBrandIcon program={activeAgent.program} source={activeAgent.source} size={18} className="shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 dir="auto" className="truncate text-[15px] font-semibold leading-5 text-ink">{display.title}</h1>
                <StatusMark mark={agentMark(activeAgent)} size={14} />
              </div>
              {display.subtitle && <p dir="auto" className="truncate text-[12px] leading-4 text-ink-tertiary">{display.subtitle}</p>}
            </div>
          </button>

          {visibleDocs.length > 0 && (
            <div role="tablist" aria-label={display.title} className="ms-2 flex items-center gap-1">
              <button
                type="button" role="tab" aria-selected={!activeDoc} onClick={() => setActiveDocId(null)}
                className={cn("flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors", !activeDoc ? "border-edge bg-app font-medium text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}
              >
                <MessageSquareText size={12.5} className="shrink-0" aria-hidden="true" />
                <span>{t("externalAgents.doc.conversationTab")}</span>
              </button>
              <WorkspaceDocTabPills docs={visibleDocs} activeDocId={activeDoc?.id ?? null} onSelectDoc={setActiveDocId} onCloseDoc={handleCloseDoc} />
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {effectiveCwd && (
            <>
              <button type="button" aria-pressed={inspectorMode === "files"} onClick={() => setInspectorMode((m) => (m === "files" ? null : "files"))} className={cn("flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors", inspectorMode === "files" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}>
                <FolderTree size={13} aria-hidden="true" />
                <span className="hidden sm:inline">{t("externalAgents.herdr.files")}</span>
              </button>
              <button type="button" aria-pressed={inspectorMode === "changes"} onClick={() => setInspectorMode((m) => (m === "changes" ? null : "changes"))} className={cn("flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors", inspectorMode === "changes" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}>
                <GitBranch size={13} aria-hidden="true" />
                <span className="hidden sm:inline">{t("externalAgents.herdr.changes")}</span>
              </button>
            </>
          )}

          {activeAgent.hasSwarm && (
            <button type="button" aria-pressed={swarmOpen} onClick={() => { setInspectorModeState(null); setSwarmOpen((v) => !v); }} className={cn("flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors", swarmOpen ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}>
              <Network size={13} aria-hidden="true" />
              <span className="hidden sm:inline">{t("externalAgents.sessions.swarm")}</span>
            </button>
          )}

          <button type="button" disabled={adopting} onClick={() => void handleAdopt()} className="flex h-7.5 items-center gap-1.5 rounded-lg border border-hairline bg-card px-2.5 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50">
            {adoptedFlash ? <Check size={13} aria-hidden="true" /> : <MessageSquarePlus size={13} aria-hidden="true" />}
            <span>{adoptedFlash ? t("externalAgents.openedInChat") : t("externalAgents.openInChat")}</span>
          </button>

          <button type="button" onClick={() => void fetchAgentDetail(activeAgent.id)} title={t("externalAgents.refresh")} aria-label={t("externalAgents.refresh")} className="flex size-7.5 items-center justify-center rounded-lg text-ink-tertiary transition-colors hover:bg-raised hover:text-ink">
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className={cn("flex min-h-0 min-w-0 overflow-hidden", (activeDoc && !splitDocBeside) || (swarmOpen && activeAgent.hasSwarm) ? "hidden" : "flex-1")}>
          <UnifiedTranscriptView
            agent={activeAgent} steps={agentDetail?.steps ?? []} screenText={agentDetail?.screenText}
            reading={conversationReading(agentDetail, failedReads.has(activeAgent.id))}
            error={actionError?.agentId === activeAgent.id ? actionError.message : null}
            busy={busyActionAgentId === activeAgent.id} bubbleColor={chiefBot?.color}
            onSendMessage={(text, opts) => handleSendMessage(activeAgent.id, text, opts)}
            onSendKeys={(keys, panel) => handleSendKeys(activeAgent.id, keys, panel)}
            onInterrupt={() => handleInterrupt(activeAgent.id)}
            {...(activeAgent.hasSwarm ? { onOpenSwarm: () => { setInspectorModeState(null); setSwarmOpen(true); } } : {})}
            className="min-h-0 flex-1"
          />
        </div>

        {activeDoc && !(swarmOpen && activeAgent.hasSwarm) && (
          <div className={cn("flex min-h-0 min-w-0 flex-col overflow-hidden", splitDocBeside ? "flex-1 border-s border-edge" : "flex-1")}>
            <HerdrDocumentViewer doc={activeDoc} splitBeside={splitDocBeside} onToggleSplitBeside={toggleSplit} onClose={() => handleCloseDoc(activeDoc.id)} />
          </div>
        )}

        {inspectorMode && effectiveCwd && (
          <HerdrSideInspector
            mode={inspectorMode} cwd={effectiveCwd} spaceName={display.title} machine={effectiveMachine}
            activeFilePath={activeDoc?.kind === "file" ? activeDoc.path : null}
            activeDiffKey={activeDoc?.kind === "diff" ? `${activeDoc.group}:${activeDoc.path}` : null}
            onOpenFile={handleOpenFileDoc} onOpenDiff={handleOpenDiffDoc}
            onModeChange={setInspectorMode} onClose={() => setInspectorMode(null)} onCreateWorktree={handleCreateWorktree}
          />
        )}

        {swarmOpen && activeAgent.hasSwarm && (
          <AgySwarmView agentId={activeAgent.id} onClose={() => setSwarmOpen(false)} />
        )}
      </div>
      {confirmDialog}
    </main>
    </WorkspaceFileContext.Provider>
  );
}
