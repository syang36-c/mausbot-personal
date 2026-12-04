import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { fetchKbDoc, fetchKbPages, fetchKbStatus, fetchKbTree, kbRawUrl, type KbDoc, type KbEntry, type KbPage as KbPageInfo, type KbStatus } from "@/lib/kb";
import type { KbTarget } from "@/lib/kb-markdown";
import { listenLiveFrames } from "@/lib/live-events";
import { useShowThreads } from "@/lib/thread-preferences";
import { openThread, useStore } from "@/state/store";
import { KbMarkdown } from "./KbMarkdown";
import { KbAsk } from "./KbAsk";
import { KbEditor } from "./KbEditor";
import { KbIngest } from "./KbIngest";
import { KbSearch } from "./KbSearch";
import { KbSide } from "./KbSide";
import { CONTROL, KbTable } from "./KbTable";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";

type Tab = "doc" | "table";

/** The store accepts edits to Markdown under wiki/ and the index. */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const isPdf = (path: string) => path.toLowerCase().endsWith(".pdf");

const editable = (path: string) => path.toLowerCase().endsWith(".md") && (path.startsWith("wiki/") || path === "index.md");

export function KbPage() {
  const { state, dispatch } = useStore();
  const [status, setStatus] = useState<KbStatus | null>(null);
  const [tree, setTree] = useState<Record<string, KbEntry[]>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [doc, setDoc] = useState<KbDoc | null>(null);
  const [tab, setTab] = useState<Tab>("doc");
  const [editing, setEditing] = useState<string | null>(null);
  const [pages, setPages] = useState<KbPageInfo[]>([]);
  const showThreads = useShowThreads();
  const [changes, setChanges] = useState(0);
  const [anchor, setAnchor] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [pdf, setPdf] = useState<{ path: string; page: number } | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [docFailed, setDocFailed] = useState(false);
  const openPath = (path: string) => { setAnchor(undefined); setOpen(path); setTab("doc"); setImage(null); };
  // The one way in for the tree, recent changes, search, notifications and sources. PDFs and images open as originals; their bytes are not read as text.
  const openFile = (path: string) => {
    if (isPdf(path)) { setPdf({ path, page: 1 }); setTab("doc"); }
    else if (IMAGE.test(path)) { setImage(path); setTab("doc"); }
    else openPath(path);
  };
  const latest = useRef({ tree, open });
  latest.current = { tree, open };

  const loadDir = useCallback((dir: string) => fetchKbTree(dir).then((entries) => setTree((current) => ({ ...current, [dir]: entries }))).catch(() => {}), []);
  // A change on disk: the folders shown, the backup state and the open page, which is not a new reading of it.
  const refresh = useCallback(() => {
    setChanges((count) => count + 1);
    void fetchKbStatus().then((next) => {
      setStatus(next);
      if (!next.ready) return;
      for (const dir of new Set(["", ...Object.keys(latest.current.tree)])) void loadDir(dir);
      void fetchKbPages().then(setPages).catch(() => {});
      const path = latest.current.open;
      if (path) void fetchKbDoc(path).then((next) => { if (latest.current.open === path) setDoc(next); }).catch(() => {});
    }).catch(() => {});
  }, [loadDir]);

  const start = useCallback(() => {
    setFailed(false);
    void fetchKbStatus().then((next) => { setStatus(next); if (next.ready) { void loadDir(""); void fetchKbPages().then(setPages).catch(() => {}); } }).catch(() => setFailed(true));
  }, [loadDir]);
  useEffect(() => {
    start();
    return listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "kb.changed") refresh(); }, onMissedFrames: refresh });
  }, [start, refresh]);

  // Every notification opens its page, also one the person has since moved off.
  useEffect(() => { if (state.kbPath) openFile(state.kbPath); }, [state.kbPath, state.kbOpens]);
  useEffect(() => {
    if (!open || !status?.ready) return;
    let live = true;
    setDoc(null);
    setDocFailed(false);
    void fetchKbDoc(open, true).then((next) => { if (live) setDoc(next); }).catch(() => { if (live) setDocFailed(true); });
    return () => { live = false; };
  }, [open, status?.ready]);

  const openTarget = (target: KbTarget) => {
    if (target.kind === "page") { openPath(target.path); setAnchor(target.anchor); }
    else if (target.kind === "pdf") setPdf({ path: target.path, page: target.page });
    else if (target.kind === "raw") openFile(target.path);
  };
  const toggle = (dir: string) => {
    const shown = expanded.has(dir);
    setExpanded((current) => { const next = new Set(current); if (shown) next.delete(dir); else next.add(dir); return next; });
    if (!shown && !tree[dir]) void loadDir(dir);
  };
  const rows = (dir: string, depth: number): React.ReactNode => (tree[dir] ?? []).map((entry) => (
    <div key={entry.path}>
      <button
        type="button"
        data-kb-entry
        onClick={() => (entry.kind === "dir" ? toggle(entry.path) : openFile(entry.path))}
        style={{ paddingInlineStart: 8 + depth * 14 }}
        className={cn("flex w-full items-center gap-1.5 rounded-md py-1 pe-2 text-start text-[13px] hover:bg-raised", (open === entry.path || image === entry.path || pdf?.path === entry.path) ? "bg-raised text-ink" : "text-ink-secondary")}
      >
        {entry.kind === "dir" ? (expanded.has(entry.path) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <FileText size={14} />}
        {entry.kind === "dir" && <Folder size={14} className="shrink-0" />}
        {entry.name}
      </button>
      {entry.kind === "dir" && expanded.has(entry.path) && rows(entry.path, depth + 1)}
    </div>
  ));

  return (
    <ToolPage label={t("kb.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })}>
        <h1 className={TOOL_PAGE_TITLE}>{t("kb.title")}</h1>
        {(["doc", "table"] as const).map((key) => (
          <button key={key} type="button" data-kb-tab={key} aria-pressed={tab === key} onClick={() => setTab(key)}
            className={cn("rounded-md px-2.5 py-1 text-[13px]", tab === key ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised")}>
            {t(key === "doc" ? "kb.tab.doc" : "kb.tab.table")}
          </button>
        ))}
      </ToolPageHeader>
      {status?.pushFailed && (
        <div role="alert" className="border-b border-hairline/35 px-6 py-2 text-[12px] text-danger">
          <p className="font-semibold">{t("kb.backupFailed")}</p>
          <p className="whitespace-pre-wrap break-words">{status.pushFailed}</p>
        </div>
      )}
      {failed && !status ? (
        <div className="flex items-center gap-3 p-6 text-[14px] text-ink-secondary">
          <p>{t("kb.loadFailed")}</p>
          <button type="button" onClick={start} className={cn(CONTROL, "hover:bg-raised")}>{t("kb.retry")}</button>
        </div>
      ) : status && !status.ready ? (
        <p className="p-6 text-[14px] text-ink-secondary">{t("kb.empty")}</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          {tab === "doc" && <nav aria-label={t("kb.title")} className="w-64 shrink-0 overflow-y-auto border-e border-hairline/35 p-2">{rows("", 0)}</nav>}
          <section className="min-w-0 flex-1 overflow-y-auto p-6">
            <KbAsk pages={pages} onOpen={openTarget} onOpenConversation={(botId, threadId) => openThread(dispatch, { botId, threadId }, state, showThreads)} />
            <KbIngest />
            <KbSearch pages={pages} deepSearch={status?.deepSearch === true} onOpen={openFile} />
            {tab === "doc" && image && <img src={kbRawUrl(image)} alt={image} className="max-w-full" />}
            {tab === "doc" && !image && docFailed && <p className="text-[14px] text-ink-secondary">{t("kb.loadFailed")}</p>}
            {tab === "doc" && !image && doc?.exists && editable(doc.path) && (
              <button type="button" data-kb-edit onClick={() => setEditing((now) => (now === doc.path ? null : doc.path))} className={cn(CONTROL, "my-2 hover:bg-raised")}>
                {t(editing === doc.path ? "kb.edit.stop" : "kb.edit.start")}
              </button>
            )}
            {tab === "doc" && !image && doc?.exists && (editing === doc.path
              ? <KbEditor key={doc.path} path={doc.path} doc={doc} pages={pages} onSaved={(saved) => setDoc((now) => (now?.path === saved.path ? saved : now))} />
              : open?.toLowerCase().endsWith(".md")
              ? <KbMarkdown path={doc.path} text={doc.text} pages={pages} onOpen={openTarget} anchor={anchor} />
              : <div className="whitespace-pre-wrap text-[14px] text-ink">{doc.text}</div>)}
            {tab === "table" && <KbTable pages={pages} onOpen={openFile} />}
          </section>
          {tab === "doc" && !pdf && <KbSide version={changes} pages={pages} path={open} onOpen={openFile} />}
          {tab === "doc" && pdf && (
            <div className="flex min-w-0 flex-1 flex-col border-s border-hairline/35">
              <button type="button" data-kb-preview-close aria-label={t("kb.preview.close")} onClick={() => setPdf(null)} className="self-end p-1.5 text-ink-secondary hover:text-ink"><X size={14} /></button>
              <iframe title={pdf.path} src={`${kbRawUrl(pdf.path)}#page=${pdf.page}`} className="min-h-0 flex-1" />
            </div>
          )}
        </div>
      )}
    </ToolPage>
  );
}
