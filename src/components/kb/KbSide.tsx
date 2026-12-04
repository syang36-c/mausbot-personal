import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { fetchKbRecent, type KbChange, type KbPage } from "@/lib/kb";
import { relativeTime } from "@/lib/memory";

const HEADING = "text-[12px] font-semibold text-ink";
const FILE = "min-w-0 truncate text-start text-accent hover:underline";
const isWikiPage = (path: string) => path.startsWith("wiki/") && path.endsWith(".md");

/** One ingest: its wiki pages by title, every other file behind a count. */
function KbChangeRow({ change, pages, onOpen }: { change: KbChange; pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const wiki = change.files.filter((file) => isWikiPage(file.path));
  const rest = change.files.filter((file) => !isWikiPage(file.path));
  const button = (file: { path: string }, label: string) => <button key={file.path} type="button" data-kb-change-file title={label} onClick={() => onOpen(file.path)} className={FILE}>{label}</button>;
  return (
    <div data-kb-change className="flex flex-col text-[12px] text-ink-secondary">
      <span className="text-ink">{change.subject}</span>
      <span>{change.author} · <time data-kb-change-at title={new Date(change.at).toLocaleString()}>{relativeTime(change.at)}</time></span>
      {wiki.map((file) => button(file, pages.find((page) => page.path === file.path)?.title ?? file.path))}
      {rest.length > 0 && (
        <>
          <button type="button" data-kb-change-more aria-expanded={open} onClick={() => setOpen(!open)} className="text-start hover:text-ink">
            {rest.length === 1 ? t("kb.recent.moreOne") : t("kb.recent.more", { count: rest.length })}
          </button>
          <div className={open ? "flex flex-col" : "hidden"}>{rest.map((file) => button(file, file.path))}</div>
        </>
      )}
    </div>
  );
}

/** The latest ingests (by the log's entries, from Git). */
export function KbSide({ pages, onOpen, version }: { pages: readonly KbPage[]; onOpen: (path: string) => void; version: number }) {
  const [changes, setChanges] = useState<KbChange[]>([]);
  useEffect(() => {
    let live = true;
    void fetchKbRecent().then((next) => { if (live) setChanges(next); }).catch(() => {});
    return () => { live = false; };
  }, [version]);
  return (
    <section className="flex flex-col gap-1">
        <h2 className={HEADING}>{t("kb.side.recent")}</h2>
        {changes.map((change) => <KbChangeRow key={change.hash} change={change} pages={pages} onOpen={onOpen} />)}
    </section>
  );
}
