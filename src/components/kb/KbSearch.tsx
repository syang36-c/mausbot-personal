import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ScanSearch, Search, SlidersHorizontal, X } from "lucide-react";
import { Select } from "@/components/Select";
import { nextMenuIndex } from "@/components/SidebarPopoverMenu";
import { MENU_ROW, SIMPLE_MENU_META, SIMPLE_MENU_ROW } from "@/components/menu-recipe";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { searchKb, type KbHit, type KbPage } from "@/lib/kb";
import { imeComposing } from "@/lib/send-key";
import { CONTROL, DARK_FIELD_BORDER, propLabel } from "./KbTable";

type Results = { state: "ready" | "deep"; hits: KbHit[] } | { state: "waiting" | "failed" | "deepFailed"; hits?: never };
const SEARCH_STOPS = "input[type=search], [data-kb-hit]";

function Snippet({ text, start, end }: KbHit["snippets"][number]) {
  const before = Array.from(text.slice(0, start));
  return (
    <p dir="auto" title={text} className="line-clamp-2 text-[12px] leading-4 text-ink-secondary [overflow-wrap:anywhere]">
      {end > start ? <>
        {before.length > 12 ? "…" + before.slice(-12).join("") : before.join("")}
        <mark className="rounded-sm bg-ink/[0.08] px-0.5 font-medium text-ink">{text.slice(start, end)}</mark>
        {text.slice(end)}
      </> : text}
    </p>
  );
}

export function KbSearch({ pages, deepSearch, onOpen, inputRef, children }: { pages: readonly KbPage[]; deepSearch: boolean; onOpen: (path: string) => void; inputRef?: RefObject<HTMLInputElement | null>; children?: ReactNode }) {
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].sort(), [pages]);
  const [q, setQ] = useState("");
  const query = q.trim();
  const filterId = useId();
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const own = useRef<HTMLInputElement | null>(null);
  const box = inputRef ?? own;
  const run = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  const ask = useCallback((deep: boolean) => {
    clearTimeout(pending.current);
    const mine = ++run.current;
    const filters = filterProp && filterValue ? { [filterProp]: filterValue } : {};
    setResults((last) => deep ? { state: "deep", hits: last?.hits ?? [] } : { state: "waiting" });
    void searchKb(query, filters, deep ? "deep" : undefined)
      .then((hits) => { if (run.current === mine) setResults({ state: "ready", hits }); })
      .catch(() => { if (run.current === mine) setResults({ state: deep ? "deepFailed" : "failed" }); });
  }, [query, filterProp, filterValue]);

  useEffect(() => {
    setResults(null);
    if (!query) return;
    pending.current = setTimeout(() => ask(false), 150);
    return () => { clearTimeout(pending.current); run.current += 1; };
  }, [ask, query, pages]);

  const waiting = results?.state === "deep";
  const deepLabel = waiting ? t("kb.search.deepWaiting") : t("kb.search.deepFor", { q: query });
  const clear = () => { setQ(""); box.current?.focus(); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key, target } = event;
    if (!q || event.defaultPrevented || imeComposing(event.nativeEvent)) return;
    if (!(target instanceof HTMLElement) || !target.matches(SEARCH_STOPS)) return;
    if (key === "Escape") { event.preventDefault(); clear(); return; }
    if (key === "Enter" && target === box.current && deepSearch && query && !waiting) ask(true);
    if (key !== "ArrowDown" && key !== "ArrowUp") return;
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(SEARCH_STOPS)];
    if (rows.length < 2) return;
    const next = nextMenuIndex(key, rows.indexOf(target), rows.length);
    if (next !== null) { event.preventDefault(); rows[next]!.focus(); }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-1">
        <div className={cn("flex h-8 min-w-0 flex-1 items-center rounded-lg border border-transparent bg-inset ps-2 focus-within:border-focus touch:h-10", DARK_FIELD_BORDER)}>
          <label className="flex h-full min-w-0 flex-1 items-center gap-2 pe-1">
            <Search size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
            <input
              ref={box}
              type="search"
              dir="auto"
              value={q}
              placeholder={t("kb.header.search")}
              aria-label={t("kb.search.placeholder")}
              onChange={(event) => setQ(event.target.value)}
              className="h-full min-w-0 flex-1 text-ellipsis bg-transparent text-[13px] leading-5 text-ink placeholder:text-ink-tertiary [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          {q && (
            <button type="button" aria-label={t("settings.search.clear")} onClick={clear} className="ui-icon-button ui-button-ghost min-h-7 w-7 shrink-0 touch:w-10">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <button type="button" data-kb-filter-toggle aria-label={t("kb.table.filter")} title={t("kb.table.filter")} aria-expanded={filterOpen} aria-controls={filterId} onClick={() => setFilterOpen(!filterOpen)}
          className={cn("ui-icon-button ui-button-ghost shrink-0 touch:w-10", filterOpen && "bg-ink/[0.06]", filterProp && filterValue && "text-accent-text")}>
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
      </div>
      <div id={filterId} hidden={!filterOpen} className="flex flex-col gap-2">
        {filterOpen && <Select size="sm" aria-label={t("kb.table.filter")} value={filterProp} onChange={(event) => setFilterProp(event.target.value)}>
          <option value="">{t("kb.table.filter")}</option>
          {props.map((prop) => <option key={prop} value={prop}>{propLabel(prop)}</option>)}
        </Select>}
        {filterProp && <input data-kb-filter-value dir="auto" aria-label={t("kb.table.filterValue")} placeholder={t("kb.table.filterValue")} value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={cn(CONTROL, "h-8 min-w-0 rounded-lg placeholder:text-ink-tertiary touch:h-10")} />}
      </div>
      {!query ? children : (
        <ul className="flex min-w-0 flex-col gap-1 text-[13px] leading-[18px] text-ink-secondary">
          {deepSearch && (
            <li>
              <button type="button" data-kb-deep onClick={() => ask(true)} disabled={waiting} title={deepLabel} className={cn(MENU_ROW, "h-8 text-ink-secondary disabled:opacity-100")}>
                <ScanSearch size={16} aria-hidden="true" className="shrink-0" />
                <span aria-live={waiting ? "polite" : "off"} className="truncate">{deepLabel}</span>
              </button>
            </li>
          )}
          {results?.state === "waiting" && <li role="status" className="px-2 py-1.5">{t("kb.search.waiting")}</li>}
          {(results?.state === "failed" || results?.state === "deepFailed") && (
            <li className="flex flex-wrap items-center justify-between gap-1 px-2">
              <span role="alert" className="text-danger">{t(results.state === "deepFailed" ? "kb.search.deepFailed" : "kb.search.failed")}</span>
              {results.state === "failed" && <button type="button" onClick={() => ask(false)} className="ui-button ui-button-md touch:min-h-10">{t("kb.retry")}</button>}
            </li>
          )}
          {results?.hits?.map((hit) => (
            <li key={hit.path}>
              <button type="button" data-kb-hit title={hit.path} onClick={() => onOpen(hit.path)} className={cn(SIMPLE_MENU_ROW, "flex-col items-stretch gap-0.5 py-1.5")}>
                <span dir="auto" className="truncate font-medium" title={hit.title}>{hit.title}</span>
                <span dir="ltr" title={hit.path} className={SIMPLE_MENU_META}>
                  {hit.path.split("/").map((part, i) => <Fragment key={i}>{i > 0 && " › "}<bdi>{part}</bdi></Fragment>)}
                </span>
                {hit.snippets[0] && <Snippet {...hit.snippets[0]} />}
              </button>
            </li>
          ))}
          {results?.state === "ready" && !results.hits.length && (
            <li role="status" className="px-2 py-1.5">
              <p className="text-ink">{t("kb.search.none")}</p>
              <p>{t("kb.search.tryOtherWords")}</p>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
