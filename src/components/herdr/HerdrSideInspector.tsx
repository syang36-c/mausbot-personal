import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle, AppWindow, ChevronRight, ChevronsDownUp, Copy, Eye, EyeOff, FolderOpen, GitBranch, Plus, RefreshCw, Search, X,
} from "lucide-react";
import { FileIcon } from "@/components/herdr/FileIcon";
import { cn } from "@/lib/cn";
import { failureText } from "@/lib/failure-text";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useSlow } from "@/lib/use-slow";
import { api } from "@/state/api";
import { KeyboardMenu } from "./KeyboardMenu";
import { openFileReferenceInDefaultApp } from "./UniversalFilePreview";
import type { ExternalAgentMachine } from "../../../shared/external-agents";
import type {
  HerdrDirectoryResponse, HerdrFileEntry, HerdrGitChange, HerdrGitChangeGroup, HerdrGitChangeStatus, HerdrGitStatusResponse,
} from "../../../shared/herdr-workspace-types";

export type HerdrInspectorMode = "files" | "changes";
export type InspectorFileEntry = HerdrFileEntry;
export type InspectorGitChange = HerdrGitChange;
export interface DiffLineRow { kind: "hunk" | "add" | "del" | "ctx" | "meta"; oldLine?: number; newLine?: number; text: string; }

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
      return {
        name, path, isDir, hidden, ...(size !== undefined ? { size } : {}), ...(gitStatus ? { gitStatus } : {}),
        ...(rec.ignored === true ? { ignored: true } : {}),
      };
    })
    .filter((e): e is HerdrFileEntry => e !== null)
    .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
}

const GIT_GROUPS: ReadonlyArray<{ group: HerdrGitChangeGroup; labelKey: LocaleKey }> = [
  { group: "merge", labelKey: "externalAgents.inspector.groupMerge" },
  { group: "index", labelKey: "externalAgents.inspector.groupIndex" },
  { group: "workingTree", labelKey: "externalAgents.inspector.groupWorkingTree" },
];
const GIT_STATUSES = new Set<string>(["M", "A", "D", "R", "C", "T", "U", "!"]);

function normalizeGitStatus(raw: unknown): HerdrGitStatusResponse {
  if (!raw || typeof raw !== "object") return { isRepo: true, changes: [] };
  const rec = raw as Record<string, unknown>;
  const changes: HerdrGitChange[] = (Array.isArray(rec.changes) ? rec.changes : [])
    .map((item): HerdrGitChange | null => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const path = typeof row.path === "string" ? row.path : "";
      const group = GIT_GROUPS.find((g) => g.group === row.group)?.group;
      if (!path || !group || typeof row.status !== "string" || !GIT_STATUSES.has(row.status)) return null;
      return {
        path, group, status: row.status as HerdrGitChangeStatus,
        ...(typeof row.originalPath === "string" ? { originalPath: row.originalPath } : {}),
      };
    })
    .filter((c): c is HerdrGitChange => c !== null);
  return {
    isRepo: rec.isRepo !== false, ...(typeof rec.root === "string" ? { root: rec.root } : {}), branch: typeof rec.branch === "string" ? rec.branch : undefined,
    detached: Boolean(rec.detached), ahead: typeof rec.ahead === "number" ? rec.ahead : undefined,
    behind: typeof rec.behind === "number" ? rec.behind : undefined, changes,
    ...(rec.truncated === true ? { truncated: true } : {}),
  };
}

/** VS Code's Source Control view: its groups in order, each sorted by path, empty ones left out. */
export function groupGitChanges(changes: readonly HerdrGitChange[]): Array<{ group: HerdrGitChangeGroup; label: string; changes: HerdrGitChange[] }> {
  return GIT_GROUPS
    .map(({ group, labelKey }) => ({
      group, label: t(labelKey),
      changes: changes.filter((c) => c.group === group).sort((a, b) => a.path.localeCompare(b.path)),
    }))
    .filter((g) => g.changes.length > 0);
}

export interface GitChangeTreeNode {
  /** One segment, or several joined by `/` where VS Code compacts a chain of single-folder folders. */
  name: string;
  path: string;
  change?: HerdrGitChange;
  children: GitChangeTreeNode[];
}

/** VS Code's Source Control tree view: folders first, then files, each by name; single-child folder chains compacted. */
export function buildGitChangeTree(changes: readonly HerdrGitChange[]): GitChangeTreeNode[] {
  const root: GitChangeTreeNode = { name: "", path: "", children: [] };
  for (const change of changes) {
    const segments = change.path.replace(/\\/g, "/").split("/");
    let node = root;
    segments.forEach((segment, i) => {
      const path = segments.slice(0, i + 1).join("/");
      const leaf = i === segments.length - 1;
      let next = node.children.find((c) => c.name === segment && !c.change === !leaf);
      if (!next) node.children.push(next = { name: segment, path, children: [] });
      if (leaf) next.change = change;
      node = next;
    });
  }
  const finish = (node: GitChangeTreeNode): GitChangeTreeNode => {
    let current = node;
    while (!current.change && current.children.length === 1 && !current.children[0]!.change) {
      const only = current.children[0]!;
      current = { ...only, name: `${current.name}/${only.name}` };
    }
    const children = current.children.map(finish)
      .sort((a, b) => (!a.change !== !b.change ? (a.change ? 1 : -1) : a.name.localeCompare(b.name)));
    return { ...current, children };
  };
  return root.children.map(finish).sort((a, b) => (!a.change !== !b.change ? (a.change ? 1 : -1) : a.name.localeCompare(b.name)));
}

function firstChangeIn(node: GitChangeTreeNode): HerdrGitChange | undefined {
  return node.change ?? node.children.map(firstChangeIn).find(Boolean);
}

/** VS Code's tree metrics: 22px rows, 8px per level, a 16px twistie before the icon. */
const TREE_INDENT = 8;
const treeIndent = (depth: number) => 4 + depth * TREE_INDENT;

function TreeRow({
  depth, isDir, expanded, name, tone, tintName = true, mark, dim, strike, selected, picked, title, onClick, onContextMenu,
}: {
  /** `tintName`: the explorer colours the name too; Source Control colours only the letter. */
  depth: number; isDir: boolean; expanded?: boolean; name: string; tone?: string | null; tintName?: boolean; mark?: string; dim?: boolean; strike?: boolean;
  selected?: boolean; picked?: boolean; title: string; onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void; onContextMenu: (e: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const iconName = name.slice(name.lastIndexOf("/") + 1);
  return (
    <button
      type="button" aria-current={selected ? "true" : undefined} aria-selected={picked === undefined ? undefined : picked} aria-expanded={isDir ? Boolean(expanded) : undefined}
      onClick={onClick} onContextMenu={onContextMenu} title={title}
      style={{ paddingInlineStart: `${treeIndent(depth)}px` }}
      className={cn("flex h-[22px] w-full items-center pe-3 text-start text-[13px] leading-[22px] hover:bg-ink/[0.06] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus", selected || picked ? "bg-raised text-ink" : "text-ink")}
    >
      <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
        {isDir && <ChevronRight size={14} className={cn("text-ink-secondary rtl:-scale-x-100", expanded && "rotate-90 rtl:-rotate-90")} />}
      </span>
      <FileIcon name={iconName} isDir={isDir} expanded={expanded} className="me-1.5" />
      <span className={cn("min-w-0 flex-1 truncate", (tintName && tone) || (dim && "text-ink-tertiary"), strike && "line-through")}>{name}</span>
      {mark && <span className={cn("ms-2 w-3 shrink-0 text-center font-mono text-[11px] font-semibold", tone)}>{mark}</span>}
    </button>
  );
}

function TreeChildren({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <div className="relative">
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-ink/[0.1]" style={{ insetInlineStart: `${treeIndent(depth) + 8}px` }} />
      {children}
    </div>
  );
}

/** Text colour for a git letter, after VS Code's gitDecoration colours. */
export function statusBadgeTone(status: HerdrGitChangeStatus): string {
  if (status === "A" || status === "U") return "text-success";
  if (status === "D" || status === "!") return "text-danger";
  if (status === "R" || status === "C") return "text-accent-text";
  return "text-warning";
}

interface DirectoryListing {
  entries?: HerdrFileEntry[];
  clipped?: boolean;
  state: "ready" | "failed" | symbol;
}

export interface HerdrSideInspectorProps {
  mode: HerdrInspectorMode; cwd?: string | null; spaceName?: string | null; machine?: ExternalAgentMachine | string | null;
  activeFilePath?: string | null;
  /** `<group>:<path>` of the diff open in the viewer. */
  activeDiffKey?: string | null;
  onOpenFile?: (entry: HerdrFileEntry) => void; onOpenDiff?: (change: HerdrGitChange) => void;
  onModeChange?: (mode: HerdrInspectorMode) => void; onClose?: () => void;
  onCreateWorktree?: (branchName: string) => Promise<void> | void;
  fetchTreeImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<unknown>;
  fetchChangesImpl?: (params: { cwd: string; machine?: string }) => Promise<unknown>;
  className?: string;
}

export function HerdrSideInspector({
  mode, cwd, spaceName, machine, activeFilePath, activeDiffKey, onOpenFile, onOpenDiff,
  onClose, onCreateWorktree, fetchTreeImpl, fetchChangesImpl, className,
}: HerdrSideInspectorProps) {
  const rootPath = (cwd ?? "").trim();
  const rootPathRef = useRef(rootPath);
  rootPathRef.current = rootPath;
  const machineParam = machine ? String(machine) : undefined;
  const headerSubLabel = spaceName?.trim() || "";

  const [filterText, setFilterText] = useState("");
  const [changesFilter, setChangesFilter] = useState("");
  const [showHidden, setShowHidden] = useState(true);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<HerdrGitChangeGroup>>(() => new Set());
  /** `<group>:<folder path>` of folders opened in the Changes tree; an agent's run can change hundreds of files, so they start closed. */
  const [expandedChangeDirs, setExpandedChangeDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [dirMap, setDirMap] = useState(() => new Map<string, DirectoryListing>());
  const loadingTree = [...dirMap.values()].some((dir) => typeof dir.state === "symbol");
  const [treeError, setTreeError] = useState<string | null>(null);
  const [gitStatus, setGitStatus] = useState<HerdrGitStatusResponse>({ isRepo: true, changes: [] });
  const [loadingGit, setLoadingGit] = useState(mode === "changes");
  const [gitError, setGitError] = useState<string | null>(null);
  const slow = useSlow(loadingTree || loadingGit);
  /** Ends what is still being read for a folder or list that is no longer shown. */
  const left = useRef(new AbortController());
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState("");
  const [creatingWorktree, setCreatingWorktree] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; relPath: string; entry?: HerdrFileEntry; change?: HerdrGitChange; paths?: string[] } | null>(null);
  /** Files picked in the tree with Shift or Ctrl, in tree order; the right-click menu copies all of their paths. */
  const [picked, setPicked] = useState<string[]>([]);
  const pickAnchor = useRef<string | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCtxMenu(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);

  const openItemContextMenu = (e: ReactMouseEvent<HTMLElement>, relPath: string, extra?: { entry?: HerdrFileEntry; change?: HerdrGitChange; paths?: string[] }) => {
    e.preventDefault();
    e.stopPropagation();
    const maxW = typeof window !== "undefined" ? window.innerWidth - 224 : 1000;
    const maxH = typeof window !== "undefined" ? window.innerHeight - 172 : 700;
    setCtxMenu({ x: Math.max(8, Math.min(e.clientX, maxW)), y: Math.max(8, Math.min(e.clientY, maxH)), relPath, ...extra });
  };

  // A change's path is relative to its Git root, which may sit above the folder the pane runs in.
  const actionRoot = mode === "changes" ? gitStatus.root ?? rootPath : rootPath;

  const handleRevealInExplorer = async (relPath: string) => {
    setCtxMenu(null);
    if (!actionRoot) return;
    await api("/api/external-agents/fs/reveal", {
      method: "POST", body: JSON.stringify({ machine: machineParam, cwd: actionRoot, path: relPath }),
    }).catch((err: unknown) => (mode === "files" ? setTreeError : setGitError)(failureText(err)));
  };

  const openInDefaultApp = (relPath: string) => {
    setCtxMenu(null);
    void openFileReferenceInDefaultApp(relPath, { cwd: actionRoot, machine: machineParam });
  };

  const loadDir = useCallback(async (dirPath: string) => {
    if (!rootPath) return;
    const request = Symbol();
    setDirMap((prev) => new Map(prev).set(dirPath, { ...prev.get(dirPath), state: request }));
    const query = buildFsTreeSearchParams(rootPath, dirPath, machineParam);
    try {
      const raw = fetchTreeImpl
        ? await fetchTreeImpl({ cwd: rootPath, path: dirPath, machine: machineParam })
        : await api(`/api/external-agents/fs/tree?${query.toString()}`, { background: true, signal: left.current.signal });
      const entries = normalizeFileEntries(raw, dirPath);
      const clipped = (raw as { truncated?: unknown } | null)?.truncated === true;
      setDirMap((prev) => prev.get(dirPath)?.state === request
        ? new Map(prev).set(dirPath, { entries, clipped, state: "ready" }) : prev);
    } catch {
      setDirMap((prev) => prev.get(dirPath)?.state === request
        ? new Map(prev).set(dirPath, { ...prev.get(dirPath), state: "failed" }) : prev);
    }
  }, [rootPath, machineParam, fetchTreeImpl]);

  const refreshRootTree = useCallback((openDirs: Iterable<string> = []) => {
    setTreeError(null);
    void loadDir("");
    for (const dir of openDirs) void loadDir(dir);
  }, [loadDir]);

  const refreshGitChanges = useCallback(async () => {
    if (!rootPath) return;
    setLoadingGit(true);
    setGitError(null);
    const { signal } = left.current;
    try {
      const query = new URLSearchParams({ cwd: rootPath, ...(machineParam ? { machine: machineParam } : {}) });
      const raw = fetchChangesImpl
        ? await fetchChangesImpl({ cwd: rootPath, machine: machineParam })
        : await api(`/api/external-agents/git/changes?${query.toString()}`, { background: true, signal });
      if (rootPathRef.current === rootPath) setGitStatus(normalizeGitStatus(raw));
    } catch (err) { if (!signal.aborted) setGitError(failureText(err)); }
    finally { if (!signal.aborted) setLoadingGit(false); }
  }, [rootPath, machineParam, fetchChangesImpl]);

  useEffect(() => {
    setExpandedDirs(new Set());
    setDirMap(new Map());
    setGitStatus({ isRepo: true, changes: [] });
    setChangesFilter("");
    setLoadingGit(false);
    if (!rootPath) return;
    const mine = left.current = new AbortController();
    if (mode === "files") refreshRootTree();
    else void refreshGitChanges();
    return () => mine.abort();
  }, [rootPath, machineParam, mode, refreshRootTree, refreshGitChanges]);

  const toggleDirectory = (entry: HerdrFileEntry) => {
    const next = new Set(expandedDirs);
    if (next.has(entry.path)) { next.delete(entry.path); setExpandedDirs(next); return; }
    next.add(entry.path);
    setExpandedDirs(next);
    void loadDir(entry.path);
  };

  const handleSubmitWorktree = async (e: FormEvent) => {
    e.preventDefault();
    const branch = worktreeBranch.trim();
    if (!branch || !onCreateWorktree || creatingWorktree) return;
    setCreatingWorktree(true);
    setGitError(null);
    try { await onCreateWorktree(branch); setWorktreeBranch(""); setWorktreeOpen(false); }
    catch (err) { setGitError(failureText(err)); }
    finally { setCreatingWorktree(false); }
  };

  const needle = filterText.trim().toLowerCase();
  const changesNeedle = changesFilter.trim().toLowerCase();
  const filteredChanges = changesNeedle ? gitStatus.changes.filter((c) => c.path.toLowerCase().includes(changesNeedle)) : gitStatus.changes;

  const filtered = new Map<string, HerdrFileEntry[]>();
  const shownEntries = (dirPath: string): HerdrFileEntry[] => {
    const cached = filtered.get(dirPath);
    if (cached) return cached;
    const entries = (dirMap.get(dirPath)?.entries ?? []).filter((entry) => {
      if (!showHidden && (entry.hidden || entry.name.startsWith("."))) return false;
      if (!needle) return true;
      if (!entry.isDir) return entry.name.toLowerCase().includes(needle);
      if (!expandedDirs.has(entry.path)) return false;
      const child = dirMap.get(entry.path);
      return child?.state !== "ready" || child.clipped || shownEntries(entry.path).length > 0;
    });
    filtered.set(dirPath, entries);
    return entries;
  };
  const shownFiles = (dirPath: string): string[] => shownEntries(dirPath).flatMap((entry) =>
    entry.isDir ? (expandedDirs.has(entry.path) ? shownFiles(entry.path) : []) : [entry.path]);
  const pickFile = (e: ReactMouseEvent, path: string): boolean => {
    if (e.shiftKey && pickAnchor.current) {
      const files = shownFiles("");
      const from = files.indexOf(pickAnchor.current), to = files.indexOf(path);
      if (from >= 0 && to >= 0) { setPicked(files.slice(Math.min(from, to), Math.max(from, to) + 1)); return true; }
    }
    pickAnchor.current = path;
    setPicked([path]);
    return false;
  };

  const renderTreeNodes = (dirPath: string, depth: number): ReactNode => {
    const entries = shownEntries(dirPath);

    const rows = entries.map((entry) => {
      const isExpanded = expandedDirs.has(entry.path);
      const tone = entry.gitStatus ? statusBadgeTone(entry.gitStatus) : null;
      return (
        <div key={entry.path}>
          <TreeRow
            depth={depth} isDir={entry.isDir} expanded={isExpanded} name={entry.name} tone={tone} dim={entry.ignored}
            mark={entry.gitStatus ? (entry.isDir ? "•" : entry.gitStatus) : undefined} strike={entry.gitStatus === "D"}
            selected={!entry.isDir && activeFilePath === entry.path} picked={entry.isDir ? undefined : picked.includes(entry.path)} title={entry.path}
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) { e.preventDefault(); openInDefaultApp(entry.path); return; }
              if (entry.isDir) toggleDirectory(entry);
              else if (!pickFile(e, entry.path)) onOpenFile?.(entry);
            }}
            onContextMenu={(e) => {
              const several = !entry.isDir && picked.length > 1 && picked.includes(entry.path);
              if (!several && !entry.isDir) { pickAnchor.current = entry.path; setPicked([entry.path]); }
              openItemContextMenu(e, entry.path, several ? { entry, paths: picked } : { entry });
            }}
          />
          {entry.isDir && isExpanded && <TreeChildren depth={depth}>{renderTreeNodes(entry.path, depth + 1)}</TreeChildren>}
        </div>
      );
    });
    const dir = dirMap.get(dirPath);
    const indent = { paddingInlineStart: `${treeIndent(depth) + 16}px` };
    const message = !dir || typeof dir.state === "symbol" ? t(slow ? "externalAgents.stillWaiting" : "externalAgents.inspector.reading")
      : dir.state === "failed" ? t(dir.entries ? "externalAgents.inspector.notUpdated" : "externalAgents.inspector.readFailed")
      : entries.length ? null
      : needle ? t("externalAgents.inspector.noExpandedMatches")
      : dir.entries?.length ? t("externalAgents.inspector.noMatches") : t("externalAgents.inspector.emptyFolder");
    return (
      <>
        {message && (
          <p role={dir?.state === "failed" ? "alert" : "status"} style={indent} className="py-1 pe-3 text-[12px] text-ink-secondary">
            {message}
            {dir?.state === "failed" && <> · <button type="button" onClick={() => void loadDir(dirPath)} className="text-accent underline underline-offset-2">{t("chat.retry")}</button></>}
          </p>
        )}
        {rows}
        {dir?.clipped && <p role="status" style={indent} className="py-1 pe-3 text-[12px] leading-4 text-ink-tertiary">{t("externalAgents.inspector.filesTruncated")}</p>}
      </>
    );
  };

  const renderChangeNodes = (group: HerdrGitChangeGroup, nodes: GitChangeTreeNode[], depth: number): ReactNode => nodes.map((node) => {
    const change = node.change;
    if (change) {
      const tone = statusBadgeTone(change.status);
      return (
        <TreeRow
          key={node.path} depth={depth} isDir={false} name={node.name} mark={change.status} tone={tone} tintName={false} strike={change.status === "D"}
          selected={activeDiffKey === `${change.group}:${change.path}`}
          title={change.originalPath ? `${change.originalPath} → ${change.path}` : change.path}
          onClick={(e) => {
            if ((e.ctrlKey || e.metaKey) && change.status !== "D") { e.preventDefault(); openInDefaultApp(change.path); return; }
            onOpenDiff?.(change);
          }}
          onContextMenu={(e) => openItemContextMenu(e, change.path, { change })}
        />
      );
    }
    const key = `${group}:${node.path}`;
    const expanded = expandedChangeDirs.has(key);
    const inner = firstChangeIn(node);
    return (
      <div key={node.path}>
        <TreeRow
          depth={depth} isDir expanded={expanded} name={node.name} title={node.path}
          mark="•" tone={inner ? statusBadgeTone(inner.status) : null} tintName={false}
          onClick={() => setExpandedChangeDirs((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
          })}
          onContextMenu={(e) => openItemContextMenu(e, node.path)}
        />
        {expanded && <TreeChildren depth={depth}>{renderChangeNodes(group, node.children, depth + 1)}</TreeChildren>}
      </div>
    );
  });

  const modeLabel = mode === "files" ? t("externalAgents.herdr.files") : t("externalAgents.herdr.changes");

  return (
    <aside
      data-testid="herdr-side-inspector" aria-label={modeLabel}
      className={cn("touch-room flex h-full w-80 shrink-0 flex-col max-md:absolute max-md:inset-0 max-md:z-10 max-md:w-full border-s border-edge bg-panel text-ink animate-panel-beside-in motion-reduce:animate-none", className)}
    >
      <div className="flex h-10 touch:h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline px-3">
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
          <button type="button" onClick={() => (mode === "files" ? refreshRootTree(expandedDirs) : void refreshGitChanges())} aria-label={t("common.checkAgain")} title={t("common.checkAgain")} className="ui-icon-button size-7 min-h-0 rounded-md p-1">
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
                placeholder={t("externalAgents.inspector.filterFiles")} aria-label={t("externalAgents.inspector.filterFiles")}
                className="h-8 w-full rounded-lg bg-inset ps-8 pe-2.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              />
            </div>
            <button
              type="button" aria-pressed={showHidden} onClick={() => setShowHidden((v) => !v)}
              aria-label={t(showHidden ? "externalAgents.inspector.hideHidden" : "externalAgents.inspector.showHidden")} title={t(showHidden ? "externalAgents.inspector.hideHidden" : "externalAgents.inspector.showHidden")}
              className={cn("ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1", !showHidden && "text-ink-tertiary")}
            >
              {showHidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
            </button>
            <button type="button" onClick={() => setExpandedDirs(new Set())} aria-label={t("externalAgents.inspector.collapseFolders")} title={t("externalAgents.inspector.collapseFolders")} className="ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1">
              <ChevronsDownUp size={14} aria-hidden="true" />
            </button>
          </div>
          {treeError && (
            <div role="alert" className="mx-3 mb-2 flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] leading-4 text-danger">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{treeError}</span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto pb-2">{renderTreeNodes("", 0)}</div>
        </>
      ) : !gitStatus.isRepo ? (
        <div className="flex flex-1 items-center justify-center px-4 text-center text-[13px] leading-[18px] text-ink-tertiary">{t("externalAgents.inspector.notRepo")}</div>
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4">
              <GitBranch size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <span className="truncate font-mono font-medium text-ink">{gitStatus.branch || "HEAD"}</span>
              {gitStatus.detached && <span className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[11px] leading-none text-ink-tertiary">{t("externalAgents.herdr.detached")}</span>}
            </div>
            {onCreateWorktree && (
              <button
                type="button" onClick={() => setWorktreeOpen((v) => !v)}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-ink/[0.06] px-2.5 text-[12px] leading-4 text-ink-secondary transition-colors duration-[120ms] hover:bg-ink/[0.1] hover:text-ink motion-reduce:transition-none"
              >
                <Plus size={12} aria-hidden="true" />
                <span>{t("externalAgents.inspector.worktree")}</span>
              </button>
            )}
          </div>
          {worktreeOpen && onCreateWorktree && (
            <form onSubmit={(e) => void handleSubmitWorktree(e)} className="flex shrink-0 items-center gap-1.5 border-b border-hairline bg-inset px-3 py-2">
              <input
                type="text" dir="auto" value={worktreeBranch} onChange={(e) => setWorktreeBranch(e.target.value)}
                placeholder="feat/branch-name" aria-label={t("externalAgents.inspector.worktreeBranch")}
                className="h-7 min-w-0 flex-1 rounded-lg bg-app px-2.5 font-mono text-[12px] leading-4 text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              />
              <button type="submit" disabled={!worktreeBranch.trim() || creatingWorktree} className="ui-button ui-button-sm ui-button-primary">{t("common.add")}</button>
            </form>
          )}
          {(gitStatus.changes.length > 5 || changesFilter) && (
            <div className="shrink-0 px-3 pt-2">
              <div className="relative flex items-center">
                <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 text-ink-tertiary" />
                <input
                  type="text" dir="auto" value={changesFilter} onChange={(e) => setChangesFilter(e.target.value)}
                  placeholder={t("externalAgents.inspector.filterChanges")} aria-label={t("externalAgents.inspector.filterChanges")}
                  className="h-8 w-full rounded-lg bg-inset ps-8 pe-2.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
              </div>
            </div>
          )}
          {gitError && (
            <div role="alert" className="m-3 flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] leading-4 text-danger">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{gitError}</span>
              <button type="button" onClick={() => void refreshGitChanges()} className="shrink-0 underline underline-offset-2">{t("chat.retry")}</button>
            </div>
          )}
          {gitStatus.truncated && (
            <div role="status" className="shrink-0 border-b border-hairline bg-warning/10 px-3 py-1.5 text-[12px] leading-4 text-ink-secondary">{t("externalAgents.inspector.changesTruncated")}</div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto py-2">
            {loadingGit && gitStatus.changes.length === 0 ? (
              <div role="status" className="py-8 text-center text-[13px] leading-[18px] text-ink-tertiary">{t(slow ? "externalAgents.stillWaiting" : "externalAgents.inspector.reading")}</div>
            ) : filteredChanges.length === 0 && !loadingGit && !gitError ? (
              <div className="py-8 text-center text-[13px] leading-[18px] text-ink-tertiary">{t(gitStatus.changes.length ? "externalAgents.inspector.noMatches" : "externalAgents.inspector.noChanges")}</div>
            ) : (
              groupGitChanges(filteredChanges).map(({ group, label, changes }) => {
                const collapsed = collapsedGroups.has(group);
                return (
                  <section key={group} data-git-group={group}>
                    <button
                      type="button" aria-expanded={!collapsed}
                      onClick={() => setCollapsedGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(group)) next.delete(group); else next.add(group);
                        return next;
                      })}
                      style={{ paddingInlineStart: `${treeIndent(0)}px` }}
                      className="flex h-[22px] w-full items-center gap-1.5 pe-3 text-start text-[12px] font-semibold leading-[22px] text-ink-secondary hover:bg-ink/[0.06] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus"
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
                        <ChevronRight size={14} className={cn("text-ink-secondary rtl:-scale-x-100", !collapsed && "rotate-90 rtl:-rotate-90")} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      <span className="shrink-0 rounded-full bg-ink/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums">{changes.length}</span>
                    </button>
                    {!collapsed && renderChangeNodes(group, buildGitChangeTree(changes), 1)}
                  </section>
                );
              })
            )}
          </div>
        </>
      )}

      {ctxMenu && typeof document !== "undefined" && createPortal(
        <KeyboardMenu
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
          className="fixed z-[95] min-w-[216px] rounded-xl border border-hairline bg-menu p-1.5 text-[13px] leading-[18px] text-ink shadow-lg"
        >
          {!ctxMenu.paths && ((ctxMenu.entry && !ctxMenu.entry.isDir && onOpenFile) || (ctxMenu.change && onOpenDiff)) && (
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
                <span className="flex-1">{ctxMenu.change ? t("externalAgents.inspector.viewChange") : t("externalAgents.inspector.previewFile")}</span>
                <span className="font-mono text-[11px] text-ink-tertiary">{t("externalAgents.inspector.click")}</span>
              </button>
              <div role="separator" className="my-1 border-t border-hairline/60" />
            </>
          )}
          <button type="button" role="menuitem" onClick={() => { void copyText((ctxMenu.paths ?? [ctxMenu.relPath]).join("\n")); setCtxMenu(null); }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
            <Copy size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            <span>{ctxMenu.paths ? t("externalAgents.inspector.copyRelativeMany", { count: ctxMenu.paths.length }) : t("externalAgents.inspector.copyRelative")}</span>
          </button>
          <button
            type="button" role="menuitem"
            onClick={() => { void copyText((ctxMenu.paths ?? [ctxMenu.relPath]).map((path) => joinWorkspaceAbsolutePath(actionRoot, path, machineParam)).join("\n")); setCtxMenu(null); }}
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover"
          >
            <Copy size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            <span>{ctxMenu.paths ? t("externalAgents.inspector.copyAbsoluteMany", { count: ctxMenu.paths.length }) : t("externalAgents.inspector.copyAbsolute")}</span>
          </button>
          {!ctxMenu.paths && canRevealOnHostClient() && (
            <>
              <div role="separator" className="my-1 border-t border-hairline/60" />
              {ctxMenu.change?.status !== "D" && (
                <button type="button" role="menuitem" onClick={() => openInDefaultApp(ctxMenu.relPath)} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
                  <AppWindow size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                  <span className="flex-1">{t("externalAgents.inspector.openDefault")}</span>
                  <span className="font-mono text-[11px] text-ink-tertiary">{t("externalAgents.inspector.ctrlClick")}</span>
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => void handleRevealInExplorer(ctxMenu.relPath)} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-start hover:bg-menu-hover">
                <FolderOpen size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                <span>{t("externalAgents.inspector.showInExplorer")}</span>
              </button>
            </>
          )}
        </KeyboardMenu>,
        document.body,
      )}
    </aside>
  );
}
