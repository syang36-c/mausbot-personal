import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  Columns2,
  Maximize2,
  Minimize2,
  Rows2,
  Terminal,
  Trash2,
} from "lucide-react";
import { AgentBrandIcon, AgentStatusRing } from "@/components/herdr/AgentBrandIcon";
import { HerdrTerminalPane } from "@/components/herdr/HerdrTerminalPane";
import { UnifiedTranscriptView } from "@/components/herdr/UnifiedTranscriptView";
import { cn } from "@/lib/cn";
import { shortenAgentHomePath } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { MausColor } from "@/lib/mascot";
import type {
  ExternalAgentDetail,
  ExternalAgentRecord,
} from "../../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  findHerdrPane,
  type HerdrLeafPane,
  type HerdrPaneNode,
  type HerdrSpace,
  type HerdrTab,
} from "../../../shared/herdr-workspace-types";

export interface HerdrSplitStageProps {
  space: HerdrSpace | null;
  tab: HerdrTab;
  /** The pane shown alone, if any. */
  zoomedPaneId?: string | undefined;
  agentsById: ReadonlyMap<string, ExternalAgentRecord>;
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>;
  detailsById: Readonly<Record<string, ExternalAgentDetail | undefined>>;
  focusedPaneId: string | null;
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
  /** Absent outside a space, where a pane's view mode is not kept. */
  onToggleViewMode?: (paneId: string, mode: "terminal" | "chat") => void;
  onCommitSplitRatio: (splitId: string, ratio: number) => void;
  onSendMessage: (agentId: string, text: string, options?: { force?: boolean; attachments?: File[] }) => Promise<void> | void;
  onSendKeys: (agentId: string, keys: string[]) => Promise<void> | void;
  onInterrupt: (agentId: string) => Promise<void> | void;
  /** The last send, keys or stop that failed, shown in that agent's conversation view. */
  actionError?: { agentId: string; message: string } | null;
}

/** The server reads conversation steps only for these programs' terminals (server/host/external-agents-host.ts readDetail). */
function hasReadableSteps(agent: ExternalAgentRecord | undefined): boolean {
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

function LeafPaneView({
  leaf,
  space,
  agent,
  detail,
  focused,
  isZoomed,
  busyAction,
  error,
  bubbleColor,
  onFocus,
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
  focused: boolean;
  isZoomed: boolean;
  busyAction: string | null;
  error: string | null;
  bubbleColor?: MausColor;
  onFocus: () => void;
  onSplitRight: (() => void) | undefined;
  onSplitDown: (() => void) | undefined;
  /** Absent when the tab has one pane: there is nothing to zoom past. */
  onToggleZoom: (() => void) | undefined;
  onRename: (newTitle: string) => void;
  onClose: () => void;
  onMinimize: (() => void) | undefined;
  onToggleViewMode: ((mode: "terminal" | "chat") => void) | undefined;
  onSendMessage: (text: string, options?: { force?: boolean; attachments?: File[] }) => Promise<void> | void;
  onSendKeys: (keys: string[]) => Promise<void> | void;
  onInterrupt: () => Promise<void> | void;
}) {
  const effectiveAgentId =
    agent?.id ??
    leaf.agentId ??
    (leaf.terminalId ? `herdr:${leaf.terminalId}` : "");
  const canStreamPty = Boolean(leaf.terminalId || agent?.terminalId);
  const viewMode = !canStreamPty ? "chat" : (leaf.viewMode ?? "terminal");
  const title = agent?.title || leaf.terminalId || space?.name || "Terminal";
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

  if (viewMode === "terminal" && effectiveAgentId) {
    return (
      <HerdrTerminalPane
        agent={fallbackAgent}
        focused={focused}
        zoomed={isZoomed}
        brandIcon={<AgentBrandIcon program={fallbackAgent.program} source={fallbackAgent.source} size={14} />}
        statusIndicator={<AgentStatusRing attention={fallbackAgent.attention} unreadDone={fallbackAgent.unreadDone} size={12} />}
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

  return (
    <div
      onMouseDown={onFocus}
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-app transition-colors",
        focused ? "border-focus ring-1 ring-focus/30" : "border-edge",
      )}
    >
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel px-2.5 select-none">
        <div className="flex min-w-0 items-center gap-1.5">
          <AgentBrandIcon program={fallbackAgent.program} source={fallbackAgent.source} size={14} className="shrink-0" />
          <span dir="auto" className="truncate text-[12px] font-medium text-ink">
            {title}
          </span>
          {cwd && (
            <span className="truncate font-mono text-[11px] text-ink-tertiary">
              {shortenAgentHomePath(cwd) ?? cwd}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {canStreamPty && onToggleViewMode && (
            <button
              type="button"
              onClick={() => onToggleViewMode("terminal")}
              title={t("externalAgents.center.terminal")}
              aria-label={t("externalAgents.center.terminal")}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              <Terminal size={13} aria-hidden="true" />
            </button>
          )}
          {onSplitRight && (
            <button
              type="button"
              onClick={onSplitRight}
              title={t("externalAgents.pane.splitRight")}
              aria-label={t("externalAgents.pane.splitRight")}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              <Columns2 size={13} aria-hidden="true" />
            </button>
          )}
          {onSplitDown && (
            <button
              type="button"
              onClick={onSplitDown}
              title={t("externalAgents.pane.splitDown")}
              aria-label={t("externalAgents.pane.splitDown")}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              <Rows2 size={13} aria-hidden="true" />
            </button>
          )}
          {onToggleZoom && (
            <button
              type="button"
              aria-pressed={isZoomed}
              onClick={onToggleZoom}
              title={t("externalAgents.pane.zoom")}
              aria-label={t("externalAgents.pane.zoom")}
              className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
            >
              {isZoomed ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={t("externalAgents.pane.close")}
            aria-label={t("externalAgents.pane.close")}
            className="flex size-6 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-danger/10 hover:text-danger"
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <UnifiedTranscriptView
        agent={fallbackAgent}
        steps={detail?.steps ?? []}
        screenText={detail?.screenText}
        error={error}
        busyAction={busyAction}
        bubbleColor={bubbleColor}
        onSendMessage={onSendMessage}
        onSendKeys={onSendKeys}
        onInterrupt={onInterrupt}
        onSwitchToTerminal={canStreamPty && onToggleViewMode ? () => onToggleViewMode("terminal") : undefined}
        className="min-h-0 flex-1"
      />
    </div>
  );
}

function SplitNodeRenderer(
  props: HerdrSplitStageProps & { node: HerdrPaneNode },
) {
  const { node } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [liveRatio, setLiveRatio] = useState<number | null>(null);
  const ratioRef = useRef<number>(node.kind === "split" ? node.ratio : 0.5);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (node.kind !== "split") return;
      e.preventDefault();
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const raw =
          node.direction === "row"
            ? (ev.clientX - rect.left) / Math.max(1, rect.width)
            : (ev.clientY - rect.top) / Math.max(1, rect.height);
        const clamped = Math.max(0.15, Math.min(0.85, raw));
        ratioRef.current = clamped;
        setLiveRatio(clamped);
      };

      const onUp = (ev: PointerEvent) => {
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        target.removeEventListener("pointermove", onMove);
        target.removeEventListener("pointerup", onUp);
        target.removeEventListener("pointercancel", onUp);
        setLiveRatio(null);
        props.onCommitSplitRatio(node.id, ratioRef.current);
      };

      target.addEventListener("pointermove", onMove);
      target.addEventListener("pointerup", onUp);
      target.addEventListener("pointercancel", onUp);
    },
    [node, props],
  );

  if (node.kind === "leaf") {
    const agent = resolveLeafAgent(node, props.agentsById, props.agentsByTerminal);
    const resolvedId = agent?.id ?? node.agentId ?? (node.terminalId ? `herdr:${node.terminalId}` : null);
    const detail = resolvedId ? props.detailsById[resolvedId] : undefined;
    return (
      <LeafPaneView
        leaf={node}
        space={props.space}
        agent={agent}
        detail={detail}
        focused={props.focusedPaneId === node.id}
        isZoomed={props.zoomedPaneId === node.id}
        busyAction={resolvedId && props.busyActionAgentId === resolvedId ? "send" : null}
        error={resolvedId && props.actionError?.agentId === resolvedId ? props.actionError.message : null}
        bubbleColor={props.bubbleColor}
        onFocus={() => props.onFocusPane(node.id, resolvedId)}
        onSplitRight={props.onSplitPane ? () => props.onSplitPane?.(node.id, "row") : undefined}
        onSplitDown={props.onSplitPane ? () => props.onSplitPane?.(node.id, "col") : undefined}
        onToggleZoom={collectHerdrLeafPanes(props.tab.root).length > 1 ? () => props.onToggleZoom(node.id) : undefined}
        onRename={(newTitle) => props.onRenamePane(node.id, resolvedId, newTitle)}
        onClose={() => props.onClosePane(node.id, resolvedId)}
        onMinimize={props.onMinimizePane && (node.terminalId || agent?.terminalId) ? () => props.onMinimizePane?.(node.id) : undefined}
        onToggleViewMode={props.onToggleViewMode ? (mode) => props.onToggleViewMode?.(node.id, mode) : undefined}
        onSendMessage={(text, opts) => (resolvedId ? props.onSendMessage(resolvedId, text, opts) : undefined)}
        onSendKeys={(keys) => (resolvedId ? props.onSendKeys(resolvedId, keys) : undefined)}
        onInterrupt={() => (resolvedId ? props.onInterrupt(resolvedId) : undefined)}
      />
    );
  }

  const ratio = liveRatio ?? node.ratio;
  const isRow = node.direction === "row";

  return (
    <div
      ref={containerRef}
      className={cn("flex h-full min-h-0 min-w-0 flex-1 overflow-hidden", isRow ? "flex-row" : "flex-col")}
    >
      <div
        style={{ flexBasis: `${ratio * 100}%` }}
        className="flex min-h-0 min-w-0 shrink grow-0 overflow-hidden"
      >
        <SplitNodeRenderer {...props} node={node.first} />
      </div>

      <div
        role="separator"
        aria-orientation={isRow ? "vertical" : "horizontal"}
        onPointerDown={handlePointerDown}
        className={cn(
          "shrink-0 bg-transparent transition-colors hover:bg-focus/40 active:bg-focus/60",
          isRow ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize",
        )}
      />

      <div
        style={{ flexBasis: `${(1 - ratio) * 100}%` }}
        className="flex min-h-0 min-w-0 shrink grow-0 overflow-hidden"
      >
        <SplitNodeRenderer {...props} node={node.second} />
      </div>
    </div>
  );
}

export function HerdrSplitStage(props: HerdrSplitStageProps) {
  const zoomedNode = props.zoomedPaneId ? findHerdrPane(props.tab.root, props.zoomedPaneId) : null;
  const effectiveRoot = zoomedNode?.kind === "leaf" ? zoomedNode : props.tab.root;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 p-1.5">
      <SplitNodeRenderer {...props} node={effectiveRoot} />
    </div>
  );
}
