import { LoaderCircle } from "lucide-react";
import { useRef } from "react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useOnScreen } from "@/lib/on-screen";
import { useSlow } from "@/lib/use-slow";

export function ImageLoading({ name, className, onRetry }: { name: string; className: string; onRetry?: () => void }) {
  const tile = useRef<HTMLSpanElement>(null);
  const moving = useOnScreen(tile);
  const slow = useSlow(moving);
  return (
    <span ref={tile} className={cn("flex flex-wrap items-center justify-center gap-x-2 gap-y-1", moving && !slow && "animate-pulse motion-reduce:animate-none", className)} role="status">
      <LoaderCircle size={17} className={cn("text-ink-tertiary", moving && "animate-spin")} />
      <span className="sr-only">{t("attach.loadingName", { name })}</span>
      {slow && <span className="text-[12px] text-ink-secondary">{t("externalAgents.stillWaiting")}</span>}
      {slow && onRetry && <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onRetry(); }} className="relative z-10 text-[12px] text-ink underline underline-offset-2">{t("chat.retry")}</button>}
    </span>
  );
}
