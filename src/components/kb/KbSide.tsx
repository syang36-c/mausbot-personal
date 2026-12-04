import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { fetchKbRecent, type KbChange, type KbPage } from "@/lib/kb";
import { backlinks } from "@/lib/kb-pages";

const ROW = "rounded-md px-2 py-1 text-start text-[13px] text-ink-secondary hover:bg-raised";
const HEADING = "px-2 text-[12px] font-semibold text-ink";

/** What the open page is linked from, the latest ingests (by the log's entries, from Git). */
export function KbSide({ pages, path, onOpen, version }: { pages: readonly KbPage[]; path: string | null; onOpen: (path: string) => void; version: number }) {
  const [changes, setChanges] = useState<KbChange[]>([]);
  useEffect(() => {
    let live = true;
    void fetchKbRecent().then((next) => { if (live) setChanges(next); }).catch(() => {});
    return () => { live = false; };
  }, [version]);
  const linked = path ? backlinks(pages, path) : [];
  return (
    <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-s border-hairline/35 p-2">
      {path && (
        <section className="flex flex-col gap-0.5">
          <h2 className={HEADING}>{t("kb.side.backlinks")}</h2>
          {linked.map((page) => <button key={page.path} type="button" data-kb-backlink onClick={() => onOpen(page.path)} className={ROW}>{page.title}</button>)}
        </section>
      )}
      <section className="flex flex-col gap-1">
        <h2 className={HEADING}>{t("kb.side.recent")}</h2>
        {changes.map((change) => (
          <div key={change.hash} data-kb-change className="flex flex-col px-2 text-[12px] text-ink-secondary">
            <span className="text-ink">{change.subject}</span>
            <span>{change.author} · <time data-kb-change-at>{new Date(change.at).toLocaleString()}</time></span>
            {change.files.map((file) => <button key={file.path} type="button" data-kb-change-file onClick={() => onOpen(file.path)} className="break-all text-start text-accent hover:underline">{file.path}</button>)}
          </div>
        ))}
      </section>
    </aside>
  );
}
