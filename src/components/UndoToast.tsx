import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@/lib/i18n";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";

export type Toast = { text: string; undo: () => void; expire?: () => void; action?: { label: string; run: () => void } };
type ShownToast = Toast & { ref: (node: HTMLDivElement | null) => void };

const SHOWN_MS = 6000;

/** A toast with Undo, kept for a few seconds; a newer one replaces it. */
export function useUndoToast(initial: Toast | null = null): [toast: ShownToast | null, show: (toast: Toast | null) => void] {
  const [toast, setToast] = useState(initial);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const remaining = useRef(SHOWN_MS);
  useEffect(() => { remaining.current = SHOWN_MS; }, [toast]);
  useEffect(() => {
    if (!toast) return;
    let timer: number | undefined, started = 0;
    let hovered = node?.matches(":hover"), focused = node?.contains(document.activeElement);
    const pause = () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      remaining.current -= Date.now() - started;
    };
    const sync = () => {
      if (node && (hovered || focused || document.hidden)) return pause();
      if (timer !== undefined) return;
      started = Date.now();
      timer = window.setTimeout(() => { setToast(null); toast.expire?.(); }, remaining.current);
    };
    const events = new AbortController();
    const options = { signal: events.signal };
    node?.addEventListener("mouseenter", () => { hovered = true; sync(); }, options);
    node?.addEventListener("mouseleave", () => { hovered = false; sync(); }, options);
    node?.addEventListener("focusin", () => { focused = true; sync(); }, options);
    node?.addEventListener("focusout", () => { focused = false; sync(); }, options);
    document.addEventListener("visibilitychange", sync, options);
    sync();
    return () => { events.abort(); pause(); };
  }, [toast, node]);
  return [toast && { ...toast, ref: setNode }, setToast];
}

export function UndoToastStack({ children }: { children: React.ReactNode }) {
  return createPortal(<div className="fixed bottom-4 start-[calc(var(--rail-beside,0px)_+_1rem)] z-[60] flex flex-col items-start gap-2">{children}</div>, document.body);
}

export function UndoToast({ toast, onDone, inline }: { toast: ShownToast | null; onDone: () => void; inline?: boolean }) {
  const phone = useMediaQuery(PHONE_LAYOUT);
  if (!toast) return null;
  const row = (
    <div ref={phone ? undefined : toast.ref} role="status" className="flex max-w-[340px] items-center gap-3 rounded-xl border border-hairline/50 bg-card px-3.5 py-2.5 text-[13px] text-ink shadow-xl animate-fade-in motion-reduce:animate-none">
      <span className="min-w-0 line-clamp-2">{toast.text}</span>
      <button type="button" onClick={() => { toast.undo(); onDone(); }} className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-text hover:bg-ink/[0.06]">{t("common.undo")}</button>
      {toast.action && <button type="button" onClick={() => { toast.action!.run(); onDone(); }} className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-text hover:bg-ink/[0.06]">{toast.action.label}</button>}
    </div>
  );
  return inline ? row : <UndoToastStack>{row}</UndoToastStack>;
}
