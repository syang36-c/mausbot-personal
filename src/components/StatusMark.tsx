import type { Mark } from "@/lib/sidebar-attention";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";

/** The one mark every list, tab and button wears: a green dot while something needs the person, a turning ring while
 * something works, and nothing otherwise. */
export function StatusMark({ mark, size = 12, className, label }: { mark: Mark; size?: number; className?: string; /** In place of its own words; "" when its row already says it. */ label?: string }) {
  if (!mark) return null;
  const words = label ?? t(mark === "needs" ? "sidebar.preview.waiting" : "chat.activity.working");
  const a11y = words ? { role: "img", "aria-label": words, title: words } : { "aria-hidden": true as const };
  return (
    <span data-status-mark={mark} {...a11y} style={{ width: size, height: size }} className={cn("inline-flex shrink-0 items-center justify-center", className)}>
      {mark === "needs"
        ? <span className="size-2 rounded-full bg-success" />
        : <svg viewBox="0 0 16 16" fill="none" className="size-full animate-spin text-success motion-reduce:animate-none">
            <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.24" strokeWidth="2.2" />
            <path d="M13.5 8a5.5 5.5 0 0 0-5.5-5.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>}
    </span>
  );
}

/** The same mark on the corner of a picture or an icon, cut out of what is behind it. */
export function CornerMark({ mark, className, label }: { mark: Mark; className?: string; label?: string }) {
  return <StatusMark mark={mark} label={label} size={mark === "needs" ? 11 : 13} className={cn("pointer-events-none absolute -bottom-0.5 -right-0.5 rounded-full bg-[var(--row,var(--color-panel))]", className)} />;
}
