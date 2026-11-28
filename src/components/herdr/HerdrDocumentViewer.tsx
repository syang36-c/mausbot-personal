import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle, Check, Columns2, Copy, FileCode, FileText, GitCompareArrows, RefreshCw, X,
} from "lucide-react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { SIMPLE_BUBBLE_TEXT } from "@/components/chat-bubble";
import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import { activeLocale, t } from "@/lib/i18n";
import { api } from "@/state/api";
import type {
  HerdrFileContentResponse, HerdrGitChangeStatus, HerdrGitDiffResponse,
} from "../../../shared/herdr-workspace-types";
import { parseUnifiedDiffRows } from "./HerdrSideInspector";

export interface WorkspaceDocItem {
  id: string;
  kind: "file" | "diff";
  path: string;
  title: string;
  cwd: string;
  machine?: string;
  status?: HerdrGitChangeStatus;
  additions?: number;
  deletions?: number;
}

export type MarkdownDocViewMode = "rendered" | "source";

interface CachedDocPayload {
  text: string;
  binary: boolean;
  truncated: boolean;
  size?: number;
  additions?: number;
  deletions?: number;
}

const DOC_CACHE_MAX = 40;
const docPayloadCache = new Map<string, CachedDocPayload>();

function rememberDocPayload(id: string, payload: CachedDocPayload): void {
  if (docPayloadCache.size >= DOC_CACHE_MAX && !docPayloadCache.has(id)) {
    const oldest = docPayloadCache.keys().next().value;
    if (oldest) docPayloadCache.delete(oldest);
  }
  docPayloadCache.set(id, payload);
}

export function isMarkdownPath(filePath: string): boolean {
  return /\.(?:md|mdx|markdown)$/i.test(filePath.trim());
}

export function splitPathSegments(filePath: string): string[] {
  return filePath.replace(/^[\\/]+|[\\/]+$/g, "").split(/[\\/]+/).filter(Boolean);
}

export interface HerdrDocumentViewerProps {
  doc: WorkspaceDocItem;
  splitBeside?: boolean;
  onToggleSplitBeside?: () => void;
  onClose: () => void;
  defaultMarkdownView?: MarkdownDocViewMode;
  initialContent?: string;
  fetchFileImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<string | (Partial<HerdrFileContentResponse> & { text?: string })>;
  fetchDiffImpl?: (params: { cwd: string; path: string; machine?: string }) => Promise<string | (Partial<HerdrGitDiffResponse> & { text?: string })>;
  className?: string;
}

export function HerdrDocumentViewer({
  doc,
  splitBeside = false,
  onToggleSplitBeside,
  onClose,
  defaultMarkdownView = "rendered",
  initialContent,
  fetchFileImpl,
  fetchDiffImpl,
  className,
}: HerdrDocumentViewerProps) {
  const isMarkdown = doc.kind === "file" && isMarkdownPath(doc.path);
  const [markdownView, setMarkdownView] = useState<MarkdownDocViewMode>(defaultMarkdownView);

  const seeded: CachedDocPayload | null = useMemo(() => {
    if (initialContent !== undefined) {
      return { text: initialContent, binary: false, truncated: false };
    }
    return docPayloadCache.get(doc.id) ?? null;
  }, [doc.id, initialContent]);

  const [payload, setPayload] = useState<CachedDocPayload | null>(seeded);
  const [loading, setLoading] = useState(seeded === null);
  const [error, setError] = useState<string | null>(null);

  const loadDocument = useCallback(async (force = false) => {
    if (!force && initialContent !== undefined) {
      setPayload({ text: initialContent, binary: false, truncated: false });
      setLoading(false);
      setError(null);
      return;
    }
    if (!force) {
      const hit = docPayloadCache.get(doc.id);
      if (hit) {
        setPayload(hit);
        setLoading(false);
        setError(null);
        return;
      }
    }

    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({
        cwd: doc.cwd,
        path: doc.path,
        ...(doc.machine ? { machine: doc.machine } : {}),
      });

      if (doc.kind === "file") {
        const res = fetchFileImpl
          ? await fetchFileImpl({ cwd: doc.cwd, path: doc.path, machine: doc.machine })
          : ((await api(`/api/external-agents/fs/file?${query.toString()}`, { background: true })) as Partial<HerdrFileContentResponse> & { text?: string } | string);
        const next: CachedDocPayload = typeof res === "string"
          ? { text: res, binary: false, truncated: false }
          : {
              text: String(res?.content ?? res?.text ?? ""),
              binary: Boolean(res?.binary),
              truncated: Boolean(res?.truncated),
              ...(typeof res?.size === "number" ? { size: res.size } : {}),
            };
        rememberDocPayload(doc.id, next);
        setPayload(next);
      } else {
        const res = fetchDiffImpl
          ? await fetchDiffImpl({ cwd: doc.cwd, path: doc.path, machine: doc.machine })
          : ((await api(`/api/external-agents/git/diff?${query.toString()}`, { background: true })) as Partial<HerdrGitDiffResponse> & { text?: string } | string);
        const next: CachedDocPayload = typeof res === "string"
          ? { text: res, binary: false, truncated: false }
          : {
              text: String(res?.diff ?? res?.text ?? ""),
              binary: Boolean(res?.binary),
              truncated: Boolean(res?.truncated),
              ...(typeof res?.additions === "number" ? { additions: res.additions } : {}),
              ...(typeof res?.deletions === "number" ? { deletions: res.deletions } : {}),
            };
        rememberDocPayload(doc.id, next);
        setPayload(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("files.failed"));
    } finally {
      setLoading(false);
    }
  }, [doc.id, doc.kind, doc.cwd, doc.path, doc.machine, initialContent, fetchFileImpl, fetchDiffImpl]);

  useEffect(() => {
    setMarkdownView(defaultMarkdownView);
    void loadDocument(false);
  }, [doc.id, defaultMarkdownView, loadDocument]);

  const content = payload?.text ?? "";
  const isBinary = Boolean(payload?.binary);
  const { state: copyState, copy } = useCopyFeedback(content);

  const segments = useMemo(() => splitPathSegments(doc.path), [doc.path]);
  const sourceLines = useMemo(
    () => (doc.kind === "file" && !isBinary ? content.replace(/\r\n/g, "\n").split("\n") : []),
    [doc.kind, isBinary, content],
  );
  const diffRows = useMemo(
    () => (doc.kind === "diff" && !isBinary ? parseUnifiedDiffRows(content) : []),
    [doc.kind, isBinary, content],
  );

  const additions = payload?.additions ?? doc.additions ?? diffRows.filter((r) => r.kind === "add").length;
  const deletions = payload?.deletions ?? doc.deletions ?? diffRows.filter((r) => r.kind === "del").length;
  const lineCount = sourceLines.length;

  const isZh = activeLocale().toLowerCase().startsWith("zh");
  const previewLabel = isZh ? "预览" : "Preview";
  const sourceLabel = isZh ? "源码" : "Source";
  const splitLabel = isZh ? "在终端旁分屏查看" : "Split beside terminal";

  return (
    <section
      data-testid="herdr-document-viewer"
      data-doc-kind={doc.kind}
      aria-label={doc.title || doc.path}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-app text-ink", className)}
    >
      {/* Document Workbench Header */}
      <header className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-panel px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          {doc.kind === "diff" ? (
            <GitCompareArrows size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
          ) : isMarkdown ? (
            <FileText size={14} aria-hidden="true" className="shrink-0 text-accent" />
          ) : (
            <FileCode size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
          )}

          <nav aria-label="Document path" dir="ltr" className="flex min-w-0 items-center gap-1 truncate font-mono text-[12px] leading-4">
            {segments.map((seg, idx) => {
              const last = idx === segments.length - 1;
              return (
                <span key={`${idx}-${seg}`} className={cn("truncate", last ? "font-medium text-ink" : "text-ink-tertiary")}>
                  {idx > 0 && <span className="me-1 text-ink-tertiary">/</span>}
                  {seg}
                </span>
              );
            })}
          </nav>

          {doc.kind === "diff" ? (
            (additions > 0 || deletions > 0) && (
              <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-ink/[0.06] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums">
                {additions > 0 && <span className="text-success">+{additions}</span>}
                {deletions > 0 && <span className="text-danger">-{deletions}</span>}
              </span>
            )
          ) : (
            payload && !isBinary && (
              <span className="hidden shrink-0 text-[11px] leading-4 tabular-nums text-ink-tertiary sm:inline">
                {lineCount === 1 ? t("code.lineOne") : t("code.lines", { count: lineCount })}
              </span>
            )
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isMarkdown && !isBinary && (
            <div role="group" aria-label="Markdown view mode" className="me-1 inline-flex h-6 items-center rounded-md bg-inset p-0.5 text-[12px] leading-4">
              <button
                type="button"
                aria-pressed={markdownView === "rendered"}
                onClick={() => setMarkdownView("rendered")}
                className={cn(
                  "rounded-md px-2 py-0.5 transition-colors duration-[120ms] motion-reduce:transition-none",
                  markdownView === "rendered" ? "bg-app font-medium text-ink" : "text-ink-secondary hover:text-ink",
                )}
              >
                {previewLabel}
              </button>
              <button
                type="button"
                aria-pressed={markdownView === "source"}
                onClick={() => setMarkdownView("source")}
                className={cn(
                  "rounded-md px-2 py-0.5 transition-colors duration-[120ms] motion-reduce:transition-none",
                  markdownView === "source" ? "bg-app font-medium text-ink" : "text-ink-secondary hover:text-ink",
                )}
              >
                {sourceLabel}
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={!content || isBinary}
            onClick={copy}
            aria-label={copyState === "copied" ? t("code.copied") : t("code.copy")}
            title={copyState === "copied" ? t("code.copied") : t("code.copy")}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1"
          >
            {copyState === "copied" ? (
              <Check size={13} aria-hidden="true" className="text-success" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void loadDocument(true)}
            aria-label={t("common.checkAgain")}
            title={t("common.checkAgain")}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1"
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
              className={cn("ui-icon-button size-6 min-h-0 rounded-md p-1", splitBeside && "bg-raised text-ink")}
            >
              <Columns2 size={13} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            title={t("common.close")}
            className="ui-icon-button size-6 min-h-0 rounded-md p-1"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Document Workbench Body */}
      <div className="min-h-0 flex-1 overflow-auto bg-app">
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
        ) : loading && !payload ? (
          <div className="flex h-full items-center justify-center p-6 text-[13px] leading-[18px] text-ink-tertiary">
            {t("common.checking")}
          </div>
        ) : isBinary ? (
          <div className="flex h-full items-center justify-center p-6 text-[13px] leading-[18px] text-ink-tertiary">
            Binary {doc.kind === "diff" ? "diff" : "file"}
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
                    row.kind === "hunk" && "bg-raised/70 py-0.5 text-ink-tertiary",
                    row.kind === "meta" && "text-ink-tertiary",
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
        ) : isMarkdown && markdownView === "rendered" ? (
          <article
            data-testid="herdr-doc-markdown"
            className={cn("mx-auto w-full max-w-[860px] px-8 py-6 max-md:px-4 text-ink", SIMPLE_BUBBLE_TEXT)}
          >
            <ChatMarkdown text={content} />
          </article>
        ) : (
          <div dir="ltr" data-testid="herdr-doc-source" className="min-w-fit py-3 font-mono text-[13px] leading-5">
            {sourceLines.map((line, idx) => (
              <div key={idx} className="flex whitespace-pre hover:bg-ink/[0.03]">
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
  );
}
