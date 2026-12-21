import { ChevronDown, ChevronRight, FileUp, MessageSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { captureFailure } from "@/lib/kb-capture-notice";
import { fetchKbCaptures, postKbCapture, uploadKbInbox } from "@/lib/kb";
import { listenLiveFrames } from "@/lib/live-events";
import { ApiError } from "@/state/api";
import type { WireKbCapture } from "../../../shared/kb-capture";
import { KB_MAX_BYTES } from "../../../shared/kb-files";
import { MENU_ROW } from "../menu-recipe";
import { CONTROL, DARK_FIELD_BORDER } from "./KbTable";

const isWebLink = (text: string) => {
  try { return /^https?:$/.test(new URL(text).protocol); } catch { return false; }
};

const PROBLEM = {
  tooLarge: "kb.ingest.tooLarge",
  badName: "kb.ingest.badName",
  linkFailed: "kb.ingest.linkFailed",
  uploadFailed: "kb.ingest.uploadFailed",
} as const;

type Transfer = {
  id: number;
  item: File | string;
  state: "waiting" | "sending" | keyof typeof PROBLEM;
};

const LIMIT_MIB = KB_MAX_BYTES / (1024 * 1024);
const TITLE = "min-w-0 flex-1 truncate font-medium text-ink";
const META = "shrink-0 text-[12px] leading-4 text-ink-tertiary";
const ROW = "flex min-h-8 items-center gap-2";
const ACTION = "ui-button ui-button-md touch:min-h-10";

export function KbIngest({ active, dropped, onBusy, onOpenConversation, children }: {
  active: boolean;
  dropped: File[] | undefined;
  onBusy: (busy: boolean) => void;
  onOpenConversation: (botId: string, threadId: string) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const lastDrop = useRef<File[] | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [queued, setQueued] = useState(false);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const nextId = useRef(0);
  const [captures, setCaptures] = useState<WireKbCapture[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const latest = useRef(0);
  const [failedOpen, setFailedOpen] = useState(false);
  const load = useCallback(async (accepted = false) => {
    const request = ++latest.current;
    try {
      const all = await fetchKbCaptures();
      if (request !== latest.current) return;
      setCaptures(all.filter((c) => c.state !== "done"));
      setQueued(accepted);
      setLoadState("ready");
    } catch {
      if (request === latest.current) setLoadState("failed");
    }
  }, []);
  useEffect(() => { if (active) box.current?.focus(); }, [active]);
  useEffect(() => { void load(); return listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "kb.capture") void load(); }, onMissedFrames: load }); }, [load]);

  const running = captures.filter((capture) => capture.state === "queued" || capture.state === "running");
  const failed = captures.filter((capture) => capture.state === "failed");
  const pending = transfers.filter(({ state }) => state === "waiting" || state === "sending");
  const busy = running.length > 0 || pending.length > 0;
  useEffect(() => onBusy(busy), [busy, onBusy]);

  const send = useCallback(async (items: (File | string)[], retryId?: number) => {
    const batch: Transfer[] = items.map((item) => ({ item, id: nextId.current++, state: "waiting" }));
    setTransfers((prev) => [...prev.filter((row) => {
      if (retryId !== undefined) return row.id !== retryId;
      return row.state === "waiting" || row.state === "sending" || typeof row.item !== typeof items[0];
    }), ...batch]);
    let accepted = false;
    for (const { id, item } of batch) {
      const update = (state?: Transfer["state"]) => setTransfers((prev) => state
        ? prev.map((row) => row.id === id ? { ...row, state } : row)
        : prev.filter((row) => row.id !== id));
      if (typeof item !== "string" && item.size > KB_MAX_BYTES) {
        update("tooLarge");
        continue;
      }
      update("sending");
      try {
        if (typeof item === "string") {
          await postKbCapture({ url: item, source: "page" });
          setText((now) => now.trim() === item ? "" : now);
        } else {
          await uploadKbInbox(item);
        }
        update();
        accepted = true;
      } catch (error) {
        if (typeof item === "string") update("linkFailed");
        else if (error instanceof ApiError && error.status === 413) update("tooLarge");
        else if (error instanceof ApiError && error.body?.code === "path") update("badName");
        else update("uploadFailed");
      }
    }
    if (accepted) void load(true);
  }, [load]);
  useEffect(() => {
    if (dropped && dropped !== lastDrop.current) void send(dropped);
    lastDrop.current = dropped;
  }, [dropped, send]);

  const url = text.trim();
  const sending = pending.some(({ item }) => item === url);
  const submit = () => {
    if (!isWebLink(url)) return setInvalid(true);
    if (!sending) void send([url]);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-3 text-[13px] leading-[18px] text-ink">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <input ref={box} data-kb-ingest-input value={text} dir="auto" inputMode="url" autoCapitalize="none" spellCheck={false}
            aria-label={t("kb.ingest.placeholder")} placeholder={t("kb.ingest.link")} aria-invalid={invalid} aria-describedby={invalid ? "kb-link-error" : undefined}
            className={cn(CONTROL, "h-8 min-w-0 flex-1 rounded-lg placeholder:text-ink-tertiary touch:h-10", invalid ? "border-danger focus-visible:ring-2 focus-visible:ring-focus" : DARK_FIELD_BORDER)}
            onChange={(event) => { setText(event.target.value); setInvalid(false); setQueued(false); }}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) submit(); }} />
          <button type="button" className="ui-button ui-button-primary shrink-0 touch:min-h-10" disabled={!url || sending} onClick={submit}>{t("common.add")}</button>
        </div>
        {invalid && <p role="alert" id="kb-link-error" className="flex flex-wrap items-baseline gap-x-2 text-danger">
          {t("kb.ingest.notLink")}<span className="text-[12px] leading-4 text-ink-secondary">{t("kb.ingest.linkHint")}</span>
        </p>}
        <button type="button" data-kb-ingest-pick onClick={() => picker.current?.click()}
          onDragEnter={(event) => { if (event.dataTransfer.types.includes("Files")) setDragging(true); }}
          onDragLeave={() => setDragging(false)} onDrop={() => setDragging(false)}
          className={cn("flex min-h-9 items-center gap-2 rounded-lg border border-dashed px-2 py-1 text-start hover:bg-ink/[0.06] hover:text-ink active:bg-ink/[0.08] touch:min-h-11 [&>*]:pointer-events-none",
            dragging ? "border-focus text-ink" : ["border-hairline text-ink-secondary", DARK_FIELD_BORDER])}>
          <FileUp size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1"><bdi>{t("kb.ingest.pick")}</bdi></span>
          <span className={cn(META, "tabular-nums")}>{t("kb.ingest.limit", { limit: LIMIT_MIB })}</span>
        </button>
        <input type="file" ref={picker} hidden multiple onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) void send(files);
        }} />
        {transfers.length > 0 && (
          <div aria-live="polite" className="divide-y divide-hairline/35">
            {transfers.map(({ id, item, state }) => {
              const name = typeof item === "string" ? new URL(item).hostname : item.name;
              const problem = state === "waiting" || state === "sending" ? null : t(PROBLEM[state], { limit: LIMIT_MIB });
              return (
                <div key={id} data-kb-transfer data-state={state} className={ROW}>
                  <div className="min-w-0 flex-1 py-1">
                    <p dir="auto" className={TITLE} title={name}>{name}</p>
                    {problem && <p className="text-[12px] leading-4 text-danger">{problem}</p>}
                  </div>
                  {(state === "uploadFailed" || state === "linkFailed") && <button type="button" className={ACTION} onClick={() => void send([item], id)}>{t("kb.retry")}</button>}
                  {!problem && <span className={META}>{state === "waiting" ? t("kb.ingest.state.queued") : t(typeof item === "string" ? "kb.ingest.state.running" : "kb.ingest.uploading")}</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {loadState === "loading" && <p role="status" className="text-ink-secondary">{t("kb.ingest.loading")}</p>}
      {loadState === "failed" && (
        <div role="alert" className={ROW}>
          <span className="min-w-0 flex-1 text-danger">{t("kb.ingest.loadFailed")}</span>
          <button type="button" className={ACTION} onClick={() => { setLoadState("loading"); void load(); }}>{t("kb.retry")}</button>
        </div>
      )}
      {running.length > 0 && (
        <section aria-live="polite">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 className="text-[12px] font-semibold leading-4 text-ink">{t("kb.ingest.running")}</h2>
            {queued && !running.some((item) => item.state === "queued") && <span className={META}>{t("kb.ingest.queued")}</span>}
          </div>
          <div className="divide-y divide-hairline/35">
            {running.map((capture) => (
              <p key={capture.id} data-kb-capture data-state={capture.state} className={ROW}>
                <span dir="auto" className={TITLE} title={capture.title}>{capture.title}</span>
                <span className={META}>{t(capture.state === "queued" ? "kb.ingest.state.queued" : "kb.ingest.state.running")}</span>
              </p>
            ))}
          </div>
        </section>
      )}
      {failed.length > 0 && (
        <section className="flex flex-col">
          <button type="button" data-kb-failed-toggle aria-expanded={failedOpen} aria-controls="kb-failed" onClick={() => setFailedOpen(!failedOpen)}
            className={cn(MENU_ROW, "-mx-2 h-8 w-auto justify-between font-medium text-ink-secondary tabular-nums hover:text-ink")}>
            {t("kb.ingest.failed", { count: failed.length })}
            {failedOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" className="rtl:-scale-x-100" />}
          </button>
          <div id="kb-failed" hidden={!failedOpen} className="divide-y divide-hairline/35">
            {failed.map(({ botId, threadId, url, file, ...capture }) => (
              <div key={capture.id} data-kb-capture data-state="failed" className="py-2">
                <p dir="auto" className={TITLE} title={capture.title}>{capture.title}</p>
                <p className="text-[12px] leading-4 text-danger">{captureFailure(capture)}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
                  {url && !file && isWebLink(url) && (
                    <button type="button" className={ACTION} disabled={pending.some(({ item }) => item === url)}
                      onClick={() => void send([url])}>{t("kb.retry")}</button>
                  )}
                  {file && <button type="button" className={ACTION} onClick={() => picker.current?.click()}>{t("kb.ingest.repick")}</button>}
                  {botId && threadId && <button type="button" data-kb-capture-open onClick={() => onOpenConversation(botId, threadId)}
                    className="ui-button ui-button-md ui-button-ghost hover:underline underline-offset-2">
                    <MessageSquare size={16} aria-hidden="true" />{t("kb.ingest.openConversation")}
                  </button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {children}
    </div>
  );
}
