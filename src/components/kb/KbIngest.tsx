import { useCallback, useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { fetchKbCaptures, postKbCapture, uploadKbInbox } from "@/lib/kb";
import { listenLiveFrames } from "@/lib/live-events";
import type { WireKbCapture } from "../../../shared/wire";
import { CONTROL } from "./KbTable";

const isWebLink = (text: string) => {
  try { return /^https?:$/.test(new URL(text).protocol); } catch { return false; }
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A link typed here or a file dropped here is queued for the steward; what has not finished, or failed, is listed under it. */
export function KbIngest() {
  const [text, setText] = useState("");
  const [note, setNote] = useState<"queued" | "notLink" | { error: string } | null>(null);
  const [captures, setCaptures] = useState<WireKbCapture[]>([]);
  const load = useCallback(() => { void fetchKbCaptures().then((all) => setCaptures(all.filter((c) => c.state !== "done"))).catch(() => {}); }, []);
  useEffect(() => { load(); return listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "kb.capture") load(); }, onMissedFrames: load }); }, [load]);

  const queued = () => { setNote("queued"); load(); };
  const submit = async () => {
    const url = text.trim();
    if (!isWebLink(url)) return setNote("notLink");
    try { await postKbCapture({ url, source: "page" }); setText(""); queued(); } catch (error) { setNote({ error: errorText(error) }); }
  };
  const drop = async (files: FileList) => {
    try { for (const file of files) await uploadKbInbox(file); queued(); } catch (error) { setNote({ error: errorText(error) }); }
  };

  return (
    <div className="flex flex-col gap-1" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void drop(event.dataTransfer.files); }}>
      <input value={text} aria-label={t("kb.ingest.placeholder")} placeholder={t("kb.ingest.placeholder")} className={CONTROL}
        onChange={(event) => { setText(event.target.value); setNote(null); }}
        onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} />
      {note && <p className={typeof note === "object" ? "text-[13px] text-danger" : "text-[13px] text-ink-secondary"}>{typeof note === "object" ? note.error : t(note === "queued" ? "kb.ingest.queued" : "kb.ingest.notLink")}</p>}
      {captures.map((capture) => (
        <p key={capture.id} data-kb-capture className="text-[13px] text-ink-secondary">
          {capture.title}{capture.state === "failed" && capture.error ? ` · ${capture.error}` : ""}
        </p>
      ))}
    </div>
  );
}
