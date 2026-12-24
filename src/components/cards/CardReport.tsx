import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import type { Message } from "@/state/store";
import { t } from "@/lib/i18n";
import { openCards, useCards } from "@/state/cards";
import "./card.css";

/** A report that became cards is one line in the chat, which opens them; its text unfolds under it. */
export function CardReport({ message, children }: { message: Message; children: ReactNode }) {
  const report = useCards()?.reports[message.id];
  const learn = useCards()?.cards.some((card) => card.messageId === message.id && card.kind === "learn");
  const [shown, setShown] = useState(false);
  if (!report) return children;
  const { total, left } = report;
  return <>
    <div className="my-1 flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" data-card-report={message.id} data-look={learn || !left ? "learn" : "act"} onClick={() => (left ? openCards({ messageId: message.id }) : setShown(!shown))}
        className="pc-line flex min-w-0 flex-1 items-center gap-3.5 rounded-[14px] border border-hairline py-3 pe-4 ps-3 text-start hover:bg-ink/[0.04]">
        <em aria-hidden>{left || "✓"}</em>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-[15px] text-ink">{message.automation?.name}</span>
          <span className="block text-[13px] text-ink-secondary">{left ? total > 1 ? t("cards.report.left", { total, left }) : t("cards.report.one") : t("cards.report.none")}</span>
        </span>
        <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
      </button>
      <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className="rounded-md px-2 py-1 text-[13px] text-ink-secondary hover:bg-ink/[0.06] hover:text-ink">{t(shown ? "cards.report.hide" : "cards.report.show")}</button>
    </div>
    {shown && children}
  </>;
}
