import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { searchKb, type KbHit, type KbPage } from "@/lib/kb";

import { CONTROL } from "./KbTable";
import { Select } from "@/components/Select";

/** The match of a snippet is wrapped in `<mark>`; start and end index the snippet's own text. */
const Snippet = ({ text, start, end }: KbHit["snippets"][number]) => (
  <p className="line-clamp-2 text-[12px] text-ink-secondary">{end > start ? <>{text.slice(0, start)}<mark className="rounded-sm bg-accent/25 px-0.5 text-ink">{text.slice(start, end)}</mark>{text.slice(end)}</> : text}</p>
);

/** A search box over `children` (the file tree): a query puts its results in their place. It asks 150 ms after the last keystroke; a deep (by meaning) search only on request, and only when it is on. */
export function KbSearch({ pages, deepSearch, onOpen, inputRef, children }: { pages: readonly KbPage[]; deepSearch: boolean; onOpen: (path: string) => void; inputRef?: RefObject<HTMLInputElement | null>; children?: ReactNode }) {
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].sort(), [pages]);
  const [q, setQ] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [hits, setHits] = useState<KbHit[] | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState<"instant" | "deep" | null>(null);
  const own = useRef<HTMLInputElement | null>(null);
  const box = inputRef ?? own;
  const run = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  const filters = filterProp && filterValue ? { [filterProp]: filterValue } : {};

  const ask = (deep: boolean) => {
    clearTimeout(pending.current);
    const mine = ++run.current;
    setWaiting(deep);
    setFailed(null);
    void searchKb(q.trim(), filters, deep ? "deep" : undefined)
      .then((next) => { if (run.current === mine) setHits(next); })
      .catch(() => { if (run.current === mine) { setHits([]); setFailed(deep ? "deep" : "instant"); } })
      .finally(() => { if (run.current === mine) setWaiting(false); });
  };
  // New words, filters or pages make an answer still on its way stale at once, not when the next request leaves.
  useEffect(() => {
    run.current += 1;
    if (!q.trim()) { setHits(null); setWaiting(false); setFailed(null); return; }
    pending.current = setTimeout(() => ask(false), 150);
    return () => { clearTimeout(pending.current); run.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` reads exactly these.
  }, [q, filterProp, filterValue, pages]);

  const query = q.trim();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <label className="relative flex h-8 min-w-0 flex-1 items-center">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute start-2 text-ink-secondary" />
          <input
            ref={box}
            type="search"
            value={q}
            placeholder={t("kb.search.placeholder")}
            aria-label={t("kb.search.placeholder")}
            onChange={(event) => setQ(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && deepSearch && query) ask(true);
              if (event.key === "Escape" && q) { event.preventDefault(); setQ(""); }
            }}
            className={`${CONTROL} h-8 w-full ps-7 pe-7 [&::-webkit-search-cancel-button]:hidden`}
          />
          {q && (
            <button type="button" aria-label={t("settings.search.clear")} onClick={() => { setQ(""); box.current?.focus(); }} className="absolute end-2 flex size-4 items-center justify-center text-ink-tertiary hover:text-ink">
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </label>
        <button type="button" data-kb-filter-toggle aria-label={t("kb.table.filter")} title={t("kb.table.filter")} aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}
          className={cn("flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-raised", filterProp && filterValue ? "text-accent" : "text-ink-secondary")}>
          <SlidersHorizontal size={14} />
        </button>
      </div>
      {filterOpen && (
        <div className="flex flex-col gap-2">
          <Select size="sm" aria-label={t("kb.table.filter")} value={filterProp} onChange={(event) => setFilterProp(event.target.value)}>
            <option value="">{t("kb.table.filter")}</option>
            {props.map((prop) => <option key={prop} value={prop}>{prop}</option>)}
          </Select>
          {filterProp && <input data-kb-filter-value aria-label={t("kb.table.filterValue")} placeholder={t("kb.table.filterValue")} value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={CONTROL} />}
        </div>
      )}
      {!query ? children : (
        <ul className="flex flex-col gap-1">
          {deepSearch && (
            <li>
              <button type="button" data-kb-deep onClick={() => ask(true)} className="w-full rounded-md px-2 py-1.5 text-start text-[13px] text-accent hover:bg-raised">{t("kb.search.deepFor", { q: query })}</button>
              {waiting && <p className="px-2 text-[13px] text-ink-secondary">{t("kb.search.deepWaiting")}</p>}
            </li>
          )}
          {failed && <li role="alert" className="px-2 text-[13px] text-danger">{t(failed === "deep" ? "kb.search.deepFailed" : "kb.search.failed")}</li>}
          {hits?.map((hit) => (
            <li key={hit.path}>
              <button type="button" data-kb-hit onClick={() => onOpen(hit.path)} className="flex w-full flex-col rounded-md px-2 py-1.5 text-start hover:bg-raised">
                <span className="truncate text-[13px] font-medium text-ink">{hit.title}</span>
                <span className="truncate text-[12px] text-ink-secondary">{hit.path.split("/").join(" › ")}</span>
                {hit.snippets[0] && <Snippet {...hit.snippets[0]} />}
              </button>
            </li>
          ))}
          {hits?.length === 0 && !waiting && !failed && <li className="px-2 text-[13px] text-ink-secondary">{t("kb.search.none")}</li>}
        </ul>
      )}
    </div>
  );
}
