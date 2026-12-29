import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent, type MouseEvent } from "react";
import {
  ArrowLeftRight,
  ChevronRight,
  CircleAlert,
  FolderOpen,
  Minimize2,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Server,
  Signpost,
  Terminal,
  Trash2,
} from "lucide-react";
import { createPortal } from "react-dom";
import {
  AgentBrandIcon,
  SpaceBadge,
} from "@/components/herdr/AgentBrandIcon";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { beginHandover, ChangeCoordinator } from "@/components/herdr/ChangeCoordinator";
import { ModelDialog } from "@/components/herdr/ModelDialog";
import { asksBeforeClosing, CloseAgentsDialog } from "@/components/herdr/CloseAgentsDialog";
import { canRevealOnHostClient } from "@/components/herdr/HerdrSideInspector";
import { KeyboardMenu } from "@/components/herdr/KeyboardMenu";
import {
  SpawnExternalAgentDialog,
  type SpawnDialogPresets,
} from "@/components/herdr/SpawnExternalAgentDialog";
import { cn } from "@/lib/cn";
import { coordinatorChoices, openedTerminal, startCoordinator } from "@/lib/coordinator-start";
import { failureText } from "@/lib/failure-text";
import { canPickProjectFolder, pickProjectFolder } from "@/lib/pick-project-folder";
import { NEW_SPACE_MENU } from "@/lib/workspace-place";
import {
  agentMark,
  agentsMark,
  canMoveAgentToSpace,
  compactSidebarRowTitle,
  isExternalAgentTombstoned,
  moveAgentToSpace,
  nameToEdit,
  openWorkspaceSpace,
  normalizeWorkspaceMachineBucket,
  refreshWorkspaceSpaces,
  closeExternalAgent,
  removeWorkspaceSpace,
  renameExternalAgent,
  resolveSpaceForAgent,
  restoreWorkspaceAgent,
  revealWorkspaceAgent,
  saveWorkspaceSpaceTabs,
  selectExternalAgent,
  selectWorkspaceSpace,
  setTerminalsListed,
  spaceTerminals,
  upsertWorkspaceSpace,
  useExternalAgentsStore,
  useSelectedExternalAgentId,
  useSelectedWorkspaceSpaceId,
  useStagePanes,
  type SidebarWorkspaceMode,
  type SpaceTerminal,
} from "@/lib/external-agents-store";
import { newTerminalTab } from "@/lib/herdr-layout";
import { draggedHerdrPane, endHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import { imeComposing } from "@/lib/send-key";
import { spaceCoordinatorState } from "@/lib/space-coordinator-state";
import { useActiveLocale } from "@/lib/use-active-locale";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { closeInbox } from "@/state/inbox";
import { api } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import {
  COORDINATOR_BRIEF,
  isCoordinatorDown,
  type ExternalAgentRecord,
  type ExternalAgentSpawnResult,
  type TerminalModelChoice,
} from "../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  herdrSpaceTerminals,
  detachHerdrAgentPane,
  type CoordinatorEngine,
  type HerdrSpace,
} from "../../shared/herdr-workspace-types";
import { AgentRenameRow } from "./herdr/SidebarExternalSessions";
import { SpaceAgentRow } from "./herdr/SpaceAgentRow";
import { rowSelectedSurface } from "./SidebarRowMarkers";
import { SIMPLE_ROW_FOCUS, watchSidebarSelection } from "./SidebarSimpleTop";
import { StatusMark } from "./StatusMark";

export { SidebarAtelierTopPill, SidebarWorkspaceModeBar } from "@/components/herdr/SidebarWorkspaceModeBar";
export { SidebarExternalSessions } from "@/components/herdr/SidebarExternalSessions";

function WslGridMark({ className }: { className?: string }) {
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="2" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="8.8" y="2" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="2" y="8.8" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="8.8" y="8.8" width="5.2" height="5.2" rx="1" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

const COLLAPSED_SPACES_STORAGE_KEY = "omb.sidebar.collapsedSpaces";

type SidebarMenu =
  | { kind: "newSpace"; machine: string; x: number; y: number }
  | { kind: "space"; space: HerdrSpace; x: number; y: number }
  | { kind: "agent"; spaceId: string; agentId: string; x: number; y: number };

function readCollapsedSpaces(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSED_SPACES_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function createSidebarSpaceResolver(): typeof resolveSpaceForAgent {
  const byAgent = new WeakMap<ExternalAgentRecord, { spaces: readonly HerdrSpace[]; space: HerdrSpace | undefined }>();
  return (agent, spaces) => {
    const known = byAgent.get(agent);
    if (known?.spaces === spaces) return known.space;
    const space = resolveSpaceForAgent(agent, spaces);
    byAgent.set(agent, { spaces, space });
    return space;
  };
}

interface WorkspaceProps {
  density: SidebarDensity;
  query: string;
  mode?: SidebarWorkspaceMode;
  /** The sidebar stands beside the space view at its full width: not icons, a phone's sheet, or a list floating over it for a moment. */
  beside?: boolean;
  onOpened?: () => void;
  spaceForAgent?: typeof resolveSpaceForAgent;
}

function useWorkspaceState() {
  return {
    spawnPresets: useState<SpawnDialogPresets | null>(null),
    /** A coordinator whose AI is picked, and how it starts once its model is too. */
    starting: useState<{ machine: string; engine: CoordinatorEngine; start: (choice: TerminalModelChoice) => Promise<void> } | null>(null),
    replacing: useState<Pick<ComponentProps<typeof ChangeCoordinator>, "lead" | "to"> | null>(null),
    closingBusy: useState<ExternalAgentRecord[] | null>(null),
    renamingAgent: useState<{ id: string; draft: string } | null>(null),
    menu: useState<SidebarMenu | null>(null),
    collapsedSpaceIds: useState(readCollapsedSpaces),
    renamingSpaceId: useState<string | null>(null),
    renameDraft: useState<string>(""),
    paneDropSpaceId: useState<string | null>(null),
    deletingSpace: useState<HerdrSpace | null>(null),
  };
}

export const SidebarExternalAgents = memo(function SidebarExternalAgents(props: WorkspaceProps) {
  const ui = useWorkspaceState();
  if (props.mode !== "workspace" && !props.query.trim()) return null;
  return <WorkspaceList {...props} ui={ui} />;
});

function WorkspaceList({ density, query, beside = false, onOpened, spaceForAgent = resolveSpaceForAgent, ui }: WorkspaceProps & { ui: ReturnType<typeof useWorkspaceState> }) {
  const locale = useActiveLocale();
  const advanced = useAdvancedMode();
  const dispatch = useStoreDispatch();
  const isChatView = useStoreSelector((s) => s.activeView === "chat");
  const { agents, spaces, machines, herdrConnected, available, refresh } = useExternalAgentsStore();
  const selectedAgentId = useSelectedExternalAgentId();
  const selectedSpaceId = useSelectedWorkspaceSpaceId();
  const stagePanes = useStagePanes();
  const focusedAgentId = stagePanes ? stagePanes.focused : selectedAgentId;
  const spaceRenameCancelled = useRef(false);

  const {
    spawnPresets: [spawnPresets, setSpawnPresets],
    starting: [starting, setStarting],
    replacing: [replacing, setReplacing],
    closingBusy: [closingBusy, setClosingBusy],
    renamingAgent: [renamingAgent, setRenamingAgent],
    menu: [menu, setMenu],
    collapsedSpaceIds: [collapsedSpaceIds, setCollapsedSpaceIds],
    renamingSpaceId: [renamingSpaceId, setRenamingSpaceId],
    renameDraft: [renameDraft, setRenameDraft],
    paneDropSpaceId: [paneDropSpaceId, setPaneDropSpaceId],
    deletingSpace: [deletingSpace, setDeletingSpace],
  } = ui;

  const q = query.trim().toLowerCase();
  const isSearchMode = Boolean(q);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  useEffect(() => {
    const show = (e: Event) => setMenu({ kind: "newSpace", machine: "wsl", ...(e as CustomEvent<{ x: number; y: number }>).detail });
    window.addEventListener(NEW_SPACE_MENU, show);
    return () => window.removeEventListener(NEW_SPACE_MENU, show);
  }, [setMenu]);

  const terminalsBySpace = useMemo(() => {
    const bySpace = new Map<string, ExternalAgentRecord[]>();
    for (const agent of agents) {
      // A terminal in no space belongs to the projects tab.
      const space = agent.source === "herdr" && !isExternalAgentTombstoned(agent.id) ? spaceForAgent(agent, spaces) : undefined;
      if (space) bySpace.set(space.id, [...bySpace.get(space.id) ?? [], agent]);
    }
    return new Map(spaces.map((space) => [space.id, spaceTerminals(space, bySpace.get(space.id) ?? [], agents)]));
  }, [agents, spaces, spaceForAgent]);

  const searchTerminalsBySpace = useMemo(() => {
    const matches = new Map<string, SpaceTerminal[]>();
    if (!q) return matches;
    for (const space of spaces) {
      const terminals = terminalsBySpace.get(space.id) ?? [];
      const spaceMatches = `${space.name} ${space.cwd} ${space.machine} ${space.branch ?? ""}`.toLowerCase().includes(q);
      const hits = terminals.filter(({ agent: a, lead }) => (spaceMatches && !lead)
        || `${compactSidebarRowTitle(a, null)} ${a.title} ${lead ? "" : `${a.cwd ?? ""} ${a.workspace ?? ""}`} ${a.program} ${a.statusMessage ?? ""}`.toLowerCase().includes(q));
      if (spaceMatches || hits.length > 0) matches.set(space.id, hits);
    }
    return matches;
  }, [spaces, terminalsBySpace, q]);

  const filteredSpaces = useMemo(
    () => (q ? spaces.filter((s) => searchTerminalsBySpace.has(s.id)) : spaces),
    [spaces, searchTerminalsBySpace, q],
  );

  const machineSections = useMemo(() => {
    const winSpaces = filteredSpaces.filter((s) => normalizeWorkspaceMachineBucket(s.machine) === "win32");
    const wslSpaces = filteredSpaces.filter((s) => normalizeWorkspaceMachineBucket(s.machine) === "wsl");
    const remoteMap = new Map<string, { name: string; connected: boolean; spaces: HerdrSpace[] }>();

    for (const m of machines) {
      const name = String(m.name ?? "").trim();
      const bucket = normalizeWorkspaceMachineBucket(name);
      if (!name || bucket === "win32" || bucket === "wsl") continue;
      remoteMap.set(name, { name, connected: m.state === "connected", spaces: [] });
    }
    for (const s of filteredSpaces) {
      const bucket = normalizeWorkspaceMachineBucket(s.machine);
      if (bucket === "win32" || bucket === "wsl") continue;
      const entry = remoteMap.get(bucket) ?? { name: bucket, connected: true, spaces: [] };
      entry.spaces.push(s);
      remoteMap.set(bucket, entry);
    }
    // This computer's terminals run in the herdr the app is connected to; WSL is a machine of that herdr's own.
    const wslConnected = machines.some((m) => normalizeWorkspaceMachineBucket(m.name) === "wsl" && m.state === "connected");
    return { winSpaces, wslSpaces, winConnected: herdrConnected, wslConnected, remotes: [...remoteMap.values()] };
  }, [filteredSpaces, machines, herdrConnected]);

  const ensureChatView = useCallback(() => {
    if (!isChatView) dispatch({ type: "showChat" });
    closeInbox();
  }, [dispatch, isChatView]);

  const openAgent = useCallback((agent: ExternalAgentRecord, spaceId: string) => {
    ensureChatView();
    if (agent.unreadDone) {
      const seenPayload = typeof agent.turn === "number" ? { seenTurn: agent.turn } : {};
      void api(`/api/external-agents/${encodeURIComponent(agent.id)}/seen`, {
        method: "POST",
        body: JSON.stringify(seenPayload),
        background: true,
      }).catch(() => {});
    }
    revealWorkspaceAgent(spaceId, agent.id);
    onOpened?.();
  }, [ensureChatView, onOpened]);

  const showError = useCallback((cause: unknown) => dispatch({ type: "error", message: failureText(cause) }), [dispatch]);

  const commitAgentRename = useCallback((agent: ExternalAgentRecord, draft: string) => {
    setRenamingAgent(null);
    void renameExternalAgent(agent, draft).catch(showError);
  }, [setRenamingAgent, showError]);

  const iconOnly = density === "icons";
  const listed = beside && !iconOnly && !isSearchMode && available
    && spaces.some((space) => space.id === selectedSpaceId) && !collapsedSpaceIds.has(selectedSpaceId!);
  useLayoutEffect(() => {
    setTerminalsListed(listed);
    return () => setTerminalsListed(false);
  }, [listed]);

  if (!available && !isSearchMode) return null;
  if (isSearchMode && filteredSpaces.length === 0 && !menu && !starting && !replacing) return null;

  const menuTerminal = menu?.kind === "agent" ? terminalsBySpace.get(menu.spaceId)?.find(({ agent }) => agent.id === menu.agentId) : undefined;

  const openSpace = (space: HerdrSpace) => {
    ensureChatView();
    openWorkspaceSpace(space.id);
    onOpened?.();
  };

  /** Opens a space at the terminal just started in it. */
  const openStarted = (space: HerdrSpace) => {
    const started = openedTerminal(space);
    ensureChatView();
    if (started) revealWorkspaceAgent(space.id, started);
    else selectWorkspaceSpace(space.id, null);
    onOpened?.();
  };

  const toggleSpaceCollapsed = (spaceId: string) => {
    setCollapsedSpaceIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(spaceId)) next.add(spaceId);
      try {
        localStorage.setItem(COLLAPSED_SPACES_STORAGE_KEY, JSON.stringify([...next]));
      } catch { /* ignore */ }
      return next;
    });
  };

  /** Opens a space in the folder picked, or in the machine's home where no picker here reaches its files, with its coordinator or a plain terminal. */
  const startSpace = async (machine: string, coordinator?: CoordinatorEngine, choice: TerminalModelChoice = {}) => {
    setMenu(null);
    const local = ["win32", "wsl"].includes(normalizeWorkspaceMachineBucket(machine));
    const picked = local && canPickProjectFolder() ? await pickProjectFolder(machine) : { machine, cwd: "" };
    if (!picked) return;
    try {
      const space = coordinator ? await startCoordinator(picked, coordinator, choice) : (await api<{ space?: HerdrSpace }>("/api/external-agents/spaces", {
        method: "POST",
        body: JSON.stringify({ machine: picked.machine, ...(picked.cwd ? { cwd: picked.cwd } : {}), program: "shell" }),
      }))?.space;
      if (space) upsertWorkspaceSpace(space);
      await refresh();
      // A folder whose space has a coordinator already gives that one back.
      if (space && coordinator && agents.some((agent) => agent.coordinator && resolveSpaceForAgent(agent, spaces)?.id === space.id)) openSpace(space);
      else if (space) openStarted(space);
    } catch (cause) {
      dispatch({ type: "error", message: failureText(cause) });
    }
  };

  /** Windows itself has no coordinator templates, so its + opens a terminal at once. */
  const askNewSpace = (e: MouseEvent<HTMLElement>, machine: string) => {
    if (machine === "win32") return void startSpace(machine);
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ kind: "newSpace", machine, x: rect.left, y: rect.bottom + 4 });
  };

  const addCoordinator = async (space: HerdrSpace, coordinator: CoordinatorEngine, choice: TerminalModelChoice) => {
    setMenu(null);
    try {
      const led = await startCoordinator(space, coordinator, choice);
      await refresh();
      openStarted(led ?? space);
    } catch (cause) {
      showError(cause);
    }
  };

  const coordStateOf = (spaceId: string) => spaceCoordinatorState((terminalsBySpace.get(spaceId) ?? []).map(({ agent }) => agent));
  const activeLeadOf = (spaceId: string) => {
    const state = coordStateOf(spaceId);
    return (state.kind === "active" || state.kind === "handover_failed") && !isCoordinatorDown(state.lead) ? state.lead : undefined;
  };
  const pickCoordinator = (coordinator: CoordinatorEngine) => {
    if (menu?.kind === "newSpace") setStarting({ machine: menu.machine, engine: coordinator, start: (choice) => startSpace(menu.machine, coordinator, choice) });
    else if (menu?.kind === "space") {
      const state = coordStateOf(menu.space.id);
      if (state.kind === "handover") { setMenu(null); return; }
      const lead = activeLeadOf(menu.space.id);
      if (lead) setReplacing({ lead, to: { engine: coordinator } });
      else setStarting({ machine: menu.space.machine, engine: coordinator, start: (choice) => addCoordinator(menu.space, coordinator, choice) });
    }
    setMenu(null);
  };

  const setCoordinator = async (agent: ExternalAgentRecord, on: boolean) => {
    setMenu(null);
    const home = spaceForAgent(agent, spaces);
    const state = on && home ? coordStateOf(home.id) : { kind: "none" as const };
    if (state.kind === "handover") return;
    const lead = on && home ? activeLeadOf(home.id) : undefined;
    if (lead) { setReplacing({ lead, to: { agent } }); return; }
    const ended = state.kind === "down" || state.kind === "handover_failed" ? state.lead : undefined;
    const label = (id: string, role: string) => api(`/api/external-agents/${encodeURIComponent(id)}/label`, {
      method: "POST", body: JSON.stringify({ labels: { "herdr.role": role } }),
    });
    try {
      if (ended) { await beginHandover(ended, { agentId: agent.id }, spaces); return; }
      await label(agent.id, on ? "coordinator" : "");
      if (on) {
        try {
          await api(`/api/external-agents/${encodeURIComponent(agent.id)}/send`, { method: "POST", body: JSON.stringify({ text: COORDINATOR_BRIEF }) });
        } catch (cause) {
          await label(agent.id, "");
          throw cause;
        }
      }
    } catch (cause) {
      showError(cause);
    }
    await refresh();
  };

  /** Closing a terminal whose agent is still at work asks first: its work in progress would be lost. */
  const requestClose = (targets: ExternalAgentRecord[]) => {
    setMenu(null);
    if (targets.some(asksBeforeClosing)) setClosingBusy(targets);
    else void closeTerminals(targets);
  };

  const closeTerminals = async (targets: ExternalAgentRecord[]) => {
    const space = targets[0] && spaceForAgent(targets[0], spaces);
    const results = await Promise.allSettled(targets.map((agent) => closeExternalAgent(agent.id)));
    try {
      let tabs = space?.tabs;
      targets.forEach((agent, i) => {
        if (tabs && results[i]!.status === "fulfilled") tabs = detachHerdrAgentPane(tabs, agent.id, agent.terminalId)?.tabs ?? tabs;
      });
      if (space && tabs && tabs !== space.tabs) await saveWorkspaceSpaceTabs(space, tabs);
      await refresh();
      for (const result of results) if (result.status === "rejected") throw result.reason;
    } catch (cause) {
      showError(cause);
    }
  };

  const handleSpawnShellInSpace = async (space: HerdrSpace) => {
    setMenu(null);
    try {
      const created = (await api("/api/external-agents/spawn", {
        method: "POST",
        body: JSON.stringify({
          ...(space.machine === "wsl" || space.machine === "win32"
            ? { machine: space.machine }
            : { machine: "wsl", on: space.machine }),
          program: "shell",
          ...(space.cwd && space.cwd !== "~" ? { cwd: space.cwd } : {}),
          space: space.id,
          keep: true,
        }),
      })) as ExternalAgentSpawnResult;
      if (created?.agent) {
        const newTab = newTerminalTab(space, created.agent);
        await saveWorkspaceSpaceTabs(space, [...space.tabs, newTab], newTab.id);
        await refresh();
        openStarted({ ...space, tabs: [newTab], activeTabId: newTab.id });
      }
    } catch (cause) {
      showError(cause);
    }
  };

  const handleCommitSpaceRename = async (space: HerdrSpace, e?: FormEvent) => {
    e?.preventDefault();
    if (spaceRenameCancelled.current) {
      spaceRenameCancelled.current = false;
      return;
    }
    const nextName = renameDraft.trim();
    setRenamingSpaceId(null);
    if (!nextName || nextName === space.name) return;
    upsertWorkspaceSpace({ ...space, name: nextName, rawName: nextName });
    try {
      const res = (await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}`, {
        method: "PUT",
        body: JSON.stringify({ name: nextName }),
      })) as { space?: HerdrSpace };
      if (res?.space) upsertWorkspaceSpace(res.space);
      await refresh();
    } catch (cause) {
      upsertWorkspaceSpace(space);
      showError(cause);
    }
  };

  const handleRevealSpace = async (space: HerdrSpace) => {
    setMenu(null);
    try {
      await api("/api/external-agents/fs/reveal", {
        method: "POST",
        body: JSON.stringify({ machine: space.machine, cwd: space.cwd || "~", path: "" }),
      });
    } catch (cause) {
      showError(cause);
    }
  };

  const handleDeleteSpace = async (space: HerdrSpace) => {
    setDeletingSpace(null);
    try {
      await api(`/api/external-agents/spaces/${encodeURIComponent(space.id)}?closeTerminals=true`, {
        method: "DELETE",
      });
      removeWorkspaceSpace(space.id);
    } catch (cause) {
      showError(cause);
    }
    // Either way the list is the server's again: a space that did not go comes back.
    await refresh();
    await refreshWorkspaceSpaces();
  };

  const renderSpaceRow = (space: HerdrSpace) => {
    const active = isChatView && selectedSpaceId === space.id;
    const everyTerminal = terminalsBySpace.get(space.id) ?? [];
    const coordState = spaceCoordinatorState(everyTerminal.map(({ agent }) => agent));
    const terminals = isSearchMode ? searchTerminalsBySpace.get(space.id) ?? [] : everyTerminal.filter(({ lead }) => !lead);
    const foldable = terminals.length > 0 && !isSearchMode;
    const expanded = !foldable || !collapsedSpaceIds.has(space.id);
    const spaceMark = agentsMark(everyTerminal.map(({ agent }) => agent));
    const spaceSummaryTitle = [
      space.cwd,
      coordState.kind === "handover" && t("externalAgents.handover.inProgress"),
      (coordState.kind === "down" || coordState.kind === "handover_failed") && t("externalAgents.coordinator.down.badge"),
      terminals.length > 0 && `${terminals.length}`,
    ].filter(Boolean).join(" · ");
    /** What its coordinator started has a row only while it is on screen. */
    const openedFrom = (lead: string) => isSearchMode ? [] : everyTerminal.filter((each) => each.lead?.id === lead && (stagePanes?.shown.includes(each.agent.id) || each.agent.id === focusedAgentId));
    const focusedBelow = active && expanded && terminals.some(({ agent }) => [agent, ...openedFrom(agent.id).map((each) => each.agent)].some(({ id }) => id === focusedAgentId));
    const blocks: SpaceTerminal[][] = [];
    for (const terminal of terminals) {
      const last = blocks.at(-1);
      if (terminal.split && last?.[0]!.split === terminal.split) last.push(terminal);
      else blocks.push([terminal]);
    }

    if (renamingSpaceId === space.id) {
      return (
        <form
          key={space.id}
          onSubmit={(e) => void handleCommitSpaceRename(space, e)}
          className="flex items-center gap-1.5 ps-5 pe-2 py-0.5"
        >
          <SpaceBadge name={renameDraft || space.name} color={space.color} size="sm" />
          <input
            type="text"
            dir="auto"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => void handleCommitSpaceRename(space)}
            onKeyDown={(e) => {
              if (imeComposing(e.nativeEvent)) {
                if (e.key === "Enter") e.preventDefault();
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                spaceRenameCancelled.current = true;
                setRenamingSpaceId(null);
              }
            }}
            className="ui-field h-6 flex-1 px-1.5 text-[13px]"
          />
        </form>
      );
    }

    return (
      <div key={space.id} data-sidebar-space-group={space.id} className="flex flex-col gap-0.5">
        <div
          className={cn(
            "group relative flex items-center",
            paneDropSpaceId === space.id && "rounded-[8px] bg-accent/10 outline outline-2 -outline-offset-2 outline-accent/70",
          )}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ kind: "space", space, x: e.clientX, y: e.clientY });
          }}
          onDragOver={(e) => {
            const agent = draggedHerdrPane(e);
            if (!agent || !canMoveAgentToSpace(agent, space, spaces)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            setPaneDropSpaceId(space.id);
          }}
          onDragLeave={(e) => {
            if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setPaneDropSpaceId(null);
          }}
          onDrop={(e) => {
            const agent = draggedHerdrPane(e);
            if (!agent) return;
            e.preventDefault();
            e.stopPropagation();
            setPaneDropSpaceId(null);
            endHerdrPaneDrag();
            void moveAgentToSpace(agent, space).catch(() => void refreshWorkspaceSpaces());
          }}
        >
          <button
            type="button"
            data-sidebar-space-id={space.id}
            ref={active && !focusedBelow ? watchSidebarSelection : undefined}
            onClick={() => openSpace(space)}
            title={spaceSummaryTitle}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-8 w-full scroll-mt-12 items-center gap-2 rounded-lg ps-5 pe-14 touch:pe-20 py-1 text-start text-[14px] leading-[18px] transition-colors",
              SIMPLE_ROW_FOCUS,
              active && !focusedBelow ? rowSelectedSurface : "text-ink/90 hover:bg-raised",
            )}
          >
            <SpaceBadge name={space.name} color={space.color} size="sm" />
            <span dir="auto" className={cn("min-w-0 flex-1 truncate", active && "font-medium text-ink")}>
              {space.name}
            </span>
            {space.detached && (
              <span className="shrink-0 text-[11px] text-ink-tertiary">{t("externalAgents.herdr.detached")}</span>
            )}
            {!expanded && coordState.kind === "handover" && (
              <ArrowLeftRight size={12} role="img" aria-label={t("externalAgents.handover.inProgress")} className="shrink-0 text-accent" />
            )}
            {!expanded && (coordState.kind === "down" || coordState.kind === "handover_failed") && (
              <CircleAlert size={12} role="img" aria-label={t("externalAgents.coordinator.down.badge")} className="shrink-0 text-warning" />
            )}
            {!expanded && <StatusMark mark={spaceMark} size={13} />}
          </button>
          {foldable && (
            <button type="button" data-sidebar-space-fold={space.id} aria-expanded={expanded} aria-label={t(expanded ? "sidebar.section.collapse" : "sidebar.section.expand", { name: space.name })}
              onClick={() => toggleSpaceCollapsed(space.id)}
              className={cn("absolute start-0 flex h-8 w-5 items-center justify-center rounded-lg text-ink-tertiary hover:text-ink [--touch-room:1.75rem]", SIMPLE_ROW_FOCUS)}>
              <ChevronRight size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", expanded && "rotate-90 rtl:-rotate-90")} />
            </button>
          )}

          <div className="absolute end-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu({ kind: "space", space, x: rect.left, y: rect.bottom + 4 });
              }}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === "space" && menu.space.id === space.id}
              title={t("externalAgents.spaceMenu.more")}
              aria-label={`${space.name} · ${t("externalAgents.spaceMenu.more")}`}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary hover:bg-card hover:text-ink"
            >
              <MoreHorizontal size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSpawnPresets({ machine: space.machine, cwd: space.cwd, space: space.name });
              }}
              title={t("externalAgents.startToggle")}
              aria-label={`${space.name} · ${t("externalAgents.startToggle")}`}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary hover:bg-card hover:text-ink"
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </div>
        </div>

        {expanded && blocks.map((block) => {
          const rowOf = ({ agent, lead, minimized }: SpaceTerminal) => renamingAgent?.id === agent.id ? (
            <AgentRenameRow key={agent.id} agent={agent} draft={renamingAgent.draft} setRenaming={setRenamingAgent} commitRename={commitAgentRename} className="ps-10" />
          ) : (
            <SpaceAgentRow key={agent.id} agent={agent} spaceId={space.id} spaceName={space.name} led={Boolean(lead) && !isSearchMode} minimized={minimized && !lead && !(isChatView && stagePanes?.shown.includes(agent.id))}
              waitedOn={everyTerminal.some((terminal) => terminal.lead?.id === agent.id && agentMark(terminal.agent) === "needs")}
              handingOver={Boolean(agent.successorOf) || (coordState.kind === "handover" && coordState.lead?.id === agent.id)}
              active={isChatView && focusedAgentId === agent.id} shown={isChatView && Boolean(stagePanes?.shown.includes(agent.id))} advanced={advanced} locale={locale}
              menuOpen={menu?.kind === "agent" && menu.agentId === agent.id}
              openAgent={openAgent} setMenu={setMenu} setPaneDropSpaceId={setPaneDropSpaceId} />
          );
          const rows = block.map(rowOf), opened = block.flatMap(({ agent }) => openedFrom(agent.id)).map(rowOf);
          return block.length === 1 ? [...rows, ...opened] : [
            <div key={block[0]!.split!.id} role="group" aria-label={block.map(({ agent }) => compactSidebarRowTitle(agent, space.name)).join(" · ")}
              className="relative flex flex-col gap-0.5">
              {rows}
              <span aria-hidden="true" data-sidebar-split="" className="pointer-events-none absolute inset-y-1.5 start-[29px] w-px bg-ink-tertiary" />
            </div>, ...opened,
          ];
        })}
      </div>
    );
  };

  const addMachine = (
    <button
      type="button"
      onClick={() => setSpawnPresets({ machine: "wsl", program: "shell", addMachine: true })}
      title={t("externalAgents.herdr.addMachine")} aria-label={t("externalAgents.herdr.addMachine")}
      className={cn("flex items-center gap-1.5 rounded-lg text-[12px] text-ink-tertiary hover:bg-raised hover:text-ink-secondary",
        iconOnly ? "h-9 justify-center" : "mt-0.5 h-7 px-2.5")}
    >
      <Plus size={iconOnly ? 17 : 12} aria-hidden="true" />
      {!iconOnly && <span>{t("externalAgents.herdr.addMachine")}</span>}
    </button>
  );

  return (
    <div className="touch-room flex flex-col gap-2 pt-1 [--touch-room:2.25rem]" data-herdr-sidebar="">
      {iconOnly ? (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-1">
          {filteredSpaces.map(space => {
            const active = isChatView && selectedSpaceId === space.id;
            const mark = agentsMark((terminalsBySpace.get(space.id) ?? []).map(({ agent }) => agent));
            return (
              <button key={space.id} type="button" data-sidebar-space-id={space.id}
                ref={active ? watchSidebarSelection : undefined} aria-current={active ? "page" : undefined}
                title={`${space.name} · ${space.machine} · ${space.cwd}`} aria-label={space.name}
                onClick={() => openSpace(space)}
                className={cn("flex scroll-mt-12 scroll-mb-6 flex-col items-center gap-1 rounded-xl py-1", SIMPLE_ROW_FOCUS, active ? rowSelectedSurface : "hover:bg-raised")}>
                <span className="flex items-center gap-1">
                  <SpaceBadge name={space.name} color={space.color} size="md" />
                  <StatusMark mark={mark} />
                </span>
                <span className="w-full truncate text-[11px] leading-4">{space.name}</span>
              </button>
            );
          })}
          {!isSearchMode && addMachine}
        </section>
      ) : !isSearchMode && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="flex h-6 items-center justify-between px-2.5 touch:h-11 touch:pe-1.5">
            <span className="text-[11px] font-medium tracking-wide text-ink-tertiary">
              {t("externalAgents.herdr.spaces")}
            </span>
            <button
              type="button"
              onClick={(e) => askNewSpace(e, "wsl")}
              aria-haspopup="menu"
              title={t("externalAgents.herdr.newSpace")}
              aria-label={t("externalAgents.herdr.newSpace")}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </div>

          {/* Machine: 这台电脑 (win32) */}
          <div className="flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary touch:h-11 touch:pe-1.5">
              <Monitor size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">{t("externalAgents.herdr.thisComputer")}</span>
              <button
                type="button"
                onClick={(e) => askNewSpace(e, "win32")}
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`${t("externalAgents.herdr.thisComputer")} · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-6 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              {!machineSections.winConnected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
            </div>
            {machineSections.winSpaces.map(renderSpaceRow)}
          </div>

          {/* Machine: wsl */}
          <div className="mt-0.5 flex flex-col gap-0.5">
            <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary touch:h-11 touch:pe-1.5">
              <WslGridMark className="shrink-0 text-ink-tertiary" />
              <span className="min-w-0 flex-1 truncate font-medium">WSL</span>
              <button
                type="button"
                onClick={(e) => askNewSpace(e, "wsl")}
              aria-haspopup="menu"
                title={t("externalAgents.herdr.newSpace")}
                aria-label={`WSL · ${t("externalAgents.herdr.newSpace")}`}
                className="flex size-6 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <Plus size={11} aria-hidden="true" />
              </button>
              {!machineSections.wslConnected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
            </div>
            {machineSections.wslSpaces.map(renderSpaceRow)}
          </div>

          {/* Remote SSH Machines */}
          {machineSections.remotes.map((remote) => (
            <div key={remote.name} className="mt-0.5 flex flex-col gap-0.5">
              <div className="group flex h-6 items-center gap-1.5 px-2.5 text-[12px] text-ink-secondary touch:h-11 touch:pe-1.5">
                <Server size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{remote.name}</span>
                <button
                  type="button"
                  onClick={(e) => askNewSpace(e, remote.name)}
                  aria-haspopup="menu"
                  title={t("externalAgents.herdr.newSpace")}
                  aria-label={`${remote.name} · ${t("externalAgents.herdr.newSpace")}`}
                  className="flex size-6 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Plus size={11} aria-hidden="true" />
                </button>
                {!remote.connected && <span className="size-1.5 shrink-0 rounded-full bg-ink-tertiary/50" title={t("externalAgents.machine.offline")} />}
              </div>
              {remote.spaces.map(renderSpaceRow)}
            </div>
          ))}
          {addMachine}
        </section>
      )}

      {!iconOnly && isSearchMode && filteredSpaces.length > 0 && (
        <section aria-label={t("externalAgents.herdr.spaces")} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-1 text-[11px] font-medium tracking-wide text-ink-tertiary">{t("externalAgents.herdr.spaces")}</div>
          {filteredSpaces.map(renderSpaceRow)}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(deletingSpace)}
        tone="danger"
        title={t("externalAgents.spaceMenu.deleteTitle", { name: deletingSpace?.name ?? "" })}
        body={t("externalAgents.spaceMenu.deleteBody", {
          count: deletingSpace ? herdrSpaceTerminals(deletingSpace.id, deletingSpace.machine, spaces, agents).size : 0,
        })}
        confirmLabel={t("externalAgents.spaceMenu.delete")}
        onCancel={() => setDeletingSpace(null)}
        onConfirm={() => { if (deletingSpace) void handleDeleteSpace(deletingSpace); }}
      />

      <CloseAgentsDialog
        closing={closingBusy}
        onCancel={() => setClosingBusy(null)}
        onConfirm={() => {
          if (closingBusy) void closeTerminals(closingBusy);
          setClosingBusy(null);
        }}
      />

      {menu && (menu.kind !== "agent" || menuTerminal) &&
        createPortal(
          <KeyboardMenu
            onClose={() => setMenu(null)}
            aria-label={menu.kind === "newSpace" ? t("externalAgents.herdr.newSpace") : menu.kind === "space" ? menu.space.name : compactSidebarRowTitle(menuTerminal!.agent, null)}
            style={{ left: Math.max(8, menu.x), top: Math.max(8, menu.y) }}
            className="fixed z-[80] min-w-[196px] rounded-xl border border-edge bg-card p-1 text-[13px] text-ink shadow-lg"
          >
            {menu.kind === "newSpace" ? (
              <>
                <CoordinatorChoices autoFocus onPick={pickCoordinator} />
                <div className="my-1 border-t border-hairline/60" />
                <button type="button" role="menuitem" onClick={() => void startSpace(menu.machine)} className={MENU_BUTTON}>
                  <Terminal size={14} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.coordinator.without")}</span>
                </button>
              </>
            ) : menu.kind === "agent" ? menuTerminal && (
              <TerminalMenu terminal={menuTerminal}
                handingOver={coordStateOf(menu.spaceId).kind === "handover"}
                onCoordinator={() => void setCoordinator(menuTerminal.agent, !menuTerminal.agent.coordinator)}
                onRestore={() => { setMenu(null); ensureChatView(); restoreWorkspaceAgent(menu.spaceId, menuTerminal.agent.id); onOpened?.(); }}
                onRename={() => { setMenu(null); setRenamingAgent({ id: menuTerminal.agent.id, draft: nameToEdit(menuTerminal.agent) }); }}
                onClose={() => requestClose([menuTerminal.agent])}
                onCloseSplit={() => requestClose((terminalsBySpace.get(menu.spaceId) ?? []).filter(({ split }) => split === menuTerminal.split).map(({ agent }) => agent))} />
            ) : (() => {
              const menuCoordState = coordStateOf(menu.space.id);
              return (
              <>
                <button type="button" role="menuitem" autoFocus onClick={() => void handleSpawnShellInSpace(menu.space)} className={MENU_BUTTON}>
                  <Terminal size={13} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.newTerminal")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const sp = menu.space;
                    setMenu(null);
                    setRenameDraft(sp.name);
                    setRenamingSpaceId(sp.id);
                  }}
                  className={MENU_BUTTON}
                >
                  <Pencil size={13} className="text-ink-secondary" aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.rename")}</span>
                </button>
                {canRevealOnHostClient() && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleRevealSpace(menu.space)}
                    className={MENU_BUTTON}
                  >
                    <FolderOpen size={13} className="text-ink-secondary" aria-hidden="true" />
                    <span>{t("externalAgents.spaceMenu.reveal")}</span>
                  </button>
                )}
                {menu.space.machine !== "win32" && (
                  <>
                    <div className="my-1 border-t border-hairline/60" />
                    {menuCoordState.kind === "handover" ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          const target = menuCoordState.next;
                          const spaceId = menu.space.id;
                          setMenu(null);
                          openAgent(target, spaceId);
                        }}
                        className={MENU_BUTTON}
                      >
                        <ArrowLeftRight size={13} className="text-accent" aria-hidden="true" />
                        <span>{t("externalAgents.handover.viewNext")}</span>
                      </button>
                    ) : (
                      <CoordinatorChoices replacing={Boolean(activeLeadOf(menu.space.id))} onPick={pickCoordinator} />
                    )}
                  </>
                )}
                <div className="my-1 border-t border-hairline/60" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDeletingSpace(menu.space);
                    setMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-danger hover:bg-danger/10"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{t("externalAgents.spaceMenu.delete")}</span>
                </button>
              </>
              );
            })()}
          </KeyboardMenu>,
          document.body,
        )}

      {replacing && <ChangeCoordinator {...replacing} onClose={() => setReplacing(null)} />}
      {starting && <ModelDialog machine={starting.machine} program={starting.engine} title={t("externalAgents.coordinator.new")} onClose={() => setStarting(null)}
        onPick={(choice) => { void starting.start(choice); }} />}

      {spawnPresets && (
        <SpawnExternalAgentDialog
          presets={spawnPresets}
          machines={machines}
          spaces={spaces}
          onClose={() => setSpawnPresets(null)}
          onCompleted={async ({ agent, space }) => {
            setSpawnPresets(null);
            await refresh();
            ensureChatView();
            if (space) {
              selectWorkspaceSpace(space.id, agent?.id ?? null);
            } else if (agent?.id) {
              selectExternalAgent(agent.id);
            }
            onOpened?.();
          }}
        />
      )}
    </div>
  );
}

const MENU_BUTTON = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start hover:bg-raised";
const MENU_DANGER = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-danger hover:bg-danger/10";

function TerminalMenu({ terminal: { agent, split, minimized }, handingOver, onCoordinator, onRestore, onRename, onClose, onCloseSplit }: {
  terminal: SpaceTerminal; handingOver: boolean; onCoordinator: () => void; onRestore: () => void; onRename: () => void; onClose: () => void; onCloseSplit: () => void;
}) {
  const live = agent.attention !== "finished";
  const coordinates = live && !agent.successorOf && (!handingOver || Boolean(agent.coordinator)) && normalizeWorkspaceMachineBucket(agent.machine) !== "win32" && (agent.coordinator || agent.program !== "shell");
  return (
    <>
      {coordinates && (
        <>
          <button type="button" role="menuitem" autoFocus onClick={onCoordinator} className={MENU_BUTTON}>
            <Signpost size={13} className="text-ink-secondary" aria-hidden="true" />
            <span>{t(agent.coordinator ? "externalAgents.coordinator.unset" : "externalAgents.coordinator.set")}</span>
          </button>
          <div className="my-1 border-t border-hairline/60" />
        </>
      )}
      {minimized && (
        <button type="button" role="menuitem" autoFocus={!coordinates} onClick={onRestore} className={MENU_BUTTON}>
          <Minimize2 size={13} className="text-ink-secondary" aria-hidden="true" />
          <span>{t("window.restore")}</span>
        </button>
      )}
      {live && (
        <>
          <button type="button" role="menuitem" autoFocus={!coordinates && !minimized} onClick={onRename} className={MENU_BUTTON}>
            <Pencil size={13} className="text-ink-secondary" aria-hidden="true" />
            <span>{t("externalAgents.sessions.rename")}</span>
          </button>
          <div className="my-1 border-t border-hairline/60" />
        </>
      )}
      <button type="button" role="menuitem" autoFocus={!live} onClick={onClose} className={MENU_DANGER}>
        <Trash2 size={13} aria-hidden="true" />
        <span>{t("externalAgents.closeTerminal")}</span>
      </button>
      {split && (
        <button type="button" role="menuitem" onClick={onCloseSplit} className={MENU_DANGER}>
          <Trash2 size={13} aria-hidden="true" />
          <span>{t("externalAgents.pane.endAll", { count: collectHerdrLeafPanes(split.root).length })}</span>
        </button>
      )}
    </>
  );
}

function CoordinatorChoices({ autoFocus = false, replacing = false, onPick }: { autoFocus?: boolean; replacing?: boolean; onPick: (engine: CoordinatorEngine) => void }) {
  return (
    <div role="group" aria-label={t("externalAgents.coordinator.name")}>
      {coordinatorChoices(replacing).map(({ engine, label }, index) => (
        <button key={engine} type="button" role="menuitem" autoFocus={autoFocus && index === 0} onClick={() => onPick(engine)} className={MENU_BUTTON}>
          <AgentBrandIcon program={engine} source="herdr" size={14} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
