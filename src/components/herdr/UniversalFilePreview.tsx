import {
  createContext, useContext, useEffect, useRef, useSyncExternalStore,
  type ComponentProps, type MouseEvent as ReactMouseEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AppWindow, Copy, Eye, FileText, FolderOpen, Loader2 } from "lucide-react";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { api } from "@/state/api";
import type { HerdrRevealResponse } from "../../../shared/herdr-workspace-types";
import { hasDocDraft, HerdrDocumentViewer, type WorkspaceDocItem } from "./HerdrDocumentViewer";
import { canRevealOnHostClient } from "./HerdrSideInspector";
import { KeyboardMenu } from "./KeyboardMenu";

export interface ResolvedWorkspaceFile {
  ok: boolean;
  found: boolean;
  isDir: boolean;
  machine: string;
  cwd: string;
  path: string;
  absolutePath: string;
  hostPath?: string;
  title: string;
  line?: number;
  endLine?: number;
}

export interface WorkspaceFileContextValue {
  enabled?: boolean;
  cwd?: string | null;
  machine?: string | null;
  threadId?: string;
  onOpenInWorkbench?: (doc: WorkspaceDocItem) => void;
}

export const WorkspaceFileContext = createContext<WorkspaceFileContextValue>({});

export function useWorkspaceFileContext(): WorkspaceFileContextValue {
  return useContext(WorkspaceFileContext);
}

const KNOWN_FILE_EXTENSIONS = new Set([
  "md", "mdx", "markdown", "txt", "log", "rst", "adoc",
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts",
  "py", "pyi", "ipynb", "rs", "go", "java", "kt", "swift",
  "c", "h", "cpp", "hpp", "cc", "cs", "rb", "php", "lua", "r", "jl", "zig",
  "sh", "bash", "zsh", "ps1", "psm1", "cmd", "bat",
  "json", "jsonc", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "lock", "xml", "plist",
  "csv", "tsv", "parquet", "sql", "sqlite",
  "html", "htm", "css", "scss", "less", "svg",
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif",
  "pdf", "mp3", "wav", "ogg", "m4a", "mp4", "webm", "mov",
  "step", "stp", "iges", "igs", "stl", "obj", "gltf", "glb", "dxf", "dwg", "scad", "fcstd", "urdf", "xacro", "sdf", "mjcf",
  "tex", "bib", "docx", "xlsx", "pptx", "zip", "tar", "gz", "wasm", "proto", "graphql", "prisma",
]);

const EXACT_SPECIAL_FILENAMES = new Set([
  "dockerfile", "makefile", "cmakelists.txt", ".gitignore", ".dockerignore", ".env", ".env.local", ".env.example",
]);

const NON_FILE_SCHEME_RE = /^(?:https?|mailto|tel|javascript|data|wss?|obsidian|openmausbot|conversation|about|blob|chrome):/i;
const VERSION_OR_IP_RE = /^v?\d+(?:\.\d+)+$/i;

export function stripFileReferenceAnchor(raw: string): string {
  return raw.trim().replace(/(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+|-\d+)?|(?:::\w+)+)$/i, "").trim();
}

/**
 * Pure detector for WSL (`/home/...`, `/tmp/...`, `/mnt/...`, `~/...`), Windows (`C:\...`, `\\wsl.localhost\...`),
 * `file://` URLs, and relative/bare filenames with real extensions (`SKILL.md`, `project_ledger.py`, `src/foo.tsx:42`).
 */
export function looksLikeFileReference(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 360 || /[\r\n\0]/.test(trimmed)) return false;
  if (trimmed !== raw && /^\s|\s$/.test(raw)) return false;
  if (NON_FILE_SCHEME_RE.test(trimmed) || /^www\./i.test(trimmed)) return false;
  if (trimmed.startsWith("-") || trimmed.startsWith("@") || trimmed.startsWith("$")) return false;
  if (/^file:\/\/\S+$/i.test(trimmed)) return true;

  const clean = stripFileReferenceAnchor(trimmed);
  if (!clean || VERSION_OR_IP_RE.test(clean)) return false;
  if (/[*?<>|"`{};()[\]=&]/.test(clean) || /\.\.\d/.test(clean)) return false;

  if (/^[a-zA-Z]:[\\/][^\0<>:"|?*]+$/.test(clean)) return true;
  if (/^\\\\(?:wsl\.localhost|wsl\$|[a-zA-Z0-9._-]+)\\[^\0<>:"|?*]+$/i.test(clean)) return true;
  if (/^\/\/wsl\.localhost\/\S+$/i.test(clean)) return true;
  if (/^(?:~\/|\/(?:home|tmp|mnt|root|etc|var|opt|usr|workspace|repo|app)\/)[^\s<>:"|?*]+$/.test(clean)) return true;

  if (/\s/.test(clean)) return false;
  const normalized = clean.replace(/\\/g, "/").replace(/^(?:\.\/|\.\.\/|\/)+/, "");
  if (!normalized || normalized.endsWith("/") || normalized.includes("..")) return false;
  const segments = normalized.split("/");
  const base = segments.at(-1) ?? "";
  if (!base) return false;
  if (EXACT_SPECIAL_FILENAMES.has(base.toLowerCase())) return true;

  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return false;
  const stem = base.slice(0, dotIdx);
  const ext = base.slice(dotIdx + 1).toLowerCase();
  if (!KNOWN_FILE_EXTENSIONS.has(ext)) return false;
  if (/^\d+$/.test(stem) && segments.length === 1) return false;
  return segments.every((seg) => /^[\w.\-\u4e00-\u9fff]+$/.test(seg));
}

/**
 * A token shaped like a path that looksLikeFileReference cannot confirm from its text alone (`.agents/skills`,
 * `/dev/shm`, `data/cloud.db`): it reads the same as `origin/main` or `/mcp`, so only the file system can tell.
 */
export function isPathCandidate(raw: string): boolean {
  const clean = stripFileReferenceAnchor(raw);
  return clean.length <= 360 && /[\\/]/.test(clean) && !clean.includes("//") && /[A-Za-z\u4e00-\u9fff]/.test(clean)
    && /^(?:[a-zA-Z]:)?[\w.\-@+~\u4e00-\u9fff\\/]+$/.test(clean);
}

const candidateChecks = new Map<string, { at: number; exists: Promise<boolean> }>();
const CANDIDATE_CHECK_TTL_MS = 30_000;

/** Whether a path candidate names something that exists; a hover asks once per path and cwd in 30 s. */
export function pathCandidateExists(raw: string, ctx?: WorkspaceFileContextValue): Promise<boolean> {
  const key = `${ctx?.threadId ?? ""}\0${ctx?.machine ?? ""}\0${ctx?.cwd ?? ""}\0${raw}`;
  const now = Date.now();
  const hit = candidateChecks.get(key);
  if (hit && now - hit.at < CANDIDATE_CHECK_TTL_MS) return hit.exists;
  if (candidateChecks.size > 500) candidateChecks.clear();
  const exists = resolveWorkspaceFileReference(raw, ctx).then((res) => !!res?.found);
  candidateChecks.set(key, { at: now, exists });
  return exists;
}

/** A token shaped like a file reference; only the resolver can tell whether it names one. */
export interface TerminalFileLinkMatch { text: string; startIndex: number; endIndex: number }

const TRIM_PUNCT_CHARS = ",:";
/**
 * Characters no path holds end a token: the ones looksLikeFileReference rejects (so `Read(/tmp/a.png)`,
 * `[a](/tmp/a.md)`, `--out=/tmp/a.md` and `**a.md**` keep their path), quotes, and the full-width punctuation,
 * dashes and arrows Chinese prose runs straight on from a path with.
 */
const TOKEN_RE = /[^\s*?<>|"'`{};()[\]=&，。；：！？、（）《》「」【】“”‘’…—→│]+/g;
/** A path glued to the Chinese word before it (`保存到/tmp/a.md`) starts at its root. */
const CJK_THEN_ROOT_RE = /[\u4e00-\u9fff](?=~\/|\/(?:home|tmp|mnt|root|etc|var|opt|usr|workspace|repo|app)\/|[a-zA-Z]:[\\/])/;

/** Scans a terminal buffer line and extracts file/path tokens with exact 0-based character bounds. */
export function extractTerminalFileLinks(lineText: string): TerminalFileLinkMatch[] {
  if (!lineText || lineText.length > 2_000) return [];
  const matches: TerminalFileLinkMatch[] = [];
  for (const m of lineText.matchAll(TOKEN_RE)) {
    let start = m.index;
    let end = m.index + m[0].length;
    const root = CJK_THEN_ROOT_RE.exec(m[0]);
    if (root) start += root.index + 1;
    while (start < end && TRIM_PUNCT_CHARS.includes(lineText[start]!)) start++;
    // A sentence's full stop is not part of the file name; `..` and `.` stay whole.
    while (end > start && (TRIM_PUNCT_CHARS.includes(lineText[end - 1]!) || (lineText[end - 1] === "." && end - start > 2))) end--;
    if (end <= start) continue;
    const candidate = lineText.slice(start, end);
    if (looksLikeFileReference(candidate) || isPathCandidate(candidate)) matches.push({ text: candidate, startIndex: start, endIndex: end });
  }
  return matches;
}

export interface TerminalWrappedFileLink {
  text: string;
  /** 1-based cell columns, `end` inclusive; `row` indexes the rows given. */
  start: { x: number; row: number };
  end: { x: number; row: number };
}

/** A terminal row's text and the 0-based cell each UTF-16 unit of it sits in: a CJK character covers two cells. */
export interface TerminalRowText { text: string; cells: readonly number[] }

/** A row's last token runs to column `edge` and looks like part of a path, so a CLI may have wrapped it onto the next row. */
function runsOntoNextRow(row: TerminalRowText, next: TerminalRowText, edge: number): boolean {
  const tail = /\S+$/.exec(row.text)?.[0] ?? "";
  const width = (row.cells.at(-1) ?? -1) + 1;
  // A tail already ending in an extension is a whole path that happens to end the row.
  return width >= edge - 2 && /[\\/]/.test(tail) && !/\.[A-Za-z0-9]{1,6}(?::\d+)*$/.test(tail) && /^\s*\S/.test(next.text);
}

/** The cell borders of a table Claude Code draws. */
const TABLE_BORDER = "│";
const hasBorderAt = (row: TerminalRowText, x: number): boolean => row.cells.some((c, i) => c === x && row.text[i] === TABLE_BORDER);

/** The part of a row in cell columns [from, to), trailing blanks dropped. */
function rowColumns(row: TerminalRowText, from: number, to: number): TerminalRowText {
  let text = "";
  const cells: number[] = [];
  row.cells.forEach((x, i) => { if (x >= from && x < to) { text += row.text[i]; cells.push(x); } });
  const end = text.trimEnd().length;
  return { text: text.slice(0, end), cells: cells.slice(0, end) };
}

/**
 * Best effort: file links on terminal row `at`, read together with the rows a CLI hard-wrapped them across. Claude
 * Code breaks a long path at the pane's edge and carries on at the next row's indent; inside a table it breaks it at
 * the cell's right border and carries on in the same cell of the next row.
 */
export function guessWrappedTerminalFileLinks(rows: readonly TerminalRowText[], at: number, cols: number): TerminalWrappedFileLink[] {
  const row = (i: number): TerminalRowText => rows[i] ?? { text: "", cells: [] };
  const borders = row(at).cells.filter((_, i) => row(at).text[i] === TABLE_BORDER);
  const edges = [-1, ...borders, cols];
  return edges.slice(1).flatMap((to, n) => {
    const from = edges[n]! + 1;
    const inCell = (i: number) => (from === 0 || hasBorderAt(row(i), from - 1)) && (to === cols || hasBorderAt(row(i), to));
    const part = (i: number) => rowColumns(row(i), from, to);
    let first = at;
    while (first > 0 && at - first < 3 && inCell(first - 1) && runsOntoNextRow(part(first - 1), part(first), to)) first--;
    let last = at;
    while (last < rows.length - 1 && last - at < 3 && inCell(last + 1) && runsOntoNextRow(part(last), part(last + 1), to)) last++;
    let text = "";
    const cells: Array<{ x: number; row: number }> = [];
    for (let r = first; r <= last; r++) {
      const line = part(r);
      const skip = r === first ? 0 : line.text.length - line.text.trimStart().length;
      for (let i = skip; i < line.text.length; i++) { text += line.text[i]; cells.push({ x: line.cells[i]! + 1, row: r }); }
    }
    return extractTerminalFileLinks(text)
      .map((m) => ({ text: m.text, start: cells[m.startIndex]!, end: cells[m.endIndex - 1]! }))
      .filter((link) => link.start.row <= at && link.end.row >= at);
  });
}

/**
 * The file links on terminal row `at` that open: each one the resolver finds. Text alone can't tell, since a CLI cuts a
 * long path at the pane's edge and a reply writes shorthand such as `a-01/02/03.png`.
 */
export async function findTerminalFileLinks(rows: readonly TerminalRowText[], at: number, cols: number, ctx: WorkspaceFileContextValue): Promise<TerminalWrappedFileLink[]> {
  const found = guessWrappedTerminalFileLinks(rows, at, cols);
  const ok = await Promise.all(found.map((m) => pathCandidateExists(m.text, ctx)));
  return found.filter((_, i) => ok[i]);
}

interface UniversalPreviewState {
  doc: WorkspaceDocItem | null;
  resolvedPath: string | null;
  onOpenInWorkbench?: (doc: WorkspaceDocItem) => void;
  resolving: boolean;
  leave?: { confirm: () => void; cancel: () => void };
  toast: string | null;
  menu: { x: number; y: number; rawRef: string; ctx?: WorkspaceFileContextValue } | null;
}

let state: UniversalPreviewState = { doc: null, resolvedPath: null, resolving: false, toast: null, menu: null };
let request = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(): void { for (const cb of listeners) cb(); }
function setPreviewState(patch: Partial<UniversalPreviewState>): void { state = { ...state, ...patch }; emit(); }

function flashPreviewToast(message: string): void {
  if (toastTimer) clearTimeout(toastTimer);
  setPreviewState({ toast: message });
  toastTimer = setTimeout(() => setPreviewState({ toast: null }), 2_400);
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); };
const getSnapshot = () => state;

export async function resolveWorkspaceFileReference(rawRef: string, ctx?: WorkspaceFileContextValue): Promise<ResolvedWorkspaceFile | null> {
  try {
    return await api<ResolvedWorkspaceFile>("/api/external-agents/fs/resolve", {
      method: "POST",
      body: JSON.stringify({ rawRef: rawRef.trim(), ...(ctx?.cwd ? { cwd: ctx.cwd } : {}), ...(ctx?.machine ? { machine: ctx.machine } : {}), ...(ctx?.threadId ? { threadId: ctx.threadId } : {}) }),
    });
  } catch {
    return null;
  }
}

type PreviewTarget = Pick<UniversalPreviewState, "doc" | "resolvedPath" | "onOpenInWorkbench">;

function changePreview(target: PreviewTarget): void {
  const previous = state.doc;
  const show = () => setPreviewState({ ...target, menu: null, resolving: false, leave: undefined });
  if (!previous || previous.id === target.doc?.id || !hasDocDraft(previous.id)) return show();
  const leave = {
    confirm: () => { if (state.leave === leave) show(); },
    cancel: () => { if (state.leave === leave) setPreviewState({ leave: undefined }); },
  };
  setPreviewState({ leave, menu: null, resolving: false });
}

const closed = { doc: null, resolvedPath: null, onOpenInWorkbench: undefined };

export function closeUniversalFilePreview(): void {
  request++;
  changePreview(closed);
}

export function closeFileReferenceMenu(): void {
  if (state.menu) setPreviewState({ menu: null });
}

async function openReference(rawRef: string, ctx: WorkspaceFileContextValue | undefined, action: "preview" | "reveal" | "open"): Promise<void> {
  const trimmed = rawRef.trim();
  if (!trimmed || state.leave) return;
  const current = ++request;
  setPreviewState({ menu: null, resolving: true, toast: null });
  const res = await resolveWorkspaceFileReference(trimmed, ctx);
  if (current !== request) return;
  setPreviewState({ resolving: false });
  if (!res) return flashPreviewToast(t("fileLink.resolveFailed"));
  if (!res.found) return flashPreviewToast(t("fileLink.notFound", { path: stripFileReferenceAnchor(trimmed) }));

  if (res.isDir || action !== "preview") {
    if (!canRevealOnHostClient()) return flashPreviewToast(res.absolutePath);
    const name = res.title || res.absolutePath;
    const open = action === "open";
    try {
      const out = await api<HerdrRevealResponse>("/api/external-agents/fs/reveal", {
        method: "POST", body: JSON.stringify({ machine: res.machine, cwd: res.cwd, path: res.path, ...(open ? { open: true } : {}) }),
      });
      if (current === request) flashPreviewToast(t(!open || res.isDir ? "fileLink.revealed" : out.opened ? "fileLink.opened" : "fileLink.executable", { name }));
    } catch {
      if (current === request) flashPreviewToast(t("fileLink.openFailed", { name }));
    }
    return;
  }

  const inWorkspace = ctx?.cwd === res.cwd && ctx.machine === res.machine && res.path !== res.absolutePath;
  const doc: WorkspaceDocItem = {
    id: inWorkspace ? `file:${res.machine}:${res.cwd}:${res.path}` : `universal:${res.machine}:${res.absolutePath}`,
    kind: "file",
    path: res.path || res.absolutePath,
    title: res.title || res.absolutePath.split(/[\\/]/).pop() || trimmed,
    cwd: res.cwd || "",
    machine: res.machine,
    ...(res.line ? { location: { line: res.line, endLine: res.endLine } } : {}),
  };
  changePreview({ doc, resolvedPath: res.hostPath || res.absolutePath, onOpenInWorkbench: inWorkspace ? ctx.onOpenInWorkbench : undefined });
}

export function openFileReferencePreview(rawRef: string, ctx?: WorkspaceFileContextValue): Promise<void> {
  return openReference(rawRef, ctx, "preview");
}

export function revealFileReferenceInExplorer(rawRef: string, ctx?: WorkspaceFileContextValue): Promise<void> {
  return openReference(rawRef, ctx, "reveal");
}

export function openFileReferenceInDefaultApp(rawRef: string, ctx?: WorkspaceFileContextValue): Promise<void> {
  return openReference(rawRef, ctx, canRevealOnHostClient() ? "open" : "preview");
}

/** A click on a file reference previews it in the app; Ctrl/Cmd+click opens it in its default program. */
export function openFileReferenceOnClick(rawRef: string, ctx: WorkspaceFileContextValue | undefined, event: { ctrlKey: boolean; metaKey: boolean }): Promise<void> {
  return event.ctrlKey || event.metaKey ? openFileReferenceInDefaultApp(rawRef, ctx) : openFileReferencePreview(rawRef, ctx);
}

const selectingText = () => Boolean(typeof window !== "undefined" && window.getSelection()?.toString());

export function openFileReferenceMenu(clientX: number, clientY: number, rawRef: string, ctx?: WorkspaceFileContextValue): void {
  const maxW = typeof window !== "undefined" ? window.innerWidth - 236 : 1000;
  const maxH = typeof window !== "undefined" ? window.innerHeight - 160 : 700;
  setPreviewState({ menu: { x: Math.max(8, Math.min(clientX, maxW)), y: Math.max(8, Math.min(clientY, maxH)), rawRef: rawRef.trim(), ctx } });
}

/** Inline backtick `code` chip that opens the file it names on click and offers the file menu on right-click. */
export function InlineFileCodeChip({ children }: { children?: ReactNode }) {
  const ctx = useWorkspaceFileContext();
  const text = typeof children === "string"
    ? children
    : Array.isArray(children) && children.length === 1 && typeof children[0] === "string"
      ? children[0]
      : null;

  if (!text || !looksLikeFileReference(text)) {
    return <code dir="ltr" className="ui-code-chip break-words [unicode-bidi:isolate]">{children}</code>;
  }

  return (
    <code
      dir="ltr" data-file-chip={text}
      role="button" tabIndex={0}
      title={t("fileLink.hint")}
      onClick={(e: ReactMouseEvent<HTMLElement>) => {
        if (selectingText()) return;
        e.preventDefault(); e.stopPropagation(); void openFileReferenceOnClick(text, ctx, e);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault(); e.stopPropagation(); void openFileReferenceOnClick(text, ctx, e);
      }}
      onContextMenu={(e: ReactMouseEvent<HTMLElement>) => {
        e.preventDefault(); e.stopPropagation(); openFileReferenceMenu(e.clientX, e.clientY, text, ctx);
      }}
      className="ui-code-chip cursor-pointer break-words focus-visible:outline-2 focus-visible:outline-focus decoration-accent/55 underline-offset-2 transition-colors hover:bg-accent/10 hover:text-ink hover:underline [unicode-bidi:isolate]"
    >
      {children}
    </code>
  );
}

/** File link renderer for transcripts without a message-attachment scope (e.g. AGY/CLI `file:///...` links). */
export function WorkspaceLocalFileLink({ shownPath, rawRef, legacyTitle, children }: { shownPath: string; rawRef: string; legacyTitle: string; children?: ReactNode }) {
  const ctx = useWorkspaceFileContext();
  if (!ctx.enabled) {
    return (
      <span
        title={legacyTitle}
        onClick={(e) => { if (selectingText()) return; e.preventDefault(); void openFileReferenceOnClick(rawRef, ctx, e); }}
        onContextMenu={(e) => { e.preventDefault(); openFileReferenceMenu(e.clientX, e.clientY, rawRef, ctx); }}
        className="cursor-pointer break-words text-ink-secondary"
      >
        {children}
      </span>
    );
  }

  return (
    <span dir="ltr" className="inline-flex flex-wrap items-center gap-1 [unicode-bidi:isolate]">
      <button
        type="button" data-workspace-file-link={shownPath} title={`${t("fileLink.hint")} · ${shownPath}`}
        onClick={(e) => { e.preventDefault(); void openFileReferenceOnClick(rawRef, ctx, e); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openFileReferenceMenu(e.clientX, e.clientY, rawRef, ctx); }}
        className="inline-flex items-center gap-1 break-words text-start text-accent underline decoration-accent/40 hover:decoration-accent"
      >
        <FileText size={12} className="shrink-0" aria-hidden="true" />
        <span>{children}</span>
      </button>
      {canRevealOnHostClient() && (
        <button
          type="button" title={t("attach.showInFolder")} aria-label={t("attach.showInFolder")}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); void revealFileReferenceInExplorer(rawRef, ctx); }}
          className="inline-flex size-5 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-raised hover:text-ink"
        >
          <FolderOpen size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Keeps Tab inside the preview and gives focus back to what opened it when it closes. */
function PreviewDialog({ docId, ...props }: ComponentProps<"div"> & { docId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDialog(ref, () => (getSnapshot().menu ? closeFileReferenceMenu() : closeUniversalFilePreview()));
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
  }, [docId]);
  return <div ref={ref} tabIndex={-1} {...props} />;
}

/** Singleton root overlay hosting the universal file preview modal, right-click file menu, and status toast. */
export function UniversalFilePreviewHost() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (snap.leave || (!snap.menu && !snap.doc && !snap.resolving)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (snap.menu) { e.preventDefault(); closeFileReferenceMenu(); }
      else if (snap.doc || snap.resolving) { e.preventDefault(); closeUniversalFilePreview(); }
    };
    const onMouseDown = () => { if (snap.menu) closeFileReferenceMenu(); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => { window.removeEventListener("keydown", onKeyDown); window.removeEventListener("mousedown", onMouseDown); };
  }, [snap.menu, snap.doc, snap.resolving, snap.leave]);

  if (typeof document === "undefined") return null;
  if (!snap.doc && !snap.menu && !snap.toast && !snap.resolving) return null;
  const canReveal = canRevealOnHostClient();

  return createPortal(
    <>
      {snap.doc && (
        <PreviewDialog
          docId={snap.doc.id}
          data-testid="universal-file-preview-modal" role="dialog" aria-modal="true" aria-label={snap.doc.title}
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeUniversalFilePreview(); }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px] max-md:p-2"
        >
          <div onMouseDown={(e) => e.stopPropagation()} className="flex h-[min(86vh,860px)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-edge bg-app shadow-2xl">
            <HerdrDocumentViewer
              doc={snap.doc}
              leave={snap.leave}
              displayPath={snap.resolvedPath ?? undefined}
              headerActions={
                snap.onOpenInWorkbench ? (
                  <button
                    type="button"
                    data-testid="herdr-doc-pin-workbench"
                    onClick={() => {
                      const doc = snap.doc!;
                      const openBench = snap.onOpenInWorkbench!;
                      request++;
                      setPreviewState({ ...closed, menu: null, resolving: false });
                      openBench(doc);
                    }}
                    className="me-1 rounded-md bg-card px-2 py-0.5 text-[12px] font-medium text-ink ring-1 ring-hairline transition-colors hover:bg-raised"
                  >
                    {t("fileLink.pin")}
                  </button>
                ) : undefined
              }
              onClose={closeUniversalFilePreview}
              className="min-h-0 flex-1"
            />
          </div>
        </PreviewDialog>
      )}

      {snap.menu && (
        <KeyboardMenu
          data-testid="universal-file-context-menu" style={{ left: `${snap.menu.x}px`, top: `${snap.menu.y}px` }}
          className="fixed z-[110] min-w-[228px] rounded-xl border border-edge bg-card p-1.5 text-[13px] text-ink shadow-xl"
        >
          <button type="button" role="menuitem" onClick={() => void openFileReferencePreview(snap.menu!.rawRef, snap.menu!.ctx)} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-raised">
            <Eye size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{t("externalAgents.doc.preview")}</span>
            <span className="font-mono text-[11px] text-ink-tertiary">{t("trace.action.click")}</span>
          </button>
          {canReveal && (
            <button type="button" role="menuitem" onClick={() => void openFileReferenceInDefaultApp(snap.menu!.rawRef, snap.menu!.ctx)} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-raised">
              <AppWindow size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1">{t("native.context.openInDefaultApp")}</span>
              <span className="font-mono text-[11px] text-ink-tertiary">Ctrl+{t("trace.action.click")}</span>
            </button>
          )}
          {canReveal && (
            <button type="button" role="menuitem" onClick={() => void revealFileReferenceInExplorer(snap.menu!.rawRef, snap.menu!.ctx)} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-raised">
              <FolderOpen size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1">{t("attach.showInFolder")}</span>
            </button>
          )}
          <button
            type="button" role="menuitem"
            onClick={async () => {
              const target = stripFileReferenceAnchor(snap.menu!.rawRef);
              closeFileReferenceMenu();
              const path = resolveWorkspaceFileReference(target, snap.menu!.ctx).then((res) => {
                if (!res?.found) return "";
                return [res.hostPath, res.absolutePath].find((p) => p && /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(p)) ?? "";
              });
              const result = await copyText(path);
              flashPreviewToast(result === "empty"
                ? t("attach.pathUnresolved", { path: target })
                : t(result === "copied" ? "attach.pathCopied" : "common.copyFailed"));
            }}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-start hover:bg-raised"
          >
            <Copy size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="flex-1">{t("attach.copyPath")}</span>
          </button>
        </KeyboardMenu>
      )}

      {(snap.resolving || snap.toast) && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-5 end-5 z-[115] inline-flex items-center gap-2 rounded-full border border-edge bg-card px-3.5 py-1.5 text-[13px] font-medium text-ink shadow-lg">
          {snap.resolving && <Loader2 size={13} className="animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" />}
          <span>{snap.resolving ? t("fileLink.locating") : snap.toast}</span>
        </div>
      )}
    </>,
    document.body,
  );
}
