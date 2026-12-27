import { useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Columns2,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Pencil,
  Rows2,
  Terminal,
  Trash2,
} from "lucide-react";
import { StatusMark } from "@/components/StatusMark";
import { AgentBrandIcon } from "@/components/herdr/AgentBrandIcon";
import { CoordinatorDown } from "@/components/herdr/CoordinatorDown";
import { CoordinatorPage } from "@/components/herdr/CoordinatorPage";
import { HerdrTerminalPane } from "@/components/herdr/HerdrTerminalPane";
import { PaneNameField } from "@/components/herdr/PaneTitle";
import { conversationReading, UnifiedTranscriptView, type ConversationReading } from "@/components/herdr/UnifiedTranscriptView";
import { SidebarPopoverMenu, type SidebarMenuItem } from "@/components/SidebarPopoverMenu";
import { cn } from "@/lib/cn";
import { agentMark, compactSidebarRowTitle, nameToEdit, shortenAgentHomePath } from "@/lib/external-agents-store";
import { draggedHerdrPane, endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import type { MausColor } from "@/lib/mascot";
import { isCoordinatorDown, type ExternalAgentDetail, type ExternalAgentRecord, type ExternalAgentSendRequest } from "../../../shared/external-agents";
import {
  findHerdrPane,
  type HerdrLeafPane,
  type HerdrPaneNode,
  type HerdrPaneSide,
  type HerdrSpace,
  type HerdrTab,
} from "../../../shared/herdr-workspace-types";

const DIVIDER = 6;
const INSET = 6;
export type PaneSize = { width: number; height: number };
const CONVERSATION_MINIMUM: PaneSize = { width: 240, height: 240 };

/** A pane's measured minimum is its terminal's: a pane's id changes when it is moved. */
export const paneGridKey = (pane: HerdrPaneNode) => (pane.kind === "leaf" && pane.terminalId) || pane.id;

export function herdrStageLayout(root: HerdrPaneNode | undefined, room: PaneSize, grids: Readonly<Record<string, PaneSize>>, beside: boolean, zoomed?: string) {
  const minima = new Map<string, PaneSize>();
  const splits = new Map<string, { row: boolean; col: boolean }>();
  function measure(node: HerdrPaneNode): PaneSize {
    let size = grids[paneGridKey(node)] ?? { width: 0, height: 0 };
    if (node.kind === "split") {
      const a = measure(node.first), b = measure(node.second);
      size = node.direction === "row"
        ? { width: a.width + DIVIDER + b.width, height: Math.max(a.height, b.height) }
        : { width: Math.max(a.width, b.width), height: a.height + DIVIDER + b.height };
    }
    minima.set(node.id, size);
    return size;
  }
  const full = root ? measure(root) : { width: 0, height: 0 };
  const shown = (zoomed && minima.get(zoomed)) || full;
  const halfWidth = (room.width - 1) / 2;
  const canPlaceBeside = halfWidth >= shown.width + 2 * INSET && room.height >= shown.height + 2 * INSET;
  const width = (beside && canPlaceBeside ? halfWidth : room.width) - 2 * INSET;
  const height = room.height - 2 * INSET;
  function allocate(node: HerdrPaneNode, size: PaneSize) {
    if (node.kind === "leaf") {
      const cellGrid = minima.get(node.id)!;
      if (!cellGrid.width) return;
      splits.set(node.id, {
        row: size.width >= 2 * cellGrid.width + DIVIDER,
        col: size.height >= 2 * cellGrid.height + DIVIDER,
      });
      return;
    }
    const axis = node.direction === "row" ? "width" : "height";
    const available = size[axis] - DIVIDER;
    const first = Math.max(minima.get(node.first.id)![axis], Math.min(available - minima.get(node.second.id)![axis], available * node.ratio));
    allocate(node.first, { ...size, [axis]: first });
    allocate(node.second, { ...size, [axis]: available - first });
  }
  const fits = width >= full.width && height >= full.height;
  if (root && fits) allocate(root, { width, height });
  return { minima, splits, canPlaceBeside, fits };
}

export interface HerdrSplitStageProps {
  layout: ReturnType<typeof herdrStageLayout>;
  onMinimumSize: (gridKey: string, size: PaneSize) => void;
  space: HerdrSpace | null;
  tab: HerdrTab;
  /** The pane shown alone, if any. */
  zoomedPaneId?: string | undefined;
  agentsById: ReadonlyMap<string, ExternalAgentRecord>;
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>;
  /** An entry for each conversation shown, undefined until it has been read. */
  detailsById: Readonly<Record<string, ExternalAgentDetail | undefined>>;
  /** The conversations whose last read failed. */
  failedReads?: ReadonlySet<string>;
  focusedPaneId: string | null;
  focusRequest?: number;
  busyActionAgentId?: string | null;
  bubbleColor?: MausColor;
  onFocusPane: (paneId: string, agentId?: string | null) => void;
  /** Absent outside a space: a project's conversation is one terminal. */
  onSplitPane?: (paneId: string, direction: "row" | "col") => void;
  onToggleZoom: (paneId: string) => void;
  onRenamePane: (paneId: string, agentId: string | null, newTitle: string) => void;
  onClosePane: (paneId: string, agentId: string | null) => void;
  /** Absent outside a space: there is no layout to take a pane out of. */
  onMinimizePane?: (paneId: string) => void;
  /** Whether the dragged agent's pane has room on that side of a pane, or can trade places with it. Absent, like `onPlacePane`, outside a space's tab. */
  canPlacePane?: (agent: ExternalAgentRecord, paneId: string, side: HerdrPaneSide | "swap") => boolean;
  onPlacePane?: (agent: ExternalAgentRecord, paneId: string, side: HerdrPaneSide | "swap") => void;
  /** Absent outside a space, where a pane's view mode is not kept. */
  onToggleViewMode?: (paneId: string, mode: "terminal" | "chat") => void;
  onCommitSplitRatio: (splitId: string, ratio: number) => void;
  onSendMessage: (agentId: string, text: string, options?: Pick<ExternalAgentSendRequest, "force" | "now">) => Promise<void> | void;
  onSendKeys: (agentId: string, keys: string[], panel?: boolean) => Promise<void> | void;
  onInterrupt: (agentId: string) => Promise<void> | void;
  /** The last send, keys or stop that failed, shown in that agent's conversation view. */
  actionError?: { agentId: string; message: string } | null;
}

/** The server reads conversation steps only for these programs' terminals (server/host/external-agents-host.ts readDetail). */
export function hasReadableSteps(agent: ExternalAgentRecord | undefined): boolean {
  return agent?.program === "claude" || agent?.program === "codex" || (agent?.program === "antigravity" && agent.machine === "wsl");
}

function resolveLeafAgent(
  leaf: HerdrLeafPane,
  agentsById: ReadonlyMap<string, ExternalAgentRecord>,
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>,
): ExternalAgentRecord | undefined {
  if (leaf.agentId && agentsById.has(leaf.agentId)) return agentsById.get(leaf.agentId);
  if (leaf.terminalId && agentsByTerminal.has(leaf.terminalId)) return agentsByTerminal.get(leaf.terminalId);
  if (leaf.terminalId && agentsById.has(`herdr:${leaf.terminalId}`)) return agentsById.get(`herdr:${leaf.terminalId}`);
  return undefined;
}

const DROP_AREA: Record<HerdrPaneSide | "swap", string> = {
  swap: "inset-0",
  left: "inset-y-0 left-0 w-1/2", right: "inset-y-0 right-0 w-1/2", top: "inset-x-0 top-0 h-1/2", bottom: "inset-x-0 bottom-0 h-1/2",
};

/** Marks where a dragged terminal would go: the half of the pane on the edge nearest the pointer that has room, or from
 * the middle the whole pane, whose place it trades for its own. */
function PaneDropTarget({ paneId, canPlace, onPlace, children }: {
  paneId: string; canPlace: HerdrSplitStageProps["canPlacePane"]; onPlace: HerdrSplitStageProps["onPlacePane"]; children: ReactNode;
}) {
  const [side, setSide] = useState<HerdrPaneSide | "swap" | null>(null);
  const sideAt = (e: DragEvent, agent: ExternalAgentRecord) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    if (Math.abs(x - 0.5) < 0.2 && Math.abs(y - 0.5) < 0.2 && canPlace?.(agent, paneId, "swap")) return "swap";
    const edges: [HerdrPaneSide, number][] = [["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]];
    return edges.sort((a, b) => a[1] - b[1]).find(([edge]) => canPlace?.(agent, paneId, edge))?.[0] ?? null;
  };
  return (
    <div
      className="relative flex h-full min-h-0 min-w-0 flex-1"
      onDragOver={(e) => {
        const agent = draggedHerdrPane(e);
        if (!agent) return;
        const next = sideAt(e, agent);
        setSide(next);
        if (!next) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setSide(null);
      }}
      onDrop={(e) => {
        const agent = draggedHerdrPane(e);
        if (!agent) return;
        e.preventDefault();
        setSide(null);
        endHerdrPaneDrag();
        const next = sideAt(e, agent);
        if (next) onPlace?.(agent, paneId, next);
      }}
    >
      {children}
      {side && (
        <div data-pane-drop={side} aria-hidden="true"
          className={cn("pointer-events-none absolute z-20 rounded-xl bg-accent/10 outline outline-2 -outline-offset-2 outline-accent/70", DROP_AREA[side])} />
      )}
    </div>
  );
}

function LeafPaneView({
  leaf,
  space,
  agent,
  detail,
  reading,
  focused,
  focusRequest,
  onPendingInput,
  isZoomed,
  busy,
  error,
  bubbleColor,
  senderTitle,
  onFocus,
  onMinimumSize,
  onSplitRight,
  onSplitDown,
  onToggleZoom,
  onRename,
  onClose,
  onMinimize,
  onToggleViewMode,
  onSendMessage,
  onSendKeys,
  onInterrupt,
}: {
  leaf: HerdrLeafPane;
  space: HerdrSpace | null;
  agent: ExternalAgentRecord | undefined;
  detail: ExternalAgentDetail | undefined;
  reading: ConversationReading | undefined;
  focused: boolean;
  focusRequest?: number;
  onPendingInput: (pending: boolean) => void;
  isZoomed: boolean;
  busy: boolean;
  error: string | null;
  bubbleColor?: MausColor;
  senderTitle: (address: string) => string | undefined;
  onFocus: () => void;
  onMinimumSize: (size: PaneSize) => void;
  onSplitRight: (() => void) | undefined;
  onSplitDown: (() => void) | undefined;
  /** Absent when the tab has one pane: there is nothing to zoom past. */
  onToggleZoom: (() => void) | undefined;
  onRename: (newTitle: string) => void;
  onClose: () => void;
  onMinimize: (() => void) | undefined;
  onToggleViewMode: ((mode: "terminal" | "chat") => void) | undefined;
  onSendMessage: (text: string, options?: Pick<ExternalAgentSendRequest, "force" | "now">) => Promise<void> | void;
  onSendKeys: (keys: string[], panel?: boolean) => Promise<void> | void;
  onInterrupt: () => Promise<void> | void;
}) {
  const effectiveAgentId =
    agent?.id ??
    leaf.agentId ??
    (leaf.terminalId ? `herdr:${leaf.terminalId}` : "");
  const canStreamPty = Boolean(leaf.terminalId || agent?.terminalId);
  const viewMode = !canStreamPty ? "chat" : (leaf.viewMode ?? "terminal");
  const [renaming, setRenaming] = useState(false);
  const showsTerminal = viewMode === "terminal" && Boolean(effectiveAgentId);
  useLayoutEffect(() => { if (!showsTerminal) onMinimumSize(CONVERSATION_MINIMUM); }, [showsTerminal, onMinimumSize]);
  const title = agent ? compactSidebarRowTitle(agent, space?.name ?? null) : t("engineSetup.terminal");
  const cwd = agent?.cwd || space?.cwd || "";

  const fallbackAgent: ExternalAgentRecord = agent ?? {
    id: effectiveAgentId || leaf.id,
    source: "herdr",
    machine: space?.machine === "win32" ? "win32" : "wsl",
    program: "shell",
    title,
    cwd,
    terminalId: leaf.terminalId,
    attention: "idle",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    updatedAt: new Date().toISOString(),
  };

  if (showsTerminal) {
    return (
      <HerdrTerminalPane
        key={fallbackAgent.id}
        onMinimumSize={onMinimumSize}
        agent={fallbackAgent}
        title={title}
        focused={focused}
        focusRequest={focusRequest}
        onPendingInput={onPendingInput}
        zoomed={isZoomed}
        brandIcon={<AgentBrandIcon program={fallbackAgent.program} source={fallbackAgent.source} size={14} />}
        statusIndicator={<StatusMark mark={agentMark(fallbackAgent)} />}
        onFocus={onFocus}
        onToggleViewMode={onToggleViewMode && hasReadableSteps(agent) ? () => onToggleViewMode("chat") : undefined}
        onSplitRight={onSplitRight}
        onSplitDown={onSplitDown}
        onToggleZoom={onToggleZoom}
        onRename={onRename}
        onClosePane={onClose}
        onMinimize={onMinimize}
      />
    );
  }

  const actions = [
    { label: t("externalAgents.center.terminal"), icon: Terminal, run: canStreamPty && onToggleViewMode ? () => onToggleViewMode("terminal") : undefined },
    { label: t("externalAgents.pane.splitRight"), icon: Columns2, run: onSplitRight },
    { label: t("externalAgents.pane.splitDown"), icon: Rows2, run: onSplitDown },
    { label: isZoomed ? t("window.restore") : t("externalAgents.pane.zoom"), icon: isZoomed ? Minimize2 : Maximize2, run: onToggleZoom, pressed: isZoomed },
    { label: t("window.minimize"), icon: Minus, run: onMinimize },
    { label: t("externalAgents.pane.rename"), icon: Pencil, run: agent && agent.attention !== "finished" ? () => setRenaming(true) : undefined },
    { label: t("externalAgents.closeTerminal"), icon: Trash2, run: onClose, danger: true },
  ];
  const nameField = (className?: string) => renaming && agent && (
    <PaneNameField name={nameToEdit(agent)} title={title} className={className} onDone={(name) => { setRenaming(false); if (name) onRename(name); }} />
  );
  const drag = {
    draggable: !renaming && agent?.source === "herdr" && Boolean(agent.terminalId),
    onDragStart: (e: DragEvent) => { if (agent) startHerdrPaneDrag(e, agent); },
    onDragEnd: endHerdrPaneDrag,
    onDoubleClick: (e: MouseEvent) => { if (!(e.target as Element).closest("button, input")) onToggleZoom?.(); },
  };
  /** `lead`: what a coordinator's header has of its own, which joins the menu once it no longer fits beside the name. */
  const controls = (lead?: SidebarMenuItem[]) => (
    <>
      <div className={cn("hidden shrink-0 items-center gap-0.5", lead ? "@[528px]:flex touch:@max-[688px]:hidden" : "@[360px]:flex touch:@max-[480px]:hidden")}>
        {actions.map(({ label, icon: Icon, run, danger, pressed }) => run && (
          <button key={label} type="button" onClick={run} title={label} aria-label={label} aria-pressed={pressed}
            className={cn("flex size-6 touch:size-11! items-center justify-center rounded text-ink-tertiary transition-colors",
              danger ? "ms-3 hover:bg-danger/10 hover:text-danger" : "hover:bg-raised hover:text-ink")}>
            <Icon size={13} aria-hidden="true" />
          </button>
        ))}
      </div>
      {(lead ? [["@[448px]:hidden", lead], ["hidden @[448px]:block @[528px]:hidden touch:@min-[448px]:@max-[688px]:block", []]] as const
        : [["@[360px]:hidden touch:@max-[480px]:block", []]] as const).map(([shown, more]) => <div key={shown} className={cn("shrink-0", shown)}>
        <SidebarPopoverMenu ariaLabel={t("externalAgents.pane.actions")} triggerTitle={t("externalAgents.pane.actions")}
          align="end" triggerClassName="ui-icon-button size-6 touch:size-11!"
          renderTrigger={() => <MoreHorizontal size={14} aria-hidden="true" />}
          items={[...more, ...actions.flatMap(({ label, icon: Icon, run, danger }) => run
            ? [{ key: label, label, separatorBefore: danger, icon: <Icon size={13} aria-hidden="true" />, onSelect: run }] : [])]} />
      </div>)}
    </>
  );
  const conversation = (
    <UnifiedTranscriptView
      agent={fallbackAgent}
      steps={detail?.steps ?? []}
      reading={reading}
      screenText={detail?.screenText}
      error={error}
      busy={busy}
      bubbleColor={bubbleColor}
      senderTitle={senderTitle}
      onSendMessage={onSendMessage}
      onSendKeys={onSendKeys}
      onInterrupt={onInterrupt}
      onSwitchToTerminal={canStreamPty && onToggleViewMode ? () => onToggleViewMode("terminal") : undefined}
      className="min-h-0 flex-1"
    />
  );
  const transcript = agent && isCoordinatorDown(agent) ? <><CoordinatorDown key={agent.id} agent={agent} cwd={space?.cwd || cwd} />{conversation}</> : conversation;
  return (
    <div
      onMouseDown={onFocus}
      onFocus={focused ? undefined : onFocus}
      className={cn(
        "@container flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-app transition-colors",
        focused && !agent?.coordinator ? "border-focus ring-1 ring-focus/30" : "border-edge",
      )}
    >
      {agent?.coordinator ? (
        <CoordinatorPage agent={agent} runsOn={{ name: detail?.model, effort: detail?.effort }} space={space} steps={detail?.steps ?? []} drag={drag} controls={controls} nameField={nameField("h-7 text-[15px]")} onSendMessage={onSendMessage}>{transcript}</CoordinatorPage>
      ) : (
        <>
          <div {...drag} className="flex h-8 touch:h-11 shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel px-2.5 select-none">
            <div className="flex min-w-0 items-center gap-1.5">
              <AgentBrandIcon program={fallbackAgent.program} source={fallbackAgent.source} size={14} className="shrink-0" />
              {nameField() || <span dir="auto" className="truncate text-[12px] font-medium text-ink">{title}</span>}
              {cwd && (
                <span className="hidden truncate font-mono text-[11px] @[480px]:inline text-ink-tertiary">
                  {shortenAgentHomePath(cwd) ?? cwd}
                </span>
              )}
            </div>
            {controls()}
          </div>
          {transcript}
        </>
      )}
    </div>
  );
}

function SplitNodeRenderer(
  props: HerdrSplitStageProps & { node: HerdrPaneNode; onPendingInput: (id: string, pending: boolean) => void },
) {
  const { node } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [liveRatio, setLiveRatio] = useState<number | null>(null);
  const { minima, splits } = props.layout;
  const options = splits.get(node.id);

  if (node.kind === "leaf") {
    const agent = resolveLeafAgent(node, props.agentsById, props.agentsByTerminal);
    const resolvedId = agent?.id ?? node.agentId ?? (node.terminalId ? `herdr:${node.terminalId}` : null);
    const detail = resolvedId ? props.detailsById[resolvedId] : undefined;
    return (
      <PaneDropTarget paneId={node.id} canPlace={props.canPlacePane} onPlace={props.onPlacePane}>
      <LeafPaneView
        leaf={node}
        onMinimumSize={size => props.onMinimumSize(paneGridKey(node), size)}
        space={props.space}
        agent={agent}
        detail={detail}
        reading={resolvedId && resolvedId in props.detailsById ? conversationReading(detail, Boolean(props.failedReads?.has(resolvedId))) : undefined}
        focused={props.focusedPaneId === node.id}
        focusRequest={props.focusRequest}
        onPendingInput={pending => props.onPendingInput(node.id, pending)}
        isZoomed={props.zoomedPaneId === node.id}
        busy={Boolean(resolvedId) && props.busyActionAgentId === resolvedId}
        error={resolvedId && props.actionError?.agentId === resolvedId ? props.actionError.message : null}
        bubbleColor={props.bubbleColor}
        senderTitle={(address) => { const sender = props.agentsByTerminal.get(address.includes("/") ? address : `${agent?.terminalId?.includes("/") ? `${agent.terminalId.split("/")[0]}/` : ""}${address}`); return sender && compactSidebarRowTitle(sender, props.space?.name ?? null); }}
        onFocus={() => props.onFocusPane(node.id, resolvedId)}
        onSplitRight={options?.row && props.onSplitPane ? () => props.onSplitPane?.(node.id, "row") : undefined}
        onSplitDown={options?.col && props.onSplitPane ? () => props.onSplitPane?.(node.id, "col") : undefined}
        onToggleZoom={props.tab.root.kind === "split" ? () => { props.onFocusPane(node.id, resolvedId); props.onToggleZoom(node.id); } : undefined}
        onRename={(newTitle) => props.onRenamePane(node.id, resolvedId, newTitle)}
        onClose={() => props.onClosePane(node.id, resolvedId)}
        onMinimize={props.onMinimizePane && (node.terminalId || agent?.terminalId) ? () => props.onMinimizePane?.(node.id) : undefined}
        onToggleViewMode={props.onToggleViewMode ? (mode) => props.onToggleViewMode?.(node.id, mode) : undefined}
        onSendMessage={(text, opts) => (resolvedId ? props.onSendMessage(resolvedId, text, opts) : undefined)}
        onSendKeys={(keys, panel) => (resolvedId ? props.onSendKeys(resolvedId, keys, panel) : undefined)}
        onInterrupt={() => (resolvedId ? props.onInterrupt(resolvedId) : undefined)}
      />
      </PaneDropTarget>
    );
  }

  const ratio = liveRatio ?? node.ratio;
  const isRow = node.direction === "row";
  const axis = isRow ? "width" : "height";
  const firstMin = minima.get(node.first.id)![axis];
  const secondMin = minima.get(node.second.id)![axis];
  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let next = node.ratio;
    const onMove = (ev: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || ev.pointerId !== e.pointerId) return;
      const room = rect[axis] - DIVIDER;
      if (room <= firstMin + secondMin) return;
      const offset = isRow ? ev.clientX - rect.left : ev.clientY - rect.top;
      const raw = (offset - DIVIDER / 2) / room;
      next = Math.max(firstMin / room, Math.min(1 - secondMin / room, raw));
      setLiveRatio(next);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      target.releasePointerCapture(ev.pointerId);
      setLiveRatio(null);
      if (ev.type === "pointerup" && next !== node.ratio) props.onCommitSplitRatio(node.id, next);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };

  return (
    <div
      ref={containerRef}
      className={cn("flex h-full min-h-0 min-w-0 flex-1 overflow-hidden", isRow ? "flex-row" : "flex-col")}
    >
      <div
        style={{ flexBasis: `${ratio * 100}%`, [isRow ? "minWidth" : "minHeight"]: firstMin }}
        className="flex min-h-0 min-w-0 shrink grow-0 overflow-hidden"
      >
        <SplitNodeRenderer {...props} node={node.first} />
      </div>

      <div
        role="separator"
        aria-orientation={isRow ? "vertical" : "horizontal"}
        onPointerDown={handlePointerDown}
        className={cn(
          "touch-none shrink-0 bg-transparent transition-colors hover:bg-focus/40 active:bg-focus/60",
          isRow ? "cursor-col-resize" : "cursor-row-resize",
        )}
        style={{ flexBasis: DIVIDER }}
      />

      <div
        style={{ flexBasis: `${(1 - ratio) * 100}%`, [isRow ? "minWidth" : "minHeight"]: secondMin }}
        className="flex min-h-0 min-w-0 shrink grow-0 overflow-hidden"
      >
        <SplitNodeRenderer {...props} node={node.second} />
      </div>
    </div>
  );
}

export function HerdrSplitStage(props: HerdrSplitStageProps) {
  type PendingTab = Pick<HerdrSplitStageProps, "tab" | "layout" | "zoomedPaneId">;
  const [pending, setPending] = useState(() => new Map<string, PendingTab>());
  const stages = new Map([...pending.values()].map(stage => [stage.tab.id, stage]));
  stages.set(props.tab.id, props);
  return [...stages.values()].map(stage => {
    const active = stage === props;
    const zoomed = stage.zoomedPaneId && findHerdrPane(stage.tab.root, stage.zoomedPaneId);
    const root = zoomed && zoomed.kind === "leaf" ? zoomed : stage.tab.root;
    const min = stage.layout.minima.get(root.id);
    return (
      <div key={stage.tab.id} className={active ? "flex h-full min-h-0 min-w-0 flex-1 overflow-auto" : "hidden"} style={{ padding: INSET }}>
        <div className="flex flex-1" style={{ minWidth: min?.width, minHeight: min?.height }}>
          <SplitNodeRenderer {...props} tab={stage.tab} layout={stage.layout} zoomedPaneId={stage.zoomedPaneId}
            node={root} focusedPaneId={active ? props.focusedPaneId : null}
            onPendingInput={(id, waiting) => setPending(prev => {
              const next = new Map(prev);
              if (waiting) next.set(id, { tab: stage.tab, layout: stage.layout, zoomedPaneId: stage.zoomedPaneId });
              else next.delete(id);
              return next;
            })} />
        </div>
      </div>
    );
  });
}
