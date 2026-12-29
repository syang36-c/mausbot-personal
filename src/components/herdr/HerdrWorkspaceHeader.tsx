import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  Building2, Check, FileText, FolderOpen, FolderTree, GitBranch, GitCompareArrows,
  LoaderCircle, Menu, MessageSquarePlus, MoreHorizontal, Pencil, Plus, Terminal, Trash2, X,
} from "lucide-react";
import { AgentBrandIcon, SpaceBadge } from "@/components/herdr/AgentBrandIcon";
import { SidebarPopoverMenu } from "@/components/SidebarPopoverMenu";
import { StatusMark } from "@/components/StatusMark";
import { hasDocDraft, useDocDraftIds, type WorkspaceDocItem } from "@/components/herdr/HerdrDocumentViewer";
import type { HerdrInspectorMode } from "@/components/herdr/HerdrSideInspector";
import { KeyboardMenu } from "@/components/herdr/KeyboardMenu";
import { cn } from "@/lib/cn";
import { coordinatorChoices } from "@/lib/coordinator-start";
import { agentsMark, compactSidebarRowTitle, openAgentAtelier } from "@/lib/external-agents-store";
import { endHerdrPaneDrag, startHerdrPaneDrag } from "@/lib/herdr-pane-drag";
import { t } from "@/lib/i18n";
import { imeComposing } from "@/lib/send-key";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { collectHerdrLeafPanes, shownHerdrTabs, type CoordinatorEngine, type HerdrSpace, type HerdrTab } from "../../../shared/herdr-workspace-types";

export function WorkspaceDocTabPills({
  docs, activeDocId, onSelectDoc, onCloseDoc,
}: {
  docs: readonly WorkspaceDocItem[];
  activeDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onCloseDoc: (docId: string) => void;
}) {
  useDocDraftIds();
  return (
    <>
      {docs.map((doc) => {
        const isDocActive = activeDocId === doc.id;
        return (
          <div
            key={doc.id}
            className={cn(
              "group flex h-7 touch:h-11 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
              isDocActive ? "border-edge bg-app font-medium text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
            )}
          >
            <button type="button" role="tab" aria-selected={isDocActive} onClick={() => onSelectDoc(doc.id)} title={doc.path} className="flex min-w-0 items-center gap-1.5 outline-none">
              {doc.kind === "diff" ? <GitCompareArrows size={12.5} className="shrink-0 text-warning" aria-hidden="true" /> : <FileText size={12.5} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
              <span dir="auto" className="max-w-[140px] truncate">{doc.title}</span>
              {hasDocDraft(doc.id) && <span role="img" aria-label={t("externalAgents.doc.unsaved")} title={t("externalAgents.doc.unsaved")} className="size-1.5 shrink-0 rounded-full bg-ink-secondary" />}
            </button>
            <button
              type="button" onClick={() => onCloseDoc(doc.id)} title={t("externalAgents.doc.close")} aria-label={t("externalAgents.doc.close")}
              className="-me-1 flex size-6 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </>
  );
}

export interface HerdrWorkspaceHeaderProps {
  activeSpace: HerdrSpace | null;
  /** What the space's coordinator started: its tab is marked when one of them waits. */
  led: readonly ExternalAgentRecord[];
  /** The sidebar already lists the space's terminals, so the strip draws no tabs for them. */
  terminalsListed: boolean;
  syntheticTab: HerdrTab | null;
  focusedPaneByTab?: Readonly<Record<string, string>>;
  zoomedPaneByTab?: Readonly<Record<string, string>>;
  agentsById: ReadonlyMap<string, ExternalAgentRecord>;
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>;
  visibleDocs: readonly WorkspaceDocItem[];
  activeDocId: string | null;
  splitDocBeside: boolean;
  spawningPane: boolean;
  effectiveCwd: string | null;
  inspectorMode: HerdrInspectorMode | null;
  hasActiveAgent: boolean;
  adopting: boolean;
  adoptedFlash: boolean;
  onOpenDrawer?: () => void;
  onSelectTerminalTab: (agentId?: string) => void;
  onCloseTerminalTab: (tab: HerdrTab) => void;
  onSelectDoc: (docId: string) => void;
  onCloseDoc: (docId: string) => void;
  /** Absent for a project's conversation: a single terminal outside any space. */
  onAddTab?: () => void;
  /** The space has a coordinator, which another would replace. */
  coordinated?: boolean;
  /** Absent where the space's machine has none to offer. */
  onAddCoordinator?: (engine: CoordinatorEngine) => void;
  onToggleInspector: (mode: HerdrInspectorMode) => void;
  onAdopt: () => void;
  onRenameSpace?: (space: HerdrSpace, nextName: string) => Promise<void> | void;
  onDeleteSpace?: (space: HerdrSpace) => Promise<void> | void;
  onRevealSpace?: (space: HerdrSpace) => Promise<void> | void;
}

export function HerdrWorkspaceHeader({
  activeSpace, led, terminalsListed, syntheticTab, focusedPaneByTab, zoomedPaneByTab, agentsById, agentsByTerminal, visibleDocs, activeDocId, splitDocBeside,
  spawningPane, effectiveCwd, inspectorMode, hasActiveAgent, adopting, adoptedFlash, onOpenDrawer,
  onSelectTerminalTab, onCloseTerminalTab, onSelectDoc, onCloseDoc, onAddTab, coordinated, onAddCoordinator, onToggleInspector,
  onAdopt, onRenameSpace, onDeleteSpace, onRevealSpace,
}: HerdrWorkspaceHeaderProps) {
  const [spaceMenu, setSpaceMenu] = useState<{ x: number; y: number; tabId?: string } | null>(null);
  const [renamingSpace, setRenamingSpace] = useState(false);
  const [spaceNameDraft, setSpaceNameDraft] = useState("");
  const spaceRenameCancelled = useRef(false);
  const hasSpaceActions = Boolean(activeSpace && (onRenameSpace || onDeleteSpace || onRevealSpace));

  useEffect(() => { setRenamingSpace(false); setSpaceMenu(null); }, [activeSpace?.id]);

  useEffect(() => {
    if (!spaceMenu) return;
    const close = () => setSpaceMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSpaceMenu(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", onKey); };
  }, [spaceMenu]);

  const tabList = useRef<HTMLDivElement>(null);
  const tabs = shownHerdrTabs(activeSpace?.tabs ?? []);
  const showTemporary = syntheticTab && (activeSpace || visibleDocs.length) && !tabs.some(tab => tab.id === syntheticTab.id);
  const terminalTabs = terminalsListed ? [] : showTemporary ? [...tabs, syntheticTab] : tabs;
  useLayoutEffect(() => {
    const list = tabList.current;
    if (!list) return;
    const reveal = () => {
      const selected = list.querySelectorAll('[role="tab"][aria-selected="true"]');
      selected.item(selected.length - 1)?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [syntheticTab?.id, activeDocId, terminalTabs.length, visibleDocs.length]);

  const menuTab = tabs.find(tab => tab.id === spaceMenu?.tabId);
  const openMenuAt = (clientX: number, clientY: number, tabId?: string) => {
    setSpaceMenu({ tabId, x: Math.max(8, clientX), y: Math.max(8, clientY) });
  };

  const handleSpaceContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    if (!hasSpaceActions) return;
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(e.clientX, e.clientY);
  };

  const submitSpaceRename = async (e?: FormEvent) => {
    e?.preventDefault();
    if (spaceRenameCancelled.current) {
      spaceRenameCancelled.current = false;
      return;
    }
    const trimmed = spaceNameDraft.trim();
    setRenamingSpace(false);
    if (!activeSpace || !onRenameSpace || !trimmed || trimmed === activeSpace.name) return;
    await onRenameSpace(activeSpace, trimmed);
  };

  return (
    <header className="touch-room @container flex h-10 touch:h-12 [--touch-room:2.25rem] shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel px-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {onOpenDrawer && (
          <button type="button" aria-label={t("app.openBotList")} onClick={onOpenDrawer} className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink md:hidden">
            <Menu size={16} aria-hidden="true" />
          </button>
        )}

        {activeSpace && (
          <div onContextMenu={handleSpaceContextMenu} title={`${activeSpace.name} · ${activeSpace.machine} · ${activeSpace.cwd}`} className="group/space flex max-w-[28%] shrink-0 items-center gap-1.5 rounded-md pe-1">
            <SpaceBadge name={activeSpace.name} color={activeSpace.color} size="sm" />
            {renamingSpace ? (
              <form onSubmit={(e) => void submitSpaceRename(e)} className="flex min-w-0 items-center">
                <input
                  type="text" dir="auto" autoFocus value={spaceNameDraft}
                  onChange={(e) => setSpaceNameDraft(e.target.value)}
                  onBlur={() => void submitSpaceRename()}
                  onKeyDown={(e) => {
                    if (imeComposing(e.nativeEvent)) {
                      if (e.key === "Enter") e.preventDefault();
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      spaceRenameCancelled.current = true;
                      setRenamingSpace(false);
                    }
                  }}
                  aria-label={t("externalAgents.spaceMenu.rename")}
                  className="h-6 w-32 min-w-0 rounded-md border border-focus bg-inset px-1.5 text-[12px] text-ink focus:outline-none"
                />
              </form>
            ) : <span dir="auto" className="hidden max-w-[140px] truncate @[520px]:inline text-[13px] font-semibold text-ink">{activeSpace.name}</span>}
            {activeSpace.detached && <span className="hidden truncate rounded bg-raised @[680px]:inline px-1.5 py-0.5 text-[10px] text-ink-tertiary">{t("externalAgents.herdr.detached")}</span>}
            {hasSpaceActions && !renamingSpace && (
              <button
                type="button" aria-label={t("externalAgents.spaceMenu.more")} title={t("externalAgents.spaceMenu.more")}
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenuAt(r.left, r.bottom + 4); }}
                className="flex size-6 shrink-0 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover/space:opacity-100 group-focus-within/space:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              >
                <MoreHorizontal size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {terminalTabs.length + visibleDocs.length > 0 && <div ref={tabList} role="tablist" aria-label={activeSpace?.name ?? t("externalAgents.mode.workspace")} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {terminalTabs.map((tab) => {
            const isTabActive = syntheticTab?.id === tab.id && (!activeDocId || splitDocBeside);
            const leaves = collectHerdrLeafPanes(tab.root);
            const tabAgents = leaves
              .map((leaf) => (leaf.agentId ? agentsById.get(leaf.agentId) : undefined) ?? (leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined))
              .filter((a): a is ExternalAgentRecord => Boolean(a));
            const preferred = leaves.find(leaf => leaf.id === zoomedPaneByTab?.[tab.id])
              ?? leaves.find(leaf => leaf.id === focusedPaneByTab?.[tab.id]);
            const leadAgent = agentsById.get(preferred?.agentId ?? "") ?? agentsByTerminal.get(preferred?.terminalId ?? "") ?? tabAgents[0];
            const dragAgent = activeSpace && leaves.length === 1 && leadAgent?.terminalId ? leadAgent : null;
            const tabTitle = !leadAgent?.coordinator && tab.named && tab.title || (leadAgent ? compactSidebarRowTitle(leadAgent, activeSpace?.name ?? null) : t("engineSetup.terminal"));
            return (
              <div
                key={tab.id}
                className={cn(
                  "group flex h-7 touch:h-11 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
                  isTabActive ? "border-edge bg-app font-medium text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                )}
              >
                <button type="button" role="tab" aria-selected={isTabActive}
                  draggable={Boolean(dragAgent)} onDragStart={(e) => { if (dragAgent) startHerdrPaneDrag(e, dragAgent); }} onDragEnd={endHerdrPaneDrag}
                  onClick={() => onSelectTerminalTab(leadAgent?.id ?? preferred?.agentId ?? leaves[0]?.agentId)} className="flex min-w-0 items-center gap-1.5 outline-none">
                  <AgentBrandIcon program={leadAgent?.program} source={leadAgent?.source ?? "herdr"} size={13} className="shrink-0" />
                  <span dir="auto" className="max-w-[150px] truncate">{tabTitle}</span>
                  {leaves.length > 1 && <span className="rounded bg-raised px-1 text-[10px] text-ink-tertiary tabular-nums">{leaves.length}</span>}
                  <StatusMark mark={agentsMark(tabAgents.some((a) => a.coordinator) ? [...tabAgents, ...led] : tabAgents)} />
                </button>
                {leaves.length > 1 && (
                  <button
                    type="button" aria-haspopup="menu" aria-expanded={menuTab === tab}
                    aria-label={t("files.more", { name: tabTitle })}
                    onClick={e => { const r = e.currentTarget.getBoundingClientRect(); openMenuAt(r.left, r.bottom + 4, tab.id); }}
                    className="-me-1 flex size-6 items-center justify-center rounded text-ink-tertiary hover:bg-raised hover:text-ink"
                  >
                    <MoreHorizontal size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
          <WorkspaceDocTabPills docs={visibleDocs} activeDocId={activeDocId} onSelectDoc={onSelectDoc} onCloseDoc={onCloseDoc} />
        </div>}

        {onAddTab && (
          onAddCoordinator && !spawningPane ? (
            <SidebarPopoverMenu ariaLabel={t("externalAgents.spaceMenu.newTerminal")} triggerTitle={t("externalAgents.spaceMenu.newTerminal")} triggerLabel={t("externalAgents.spaceMenu.newTerminal")}
              triggerClassName="ui-icon-button flex size-7 min-h-0 shrink-0 items-center justify-center rounded-md text-ink-secondary transition-colors duration-[120ms] hover:bg-raised hover:text-ink active:bg-ink/[0.08] motion-reduce:transition-none"
              renderTrigger={() => <Plus size={14} aria-hidden="true" />}
              items={[
                { key: "terminal", label: t("externalAgents.spaceMenu.newTerminal"), icon: <Terminal size={14} aria-hidden="true" />, onSelect: onAddTab },
                ...coordinatorChoices(coordinated).map(({ engine, label }, index) => ({
                  key: engine, label, icon: <AgentBrandIcon program={engine} source="herdr" size={14} />, separatorBefore: index === 0, onSelect: () => onAddCoordinator(engine),
                })),
              ]} />
          ) : <button
            type="button" disabled={spawningPane} onClick={onAddTab} title={t("externalAgents.spaceMenu.newTerminal")} aria-label={t("externalAgents.spaceMenu.newTerminal")}
            className="ui-icon-button flex size-7 min-h-0 shrink-0 items-center justify-center rounded-md text-ink-secondary transition-colors duration-[120ms] hover:bg-raised hover:text-ink active:bg-ink/[0.08] disabled:opacity-50 motion-reduce:transition-none"
          >
            {spawningPane ? <LoaderCircle size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Plus size={14} aria-hidden="true" />}
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="workspace-open-atelier-button"
          onClick={() => openAgentAtelier()}
          aria-label={t("externalAgents.atelier.openAria")} title={t("externalAgents.atelier.openAria")}
          className="flex h-7 items-center gap-1.5 rounded-md border border-hairline/80 bg-raised/55 px-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-card hover:text-ink"
        >
          <Building2 size={13} aria-hidden="true" />
          <span className="hidden @[760px]:inline">{t("externalAgents.atelier.button")}</span>
        </button>
        {effectiveCwd && (
          <>
            <button
              type="button" aria-label={t("externalAgents.herdr.files")} title={t("externalAgents.herdr.files")} aria-pressed={inspectorMode === "files"} onClick={() => onToggleInspector("files")}
              className={cn("flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium transition-colors", inspectorMode === "files" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}
            >
              <FolderTree size={13} aria-hidden="true" />
              <span className="hidden @[760px]:inline">{t("externalAgents.herdr.files")}</span>
            </button>
            <button
              type="button" aria-label={t("externalAgents.herdr.changes")} title={t("externalAgents.herdr.changes")} aria-pressed={inspectorMode === "changes"} onClick={() => onToggleInspector("changes")}
              className={cn("flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium transition-colors", inspectorMode === "changes" ? "border-edge bg-card text-ink shadow-2xs" : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink")}
            >
              <GitBranch size={13} aria-hidden="true" />
              <span className="hidden @[760px]:inline">{t("externalAgents.herdr.changes")}</span>
            </button>
          </>
        )}

        {hasActiveAgent && (
          <button
            type="button" disabled={adopting} onClick={onAdopt} aria-label={adoptedFlash ? t("externalAgents.openedInChat") : t("externalAgents.openInChat")} title={t("externalAgents.openInChat")}
            className="flex h-7 items-center gap-1 rounded-md border border-hairline bg-card px-2 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
          >
            {adoptedFlash ? <Check size={12} aria-hidden="true" /> : <MessageSquarePlus size={12} aria-hidden="true" />}
            <span className="hidden @[900px]:inline">{adoptedFlash ? t("externalAgents.openedInChat") : t("externalAgents.openInChat")}</span>
          </button>
        )}
      </div>

      {spaceMenu && activeSpace && typeof document !== "undefined" && createPortal(
        <KeyboardMenu
          onClose={() => setSpaceMenu(null)}
          style={{ left: `${spaceMenu.x}px`, top: `${spaceMenu.y}px` }}
          className="fixed z-[95] min-w-[208px] rounded-xl border border-hairline bg-menu p-1.5 text-[13px] leading-[18px] text-ink shadow-lg"
        >
          {menuTab && menuTab.root.kind === "split" && (
            <button type="button" role="menuitem" onClick={() => { setSpaceMenu(null); onCloseTerminalTab(menuTab); }}
              className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start text-danger hover:bg-danger/10">
              <Trash2 size={14} aria-hidden="true" />
              {t("externalAgents.pane.endAll", { count: collectHerdrLeafPanes(menuTab.root).length })}
            </button>
          )}
          {!spaceMenu.tabId && onRenameSpace && (
            <button
              type="button" role="menuitem"
              onClick={() => { setSpaceMenu(null); setSpaceNameDraft(activeSpace.name); setRenamingSpace(true); }}
              className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover"
            >
              <Pencil size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <span>{t("externalAgents.spaceMenu.rename")}</span>
            </button>
          )}
          {!spaceMenu.tabId && onRevealSpace && (
            <button type="button" role="menuitem" onClick={() => { setSpaceMenu(null); void onRevealSpace(activeSpace); }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
              <FolderOpen size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <span>{t("externalAgents.spaceMenu.reveal")}</span>
            </button>
          )}
          {!spaceMenu.tabId && onDeleteSpace && (
            <>
              {(onRenameSpace || onRevealSpace) && <div role="separator" className="my-1 border-t border-hairline/60" />}
              <button type="button" role="menuitem" onClick={() => { setSpaceMenu(null); void onDeleteSpace(activeSpace); }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start text-ink hover:bg-danger/10 hover:text-danger">
                <Trash2 size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                <span>{t("externalAgents.spaceMenu.delete")}</span>
              </button>
            </>
          )}
        </KeyboardMenu>,
        document.body,
      )}
    </header>
  );
}
