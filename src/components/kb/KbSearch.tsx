import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { searchKb, type KbHit, type KbPage } from "@/lib/kb";

import { CONTROL } from "./KbTable";
import { Select } from "@/components/Select";

/** The match of a snippet is wrapped in `<mark>`; start and end index the snippet's own text. */
const Snippet = ({ text, start, end }: KbHit["snippets"][number]) => (
  <p className="text-[12px] text-ink-secondary">{text.slice(0, start)}<mark>{text.slice(start, end)}</mark>{text.slice(end)}</p>
);

/** A search box that asks 150 ms after the last keystroke; a deep (by meaning) search only on request, and only when it is on. */
export function KbSearch({ pages, deepSearch, onOpen }: { pages: readonly KbPage[]; deepSearch: boolean; onOpen: (path: string) => void }) {
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].sort(), [pages]);
  const [q, setQ] = useState("");
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [hits, setHits] = useState<KbHit[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  const filters = filterProp && filterValue ? { [filterProp]: filterValue } : {};

  const ask = (deep: boolean) => {
    clearTimeout(pending.current);
    const mine = ++run.current;
    setWaiting(deep);
    setFailed(false);
    void searchKb(q, filters, deep ? "deep" : undefined)
      .then((next) => { if (run.current === mine) setHits(next); })
      .catch(() => { if (run.current === mine) { setHits([]); setFailed(deep); } })
      .finally(() => { if (run.current === mine) setWaiting(false); });
  };
  useEffect(() => {
    if (!q.trim()) { run.current += 1; setHits([]); setWaiting(false); setFailed(false); return; }
    pending.current = setTimeout(() => ask(false), 150);
    return () => clearTimeout(pending.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` reads exactly these.
  }, [q, filterProp, filterValue]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={q}
          placeholder={t("kb.search.placeholder")}
          aria-label={t("kb.search.placeholder")}
          onChange={(event) => setQ(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && deepSearch && q.trim()) ask(true); }}
          className={`${CONTROL} min-w-48 flex-1`}
        />
        <Select size="sm" aria-label={t("kb.table.filter")} value={filterProp} onChange={(event) => setFilterProp(event.target.value)}>
          <option value="">{t("kb.table.filter")}</option>
          {props.map((prop) => <option key={prop} value={prop}>{prop}</option>)}
        </Select>
        {filterProp && <input data-kb-filter-value aria-label={t("kb.table.filterValue")} placeholder={t("kb.table.filterValue")} value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={CONTROL} />}
        {deepSearch && <button type="button" data-kb-deep disabled={!q.trim()} onClick={() => ask(true)} className={`${CONTROL} hover:bg-raised`}>{t("kb.search.deep")}</button>}
      </div>
      {waiting && <p className="text-[13px] text-ink-secondary">{t("kb.search.deepWaiting")}</p>}
      {failed && <p role="alert" className="text-[13px] text-danger">{t("kb.search.deepFailed")}</p>}
      <ul className="flex flex-col gap-1">
        {hits.map((hit) => (
          <li key={hit.path}>
            <button type="button" data-kb-hit onClick={() => onOpen(hit.path)} className="flex w-full flex-col rounded-md px-2 py-1.5 text-start hover:bg-raised">
              <span className="text-[14px] text-ink">{hit.title}</span>
              {hit.snippets.map((snippet, index) => <Snippet key={index} {...snippet} />)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
