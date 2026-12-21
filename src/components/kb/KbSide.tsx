import { ChevronDown, ChevronRight, FileText } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { MENU_ROW } from "@/components/menu-recipe";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { fetchKbRecent, type KbChange, type KbPage } from "@/lib/kb";
import { relativeTime } from "@/lib/memory";

const ROW = cn(MENU_ROW, "-mx-2 h-8 w-auto");
const isWikiPage = (path: string) => path.startsWith("wiki/") && path.endsWith(".md");

function KbChangeRow({ change, pages, onOpen }: { change: KbChange; pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const filesId = useId();
  const wiki = change.files.filter((file) => isWikiPage(file.path));
  const rest = change.files.filter((file) => !isWikiPage(file.path));
  const button = (path: string, label: string) => (
    <button key={path} type="button" data-kb-change-file title={label} onClick={() => onOpen(path)} className={cn(ROW, "truncate")}>
      <FileText size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
      <span dir="auto" className="truncate">{label}</span>
    </button>
  );
  return (
    <div data-kb-change className="flex min-w-0 flex-col py-2">
      <span dir="auto" title={change.subject} className="truncate text-[13px] font-medium leading-[18px] text-ink">{change.subject}</span>
      <div className="mt-0.5 flex items-baseline justify-between gap-2 text-[12px] leading-4 text-ink-secondary">
        <span dir="auto" title={change.author} className="truncate">{change.author}</span>
        <time data-kb-change-at dir="auto" title={new Date(change.at).toLocaleString()} className="shrink-0 font-medium tabular-nums text-ink-tertiary">{relativeTime(change.at)}</time>
      </div>
      {wiki.map(({ path }) => button(path, pages.find((page) => page.path === path)?.title ?? path))}
      {rest.length > 0 && (
        <>
          <button type="button" data-kb-change-more aria-expanded={open} aria-controls={filesId} onClick={() => setOpen(!open)} className={cn(ROW, "justify-between text-ink-secondary tabular-nums hover:text-ink")}>
            <bdi>{rest.length === 1 ? t("kb.recent.moreOne") : t("kb.recent.more", { count: rest.length })}</bdi>
            {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" className="rtl:-scale-x-100" />}
          </button>
          <div id={filesId} hidden={!open} className="flex flex-col">{rest.map(({ path }) => button(path, path))}</div>
        </>
      )}
    </div>
  );
}

export function KbSide({ pages, onOpen, version }: { pages: readonly KbPage[]; onOpen: (path: string) => void; version: number }) {
  const [changes, setChanges] = useState<KbChange[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setState("loading");
    void fetchKbRecent().then((next) => {
      if (!live) return;
      setChanges(next);
      setState("ready");
    }).catch(() => { if (live) setState("failed"); });
    return () => { live = false; };
  }, [version, retry]);

  return (
    <section className="flex min-w-0 flex-col text-[13px] leading-[18px] text-ink-secondary">
      <h2 className="font-medium text-ink-secondary">{t("kb.side.recent")}</h2>
      {state === "failed" ? (
        <div className="flex flex-wrap items-center justify-between gap-1 py-1">
          <span role="alert" className="text-danger">{t("kb.recent.failed")}</span>
          <button type="button" className="ui-button ui-button-md touch:min-h-10" onClick={() => setRetry(retry + 1)}>{t("kb.retry")}</button>
        </div>
      ) : !changes.length && (
        <p role="status" className="py-2">{state === "loading" ? t("kb.recent.loading") : t("kb.recent.empty")}</p>
      )}
      <div className="divide-y divide-hairline/35">
        {changes.map((change) => <KbChangeRow key={change.hash} change={change} pages={pages} onOpen={onOpen} />)}
      </div>
    </section>
  );
}
