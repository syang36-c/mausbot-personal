import { Check, Columns3 } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import { MENU_GUTTER, MENU_ROW } from "@/components/menu-recipe";
import { Select } from "@/components/Select";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import { propText as show, tableGroups } from "@/lib/kb-table";

export const CONTROL = "rounded-md border border-hairline/50 bg-app px-2 py-1 text-[13px] text-ink disabled:opacity-50";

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

const cellWidth = (prop: string) => (DATES.has(prop) ? "whitespace-nowrap tabular-nums" : "max-w-[24ch] truncate");

/** Every page as a row: its title and the properties that matter, filtered, grouped and sorted by a property. */
// Kept mounted under the document tab: a render of the page around it must not rebuild every row.
export const KbTable = memo(function KbTable({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].filter((prop) => prop !== "title").sort(), [pages]);
  const hasCategory = useMemo(() => pages.some((page) => show(page.props.category) !== ""), [pages]);
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [groupBy, setGroupBy] = useState("");
  const [sortProp, setSortProp] = useState("");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [picked, setPicked] = useState(savedColumns);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  usePopoverDismiss(menuOpen, menu, () => setMenuOpen(false));
  const groups = useMemo(() => tableGroups(pages, {
    filters: filterProp && filterValue ? { [filterProp]: filterValue } : {},
    sort: sortProp ? { prop: sortProp, dir } : undefined,
    groupBy: groupBy || undefined,
  }), [pages, filterProp, filterValue, sortProp, dir, groupBy]);
  const columns = [...new Set([
    "type", ...(hasCategory ? ["category"] : []), "platform", "evidence", "updated", "tags",
    ...[filterProp && filterValue ? filterProp : "", groupBy, sortProp, ...picked].filter(Boolean).sort(),
  ])].filter((prop) => prop !== "title");
  const total = new Set(groups.flatMap((group) => group.rows.map((page) => page.path))).size;
  const toggle = (prop: string) => {
    const next = picked.includes(prop) ? picked.filter((name) => name !== prop) : [...picked, prop];
    setPicked(next);
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(next));
  };
  const select = (label: string, value: string, set: (next: string) => void) => (
    <Select size="sm" className="flex-1" aria-label={label} value={value} onChange={(event) => set(event.target.value)}>
      <option value="">{label}</option>
      {[...new Set(["title", ...props])].map((prop) => <option key={prop} value={prop}>{prop}</option>)}
    </Select>
  );
  return (
    <div data-kb-table className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-hairline/35 bg-app px-6 py-2">
        {select(t("kb.table.filter"), filterProp, setFilterProp)}
        {filterProp && <input aria-label={t("kb.table.filterValue")} value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={cn(CONTROL, "min-w-0 flex-1")} />}
        {select(t("kb.table.groupBy"), groupBy, setGroupBy)}
        {select(t("kb.table.sortBy"), sortProp, setSortProp)}
        {sortProp && <button type="button" onClick={() => setDir(dir === "asc" ? "desc" : "asc")} className={cn(CONTROL, "shrink-0")}>{t(dir === "asc" ? "kb.table.asc" : "kb.table.desc")}</button>}
        <span data-kb-count className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">{total === 1 ? t("kb.table.countOne") : t("kb.table.count", { count: total })}</span>
        <div ref={menu} data-kb-columns className="relative shrink-0">
          <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} className={cn(CONTROL, "flex items-center gap-1.5 hover:bg-raised")}>
            <Columns3 size={14} aria-hidden="true" />
            {t("kb.table.columns")}
          </button>
          {menuOpen && (
            <div role="menu" className="popover-surface absolute end-0 top-full z-20 mt-1 flex max-h-72 min-w-48 flex-col overflow-y-auto rounded-xl border border-hairline/50 bg-menu p-1.5">
              {props.map((prop) => (
                <button key={prop} type="button" role="menuitemcheckbox" aria-checked={columns.includes(prop)} disabled={columns.includes(prop) && !picked.includes(prop)} data-kb-column={prop} onClick={() => toggle(prop)} className={MENU_ROW}>
                  <span className={MENU_GUTTER}>{columns.includes(prop) && <Check size={16} aria-hidden="true" />}</span>
                  <span className="truncate">{prop}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div data-kb-table-scroll className="min-h-0 flex-1 overflow-auto">
      <table className="border-separate border-spacing-0 text-start text-[13px]">
        <thead>
          <tr className="text-ink-secondary">
            <th className="sticky start-0 top-0 z-20 border-b border-e border-hairline/40 bg-app px-2 py-1.5 text-start font-semibold">{t("kb.table.title")}</th>
            {columns.map((prop) => <th key={prop} className="sticky top-0 z-10 whitespace-nowrap border-b border-hairline/40 bg-app px-2 py-1.5 text-start font-semibold">{prop}</th>)}
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            {groupBy && (
              <tr data-kb-group={group.key}>
                <th colSpan={columns.length + 1} className="px-2 pb-1 pt-3 text-start text-[13px] font-semibold text-ink-secondary">
                  {group.key || t("kb.table.ungrouped")} <span className="font-normal tabular-nums text-ink-tertiary">{group.rows.length}</span>
                </th>
              </tr>
            )}
            {group.rows.map((page) => (
              <tr key={page.path} data-kb-row={page.path} onClick={() => onOpen(page.path)} className="group cursor-pointer hover:bg-raised">
                <td className="sticky start-0 border-b border-e border-hairline/40 bg-app px-2 py-1.5 group-hover:bg-raised">
                  <button type="button" title={page.title} className="block max-w-[28ch] truncate text-start text-accent hover:underline">{page.title}</button>
                </td>
                {columns.map((prop) => {
                  const text = show(page.props[prop]);
                  return <td key={prop} className="border-b border-hairline/20 px-2 py-1.5 align-top"><div title={text} className={cellWidth(prop)}>{text}</div></td>;
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      </div>
    </div>
  );
});
