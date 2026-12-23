import type { MouseEventHandler } from "react";
import { Monitor } from "lucide-react";
import { COMPACT_BUBBLE } from "@/lib/compact-chip";
import { cn } from "@/lib/cn";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "./elevated";
import { t } from "@/lib/i18n";
import { CornerMark } from "./StatusMark";

export function WatchScreenButton({ round, disabled, onClick }: { round: boolean; disabled: boolean; onClick: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <button
      data-testid="watch-screen"
      disabled={disabled}
      onClick={onClick}
      data-tour={round ? "computer" : undefined}
      className={cn("flex items-center rounded-full text-ink-secondary hover:text-ink", ELEVATED_FLOAT, ELEVATED_HOVER, round ? "relative size-9 justify-center" : cn("h-9 gap-1.5 px-3 text-[13px]", COMPACT_BUBBLE))}
      title={t("chat.watchScreenHint")} aria-label={t("chat.watchScreen")}
    >
      <Monitor size={round ? 16 : 13} aria-hidden="true" />
      {round ? <CornerMark mark="working" label="" className="bottom-auto right-0.5 top-0.5" /> : <span>{t("chat.watchScreen")}</span>}
    </button>
  );
}
