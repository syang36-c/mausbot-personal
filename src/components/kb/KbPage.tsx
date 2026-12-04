import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, Inbox, Loader2, Menu, MessageCircleQuestion, Search, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { fetchKbDoc, fetchKbPages, fetchKbStatus, fetchKbTree, kbRawUrl, type KbDoc, type KbEntry, type KbPage as KbPageInfo, type KbStatus } from "@/lib/kb";
import { docTitle, type KbTarget } from "@/lib/kb-markdown";
import { backlinks, visiblePages } from "@/lib/kb-pages";
import { listenLiveFrames } from "@/lib/live-events";
import { useShowThreads } from "@/lib/thread-preferences";
import { openThread, useStore } from "@/state/store";
import { KbMarkdown } from "./KbMarkdown";
import { KbAsk } from "./KbAsk";
import { KbEditor } from "./KbEditor";
import { KbGraph } from "./KbGraph";
import { KbIngest } from "./KbIngest";
import { KbReview } from "./KbReview";
import { KbSearch } from "./KbSearch";
import { KbSide } from "./KbSide";
import { CONTROL, KbTable } from "./KbTable";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";

type Tab = "doc" | "table" | "graph" | "review";

/** The store accepts edits to Markdown under wiki/ and the index. */
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const isPdf = (path: string) => path.toLowerCase().endsWith(".pdf");

const editable = (path: string) => path.toLowerCase().endsWith(".md") && (path.startsWith("wiki/") || path === "index.md");

function HeaderButton({ label, icon, className, ref, ...rest }: { label: string; icon: ReactNode; className?: string; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button ref={ref} type="button" aria-label={label} title={label} {...rest}
      className={cn("flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] hover:bg-raised aria-pressed:bg-raised aria-pressed:text-ink", rest["aria-pressed"] ? "text-ink" : "text-ink-secondary", className)}>
      {icon}
      <span className="hidden @[1120px]:inline">{label}</span>
    </button>
  );
}

/** One of the two panels of the right-hand slot. Both stay mounted so what was typed and the answer survive closing. */
function Panel({ name, title, shown, onClose, children }: { name: string; title: string; shown: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <div data-kb-side={name} className={cn("min-h-0 flex-1 flex-col", shown ? "flex" : "hidden")}>
      <div className="flex items-center justify-between border-b border-hairline/35 py-1 ps-3 pe-1">
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex size-8 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink"><X size={14} /></button>
      </div>
      {children}
    </div>
  );
}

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
  const visible = useMemo(() => visiblePages(pages), [pages]);
  const showThreads = useShowThreads();
  const [changes, setChanges] = useState(0);
  const [panel, setPanel] = useState<"ask" | "ingest" | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [ingestBusy, setIngestBusy] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dropped, setDropped] = useState<File[]>();
  const searchBox = useRef<HTMLInputElement>(null);
  const navToggle = useRef<HTMLButtonElement>(null);
  const panelButtons = { ask: useRef<HTMLButtonElement>(null), ingest: useRef<HTMLButtonElement>(null) };
  const [anchor, setAnchor] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [pdf, setPdf] = useState<{ path: string; page: number } | null>(null);
  // A PDF takes the side slot, so no panel shows while one is open.
  const slotPanel = pdf ? null : panel;
  const [image, setImage] = useState<string | null>(null);
  const [docFailed, setDocFailed] = useState(false);
  const [backupDetails, setBackupDetails] = useState(false);
  const backlinksEnd = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const navDrawer = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  // Below 760 the drawer and the slot cover the body; the container query in the classes below draws that, this tells the body to stay out of reach.
  useLayoutEffect(() => {
    const measure = () => { const { width } = container.current!.getBoundingClientRect(); setNarrow(width > 0 && width < 760); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  // The page shown: the one asked for, else the table of contents unless an original is what is open.
  const shown = open ?? (pdf || image ? null : "index.md");
  const openPath = (path: string) => { setAnchor(undefined); setOpen(path); setTab("doc"); setImage(null); setNavOpen(false); };
  // The one way in for the tree, recent changes, search, notifications and sources. PDFs and images open as originals; their bytes are not read as text.
  const openFile = (path: string) => {
    if (isPdf(path)) { setPdf({ path, page: 1 }); setTab("doc"); setNavOpen(false); }
    else if (IMAGE.test(path)) { setImage(path); setTab("doc"); setNavOpen(false); }
    else openPath(path);
  };
  const latest = useRef({ tree, shown });
  latest.current = { tree, shown };

  const loadDir = useCallback((dir: string) => fetchKbTree(dir).then((entries) => setTree((current) => ({ ...current, [dir]: entries }))).catch(() => {}), []);
  // A change on disk: the folders shown, the backup state and the open page, which is not a new reading of it.
  const refresh = useCallback(() => {
    setChanges((count) => count + 1);
    void fetchKbStatus().then((next) => {
      setStatus(next);
      if (!next.ready) return;
      for (const dir of new Set(["", ...Object.keys(latest.current.tree)])) void loadDir(dir);
      void fetchKbPages().then(setPages).catch(() => {});
      const path = latest.current.shown;
      if (path) void fetchKbDoc(path).then((next) => { if (latest.current.shown === path) setDoc(next); }).catch(() => {});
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
    if (!shown || !status?.ready) return;
    let live = true;
    setDoc(null);
    setDocFailed(false);
    // Only a page a person opened counts as a reading.
    void fetchKbDoc(shown, open !== null).then((next) => { if (live) setDoc(next); }).catch(() => { if (live) setDocFailed(true); });
    return () => { live = false; };
  }, [open, shown, status?.ready]);

  // Opening the page's search from a tab that has no left column: the column opens and takes the focus.
  useEffect(() => { if (searchFocus > 0) searchBox.current?.focus(); }, [searchFocus]);
  const togglePanel = (name: "ask" | "ingest") => {
    if (pdf) { setPdf(null); setPanel(name); } else setPanel(panel === name ? null : name);
  };
  // Files from the page's body or the editor go to the ingest panel, which shows how it went.
  const ingestFiles = (files: File[]) => { setDropped(files); setPdf(null); setPanel("ingest"); };
  useEffect(() => { if (navOpen && !navDrawer.current?.contains(document.activeElement)) navDrawer.current?.focus(); }, [navOpen]);
  useEffect(() => { if (slotPanel && !slot.current?.contains(document.activeElement)) slot.current?.focus(); }, [slotPanel]);
  const closeSlot = () => {
    if (pdf) setPdf(null);
    else if (panel) { panelButtons[panel].current?.focus(); setPanel(null); }
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (navOpen && (event.target as Element).closest("nav")) { setNavOpen(false); navToggle.current?.focus(); }
    else if (pdf || panel) closeSlot();
  };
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
  const linked = shown ? backlinks(visible, shown) : [];
  const title = doc?.exists ? docTitle(doc.path, doc.text) : "";
  const openConversation = (botId: string, threadId: string) => openThread(dispatch, { botId, threadId }, state, showThreads);
  const rows = (dir: string, depth: number): React.ReactNode => (tree[dir] ?? []).map((entry) => (
    <div key={entry.path}>
      <button
        type="button"
        data-kb-entry
        onClick={() => (entry.kind === "dir" ? toggle(entry.path) : openFile(entry.path))}
        title={entry.name}
        style={{ paddingInlineStart: 8 + depth * 12 }}
        className={cn("flex w-full items-center gap-1.5 rounded-md py-1 pe-2 text-start text-[13px] hover:bg-raised", (shown === entry.path || image === entry.path || pdf?.path === entry.path) ? "bg-raised text-ink" : "text-ink-secondary")}
      >
        {entry.kind === "dir" ? (expanded.has(entry.path) ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />) : <FileText size={14} className="shrink-0" />}
        {entry.kind === "dir" && <Folder size={14} className="shrink-0" />}
        <span className="min-w-0 truncate">{entry.name}</span>
      </button>
      {entry.kind === "dir" && expanded.has(entry.path) && rows(entry.path, depth + 1)}
    </div>
  ));

  return (
    <ToolPage label={t("kb.title")}>
      <div ref={container} className="@container/kb flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })}>
        <h1 className={TOOL_PAGE_TITLE}>{t("kb.title")}</h1>
        <span aria-hidden="true" className="h-0 basis-full @[760px]:hidden" />
        {(["doc", "table", "graph", "review"] as const).map((key) => (
          <button key={key} type="button" data-kb-tab={key} aria-pressed={tab === key} onClick={() => setTab(key)}
            className={cn("rounded-md px-2.5 py-1 text-[13px]", tab === key ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised")}>
            {t(`kb.tab.${key}`)}
          </button>
        ))}
        <ToolPageActions>
          {tab !== "doc" && <HeaderButton data-kb-search label={t("kb.search.placeholder")} icon={<Search size={16} />} onClick={() => { setTab("doc"); setNavOpen(true); setSearchFocus((count) => count + 1); }} />}
          {tab === "doc" && <HeaderButton ref={navToggle} data-kb-nav-toggle aria-expanded={navOpen} label={t("kb.nav.open")} icon={<Menu size={16} />} onClick={() => setNavOpen(!navOpen)} className={cn("@[1120px]:hidden", !(panel || pdf) && "@[760px]:hidden")} />}
          <HeaderButton ref={panelButtons.ingest} data-kb-panel="ingest" aria-pressed={slotPanel === "ingest"} label={t("kb.ingest.title")} icon={ingestBusy ? <Loader2 size={16} data-kb-busy className="animate-spin motion-reduce:animate-none" /> : <Inbox size={16} />} onClick={() => togglePanel("ingest")} />
          <HeaderButton ref={panelButtons.ask} data-kb-panel="ask" aria-pressed={slotPanel === "ask"} label={t("kb.ask.placeholder")} icon={<MessageCircleQuestion size={16} />} onClick={() => togglePanel("ask")} />
        </ToolPageActions>
      </ToolPageHeader>
      {status?.pushFailed && (
        <div role="alert" data-kb-backup className="border-b border-hairline/35 px-6 py-2 text-[12px] text-danger">
          <div className="flex items-center gap-3">
            <p className="font-semibold">{t("kb.backupFailed")}</p>
            <button type="button" data-kb-backup-details aria-expanded={backupDetails} onClick={() => setBackupDetails(!backupDetails)} className="underline">{t("kb.backupDetails")}</button>
          </div>
          <div className={backupDetails ? undefined : "hidden"}><p className="whitespace-pre-wrap break-words">{status.pushFailed}</p></div>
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
        <div
          className={cn("relative flex min-h-0 flex-1", dragging && "bg-accent/5")}
          onDragOver={(event) => { if (event.dataTransfer?.types?.includes("Files")) { event.preventDefault(); setDragging(true); } }}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
          onDrop={(event) => {
            setDragging(false);
            if (event.defaultPrevented || event.dataTransfer.files.length === 0) return;
            event.preventDefault();
            ingestFiles([...event.dataTransfer.files]);
          }}
        >
          {tab === "doc" && (
            <nav ref={navDrawer} tabIndex={-1} aria-label={t("kb.title")} className={cn(
              "min-h-0 w-64 shrink-0 flex-col gap-2 overflow-y-auto border-e border-hairline/35 bg-app p-2 @[760px]:w-60 @[1120px]:static @[1120px]:flex @[1120px]:w-64",
              navOpen ? "absolute inset-y-0 start-0 z-20 flex shadow-lg @[1120px]:shadow-none" : cn("hidden", !(panel || pdf) && "@[760px]:flex"),
            )}>
              <KbSearch pages={visible} deepSearch={status?.deepSearch === true} onOpen={openFile} inputRef={searchBox}>{rows("", 0)}</KbSearch>
            </nav>
          )}
          <section data-kb-body inert={narrow && ((tab === "doc" && navOpen) || panel !== null || pdf !== null)} className={cn("min-w-0 flex-1", tab === "table" ? "overflow-hidden" : "overflow-y-auto p-6")}>
            {tab === "doc" && (image || shown) && (
              <article data-kb-doc className="mx-auto flex max-w-3xl flex-col gap-3 has-[[data-kb-editor-preview]]:max-w-none">
                {image && (
                  <>
                    <h1 data-kb-doc-title className="text-[20px] font-semibold leading-[26px] text-ink">{image.split("/").pop()}</h1>
                    <img src={kbRawUrl(image)} alt={image} className="max-w-full" />
                  </>
                )}
                {!image && docFailed && <p className="text-[14px] text-ink-secondary">{t("kb.loadFailed")}</p>}
                {!image && doc && !doc.exists && (
                  <div className="flex flex-col items-start gap-2 text-[14px] text-ink-secondary">
                    <p>{t("kb.doc.empty")}</p>
                    <button type="button" onClick={() => setNavOpen(true)} className={cn(CONTROL, "hover:bg-raised @[760px]:hidden")}>{t("kb.doc.choose")}</button>
                  </div>
                )}
                {!image && doc?.exists && (
                  <>
                    <h1 data-kb-doc-title className="text-[20px] font-semibold leading-[26px] text-ink">{title}</h1>
                    {editing !== doc.path && <div data-kb-doc-meta className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-secondary">
                      <span>{doc.path.split("/").join(" › ")}</span>
                      {linked.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button type="button" data-kb-linked-from onClick={() => backlinksEnd.current?.scrollIntoView?.()} className="hover:text-ink">{linked.length === 1 ? t("kb.doc.linkedFromOne") : t("kb.doc.linkedFrom", { count: linked.length })}</button>
                        </>
                      )}
                      {editable(doc.path) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button type="button" data-kb-edit onClick={() => setEditing(doc.path)} className="hover:text-ink">
                            {t("kb.edit.start")}
                          </button>
                        </>
                      )}
                    </div>}
                    {editing === doc.path
                      ? <KbEditor key={doc.path} path={doc.path} doc={doc} pages={pages} onSaved={(saved) => setDoc((now) => (now?.path === saved.path ? saved : now))} onDone={() => setEditing(null)} onDropFiles={ingestFiles} />
                      : doc.path.toLowerCase().endsWith(".md")
                      ? <KbMarkdown path={doc.path} text={doc.text} pages={pages} onOpen={openTarget} anchor={anchor} title={title} />
                      : <div className="whitespace-pre-wrap text-[14px] text-ink">{doc.text}</div>}
                    {linked.length > 0 && (
                      <div ref={backlinksEnd} data-kb-backlinks className="flex flex-col gap-0.5 border-t border-hairline/35 pt-3">
                        <h2 className="text-[12px] font-semibold text-ink">{t("kb.side.backlinks")}</h2>
                        {linked.map((page) => <button key={page.path} type="button" data-kb-backlink onClick={() => openFile(page.path)} title={page.title} className="min-w-0 truncate rounded-md px-2 py-1 text-start text-[13px] text-ink-secondary hover:bg-raised">{page.title}</button>)}
                      </div>
                    )}
                  </>
                )}
              </article>
            )}
            <div className={cn("h-full", tab !== "table" && "hidden")}><KbTable pages={visible} onOpen={openFile} /></div>
            {tab === "review" && <KbReview pages={pages} onOpen={openFile} />}
            {tab === "graph" && <KbGraph pages={visible} onOpen={openFile} />}
          </section>
          <div ref={slot} tabIndex={-1} data-kb-slot className={cn(
            "absolute inset-0 z-10 min-h-0 flex-col bg-app @[760px]:static @[760px]:z-auto @[760px]:border-s @[760px]:border-hairline/35",
            panel || pdf ? "flex" : "hidden",
            pdf ? "@[760px]:min-w-0 @[760px]:flex-1" : "@[760px]:w-[min(360px,42%)] @[760px]:shrink-0 @[1120px]:w-[360px]",
          )}>
            {pdf && (
              <div className="flex min-h-0 flex-1 flex-col">
                <button type="button" data-kb-preview-close aria-label={t("kb.preview.close")} onClick={() => setPdf(null)} className="self-end p-1.5 text-ink-secondary hover:text-ink"><X size={14} /></button>
                <iframe title={pdf.path} src={`${kbRawUrl(pdf.path)}#page=${pdf.page}`} className="min-h-0 flex-1" />
              </div>
            )}
            <Panel name="ask" title={t("kb.ask.placeholder")} shown={slotPanel === "ask"} onClose={closeSlot}>
              <KbAsk noSteward={status?.steward === false} active={slotPanel === "ask"} pages={pages} onOpen={openTarget} onOpenConversation={openConversation} />
            </Panel>
            <Panel name="ingest" title={t("kb.ingest.title")} shown={slotPanel === "ingest"} onClose={closeSlot}>
              <KbIngest active={slotPanel === "ingest"} dropped={dropped} onBusy={setIngestBusy} onOpenConversation={openConversation}><KbSide pages={pages} version={changes} onOpen={openFile} /></KbIngest>
            </Panel>
          </div>
        </div>
      )}
      </div>
    </ToolPage>
  );
}
