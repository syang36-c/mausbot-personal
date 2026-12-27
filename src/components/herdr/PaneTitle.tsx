import { useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

/** The box a pane's name is changed in. Leaving it by Escape or with nothing written changes nothing. */
export function PaneNameField({ name, title, onDone, className }: { /** What it opens with. */ name: string; /** What the pane is called now. */ title: string; onDone: (name?: string) => void; className?: string }) {
  const [draft, setDraft] = useState(name);
  const done = () => onDone(draft.trim() && draft.trim() !== name ? draft.trim() : undefined);
  return (
    <form className="flex min-w-0 flex-1 items-center" onSubmit={(e) => { e.preventDefault(); done(); }}>
      <input type="text" dir="auto" autoFocus value={draft} placeholder={title} aria-label={t("externalAgents.editTitle")}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft(e.target.value)} onBlur={done}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onDone(); } }}
        className={cn("h-6 w-full min-w-0 max-w-[280px] rounded-md border border-focus bg-inset px-1.5 text-[12px] text-ink focus:outline-none", className)} />
    </form>
  );
}
