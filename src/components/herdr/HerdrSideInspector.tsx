import { useCallback, useEffect, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle, ChevronRight, ChevronsDownUp, Copy, Eye, EyeOff,
  FileCode, FileText, Folder, FolderOpen, GitBranch, Plus, RefreshCw, Search, X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import type { ExternalAgentMachine } from "../../../shared/external-agents";
import type { HerdrDirectoryResponse, HerdrFileEntry, HerdrGitChange, HerdrGitStatusResponse } from "../../../shared/herdr-workspace-types";

export type HerdrInspectorMode = "files" | "changes";
export type InspectorFileEntry = HerdrFileEntry;
export type InspectorGitChange = HerdrGitChange;
export interface DiffLineRow { kind: "hunk" | "add" | "del" | "ctx" | "meta"; oldLine?: number; newLine?: number; text: string; }

const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|json|toml|yaml|yml|sh|css|html|sql)$/i;

export function parseUnifiedDiffRows(rawDiff: string): DiffLineRow[] {
  if (!rawDiff) return [];
  const lines = rawDiff.replace(/\r\n/g, "\n").split("\n");
  let oldNum = 0, newNum = 0;
  const out: DiffLineRow[] = [];
  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { oldNum = Number(hunk[1]); newNum = Number(hunk[2]); out.push({ kind: "hunk", text: line }); continue; }
    if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ")) continue;
    if (line.startsWith("+")) out.push({ kind: "add", newLine: newNum++, text: line.slice(1) });
    else if (line.startsWith("-")) out.push({ kind: "del", oldLine: oldNum++, text: line.slice(1) });
    else if (line.startsWith(" ")) out.push({ kind: "ctx", oldLine: oldNum++, newLine: newNum++, text: line.slice(1) });
    else if (line.length > 0) out.push({ kind: "ctx", text: line });
  }
  return out;
}

export function buildFsTreeSearchParams(cwd: string, dirPath: string, machine?: string): URLSearchParams {
  return new URLSearchParams({ cwd, ...(dirPath ? { path: dirPath } : {}), includeHidden: "true", ...(machine ? { machine } : {}) });
}

export function formatTailDir(dirPath: string, maxChars = 26): string {
  const clean = dirPath.replace(/^[\\/]+|[\\/]+$/g, "");
  if (!clean || clean.length <= maxChars) return clean;
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return "";
  const last = parts[parts.length - 1]!;
  if (parts.length === 1) return `…${last.slice(-(maxChars - 1))}`;
  const twoTail = `${parts[parts.length - 2]!}/${last}`;
  return twoTail.length + 2 <= maxChars ? `…/${twoTail}` : `…/${last}`;
}

export function splitChangeDisplayPath(relPath: string): { basename: string; tailDir: string } {
  const clean = relPath.replace(/^[\\/]+|[\\/]+$/g, "");
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 1) return { basename: parts[0] ?? relPath, tailDir: "" };
  return { basename: parts[parts.length - 1]!, tailDir: formatTailDir(parts.slice(0, -1).join("/")) };
}

export function joinWorkspaceAbsolutePath(rootPath: string, relPath: string, machine?: string): string {
  const root = rootPath.trim();
  const rel = relPath.trim();
  if (!rel) return root;
  if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(rel)) return rel;
  const isWin = machine === "win32" || /^[a-zA-Z]:[\\/]/.test(root) || root.startsWith("\\\\");
  return isWin
    ? `${root.replace(/[\\/]+$/, "")}\\${rel.replace(/\//g, "\\").replace(/^\\+/, "")}`
    : `${root.replace(/\/+$/, "")}/${rel.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

/** True only on the host machine itself (desktop shell or loopback browser), never on a remote computer's browser. */
export function canRevealOnHostClient(
  loc: { hostname?: string } | undefined = typeof window !== "undefined" ? window.location : undefined,
  ogb: { ownPage?: boolean; remoteClient?: { active?: boolean } } | undefined =
    typeof window !== "undefined" ? window.ogb : undefined,
): boolean {
  if (ogb?.remoteClient?.active) return false;
  if (ogb?.ownPage) return true;
  return /^(?:localhost|127\.|\[::1\]|::1$|0:0:0:0:0:0:0:1$)/i.test((loc?.hostname ?? "").trim());
}

export function normalizeFileEntries(raw: unknown, parentPath: string): HerdrFileEntry[] {
  const recObj = raw && typeof raw === "object" ? (raw as Partial<HerdrDirectoryResponse> & { files?: unknown }) : undefined;
  const list = Array.isArray(raw) ? raw : Array.isArray(recObj?.entries) ? recObj.entries : Array.isArray(recObj?.files) ? recObj.files : [];
  const sep = parentPath.includes("\\") && !parentPath.startsWith("/") ? "\\" : "/";
  const base = parentPath.replace(/[\\/]+$/, "");
  return list
    .map((item): HerdrFileEntry | null => {
      if (!item || typeof item !== "object") return null;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name : "";
      if (!name) return null;
      const isDir = Boolean(rec.isDir ?? rec.dir ?? rec.isDirectory);
      const path = typeof rec.path === "string" && rec.path ? rec.path : base ? `${base}${sep}${name}` : name;
      const hidden = typeof rec.hidden === "boolean" ? rec.hidden : name.startsWith(".");
      const size = typeof rec.size === "number" ? rec.size : undefined;
      const gitStatus = typeof rec.gitStatus === "string" ? (rec.gitStatus as HerdrFileEntry["gitStatus"]) : undefined;
      return { name, path, isDir, hidden, ...(size !== undefined ? { size } : {}), ...(gitStatus ? { gitStatus } : {}) };
    })
    .filter((e): e is HerdrFileEntry => e !== null)
    .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
}

function normalizeGitStatus(raw: unknown): HerdrGitStatusResponse {
  if (!raw || typeof raw !== "object") return { isRepo: true, changes: [] };
  const rec = raw as Record<string, unknown>;
  const rawList = Array.isArray(rec.changes) ? rec.changes : Array.isArray(rec.files) ? rec.files : [];
  const changes: HerdrGitChange[] = rawList
    .map((item): HerdrGitChange | null => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const path = typeof row.path === "string" ? row.path : "";
      if (!path) return null;
      const status = (typeof row.status === "string" && row.status.trim() ? row.status.trim()[0]! : "M") as HerdrGitChange["status"];
      return {
        path, status, staged: Boolean(row.staged), untracked: Boolean(row.untracked || status === "?"),
        additions: typeof row.additions === "number" ? row.additions : 0,
        deletions: typeof row.deletions === "number" ? row.deletions : 0,
        ...(typeof row.binary === "boolean" ? { binary: row.binary } : {}),
      };
    })
    .filter((c): c is HerdrGitChange => c !== null);
  return {
    isRepo: rec.isRepo !== false, branch: typeof rec.branch === "string" ? rec.branch : undefined,
    detached: Boolean(rec.detached), ahead: typeof rec.ahead === "number" ? rec.ahead : undefined,
    behind: typeof rec.behind === "number" ? rec.behind : undefined, changes,
  };
}

export function statusBadgeTone(status: string): { code: string; className: string } {
  const upper = status.trim().toUpperCase();
  if (upper.includes("?") || upper.includes("U")) return { code: "?", className: "text-ink-tertiary" };
  if (upper.startsWith("A")) return { code: "A", className: "text-success" };
  if (upper.startsWith("D")) return { code: "D", className: "text-danger" };
  return { code: upper[0] || "M", className: "text-warning" };
}

export interface HerdrSideInspectorProps {
  mode: HerdrInspectorMode; cwd?: string | null; spaceName?: string | null; machine?: ExternalAgentMachine | string | null;
  activeFilePath?: string | null; activeDiffPath?: string | null;
  onOpenFile?: (entry: HerdrFileEntry) => void; onOpenDiff?: (change: HerdrGitChange) => void;
  onModeChange?: (mode: HerdrInspectorMode) => void; onClose?: () => void;
  onCreateWorktree?: (branchName: string) => Promise<void> | void;
  fetchTreeImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<unknown>;
  fetchChangesImpl?: (params: { cwd: string; machine?: string }) => Promise<unknown>;
  className?: string;
}

export function HerdrSideInspector({
  mode, cwd, spaceName, machine, activeFilePath, activeDiffPath, onOpenFile, onOpenDiff,
  onClose, onCreateWorktree, fetchTreeImpl, fetchChangesImpl, className,
}: HerdrSideInspectorProps) {
  const rootPath = (cwd ?? "").trim();
  const machineParam = machine ? String(machine) : undefined;
  const headerSubLabel = spaceName?.trim() || "";

  const [filterText, setFilterText] = useState("");
  const [changesFilter, setChangesFilter] = useState("");
  const [showHidden, setShowHidden] = useState(true);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [dirMap, setDirMap] = useState<Record<string, HerdrFileEntry[]>>({});
  const [loadingTree, setLoadingTree] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [gitStatus, setGitStatus] = useState<HerdrGitStatusResponse>({ isRepo: true, changes: [] });
  const [loadingGit, setLoadingGit] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState("");
  const [creatingWorktree, setCreatingWorktree] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; relPath: string; entry?: HerdrFileEntry; change?: HerdrGitChange } | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCtxMenu(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);

  const openItemContextMenu = (e: ReactMouseEvent<HTMLElement>, relPath: string, extra?: { entry?: HerdrFileEntry; change?: HerdrGitChange }) => {
    e.preventDefault();
    e.stopPropagation();
    const maxW = typeof window !== "undefined" ? window.innerWidth - 224 : 1000;
    const maxH = typeof window !== "undefined" ? window.innerHeight - 172 : 700;
    setCtxMenu({ x: Math.max(8, Math.min(e.clientX, maxW)), y: Math.max(8, Math.min(e.clientY, maxH)), relPath, ...extra });
  };

  const handleRevealInExplorer = async (relPath: string) => {
    setCtxMenu(null);
    if (!rootPath) return;
    await api("/api/external-agents/fs/reveal", {
      method: "POST", body: JSON.stringify({ machine: machineParam, cwd: rootPath, path: relPath }),
    }).catch(() => {});
  };

  const loadDir = useCallback(async (dirPath: string) => {
    if (!rootPath) return;
    const query = buildFsTreeSearchParams(rootPath, dirPath, machineParam);
    const raw = fetchTreeImpl
      ? await fetchTreeImpl({ cwd: rootPath, path: dirPath, machine: machineParam })
      : await api(`/api/external-agents/fs/tree?${query.toString()}`, { background: true });
    setDirMap((prev) => ({ ...prev, [dirPath]: normalizeFileEntries(raw, dirPath) }));
  }, [rootPath, machineParam, fetchTreeImpl]);

  const refreshRootTree = useCallback(async () => {
    if (!rootPath) return;
    setLoadingTree(true);
    setTreeError(null);
    try { await loadDir(""); }
    catch (err) { setTreeError(err instanceof Error ? err.message : t("files.failed")); }
    finally { setLoadingTree(false); }
  }, [rootPath, loadDir]);

  const refreshGitChanges = useCallback(async () => {
    if (!rootPath) return;
    setLoadingGit(true);
    setGitError(null);
    try {
      const query = new URLSearchParams({ cwd: rootPath, ...(machineParam ? { machine: machineParam } : {}) });
      const raw = fetchChangesImpl
        ? await fetchChangesImpl({ cwd: rootPath, machine: machineParam })
        : await api(`/api/external-agents/git/changes?${query.toString()}`, { background: true });
      setGitStatus(normalizeGitStatus(raw));
    } catch (err) { setGitError(err instanceof Error ? err.message : t("files.failed")); }
    finally { setLoadingGit(false); }
  }, [rootPath, machineParam, fetchChangesImpl]);

  useEffect(() => {
    setExpandedDirs(new Set());
    setDirMap({});
    setChangesFilter("");
    if (!rootPath) return;
    if (mode === "files") void refreshRootTree();
    else void refreshGitChanges();
  }, [rootPath, machineParam, mode, refreshRootTree, refreshGitChanges]);

  const toggleDirectory = async (entry: HerdrFileEntry) => {
    const next = new Set(expandedDirs);
    if (next.has(entry.path)) { next.delete(entry.path); setExpandedDirs(next); return; }
    next.add(entry.path);
    setExpandedDirs(next);
    if (!dirMap[entry.path]) {
      try { await loadDir(entry.path); }
      catch (err) { setTreeError(err instanceof Error ? err.message : t("files.failed")); }
    }
  };

  const handleSubmitWorktree = async (e: FormEvent) => {
    e.preventDefault();
    const branch = worktreeBranch.trim();
    if (!branch || !onCreateWorktree || creatingWorktree) return;
    setCreatingWorktree(true);
    try { await onCreateWorktree(branch); setWorktreeBranch(""); setWorktreeOpen(false); }
    finally { setCreatingWorktree(false); }
  };

  const needle = filterText.trim().toLowerCase();
  const changesNeedle = changesFilter.trim().toLowerCase();
  const filteredChanges = changesNeedle ? gitStatus.changes.filter((c) => c.path.toLowerCase().includes(changesNeedle)) : gitStatus.changes;

  const renderTreeNodes = (dirPath: string, depth: number) => {
    const entries = (dirMap[dirPath] ?? []).filter((entry) => {
      if (!showHidden && (entry.hidden || entry.name.startsWith("."))) return false;
      return !needle || entry.name.toLowerCase().includes(needle) || entry.isDir;
    });

    return entries.map((entry) => {
      const isExpanded = expandedDirs.has(entry.path);
      const isSelected = !entry.isDir && activeFilePath === entry.path;
      const mark = entry.gitStatus ? statusBadgeTone(entry.gitStatus) : null;
      return (
        <div key={entry.path}>
          <button
            type="button" aria-current={isSelected ? "true" : undefined}
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) e.preventDefault();
              if (entry.isDir) void toggleDirectory(entry);
              else onOpenFile?.(entry);
            }}
            onContextMenu={(e) => openItemContextMenu(e, entry.path, { entry })}
            style={{ paddingInlineStart: `${8 + depth * 14}px` }}
            className={cn("flex h-7 w-full items-center gap-1.5 rounded-md pe-2 text-start text-[13px] leading-[18px] transition-colors duration-[120ms] hover:bg-ink/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none", isSelected ? "bg-raised font-medium text-ink" : "text-ink")}
            title={entry.path}
          >
            {entry.isDir ? (
              <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", isExpanded && "rotate-90 rtl:-rotate-90")} />
            ) : <span className="w-3 shrink-0" aria-hidden="true" />}
            {entry.isDir ? (
              isExpanded ? <FolderOpen size={14} aria-hidden="true" className="shrink-0 text-accent" /> : <Folder size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            ) : CODE_EXT_RE.test(entry.name) ? (
              <FileCode size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            ) : <FileText size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary" />}
            <span className="min-w-0 flex-1 truncate">{entry.name}</span>
            {mark && <span className={cn("shrink-0 font-mono text-[11px] font-semibold", mark.className)}>{mark.code}</span>}
          </button>
          {entry.isDir && isExpanded && renderTreeNodes(entry.path, depth + 1)}
        </div>
      );
    });
  };

  const modeLabel = mode === "files" ? t("externalAgents.herdr.files") : t("externalAgents.herdr.changes");

  return (
    <aside
      data-testid="herdr-side-inspector" aria-label={modeLabel}
      className={cn("flex h-full w-80 shrink-0 flex-col border-s border-edge bg-panel text-ink animate-panel-beside-in motion-reduce:animate-none", className)}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-hairline px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-[13px] font-semibold leading-[18px] text-ink">{modeLabel}</span>
          {mode === "changes" && gitStatus.changes.length > 0 && (
            <span className="shrink-0 rounded-full bg-ink/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums text-ink-secondary">
              {gitStatus.changes.length}
            </span>
          )}
          {headerSubLabel && <span dir="auto" className="min-w-0 truncate text-[12px] leading-4 text-ink-tertiary">{headerSubLabel}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={() => (mode === "files" ? void refreshRootTree() : void refreshGitChanges())} aria-label={t("common.checkAgain")} title={t("common.checkAgain")} className="ui-icon-button size-7 min-h-0 rounded-md p-1">
            <RefreshCw size={14} aria-hidden="true" className={cn((loadingTree || loadingGit) && "animate-spin motion-reduce:animate-none")} />
          </button>
          {onClose && (
            <button type="button" onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className="ui-icon-button size-7 min-h-0 rounded-md p-1">
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {!rootPath ? (
        <div className="flex flex-1 items-center justify-center px-4 text-center text-[13px] leading-[18px] text-ink-tertiary">{t("files.refusal.notAFolderListed")}</div>
      ) : mode === "files" ? (
        <>
          <div className="flex shrink-0 items-center gap-1.5 px-3 py-2">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 text-ink-tertiary" />
              <input
                type="text" dir="auto" value={filterText} onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter files" aria-label="Filter files"
                className="h-8 w-full rounded-lg bg-inset ps-8 pe-2.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              />
            </div>
            <button
              type="button" aria-pressed={showHidden} onClick={() => setShowHidden((v) => !v)}
              aria-label={showHidden ? "Hide hidden files" : "Show hidden files"} title={showHidden ? "Hide hidden files" : "Show hidden files"}
              className={cn("ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1", !showHidden && "text-ink-tertiary")}
            >
              {showHidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
            </button>
            <button type="button" onClick={() => setExpandedDirs(new Set())} aria-label="Collapse folders" title="Collapse folders" className="ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1">
              <ChevronsDownUp size={14} aria-hidden="true" />
            </button>
          </div>
          {treeError && (
            <div role="alert" className="mx-3 mb-2 flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] leading-4 text-danger">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{treeError}</span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{renderTreeNodes("", 0)}</div>
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4">
              <GitBranch size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <span className="truncate font-mono font-medium text-ink">{gitStatus.branch || "HEAD"}</span>
              {gitStatus.detached && <span className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[11px] leading-none text-ink-tertiary">detached</span>}
            </div>
            {onCreateWorktree && (
              <button
                type="button" onClick={() => setWorktreeOpen((v) => !v)}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-ink/[0.06] px-2.5 text-[12px] leading-4 text-ink-secondary transition-colors duration-[120ms] hover:bg-ink/[0.1] hover:text-ink motion-reduce:transition-none"
              >
                <Plus size={12} aria-hidden="true" />
                <span>Worktree</span>
              </button>
            )}
          </div>
          {worktreeOpen && onCreateWorktree && (
            <form onSubmit={(e) => void handleSubmitWorktree(e)} className="flex shrink-0 items-center gap-1.5 border-b border-hairline bg-inset px-3 py-2">
              <input
                type="text" dir="auto" value={worktreeBranch} onChange={(e) => setWorktreeBranch(e.target.value)}
                placeholder="feat/branch-name" aria-label="Worktree branch name"
                className="h-7 min-w-0 flex-1 rounded-lg bg-app px-2.5 font-mono text-[12px] leading-4 text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              />
              <button type="submit" disabled={!worktreeBranch.trim() || creatingWorktree} className="ui-button ui-button-sm ui-button-primary">{t("common.add")}</button>
            </form>
          )}
          {gitStatus.changes.length > 5 && (
            <div className="shrink-0 px-3 pt-2">
              <div className="relative flex items-center">
                <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 text-ink-tertiary" />
                <input
                  type="text" dir="auto" value={changesFilter} onChange={(e) => setChangesFilter(e.target.value)}
                  placeholder="Filter changes" aria-label="Filter changes"
                  className="h-8 w-full rounded-lg bg-inset ps-8 pe-2.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
              </div>
            </div>
          )}
          {gitError && (
            <div role="alert" className="m-3 flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] leading-4 text-danger">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{gitError}</span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {filteredChanges.length === 0 && !loadingGit ? (
              <div className="py-8 text-center text-[13px] leading-[18px] text-ink-tertiary">{t("files.status.synced")}</div>
            ) : (
              filteredChanges.map((change) => {
                const badge = statusBadgeTone(change.status);
                const selected = activeDiffPath === change.path;
                const { basename, tailDir } = splitChangeDisplayPath(change.path);
                return (
                  <button
                    key={`${change.status}:${change.path}`} type="button" aria-current={selected ? "true" : undefined}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey) e.preventDefault();
                      onOpenDiff?.(change);
                    }}
                    onContextMenu={(e) => openItemContextMenu(e, change.path, { change })}
                    className={cn("flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-start text-[13px] leading-[18px] transition-colors duration-[120ms] hover:bg-ink/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none", selected && "bg-raised font-medium text-ink")}
                    title={change.path}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      {CODE_EXT_RE.test(basename) ? <FileCode size={13} aria-hidden="true" className="shrink-0 text-ink-secondary" /> : <FileText size={13} aria-hidden="true" className="shrink-0 text-ink-tertiary" />}
                      <span className="max-w-[136px] shrink-0 truncate font-medium text-ink">{basename}</span>
                      {tailDir && <span dir="ltr" className="min-w-0 flex-1 truncate text-[11.5px] text-ink-tertiary">{tailDir}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                      {change.additions > 0 && <span className="text-success">+{change.additions}</span>}
                      {change.deletions > 0 && <span className="text-danger">-{change.deletions}</span>}
                      <span className={cn("font-semibold", badge.className)}>{badge.code}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}

      {ctxMenu && typeof document !== "undefined" && createPortal(
        <div
          role="menu" style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }} onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[95] min-w-[216px] rounded-xl border border-hairline bg-menu p-1.5 text-[13px] leading-[18px] text-ink shadow-lg"
        >
          {((ctxMenu.entry && !ctxMenu.entry.isDir && onOpenFile) || (ctxMenu.change && onOpenDiff)) && (
            <>
              <button
                type="button" role="menuitem"
                onClick={() => {
                  const snap = ctxMenu;
                  setCtxMenu(null);
                  if (snap.entry && !snap.entry.isDir) onOpenFile?.(snap.entry);
                  else if (snap.change) onOpenDiff?.(snap.change);
                }}
                className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover"
              >
                <Eye size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                <span>预览文件</span>
              </button>
              <div role="separator" className="my-1 border-t border-hairline/60" />
            </>
          )}
          <button type="button" role="menuitem" onClick={() => { void copyText(ctxMenu.relPath); setCtxMenu(null); }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
            <Copy size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            <span>复制相对路径</span>
          </button>
          <button
            type="button" role="menuitem"
            onClick={() => { void copyText(joinWorkspaceAbsolutePath(rootPath, ctxMenu.relPath, machineParam)); setCtxMenu(null); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover"
          >
            <Copy size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            <span>复制绝对路径</span>
          </button>
          {canRevealOnHostClient() && (
            <>
              <div role="separator" className="my-1 border-t border-hairline/60" />
              <button type="button" role="menuitem" onClick={() => void handleRevealInExplorer(ctxMenu.relPath)} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
                <FolderOpen size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                <span>在文件资源管理器中打开</span>
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </aside>
  );
}
