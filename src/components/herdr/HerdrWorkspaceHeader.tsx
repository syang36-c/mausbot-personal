import {
  Check,
  FileText,
  FolderTree,
  GitBranch,
  GitCompareArrows,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  Terminal,
  X,
} from "lucide-react";
import {
  AgentBrandIcon,
  AgentStatusRing,
  SpaceBadge,
} from "@/components/herdr/AgentBrandIcon";
import type { WorkspaceDocItem } from "@/components/herdr/HerdrDocumentViewer";
import type { HerdrInspectorMode } from "@/components/herdr/HerdrSideInspector";
import { cn } from "@/lib/cn";
import { aggregateAgentsStatus } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import {
  collectHerdrLeafPanes,
  type HerdrSpace,
  type HerdrTab,
} from "../../../shared/herdr-workspace-types";

export function WorkspaceDocTabPills({
  docs,
  activeDocId,
  onSelectDoc,
  onCloseDoc,
}: {
  docs: readonly WorkspaceDocItem[];
  activeDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onCloseDoc: (docId: string) => void;
}) {
  return (
    <>
      {docs.map((doc) => {
        const isDocActive = activeDocId === doc.id;
        return (
          <div
            key={doc.id}
            className={cn(
              "group flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
              isDocActive
                ? "border-edge bg-app font-medium text-ink shadow-2xs"
                : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isDocActive}
              onClick={() => onSelectDoc(doc.id)}
              title={doc.path}
              className="flex min-w-0 items-center gap-1.5 outline-none"
            >
              {doc.kind === "diff" ? (
                <GitCompareArrows size={12.5} className="shrink-0 text-warning" aria-hidden="true" />
              ) : (
                <FileText size={12.5} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              )}
              <span dir="auto" className="max-w-[140px] truncate">{doc.title}</span>
            </button>
            <button
              type="button"
              onClick={() => onCloseDoc(doc.id)}
              title={t("externalAgents.pane.close")}
              aria-label={t("externalAgents.pane.close")}
              className="flex size-4 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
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
  syntheticTabId: string | null;
  agentsById: ReadonlyMap<string, ExternalAgentRecord>;
  agentsByTerminal: ReadonlyMap<string, ExternalAgentRecord>;
  visibleDocs: readonly WorkspaceDocItem[];
  activeDocId: string | null;
  splitDocBeside: boolean;
  spawningPane: boolean;
  showViewModeToggle: boolean;
  focusedViewMode: "terminal" | "chat";
  effectiveCwd: string | null;
  inspectorMode: HerdrInspectorMode | null;
  hasActiveAgent: boolean;
  adopting: boolean;
  adoptedFlash: boolean;
  onOpenDrawer?: () => void;
  onSelectTerminalTab: (tab: HerdrTab, leadAgent?: ExternalAgentRecord) => void;
  onCloseTerminalTab: (tab: HerdrTab) => void;
  onSelectDoc: (docId: string) => void;
  onCloseDoc: (docId: string) => void;
  onAddTab: () => void;
  onSetViewMode: (mode: "terminal" | "chat") => void;
  onToggleInspector: (mode: HerdrInspectorMode) => void;
  onAdopt: () => void;
}

export function HerdrWorkspaceHeader({
  activeSpace,
  syntheticTabId,
  agentsById,
  agentsByTerminal,
  visibleDocs,
  activeDocId,
  splitDocBeside,
  spawningPane,
  showViewModeToggle,
  focusedViewMode,
  effectiveCwd,
  inspectorMode,
  hasActiveAgent,
  adopting,
  adoptedFlash,
  onOpenDrawer,
  onSelectTerminalTab,
  onCloseTerminalTab,
  onSelectDoc,
  onCloseDoc,
  onAddTab,
  onSetViewMode,
  onToggleInspector,
  onAdopt,
}: HerdrWorkspaceHeaderProps) {
  return (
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

        <div role="tablist" aria-label={activeSpace?.name ?? t("externalAgents.mode.workspace")} className="flex items-center gap-1">
          {activeSpace?.tabs.map((tab) => {
            const isTabActive = syntheticTabId === tab.id && (!activeDocId || splitDocBeside);
            const leaves = collectHerdrLeafPanes(tab.root);
            const tabAgents = leaves
              .map((leaf) =>
                (leaf.agentId ? agentsById.get(leaf.agentId) : undefined) ??
                (leaf.terminalId ? agentsByTerminal.get(leaf.terminalId) : undefined),
              )
              .filter((a): a is ExternalAgentRecord => Boolean(a));
            const leadAgent = tabAgents[0];
            const tabStatus = aggregateAgentsStatus(tabAgents);
            const tabTitle = leadAgent?.title || tab.title || "Terminal";
            return (
              <div
                key={tab.id}
                className={cn(
                  "group flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
                  isTabActive
                    ? "border-edge bg-app font-medium text-ink shadow-2xs"
                    : "border-transparent text-ink-secondary hover:bg-raised hover:text-ink",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  onClick={() => onSelectTerminalTab(tab, leadAgent)}
                  className="flex min-w-0 items-center gap-1.5 outline-none"
                >
                  <AgentBrandIcon program={leadAgent?.program} source={leadAgent?.source ?? "herdr"} size={13} className="shrink-0" />
                  <span dir="auto" className="max-w-[150px] truncate">{tabTitle}</span>
                  {leaves.length > 1 && (
                    <span className="rounded bg-raised px-1 text-[10px] text-ink-tertiary tabular-nums">{leaves.length}</span>
                  )}
                  {tabAgents.length > 0 && (
                    <AgentStatusRing attention={tabStatus.attention} unreadDone={tabStatus.unreadDone} size={12} className="shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onCloseTerminalTab(tab)}
                  title={t("externalAgents.pane.close")}
                  aria-label={t("externalAgents.pane.close")}
                  className="flex size-4 items-center justify-center rounded text-ink-tertiary opacity-0 transition-opacity hover:bg-raised hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            );
          })}

          <WorkspaceDocTabPills
            docs={visibleDocs}
            activeDocId={activeDocId}
            onSelectDoc={onSelectDoc}
            onCloseDoc={onCloseDoc}
          />
        </div>

        <button
          type="button"
          disabled={spawningPane}
          onClick={onAddTab}
          title={t("externalAgents.herdr.newTab")}
          aria-label={t("externalAgents.herdr.newTab")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {showViewModeToggle && (
          <div className="flex items-center rounded-md border border-hairline/70 bg-raised/60 p-0.5">
            <button
              type="button"
              onClick={() => onSetViewMode("terminal")}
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
              onClick={() => onSetViewMode("chat")}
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
              onClick={() => onToggleInspector("files")}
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
              onClick={() => onToggleInspector("changes")}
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

        {hasActiveAgent && (
          <button
            type="button"
            disabled={adopting}
            onClick={onAdopt}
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
  );
}
