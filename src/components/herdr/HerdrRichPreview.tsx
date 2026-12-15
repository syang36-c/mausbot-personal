import { Suspense, useMemo, useState } from "react";
import { Maximize, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { SIMPLE_BUBBLE_TEXT } from "@/components/chat-bubble";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ViewerBoundary } from "../file-viewers/ViewerBoundary";
import HerdrOfficePreview, { OfficeFailed, OfficeLoading, type OfficePreviewKind } from "./HerdrOfficePreview";

export type RichPreviewKind =
  | "image" | "svg" | "pdf" | "video" | "audio"
  | "csv" | "tsv" | "ipynb" | "html" | "json" | "markdown" | "text" | OfficePreviewKind;

export function buildRawFileUrl(cwd: string, filePath: string, machine?: string): string {
  const params = new URLSearchParams({ cwd, path: filePath, ...(machine ? { machine } : {}) });
  const rel = `/api/external-agents/fs/raw?${params.toString()}`;
  return typeof location !== "undefined" && /^https?:$/i.test(location.protocol)
    ? new URL(rel, location.href).href
    : rel;
}

export function detectRichPreviewKind(filePath: string, mimeType?: string): RichPreviewKind {
  const lower = filePath.trim().toLowerCase();
  const mime = (mimeType ?? "").trim().toLowerCase();
  if (lower.endsWith(".svg") || mime === "image/svg+xml") return "svg";
  if (/\.(?:png|jpe?g|gif|webp|bmp|ico|avif)$/.test(lower) || (mime.startsWith("image/") && mime !== "image/svg+xml")) return "image";
  if (lower.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  if (lower.endsWith(".docx")) return "word";
  if (/\.(?:xlsx|xlsm|xls|ods)$/.test(lower)) return "sheet";
  if (lower.endsWith(".pptx")) return "slides";
  if (/\.(?:mp4|webm|mov)$/.test(lower) || mime.startsWith("video/")) return "video";
  if (/\.(?:mp3|wav|ogg|m4a|flac)$/.test(lower) || mime.startsWith("audio/")) return "audio";
  if (lower.endsWith(".csv") || mime === "text/csv") return "csv";
  if (lower.endsWith(".tsv") || mime === "text/tab-separated-values") return "tsv";
  if (lower.endsWith(".ipynb")) return "ipynb";
  if (/\.(?:html|htm)$/.test(lower) || mime === "text/html") return "html";
  if (lower.endsWith(".json") || mime === "application/json") return "json";
  if (/\.(?:md|mdx|markdown)$/.test(lower)) return "markdown";
  return "text";
}

export function isBinaryMediaPreviewKind(kind: RichPreviewKind): boolean {
  return kind === "image" || kind === "pdf" || kind === "video" || kind === "audio" || kind === "word" || kind === "sheet" || kind === "slides";
}

export function supportsRichSourceToggle(kind: RichPreviewKind): boolean {
  return kind === "svg" || kind === "csv" || kind === "tsv" || kind === "ipynb" || kind === "html" || kind === "json" || kind === "markdown";
}

export function formatByteSize(bytes: number | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function parseDelimitedTable(
  raw: string, delimiter: "," | "\t", maxRows = 500,
): { headers: string[]; rows: string[][]; truncated: boolean } {
  const parsed: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n") {
      row.push(cell);
      cell = "";
      if (row.some((c) => c.length > 0) || parsed.length > 0) parsed.push(row);
      row = [];
      if (parsed.length > maxRows + 1) break;
    } else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.length > 0)) parsed.push(row);
  }

  const headers = parsed[0] ?? [];
  const body = parsed.slice(1);
  const truncated = body.length > maxRows;
  return { headers, rows: truncated ? body.slice(0, maxRows) : body, truncated };
}

export interface JupyterOutputView {
  text?: string;
  imageMime?: "image/png" | "image/jpeg";
  imageBase64?: string;
  isError?: boolean;
}

export interface JupyterCellView {
  cellType: "markdown" | "code" | "raw";
  source: string;
  executionCount?: number | null;
  outputs: JupyterOutputView[];
}

function joinNotebookText(val: unknown): string {
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val.map((item) => (typeof item === "string" ? item : "")).join("");
  return "";
}

export function parseJupyterNotebook(raw: string): JupyterCellView[] | null {
  try {
    const parsed = JSON.parse(raw) as { cells?: unknown };
    if (!Array.isArray(parsed?.cells)) return null;
    return parsed.cells.map((rawCell): JupyterCellView => {
      const c = (rawCell && typeof rawCell === "object" ? rawCell : {}) as Record<string, unknown>;
      const cellType = c.cell_type === "markdown" ? "markdown" : c.cell_type === "code" ? "code" : "raw";
      const source = joinNotebookText(c.source);
      const executionCount = typeof c.execution_count === "number" ? c.execution_count : null;
      const outputs: JupyterOutputView[] = [];

      for (const outItem of Array.isArray(c.outputs) ? c.outputs : []) {
        if (!outItem || typeof outItem !== "object") continue;
        const o = outItem as Record<string, unknown>;
        if (o.output_type === "stream") {
          const t = joinNotebookText(o.text);
          if (t) outputs.push({ text: t });
        } else if (o.output_type === "error") {
          outputs.push({ text: `${typeof o.ename === "string" ? o.ename : "Error"}: ${typeof o.evalue === "string" ? o.evalue : ""}`.trim(), isError: true });
        } else if (o.data && typeof o.data === "object") {
          const data = o.data as Record<string, unknown>;
          const png = joinNotebookText(data["image/png"]).replace(/\s+/g, "");
          const jpg = joinNotebookText(data["image/jpeg"]).replace(/\s+/g, "");
          const plain = joinNotebookText(data["text/plain"]);
          if (png) outputs.push({ imageMime: "image/png", imageBase64: png, ...(plain ? { text: plain } : {}) });
          else if (jpg) outputs.push({ imageMime: "image/jpeg", imageBase64: jpg, ...(plain ? { text: plain } : {}) });
          else if (plain) outputs.push({ text: plain });
        }
      }
      return { cellType, source, executionCount, outputs };
    });
  } catch { return null; }
}

export interface HerdrRichPreviewProps {
  kind: RichPreviewKind;
  title: string;
  rawUrl: string;
  content: string;
  byteSize?: number;
}

export function HerdrRichPreview({ kind, title, rawUrl, content, byteSize }: HerdrRichPreviewProps) {
  const [zoomMode, setZoomMode] = useState<"fit" | "scale">("fit");
  const [scale, setScale] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const formattedBytes = formatByteSize(byteSize);
  const delimited = useMemo(() => (kind === "csv" || kind === "tsv" ? parseDelimitedTable(content, kind === "tsv" ? "\t" : ",") : null), [kind, content]);
  const notebookCells = useMemo(() => (kind === "ipynb" ? parseJupyterNotebook(content) : null), [kind, content]);
  const prettyJsonLines = useMemo(() => {
    if (kind !== "json") return null;
    try { return JSON.stringify(JSON.parse(content), null, 2).split("\n"); }
    catch { return content.replace(/\r\n/g, "\n").split("\n"); }
  }, [kind, content]);

  if (kind === "image" || kind === "svg") {
    const svgSrc = kind === "svg" && content.trim().startsWith("<")
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`
      : rawUrl;
    const adjustScale = (next: number) => {
      setZoomMode("scale");
      setScale(Math.max(0.25, Math.min(4, Math.round(next * 100) / 100)));
    };

    return (
      <div data-testid="herdr-rich-image" className="flex h-full min-h-0 flex-1 flex-col bg-app">
        <div className="flex h-8 shrink-0 items-center justify-between gap-3 border-b border-hairline/70 bg-panel px-3.5 text-[12px] leading-4 text-ink-secondary">
          <div className="flex items-center gap-2 tabular-nums">
            {naturalSize && naturalSize.w > 0 && <span>{naturalSize.w} × {naturalSize.h} px</span>}
            {formattedBytes && <span className="text-ink-tertiary">{naturalSize ? `· ${formattedBytes}` : formattedBytes}</span>}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button" aria-pressed={zoomMode === "fit"} onClick={() => { setZoomMode("fit"); setScale(1); }}
              className={cn("inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] transition-colors duration-[120ms] motion-reduce:transition-none", zoomMode === "fit" ? "bg-raised font-medium text-ink" : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink")}
            >
              <Maximize size={12} aria-hidden="true" />
              <span>{t("externalAgents.preview.fit")}</span>
            </button>
            <button
              type="button" aria-pressed={zoomMode === "scale" && scale === 1} onClick={() => adjustScale(1)}
              className={cn("inline-flex h-6 items-center rounded-md px-2 font-mono text-[12px] tabular-nums transition-colors duration-[120ms] motion-reduce:transition-none", zoomMode === "scale" && scale === 1 ? "bg-raised font-medium text-ink" : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink")}
            >
              100%
            </button>
            <button type="button" aria-label={t("externalAgents.preview.zoomOut")} title={t("externalAgents.preview.zoomOut")} onClick={() => adjustScale(scale - 0.25)} className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <ZoomOut size={13} aria-hidden="true" />
            </button>
            <span className="min-w-11 text-center font-mono text-[11px] tabular-nums text-ink-tertiary">
              {zoomMode === "fit" ? t("externalAgents.preview.fit") : `${Math.round(scale * 100)}%`}
            </span>
            <button type="button" aria-label={t("externalAgents.preview.zoomIn")} title={t("externalAgents.preview.zoomIn")} onClick={() => adjustScale(scale + 0.25)} className="ui-icon-button size-6 min-h-0 rounded-md p-1">
              <ZoomIn size={13} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
          style={{
            backgroundImage:
              "linear-gradient(45deg, color-mix(in srgb, var(--color-ink) 4%, transparent) 25%, transparent 25%), linear-gradient(-45deg, color-mix(in srgb, var(--color-ink) 4%, transparent) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--color-ink) 4%, transparent) 75%), linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--color-ink) 4%, transparent) 75%)",
            backgroundSize: "16px 16px",
            backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
          }}
        >
          {imgFailed ? (
            <div className="flex flex-col items-center gap-2 text-[13px] text-ink-tertiary">
              <span>{t("externalAgents.preview.imageFailed")}</span>
              <button type="button" onClick={() => setImgFailed(false)} className="ui-button ui-button-sm inline-flex items-center gap-1.5">
                <RotateCcw size={13} aria-hidden="true" />
                <span>{t("common.tryAgain")}</span>
              </button>
            </div>
          ) : (
            <img
              src={svgSrc} alt={title}
              onLoad={(e) => setNaturalSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              onError={() => setImgFailed(true)}
              style={zoomMode === "scale" ? { width: naturalSize?.w ? `${Math.round(naturalSize.w * scale)}px` : undefined, transform: !naturalSize?.w ? `scale(${scale})` : undefined, transformOrigin: "center center" } : undefined}
              className={cn("rounded-lg border border-hairline/50 shadow-sm", zoomMode === "fit" ? "max-h-full max-w-full object-contain" : "max-w-none")}
            />
          )}
        </div>
      </div>
    );
  }

  if (kind === "word" || kind === "sheet" || kind === "slides") {
    return (
      <div data-testid="herdr-rich-office" className="flex min-h-0 flex-1 flex-col p-3">
        <ViewerBoundary fallback={<OfficeFailed reason="load" />}>
          <Suspense fallback={<OfficeLoading />}>
            <HerdrOfficePreview kind={kind} title={title} rawUrl={rawUrl} />
          </Suspense>
        </ViewerBoundary>
      </div>
    );
  }

  if (kind === "pdf") {
    return <iframe data-testid="herdr-rich-pdf" title={title} src={rawUrl} className="h-full w-full flex-1 border-0 bg-app" />;
  }

  if (kind === "video") {
    return (
      <div data-testid="herdr-rich-video" className="flex h-full min-h-0 flex-1 items-center justify-center bg-app p-6">
        <video controls src={rawUrl} className="max-h-full max-w-full rounded-xl border border-hairline bg-inset" />
      </div>
    );
  }

  if (kind === "audio") {
    return (
      <div data-testid="herdr-rich-audio" className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-app p-6">
        <span className="font-mono text-[13px] text-ink-secondary">{title}</span>
        <audio controls src={rawUrl} className="w-full max-w-md" />
      </div>
    );
  }

  if ((kind === "csv" || kind === "tsv") && delimited) {
    return (
      <div data-testid="herdr-rich-table" className="flex h-full min-h-0 flex-1 flex-col overflow-auto bg-app">
        <table className="w-full border-collapse text-start text-[13px] leading-5">
          <thead className="sticky top-0 z-10 border-b border-hairline bg-panel text-ink">
            <tr>
              <th className="w-12 border-e border-hairline/60 px-2.5 py-1.5 text-end font-mono text-[11px] font-medium tabular-nums text-ink-tertiary">#</th>
              {delimited.headers.map((h, idx) => (
                <th key={idx} dir="auto" className="border-e border-hairline/50 px-3 py-1.5 text-start font-medium text-ink">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {delimited.rows.map((r, rIdx) => (
              <tr key={rIdx} className="border-b border-hairline/40 hover:bg-ink/[0.03]">
                <td className="border-e border-hairline/50 px-2.5 py-1 text-end font-mono text-[11px] tabular-nums text-ink-tertiary">{rIdx + 1}</td>
                {delimited.headers.map((_, cIdx) => (
                  <td key={cIdx} dir="auto" className="max-w-xs truncate border-e border-hairline/30 px-3 py-1 text-ink">{r[cIdx] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {delimited.truncated && <div className="border-t border-hairline bg-panel px-3.5 py-1.5 text-[12px] text-ink-tertiary">{t("externalAgents.preview.firstRows", { count: delimited.rows.length })}</div>}
      </div>
    );
  }

  if (kind === "ipynb" && notebookCells) {
    return (
      <div data-testid="herdr-rich-ipynb" className="mx-auto flex w-full max-w-[900px] flex-col gap-5 px-8 py-6 max-md:px-4">
        {notebookCells.map((cell, idx) => (
          <div key={idx} className="flex flex-col gap-2">
            {cell.cellType === "markdown" ? (
              <div className={cn("text-ink", SIMPLE_BUBBLE_TEXT)}><ChatMarkdown text={cell.source} /></div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-hairline bg-inset">
                <div className="flex items-center justify-between border-b border-hairline/60 px-3 py-1 font-mono text-[11px] text-ink-tertiary">
                  <span>In [{cell.executionCount ?? " "}]:</span>
                  <span>{cell.cellType}</span>
                </div>
                <pre dir="ltr" className="overflow-x-auto p-3.5 font-mono text-[13px] leading-5 whitespace-pre text-ink">{cell.source}</pre>
                {cell.outputs.length > 0 && (
                  <div className="flex flex-col gap-2 border-t border-hairline/60 bg-app p-3.5">
                    {cell.outputs.map((out, oIdx) => (
                      <div key={oIdx} className="flex flex-col gap-2">
                        {out.text && (
                          <pre dir="ltr" className={cn("overflow-x-auto font-mono text-[12px] leading-4 whitespace-pre-wrap", out.isError ? "text-danger" : "text-ink-secondary")}>
                            {out.text}
                          </pre>
                        )}
                        {out.imageMime && out.imageBase64 && (
                          <img src={`data:${out.imageMime};base64,${out.imageBase64}`} alt={`Cell ${idx + 1} output`} className="max-w-full self-start rounded-lg border border-hairline/60" />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (kind === "html") {
    return <iframe data-testid="herdr-rich-html" sandbox="" title={title} srcDoc={content} className="h-full w-full flex-1 border-0 bg-app" />;
  }

  if (kind === "json" && prettyJsonLines) {
    return (
      <div dir="ltr" data-testid="herdr-rich-json" className="min-w-fit py-3 font-mono text-[13px] leading-5">
        {prettyJsonLines.map((line, idx) => (
          <div key={idx} className="flex whitespace-pre hover:bg-ink/[0.03]">
            <span className="w-12 shrink-0 select-none ps-3 pe-4 text-end tabular-nums text-ink-tertiary">{idx + 1}</span>
            <span className="pe-6 text-ink">{line || " "}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <article data-testid="herdr-doc-markdown" className={cn("mx-auto w-full max-w-[860px] px-8 py-6 max-md:px-4 text-ink", SIMPLE_BUBBLE_TEXT)}>
      <ChatMarkdown text={content} />
    </article>
  );
}
