import { ChevronDown, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { captureFailure } from "@/lib/kb-capture-notice";
import { fetchKbCaptures, postKbCapture, uploadKbInbox } from "@/lib/kb";
import { listenLiveFrames } from "@/lib/live-events";
import type { WireKbCapture } from "../../../shared/kb-capture";
import { CONTROL } from "./KbTable";

const isWebLink = (text: string) => {
  try { return /^https?:$/.test(new URL(text).protocol); } catch { return false; }
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A link typed here or a file dropped here is queued for the steward; what is under way is listed under it, what failed is folded below. */
export function KbIngest({ active, dropped, onBusy, onOpenConversation, children }: {
  active: boolean;
  /** Files dropped on the page; each new array is queued once. */
  dropped: File[] | undefined;
  onBusy: (busy: boolean) => void;
  onOpenConversation: (botId: string, threadId: string) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState<"queued" | "notLink" | { error: string } | null>(null);
  const [captures, setCaptures] = useState<WireKbCapture[]>([]);
  const load = useCallback(() => { void fetchKbCaptures().then((all) => setCaptures(all.filter((c) => c.state !== "done"))).catch(() => {}); }, []);
  useEffect(() => { if (active) box.current?.focus(); }, [active]);
  const [failedOpen, setFailedOpen] = useState(false);
  const running = captures.filter((capture) => capture.state === "queued" || capture.state === "running");
  const failed = captures.filter((capture) => capture.state === "failed");
  const busy = running.length > 0;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  useEffect(() => { load(); return listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "kb.capture") load(); }, onMissedFrames: load }); }, [load]);

  const queued = () => { setNote("queued"); load(); };
  // The link on its way: Enter again sends nothing more, and its answer clears only a box still holding it.
  const sending = useRef<string | null>(null);
  const submit = async () => {
    const url = text.trim();
    if (!isWebLink(url)) return setNote("notLink");
    if (sending.current === url) return;
    sending.current = url;
    try {
      await postKbCapture({ url, source: "page" });
      setText((now) => (now.trim() === url ? "" : now));
      queued();
    } catch (error) { setNote({ error: errorText(error) }); } finally { sending.current = null; }
  };
  const drop = async (files: Iterable<File>) => {
    const failed: string[] = [];
    for (const file of files) {
      try { await uploadKbInbox(file); } catch { failed.push(file.name); }
    }
    load();
    setNote(failed.length ? { error: failed.join(", ") } : "queued");
  };

  useEffect(() => { if (dropped) void drop(dropped); }, [dropped]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      <input ref={box} data-kb-ingest-input value={text} aria-label={t("kb.ingest.placeholder")} placeholder={t("kb.ingest.placeholder")} className={CONTROL}
        onChange={(event) => { setText(event.target.value); setNote(null); }}
        onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} />
      {note && (note !== "queued" || busy) && <p className={typeof note === "object" ? "text-[13px] text-danger" : "text-[13px] text-ink-secondary"}>{typeof note === "object" ? note.error : t(note === "queued" ? "kb.ingest.queued" : "kb.ingest.notLink")}</p>}
      {running.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-[12px] font-semibold text-ink">{t("kb.ingest.running")}</h2>
          {running.map((capture) => (
            <p key={capture.id} data-kb-capture data-state={capture.state} className="flex items-baseline gap-2 text-[13px] text-ink-secondary">
              <span className="min-w-0 flex-1 truncate" title={capture.title}>{capture.title}</span>
              <span className="shrink-0 text-[12px] text-ink-tertiary">{t(capture.state === "queued" ? "kb.ingest.state.queued" : "kb.ingest.state.running")}</span>
            </p>
          ))}
        </section>
      )}
      {children}
      {failed.length > 0 && (
        <section className="flex flex-col gap-1">
          <button type="button" data-kb-failed-toggle aria-expanded={failedOpen} aria-controls="kb-failed" onClick={() => setFailedOpen(!failedOpen)}
            className="flex items-center gap-1 -mx-2 rounded-md px-2 py-1 text-start text-[13px] text-ink-secondary hover:bg-ink/[0.06]">
            {failedOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" className="rtl:-scale-x-100" />}
            {t("kb.ingest.failed", { count: failed.length })}
          </button>
          <div id="kb-failed" className={cn("flex flex-col gap-1", !failedOpen && "hidden")}>
            {failed.map((capture) => (
              <div key={capture.id} data-kb-capture data-state="failed" className="flex flex-col text-[13px] text-ink-secondary">
                <span className="truncate" title={capture.title}>{capture.title}</span>
                <span className="text-[12px] text-ink-tertiary">{captureFailure(capture)}</span>
                {capture.botId && capture.threadId && <button type="button" data-kb-capture-open onClick={() => onOpenConversation(capture.botId!, capture.threadId!)} className="self-start text-[12px] text-accent-text hover:underline">{t("kb.ingest.openConversation")}</button>}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
