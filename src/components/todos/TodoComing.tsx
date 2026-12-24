import type { ReactNode } from "react";

import { t } from "@/lib/i18n";

export type ComingLine = { id: string; title: string };
export type ComingGroup = { key: string; when: string; lines: ComingLine[] };

/** Beside today's list: what rings next, and what comes after today. */
export function TodoComing({ rings, later, onOpen, onLater }: { rings: ComingGroup[]; later: ComingGroup[]; onOpen: (id: string) => void; onLater: () => void }) {
  const block = (key: "rings" | "later", title: ReactNode, groups: ComingGroup[]) => groups.length > 0 && (
    <section data-todo-coming={key}>
      <h2 className="text-[13px] font-medium leading-6 text-ink-secondary">{title}</h2>
      <ul className="mt-2 flex flex-col gap-3">
        {groups.map((group) => (
          <li key={group.key} className="flex gap-3">
            <span className="w-[72px] shrink-0 text-[13px] font-medium leading-6 tabular-nums text-ink">{group.when}</span>
            <span className="min-w-0 flex-1 border-s border-hairline/60 ps-3">
              {key === "rings" ? <span className="block text-[13px] leading-6 text-ink-secondary">{group.lines.map((line) => line.title).join(t("todos.listSeparator"))}</span> : group.lines.map((line) => (
                <button key={line.id} type="button" title={line.title} onClick={() => onOpen(line.id)} className="block w-full truncate rounded-md text-start text-[13px] leading-6 text-ink-secondary hover:text-ink touch:min-h-11">{line.title}</button>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <aside aria-label={t("todos.coming")} className="flex flex-col gap-8">
      {block("rings", t("todos.coming"), rings)}
      {block("later", <button type="button" onClick={onLater} className="hover:text-ink">{t("todos.later")}</button>, later)}
    </aside>
  );
}
