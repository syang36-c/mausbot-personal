import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  AlertCircle, Check, Columns2, Copy, Ellipsis, FileCode, FileImage, FileText, FolderOpen, GitCompareArrows, Link2, RefreshCw, Save, X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/cn";
import { failureText } from "@/lib/failure-text";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { useSlow } from "@/lib/use-slow";
import { api, ApiError } from "@/state/api";
import type {
  HerdrFileContentResponse, HerdrGitChangeGroup, HerdrGitChangeStatus, HerdrGitDiffResponse,
} from "../../../shared/herdr-workspace-types";
import {
  buildRawFileUrl,
  detectRichPreviewKind,
  formatByteSize,
  HerdrRichPreview,
  isBinaryMediaPreviewKind,
  supportsRichSourceToggle,
} from "./HerdrRichPreview";
import { canRevealOnHostClient, joinWorkspaceAbsolutePath, parseUnifiedDiffRows } from "./HerdrSideInspector";
import { useWorkspaceFileContext, WorkspaceFileContext } from "./UniversalFilePreview";

const HerdrTextEditor = lazy(() => import("./HerdrTextEditor").then((module) => ({ default: module.HerdrTextEditor })));

export interface WorkspaceDocItem {
  id: string;
  kind: "file" | "diff";
  path: string;
  title: string;
  cwd: string;
  machine?: string;
  status?: HerdrGitChangeStatus;
  group?: HerdrGitChangeGroup;
  location?: { line: number; endLine?: number };
}

export type MarkdownDocViewMode = "rendered" | "source";

interface CachedDocPayload {
  text: string;
  binary: boolean;
  truncated: boolean;
  readOnly?: boolean;
  size?: number;
  mimeType?: string;
  additions?: number;
  deletions?: number;
}

const DOC_CACHE_MAX = 40;
const DOC_REFRESH_MS = 3_000;
const docPayloadCache = new Map<string, CachedDocPayload>();
const saveListeners = new Set<(id: string, payload: CachedDocPayload) => void>();

function rememberDocPayload(id: string, payload: CachedDocPayload): void {
  if (docPayloadCache.size >= DOC_CACHE_MAX && !docPayloadCache.has(id)) {
    const oldest = docPayloadCache.keys().next().value;
    if (oldest) docPayloadCache.delete(oldest);
  }
  docPayloadCache.set(id, payload);
}

/** Unsaved edits by doc id, so moving to another file and back keeps them. */
interface DocDraft { text: string; base: string; revision: object }
const docDrafts = new Map<string, DocDraft>();
const draftListeners = new Set<() => void>();
let draftIdsVersion = 0;

function writeDocDraft(id: string, draft: DocDraft | null): void {
  const had = docDrafts.has(id);
  if (draft === null) docDrafts.delete(id); else docDrafts.set(id, draft);
  if (had !== docDrafts.has(id)) draftIdsVersion++;
  for (const listener of draftListeners) listener();
}

function subscribeDrafts(listener: () => void) {
  draftListeners.add(listener);
  return () => { draftListeners.delete(listener); };
}

export function hasDocDraft(id: string): boolean {
  return docDrafts.has(id);
}

/** Closing a doc drops its draft, so opening it again reads the file. */
export function discardDocDraft(id: string): void {
  writeDocDraft(id, null);
}

/** Re-renders when a doc gains or loses its unsaved draft. */
export function useDocDraftIds(): number {
  return useSyncExternalStore(
    subscribeDrafts,
    () => draftIdsVersion,
    () => draftIdsVersion,
  );
}

export function isMarkdownPath(filePath: string): boolean {
  return /\.(?:md|mdx|markdown)$/i.test(filePath.trim());
}

export function splitPathSegments(filePath: string): string[] {
  return filePath.replace(/^[\\/]+|[\\/]+$/g, "").split(/[\\/]+/).filter(Boolean);
}

type ExtendedFileResponse = Partial<HerdrFileContentResponse> & {
  text?: string;
  mimeType?: string;
};

export interface HerdrDocumentViewerProps {
  doc: WorkspaceDocItem;
  splitBeside?: boolean;
  onToggleSplitBeside?: () => void;
  onClose: () => void;
  defaultMarkdownView?: MarkdownDocViewMode;
  displayPath?: string;
  headerActions?: ReactNode;
  leave?: { confirm: () => void; cancel: () => void };
  initialContent?: string;
  fetchFileImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<string | ExtendedFileResponse>;
  fetchDiffImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<string | (Partial<HerdrGitDiffResponse> & { text?: string })>;
  className?: string;
}

export function HerdrDocumentViewer(props: HerdrDocumentViewerProps) {
  return <DocumentView key={props.doc.id} {...props} />;
}

function DocumentView({
  doc,
  splitBeside = false,
  onToggleSplitBeside,
  onClose,
  defaultMarkdownView = "rendered",
  displayPath,
  headerActions,
  leave,
  initialContent,
  fetchFileImpl,
  fetchDiffImpl,
  className,
}: HerdrDocumentViewerProps) {
  const [viewMode, setViewMode] = useState<MarkdownDocViewMode>(doc.location ? "source" : defaultMarkdownView);
  useEffect(() => {
    if (doc.location) setViewMode("source");
  }, [doc.location]);
  const header = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  const [more, setMore] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const narrow = entry!.contentRect.width < 480;
      setCompact(narrow);
      if (!narrow) setMore(false);
    });
    observer.observe(header.current!);
    return () => observer.disconnect();
  }, []);
  const [rawEpoch, setRawEpoch] = useState(0);

  const initialPreviewKind = useMemo(() => detectRichPreviewKind(doc.path), [doc.path]);
  const isDirectMedia = doc.kind === "file" && isBinaryMediaPreviewKind(initialPreviewKind);

  const seeded: CachedDocPayload | null = useMemo(() => {
    if (initialContent !== undefined) return { text: initialContent, binary: false, truncated: false };
    return docPayloadCache.get(doc.id) ?? null;
  }, [doc.id, initialContent]);

  const [payload, setPayload] = useState<CachedDocPayload | null>(seeded);
  useLayoutEffect(() => {
    const saved = (id: string, next: CachedDocPayload) => {
      if (id === doc.id) setPayload(next);
    };
    saveListeners.add(saved);
    return () => { saveListeners.delete(saved); };
  }, [doc.id]);
  const [loading, setLoading] = useState(seeded === null && !isDirectMedia);
  const [error, setError] = useState<string | null>(null);
  const draft = useSyncExternalStore(subscribeDrafts, () => docDrafts.get(doc.id)?.text ?? null, () => null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; conflict?: boolean } | null>(null);
  // A read that returns after another file was opened in this viewer must not show over it.
  const shownDocId = useRef(doc.id);
  shownDocId.current = doc.id;

  /** Ends what is still being read for a file that is no longer shown. */
  const left = useRef(new AbortController());
  const slow = useSlow(loading);
  const loadDocument = useCallback(async (force = false) => {
    const { signal } = left.current;
    if (force) setRawEpoch((n) => n + 1);
    if (!force && initialContent !== undefined) {
      setPayload({ text: initialContent, binary: false, truncated: false });
      setLoading(false);
      setError(null);
      return;
    }
    // The cache shows the file at once; it is read again anyway, as an agent may have changed it since.
    const previous = docPayloadCache.get(doc.id);
    const hit = force ? undefined : previous;
    // Unsaved edits stay on screen; saving checks the file was not changed under them.
    if (hit && hasDocDraft(doc.id)) { setPayload(hit); setLoading(false); return; }
    if (hit) {
      setPayload(hit);
      setLoading(false);
    } else if (!isDirectMedia) setLoading(true);
    setError(null);
    const id = doc.id;
    const show = (next: CachedDocPayload) => {
      if (docDrafts.has(id) && hit) return;
      const current = docPayloadCache.get(id);
      if (current && current !== previous) next = current;
      else rememberDocPayload(id, next);
      if (shownDocId.current !== id) return;
      setPayload((prev) => (prev && prev.text === next.text && prev.binary === next.binary && prev.truncated === next.truncated && prev.readOnly === next.readOnly ? prev : next));
    };
    try {
      const query = new URLSearchParams({
        cwd: doc.cwd,
        path: doc.path,
        ...(doc.machine ? { machine: doc.machine } : {}),
        ...(doc.kind === "diff" && doc.group ? { group: doc.group } : {}),
      });

      if (doc.kind === "file") {
        const res = fetchFileImpl
          ? await fetchFileImpl({ cwd: doc.cwd, path: doc.path, machine: doc.machine })
          : ((await api(`/api/external-agents/fs/file?${query.toString()}`, { background: true, signal })) as ExtendedFileResponse | string);
        const next: CachedDocPayload = typeof res === "string"
          ? { text: res, binary: false, truncated: false }
          : {
              text: String(res?.content ?? res?.text ?? ""),
              binary: Boolean(res?.binary),
              truncated: Boolean(res?.truncated),
              readOnly: res?.readOnly,
              ...(typeof res?.size === "number" ? { size: res.size } : {}),
              ...(typeof res?.mimeType === "string" ? { mimeType: res.mimeType } : {}),
            };
        show(next);
      } else {
        const res = fetchDiffImpl
          ? await fetchDiffImpl({ cwd: doc.cwd, path: doc.path, machine: doc.machine })
          : ((await api(`/api/external-agents/git/diff?${query.toString()}`, { background: true, signal })) as (Partial<HerdrGitDiffResponse> & { text?: string }) | string);
        const next: CachedDocPayload = typeof res === "string"
          ? { text: res, binary: false, truncated: false }
          : {
              text: String(res?.diff ?? res?.text ?? ""),
              binary: Boolean(res?.binary),
              truncated: Boolean(res?.truncated),
              ...(typeof res?.additions === "number" ? { additions: res.additions } : {}),
              ...(typeof res?.deletions === "number" ? { deletions: res.deletions } : {}),
            };
        show(next);
      }
    } catch (err) {
      if (!isDirectMedia && !signal.aborted && shownDocId.current === id) setError(failureText(err));
    } finally {
      if (!signal.aborted && shownDocId.current === id) setLoading(false);
    }
  }, [doc.id, doc.kind, doc.cwd, doc.path, doc.machine, initialContent, isDirectMedia, fetchFileImpl, fetchDiffImpl]);

  useEffect(() => {
    setSaveError(null);
    const mine = left.current = new AbortController();
    void loadDocument(false);
    return () => mine.abort();
  }, [loadDocument]);

  // An agent writes the open file from a terminal in this same window: read it again while it is on screen.
  useEffect(() => {
    if (isDirectMedia || initialContent !== undefined) return;
    const timer = doc.kind === "file" ? window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDocument(false);
    }, DOC_REFRESH_MS) : undefined;
    const onFocus = () => { void loadDocument(false); };
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [isDirectMedia, initialContent, loadDocument, doc.kind]);

  const previewKind = useMemo(
    () => detectRichPreviewKind(doc.path, payload?.mimeType),
    [doc.path, payload?.mimeType],
  );
  const mediaPreview = doc.kind === "file" && isBinaryMediaPreviewKind(previewKind);
  const canToggleSource = doc.kind === "file" && !payload?.binary && supportsRichSourceToggle(previewKind);

  const rawUrl = useMemo(() => {
    const base = buildRawFileUrl(doc.cwd, doc.path, doc.machine);
    return rawEpoch > 0 ? `${base}&v=${rawEpoch}` : base;
  }, [doc.cwd, doc.path, doc.machine, rawEpoch]);

  const content = payload?.text ?? "";
  const isUnhandledBinary = Boolean(payload?.binary) && !mediaPreview;
  // The editor holds lines joined by \n; a file written with \r\n is saved with \r\n again.
  const editorText = useMemo(() => content.replace(/\r\n/g, "\n"), [content]);
  const editable = doc.kind === "file" && Boolean(payload) && !payload?.binary && !payload?.truncated && !payload?.readOnly && !mediaPreview
    && !(canToggleSource && viewMode === "rendered");
  const dirty = draft !== null;

  const handleEdit = useCallback((text: string) => {
    setSaveError(null);
    const base = docDrafts.get(doc.id)?.base ?? content;
    writeDocDraft(doc.id, !saving && text === editorText ? null : { text, base, revision: {} });
  }, [doc.id, editorText, content, saving]);

  const saveDraft = useCallback(async () => {
    const revision = docDrafts.get(doc.id);
    if (!revision || saving) return;
    const text = revision.text;
    const id = doc.id;
    const saved = revision.base.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
    setSaving(true);
    setSaveError(null);
    try {
      await api("/api/external-agents/fs/file", {
        method: "PUT",
        body: JSON.stringify({ cwd: doc.cwd, path: doc.path, ...(doc.machine ? { machine: doc.machine } : {}), content: saved, base: revision.base }),
      });
      const next = { ...(payload ?? { binary: false, truncated: false }), text: saved, size: new TextEncoder().encode(saved).byteLength };
      rememberDocPayload(id, next);
      for (const listener of saveListeners) listener(id, next);
      // Typing after Save was pressed is a new edit, kept as the draft.
      const current = docDrafts.get(id);
      if (current?.revision === revision.revision) discardDocDraft(id);
      else if (current) writeDocDraft(id, { ...current, base: saved });
    } catch (err) {
      if (shownDocId.current !== id) return;
      setSaveError(err instanceof ApiError && err.status === 409
        ? { message: t("herdr.document.conflict"), conflict: true }
        : { message: failureText(err) });
    } finally {
      setSaving(false);
    }
  }, [doc.id, doc.cwd, doc.path, doc.machine, payload, saving]);

  const reloadFromDisk = useCallback(() => {
    if (hasDocDraft(doc.id)) {
      if (!window.confirm(t("herdr.document.reloadPrompt"))) return;
      discardDocDraft(doc.id);
    }
    setSaveError(null);
    void loadDocument(true);
  }, [doc.id, loadDocument]);
  const fullPathForCopy = useMemo(
    () => (doc.cwd ? joinWorkspaceAbsolutePath(doc.cwd, doc.path, doc.machine) : doc.path),
    [doc.cwd, doc.machine, doc.path],
  );
  // A relative link written in the file points next to the file, not into the chat's folder.
  const outerLinks = useWorkspaceFileContext();
  const links = useMemo(() => ({ ...outerLinks, enabled: true, cwd: fullPathForCopy.replace(/[\\/][^\\/]*$/, ""), machine: doc.machine ?? outerLinks.machine }), [outerLinks, fullPathForCopy, doc.machine]);
  const { state: copyState, copy } = useCopyFeedback(draft ?? content ?? doc.path);
  const { state: copyPathState, copy: copyPath } = useCopyFeedback(fullPathForCopy);
  const canReveal = canRevealOnHostClient();

  const handleRevealDocInExplorer = useCallback(() => {
    void api("/api/external-agents/fs/reveal", {
      method: "POST",
      body: JSON.stringify({
        ...(doc.machine ? { machine: doc.machine } : {}),
        cwd: doc.cwd || "",
        path: doc.path,
      }),
    }).catch((err: unknown) => setSaveError({ message: failureText(err) }));
  }, [doc.cwd, doc.machine, doc.path]);

  const segments = useMemo(() => splitPathSegments(doc.path), [doc.path]);
  const sourceLines = useMemo(
    () => (doc.kind === "file" && !mediaPreview && !isUnhandledBinary ? (draft ?? editorText).split("\n") : []),
    [doc.kind, mediaPreview, isUnhandledBinary, draft, editorText],
  );
  const diffRows = useMemo(
    () => (doc.kind === "diff" && !isUnhandledBinary ? parseUnifiedDiffRows(content) : []),
    [doc.kind, isUnhandledBinary, content],
  );

  const additions = payload?.additions ?? diffRows.filter((r) => r.kind === "add").length;
  const deletions = payload?.deletions ?? diffRows.filter((r) => r.kind === "del").length;
  const lineCount = sourceLines.length;
  const scrollToLine = useCallback((row: HTMLDivElement | null) => {
    row?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [doc.location]);
  const sizeBadge = formatByteSize(payload?.size);

  const renderedLabel = previewKind === "csv" || previewKind === "tsv"
    ? t("table.title") : t("externalAgents.doc.preview");
  const sourceLabel = t("herdr.document.edit");
  const splitLabel = t("externalAgents.doc.splitBeside");
  const copyPathLabel = t(copyPathState === "copied" ? "attach.pathCopied" : "attach.copyPath");

  const actions = (
    <>
      {headerActions}

      {!mediaPreview && (
        <button
          type="button"
          disabled={!(draft ?? content) || isUnhandledBinary}
          onClick={copy}
          aria-label={copyState === "copied" ? t("code.copied") : t("code.copy")}
          title={copyState === "copied" ? t("code.copied") : t("code.copy")}
          className="ui-icon-button size-7 min-h-0 rounded-md p-1"
        >
          {copyState === "copied" ? (
            <Check size={13} aria-hidden="true" className="text-success" />
          ) : (
            <Copy size={13} aria-hidden="true" />
          )}
        </button>
      )}

      <button
        type="button"
        data-testid="herdr-doc-copy-path"
        onClick={copyPath}
        aria-label={copyPathLabel}
        title={copyPathLabel}
        className="ui-icon-button size-7 min-h-0 rounded-md p-1"
      >
        {copyPathState === "copied" ? (
          <Check size={13} aria-hidden="true" className="text-success" />
        ) : (
          <Link2 size={13} aria-hidden="true" />
        )}
      </button>

      {canReveal && (
        <button
          type="button"
          data-testid="herdr-doc-reveal-explorer"
          onClick={handleRevealDocInExplorer}
          aria-label={t("externalAgents.inspector.showInExplorer")}
          title={t("externalAgents.inspector.showInExplorer")}
          className="ui-icon-button size-7 min-h-0 rounded-md p-1"
        >
          <FolderOpen size={13} aria-hidden="true" />
        </button>
      )}

      <button
        type="button"
        onClick={reloadFromDisk}
        aria-label={t("common.checkAgain")}
        title={t("common.checkAgain")}
        className="ui-icon-button size-7 min-h-0 rounded-md p-1"
      >
        <RefreshCw size={13} aria-hidden="true" className={cn(loading && "animate-spin motion-reduce:animate-none")} />
      </button>

      {onToggleSplitBeside && (
        <button
          type="button"
          aria-pressed={splitBeside}
          onClick={onToggleSplitBeside}
          aria-label={splitLabel}
          title={splitLabel}
          className={cn("ui-icon-button size-7 min-h-0 rounded-md p-1", splitBeside && "bg-raised text-ink")}
        >
          <Columns2 size={13} aria-hidden="true" />
        </button>
      )}
    </>
  );

  return (
    <WorkspaceFileContext.Provider value={links}>
    <section
      data-testid="herdr-document-viewer"
      data-doc-kind={doc.kind}
      data-preview-kind={doc.kind === "file" ? previewKind : "diff"}
      aria-label={doc.title || doc.path}
      className={cn("touch-room flex min-h-0 min-w-0 flex-1 flex-col bg-app text-ink", className)}
    >
      <header ref={header} className="shrink-0 border-b border-hairline bg-panel" onKeyDownCapture={(event) => {
        if (more && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setMore(false);
          moreButton.current?.focus();
        }
      }}>
        <div className="flex h-9 touch:h-12 items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-2">
            {compact ? null : doc.kind === "diff" ? (
              <GitCompareArrows size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            ) : previewKind === "image" || previewKind === "svg" ? (
              <FileImage size={14} aria-hidden="true" className="shrink-0 text-accent" />
            ) : previewKind === "markdown" || previewKind === "pdf" ? (
              <FileText size={14} aria-hidden="true" className="shrink-0 text-accent" />
            ) : (
              <FileCode size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
            )}

            <nav aria-label={t("herdr.document.pathLabel")} title={displayPath || fullPathForCopy} dir="ltr" className="flex min-w-0 items-center gap-1 truncate font-mono text-[12px] leading-4">
              {compact ? <span className="truncate font-medium">{segments.at(-1)}</span> : segments.map((seg, idx) => {
                const last = idx === segments.length - 1;
                return (
                  <span key={`${idx}-${seg}`} className={cn("truncate", last ? "font-medium text-ink" : "text-ink-tertiary")}>
                    {idx > 0 && <span className="me-1 text-ink-tertiary">/</span>}
                    {seg}
                  </span>
                );
              })}
            </nav>

            {compact ? null : doc.kind === "diff" ? (
              (additions > 0 || deletions > 0) && (
                <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-ink/[0.06] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums">
                  {additions > 0 && <span className="text-success">+{additions}</span>}
                  {deletions > 0 && <span className="text-danger">-{deletions}</span>}
                </span>
              )
            ) : mediaPreview ? (
              sizeBadge && (
                <span className="hidden shrink-0 text-[11px] leading-4 tabular-nums text-ink-tertiary sm:inline">
                  {sizeBadge}
                </span>
              )
            ) : (
              payload && !isUnhandledBinary && (
                <span className="hidden shrink-0 text-[11px] leading-4 tabular-nums text-ink-tertiary sm:inline">
                  {lineCount === 1 ? t("code.lineOne") : t("code.lines", { count: lineCount })}
                </span>
              )
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canToggleSource && (
              <div role="group" aria-label={t("herdr.document.viewModeLabel")} className="me-1 inline-flex h-6 items-center rounded-md bg-inset p-0.5 text-[12px] leading-4">
                <button
                  type="button"
                  aria-pressed={viewMode === "rendered"}
                  onClick={() => setViewMode("rendered")}
                  className={cn(
                    "rounded-md px-2 py-0.5 transition-colors duration-[120ms] motion-reduce:transition-none",
                    viewMode === "rendered" ? "bg-app font-medium text-ink" : "text-ink-secondary hover:text-ink",
                  )}
                >
                  {renderedLabel}
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "source"}
                  onClick={() => setViewMode("source")}
                  className={cn(
                    "rounded-md px-2 py-0.5 transition-colors duration-[120ms] motion-reduce:transition-none",
                    viewMode === "source" ? "bg-app font-medium text-ink" : "text-ink-secondary hover:text-ink",
                  )}
                >
                  {sourceLabel}
                </button>
              </div>
            )}

            {dirty && (
              <button
                type="button"
                data-testid="herdr-doc-save"
                disabled={saving}
                onClick={() => void saveDraft()}
                title={`${t("common.save")} (Ctrl+S)`}
                className="ui-button ui-button-sm me-1 h-6 gap-1 px-2 text-[12px]"
              >
                <Save size={12} aria-hidden="true" />
                {t(saving ? "common.saving" : "common.save")}
              </button>
            )}

            {compact ? (
              <button
                type="button" ref={moreButton} aria-label={t("chat.more")} title={t("chat.more")} aria-expanded={more}
                onClick={() => setMore(!more)} className="ui-icon-button size-7 min-h-0 rounded-md p-1"
              >
                <Ellipsis size={15} aria-hidden="true" />
              </button>
            ) : actions}

            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              title={t("common.close")}
              className="ui-icon-button size-7 min-h-0 rounded-md p-1"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
        {compact && more && (
          <div className="flex flex-wrap items-center gap-1 border-t border-hairline px-2 py-1.5">
            <span dir="ltr" className="w-full break-all font-mono text-[12px] text-ink-secondary">{displayPath || fullPathForCopy}</span>
            {actions}
          </div>
        )}
      </header>
      {saveError && (
        <div role="alert" className="max-h-[40%] shrink-0 overflow-auto break-words border-b border-hairline bg-danger/10 px-3 py-2 text-[12px] text-danger">
          {saveError.message}
          {saveError.conflict && (
            <div className="mt-1.5 flex flex-wrap gap-2">
              <button type="button" className="ui-button ui-button-sm" disabled={!draft?.trim()} onClick={copy}>
                {copyState === "copied" ? t("code.copied") : copyState === "failed" ? t("common.copyFailed") : t("herdr.document.copyEdits")}
              </button>
              <button type="button" className="ui-button ui-button-sm" onClick={reloadFromDisk}>{t("herdr.document.reload")}</button>
            </div>
          )}
        </div>
      )}
      {leave && (
        <ConfirmDialog
          open layer="z-[120]" tone="neutral" pending={saving}
          title={t("externalAgents.doc.unsaved")} body={t("herdr.document.savePrompt", { name: doc.title })}
          cancelLabel={t("herdr.document.keepEditing")} onCancel={leave.cancel}
          alternative={{ label: t("herdr.document.discard"), onClick: () => { discardDocDraft(doc.id); leave.confirm(); } }}
          confirmLabel={t("herdr.document.saveClose")}
          onConfirm={async () => {
            await saveDraft();
            if (hasDocDraft(doc.id)) leave.cancel();
            else leave.confirm();
          }}
        />
      )}

      {payload?.truncated && !mediaPreview && !isUnhandledBinary && (
        <div role="status" className="shrink-0 border-b border-hairline bg-warning/10 px-3.5 py-1.5 text-[12px] leading-4 text-ink-secondary">
          {t(doc.kind === "file" ? "externalAgents.doc.truncated" : "externalAgents.doc.diffTruncated")}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-app">
        {error ? (
          <div className="mx-auto my-8 flex max-w-md flex-col items-center gap-3 px-6 text-center">
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-danger/10 px-3.5 py-2 text-[13px] leading-[18px] text-danger">
              <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
              <span className="break-words">{error}</span>
            </div>
            <button type="button" onClick={() => void loadDocument(true)} className="ui-button ui-button-sm">
              {t("common.tryAgain")}
            </button>
          </div>
        ) : mediaPreview ? (
          <HerdrRichPreview
            kind={previewKind}
            title={doc.title || doc.path}
            rawUrl={rawUrl}
            content={content}
            byteSize={payload?.size}
          />
        ) : loading && !payload ? (
          <div className="flex h-full items-center justify-center p-6 text-[13px] leading-[18px] text-ink-tertiary">
            {t(slow ? "externalAgents.stillWaiting" : "common.checking")}
          </div>
        ) : isUnhandledBinary ? (
          <div className="flex h-full items-center justify-center p-6 text-[13px] leading-[18px] text-ink-tertiary">
            {doc.kind === "diff" ? t("externalAgents.doc.binaryDiff") : t("externalAgents.doc.binary")}
          </div>
        ) : doc.kind === "diff" ? (
          diffRows.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-[13px] leading-[18px] text-ink-tertiary">
              {content || t("files.status.synced")}
            </div>
          ) : (
            <div dir="ltr" data-testid="herdr-doc-diff-rows" className="min-w-fit py-2 font-mono text-[13px] leading-5">
              {diffRows.map((row, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "flex whitespace-pre px-3",
                    row.kind === "add" && "bg-success/10",
                    row.kind === "del" && "bg-danger/10",
                    row.kind === "hunk" && "bg-raised/70 py-1 text-[12px] text-ink-tertiary",
                    row.kind === "ctx" && "text-ink-secondary",
                  )}
                >
                  <span className="w-11 shrink-0 select-none pe-2 text-end tabular-nums text-ink-tertiary">
                    {row.oldLine ?? ""}
                  </span>
                  <span className="w-11 shrink-0 select-none pe-3 text-end tabular-nums text-ink-tertiary">
                    {row.newLine ?? ""}
                  </span>
                  <span
                    className={cn(
                      "w-4 shrink-0 select-none",
                      row.kind === "add" && "text-success",
                      row.kind === "del" && "text-danger",
                    )}
                  >
                    {row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}
                  </span>
                  <span className={cn((row.kind === "add" || row.kind === "del") && "text-ink")}>{row.text}</span>
                </div>
              ))}
            </div>
          )
        ) : canToggleSource && viewMode === "rendered" ? (
          <HerdrRichPreview
            kind={previewKind}
            title={doc.title || doc.path}
            rawUrl={rawUrl}
            content={draft ?? content}
            byteSize={payload?.size}
          />
        ) : editable ? (
          <Suspense fallback={null}><HerdrTextEditor location={doc.location} value={draft ?? editorText} label={doc.title || doc.path} onChange={handleEdit} onSave={() => void saveDraft()} /></Suspense>
        ) : (
          <div dir="ltr" data-testid="herdr-doc-source" className="min-w-fit py-3 font-mono text-[13px] leading-5">
            {sourceLines.map((line, idx) => (
              <div key={idx} ref={idx + 1 === doc.location?.line ? scrollToLine : undefined}
                className={cn("flex whitespace-pre hover:bg-ink/[0.03]", doc.location && idx + 1 >= doc.location.line && idx + 1 <= (doc.location.endLine ?? doc.location.line) && "bg-accent/15")}>
                <span className="w-12 shrink-0 select-none ps-3 pe-4 text-end tabular-nums text-ink-tertiary">
                  {idx + 1}
                </span>
                <span className="pe-6 text-ink">{line || " "}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
    </WorkspaceFileContext.Provider>
  );
}
