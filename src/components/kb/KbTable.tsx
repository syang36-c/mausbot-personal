import { ArrowDown, ArrowUp, ArrowUpDown, Check, Columns3 } from "lucide-react";
import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { MENU_GUTTER, MENU_ROW, MENU_SHEET } from "@/components/menu-recipe";
import { modelMenuKey } from "@/components/model-menu-keys";
import { Select } from "@/components/Select";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { t, tFromServer } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import { propText as show, tableGroups, type TableOptions } from "@/lib/kb-table";
import type { Typeahead } from "@/lib/menu-keys";
import { useActiveLocale } from "@/lib/use-active-locale";

export const CONTROL = "rounded-md border border-hairline/50 bg-app px-2 py-1 text-[13px] text-ink disabled:opacity-50";
export const DARK_FIELD_BORDER = "[@container_style(--code-color-scheme:dark)]:border-ink-tertiary/70";

const COLUMNS_KEY = "kb.table.columns";
const DATES = new Set(["updated", "created"]);

const savedColumns = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
};

export const propLabel = (prop: string) => prop === "title" ? t("kb.table.title") : tFromServer(`kb.prop.${prop}`, prop);

function cellValue(prop: string, value: unknown) {
  const text = show(value);
  if (prop === "tags" && text) {
    const tags = Array.isArray(value) ? value.map(show).filter(Boolean) : [text];
    return (
      <div title={text} className="max-w-56 truncate">
        {tags.map((tag, index) => (
          <Fragment key={index}>
            {index > 0 && <span className="sr-only">, </span>}
            <span className="ui-chip me-1 bg-ink/[0.06] align-middle"><span className="truncate">{tag}</span></span>
          </Fragment>
        ))}
      </div>
    );
  }
  return <div title={text} className={cn("max-w-[24ch] truncate", DATES.has(prop) && "text-[12px] font-medium tabular-nums text-ink-tertiary")}>{text}</div>;
}

export const KbTable = memo(function KbTable({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  useActiveLocale();
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].filter((prop) => prop !== "title").sort(), [pages]);
  const hasCategory = useMemo(() => pages.some((page) => show(page.props.category) !== ""), [pages]);
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [groupBy, setGroupBy] = useState("");
  const [sort, setSort] = useState<TableOptions["sort"]>();
  const [picked, setPicked] = useState(savedColumns);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef<Typeahead | null>(null);
  const closeMenu = () => {
    setMenuOpen(false);
    menu.current?.querySelector("button")?.focus();
  };
  usePopoverDismiss(menuOpen, menu, closeMenu);
  useEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLButtonElement>("[data-kb-column]:not(:disabled)")?.focus();
  }, [menuOpen]);
  const groups = useMemo(() => tableGroups(pages, {
    filters: filterProp && filterValue ? { [filterProp]: filterValue } : {},
    sort,
    groupBy: groupBy || undefined,
  }), [pages, filterProp, filterValue, sort, groupBy]);
  const columns = [...new Set([
    "type", ...(hasCategory ? ["category"] : []), "platform", "evidence", "updated", "tags",
    ...[filterProp && filterValue ? filterProp : "", groupBy, sort?.prop ?? "", ...picked].filter(Boolean).sort(),
  ])].filter((prop) => prop !== "title");
  const total = new Set(groups.flatMap((group) => group.rows.map((page) => page.path))).size;
  const toggle = (prop: string) => {
    const next = picked.includes(prop) ? picked.filter((name) => name !== prop) : [...picked, prop];
    setPicked(next);
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(next));
  };
  const sortBy = (prop: string) => setSort({ prop, dir: sort?.prop === prop && sort.dir === "asc" ? "desc" : "asc" });
  const Direction = sort?.dir === "desc" ? ArrowDown : ArrowUp;
  const directionLabel = t(sort?.dir === "desc" ? "kb.table.desc" : "kb.table.asc");
  const select = (label: string, value: string, set: (next: string) => void) => (
    <Select variant="ghost" className="max-w-44 touch:[&_[data-look=select]]:h-10" aria-label={label} value={value} onChange={(event) => set(event.target.value)}>
      <option value="">{label}</option>
      {[...new Set(["title", ...props, value])].filter(Boolean).map((prop) => <option key={prop} value={prop}>{propLabel(prop)}</option>)}
    </Select>
  );
  return (
    <div data-kb-table className="@container isolate flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline/35 px-6 py-2">
        <div className="flex min-w-0 items-center gap-1">
          {select(t("kb.table.filter"), filterProp, setFilterProp)}
          {filterProp && (
            <input aria-label={t("kb.table.filterValue")} placeholder={t("kb.table.filterValue")} value={filterValue}
              onChange={(event) => setFilterValue(event.target.value)} className={cn(CONTROL, "h-7 w-32 min-w-0 rounded-lg touch:h-10")} />
          )}
        </div>
        {select(t("kb.table.groupBy"), groupBy, setGroupBy)}
        <div className="flex min-w-0 items-center gap-1">
          {select(t("kb.table.sortBy"), sort?.prop ?? "", (prop) => setSort(prop ? { prop, dir: sort?.dir ?? "asc" } : undefined))}
          {sort && (
            <button type="button" onClick={() => sortBy(sort.prop)} className="ui-icon-button ui-button-ghost size-7 min-h-7 shrink-0 touch:size-10"
              title={directionLabel} aria-label={directionLabel}>
              <Direction size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-2">
          <span data-kb-count dir="auto" className="text-[12px] tabular-nums text-ink-tertiary">{total === 1 ? t("kb.table.countOne") : t("kb.table.count", { count: total })}</span>
          <div ref={menu} data-kb-columns className="relative">
            <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!props.length} onClick={() => setMenuOpen(!menuOpen)} className="ui-button ui-button-md ui-button-ghost">
              <Columns3 size={16} aria-hidden="true" />
              {t("kb.table.columns")}
            </button>
            {menuOpen && (
              <div role="menu" aria-label={t("kb.table.columns")} onKeyDown={(event) => modelMenuKey(event, { query: "", typed, close: closeMenu })}
                className={cn(MENU_SHEET, "absolute end-0 top-full z-30 mt-1 max-h-72 w-52 overflow-y-auto")}>
                {props.map((prop) => (
                  <button key={prop} type="button" role="menuitemcheckbox" aria-checked={columns.includes(prop)} disabled={columns.includes(prop) && !picked.includes(prop)}
                    data-menu-row data-kb-column={prop} onClick={() => toggle(prop)} className={MENU_ROW}>
                    <span className={MENU_GUTTER}>{columns.includes(prop) && <Check size={16} aria-hidden="true" />}</span>
                    <span className="truncate" title={propLabel(prop)}>{propLabel(prop)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div data-kb-table-scroll className="min-h-0 flex-1 scroll-pt-8 scroll-ps-[min(14rem,45cqw)] overflow-auto touch:scroll-pt-10">
        <table className="w-full border-separate border-spacing-0 text-start text-[13px] leading-[18px] text-ink-secondary">
          <thead>
            <tr>
              {["title", ...columns].map((prop) => {
                const active = sort?.prop === prop;
                const label = propLabel(prop);
                const action = t("table.sort", { column: label });
                return (
                  <th key={prop} scope="col" aria-sort={active ? sort.dir === "asc" ? "ascending" : "descending" : undefined}
                    className={cn("sticky top-0 z-10 border-b border-hairline/40 bg-app text-start text-[12px] font-medium",
                      prop === "title" && "start-0 z-20 w-full min-w-[min(14rem,45cqw)] border-e")}>
                    <button type="button" title={action} aria-label={action} onClick={() => sortBy(prop)}
                      className={cn("group flex h-8 w-full items-center gap-1 px-3 hover:bg-ink/[0.06] hover:text-ink active:bg-ink/[0.08] focus-visible:-outline-offset-2! touch:h-10",
                        prop === "title" && "ps-6", active && "text-ink")}>
                      <span className="max-w-[24ch] shrink-0 truncate">{label}</span>
                      {active ? <Direction size={14} aria-hidden="true" /> : <ArrowUpDown size={14} aria-hidden="true" className="invisible text-ink-tertiary group-hover:visible group-focus-visible:visible touch:visible" />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key}>
              {groupBy && (
                <tr data-kb-group={group.key}>
                  <th scope="rowgroup" colSpan={columns.length + 1} className="pb-1 pt-3 text-start font-medium">
                    <div className="sticky start-0 flex w-fit max-w-[100cqw] items-center gap-2 px-6">
                      <span className="truncate" title={group.key}>{group.key || t("kb.table.ungrouped")}</span>
                      <span className="text-[12px] font-normal tabular-nums text-ink-tertiary">{group.rows.length}</span>
                    </div>
                  </th>
                </tr>
              )}
              {group.rows.map((page) => (
                <tr key={page.path} data-kb-row={page.path} onClick={() => onOpen(page.path)} className="group cursor-pointer hover:bg-raised focus-within:bg-raised">
                  <td className="sticky start-0 max-w-0 border-b border-e border-hairline/20 bg-app group-hover:bg-raised group-focus-within:bg-raised">
                    <button type="button" title={page.title} className="flex h-9 w-full items-center pe-3 ps-6 text-start font-medium text-ink underline-offset-2 hover:underline focus-visible:-outline-offset-2! touch:h-10">
                      <span dir="auto" className="truncate">{page.title}</span>
                    </button>
                  </td>
                  {columns.map((prop) => (
                    <td key={prop} className="border-b border-hairline/20 px-3">{cellValue(prop, page.props[prop])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
        {total === 0 && <p role="status" className="sticky start-0 px-6 py-8 text-center text-[13px] text-ink-secondary">{t(pages.length ? "kb.table.noMatches" : "kb.table.empty")}</p>}
      </div>
    </div>
  );
});
