import { useMemo, useState } from "react";
import { t } from "@/lib/i18n";
import type { KbPage } from "@/lib/kb";
import { propText as show, tableGroups } from "@/lib/kb-table";
import { Select } from "@/components/Select";

export const CONTROL = "rounded-md border border-hairline/50 bg-app px-2 py-1 text-[13px] text-ink";

/** Every page as a row: its title and each property any page has, filtered, grouped and sorted by a property. */
export function KbTable({ pages, onOpen }: { pages: readonly KbPage[]; onOpen: (path: string) => void }) {
  const props = useMemo(() => [...new Set(pages.flatMap((page) => Object.keys(page.props)))].sort(), [pages]);
  const [filterProp, setFilterProp] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [groupBy, setGroupBy] = useState("");
  const [sortProp, setSortProp] = useState("");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const groups = tableGroups(pages, {
    filters: filterProp && filterValue ? { [filterProp]: filterValue } : {},
    sort: sortProp ? { prop: sortProp, dir } : undefined,
    groupBy: groupBy || undefined,
  });
  const select = (label: string, value: string, set: (next: string) => void) => (
    <Select size="sm" aria-label={label} value={value} onChange={(event) => set(event.target.value)}>
      <option value="">{label}</option>
      {props.map((prop) => <option key={prop} value={prop}>{prop}</option>)}
    </Select>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {select(t("kb.table.filter"), filterProp, setFilterProp)}
        {filterProp && <input aria-label={t("kb.table.filterValue")} value={filterValue} onChange={(event) => setFilterValue(event.target.value)} className={CONTROL} />}
        {select(t("kb.table.groupBy"), groupBy, setGroupBy)}
        {select(t("kb.table.sortBy"), sortProp, setSortProp)}
        {sortProp && <button type="button" onClick={() => setDir(dir === "asc" ? "desc" : "asc")} className={CONTROL}>{t(dir === "asc" ? "kb.table.asc" : "kb.table.desc")}</button>}
      </div>
      {groups.map((group) => (
        <section key={group.key} data-kb-group={group.key}>
          {groupBy && <h3 className="mb-1 text-[13px] font-semibold text-ink-secondary">{group.key || t("kb.table.ungrouped")}</h3>}
          <div className="overflow-x-auto">
          <table className="w-full border-collapse text-start text-[13px]">
            <thead>
              <tr className="border-b border-hairline/40 text-ink-secondary">
                <th className="px-2 py-1.5 text-start font-semibold">{t("kb.table.title")}</th>
                {props.map((prop) => <th key={prop} className="px-2 py-1.5 text-start font-semibold">{prop}</th>)}
              </tr>
            </thead>
            <tbody>
              {group.rows.map((page) => (
                <tr key={page.path} data-kb-row={page.path} onClick={() => onOpen(page.path)} className="cursor-pointer border-b border-hairline/20 hover:bg-raised">
                  <td className="px-2 py-1.5"><button type="button" className="text-start text-accent hover:underline">{page.title}</button></td>
                  {props.map((prop) => <td key={prop} className="px-2 py-1.5 align-top">{show(page.props[prop])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      ))}
    </div>
  );
}
