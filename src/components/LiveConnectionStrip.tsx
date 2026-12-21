import { useEffect, useState } from "react";
import { CloudOff, Loader2 } from "lucide-react";
import { cloudAsleep, onCloudPower } from "@/lib/cloud-power";
import { cloudWorkLine, useCloudWork, useNow } from "@/lib/cloud-work";
import { t } from "@/lib/i18n";
import { RECONNECTING_AFTER_MS, retryLiveEvents } from "@/lib/live-events";
import type { AppState } from "@/state/store";
import { noteRefusedRequest } from "@/lib/session-ended";
import { servedFromThisComputer } from "@/lib/websocket-events";

export { RECONNECTING_AFTER_MS };
export const CONNECTION_HELP_AFTER_MS = 20_000;

/** The live stream is down: replies and other people's messages wait until it is back. A blip shorter than a few
 * seconds says nothing; a Cloud asleep has its own strip. While the window says an operation of ours has this Cloud down (an
 * update, a resize, a move: lib/cloud-work.ts), the strip says that instead, calmly and with nothing to press. */
export function LiveConnectionStrip({ connected, hydrated, desktopAdvanced, stage }: { connected: boolean; hydrated: boolean; desktopAdvanced?: boolean; stage?: AppState["liveStage"] }) {
  const [late, setLate] = useState(false);
  const [help, setHelp] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false || servedFromThisComputer());
  const [asleep, setAsleep] = useState(cloudAsleep);
  useEffect(() => onCloudPower(setAsleep), []);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(servedFromThisComputer());
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  useEffect(() => {
    setLate(false);
    setHelp(false);
    if (connected || asleep || !online) return;
    // The stream is a browser EventSource, so a refused handshake looks like any other drop. Ask the session endpoint
    // once it is late: an ended sign-in then shows the pairing page instead of "Connecting…" forever. Neither a sleeping
    // Cloud nor an offline device is woken just to ask.
    const probe = setTimeout(() => noteRefusedRequest(), RECONNECTING_AFTER_MS);
    const timer = setTimeout(() => setLate(true), RECONNECTING_AFTER_MS);
    const helpTimer = setTimeout(() => { setHelp(true); noteRefusedRequest(); }, CONNECTION_HELP_AFTER_MS);
    return () => { clearTimeout(probe); clearTimeout(timer); clearTimeout(helpTimer); };
  }, [connected, asleep, online]);
  // Asked only once the drop is long enough to say so (or a send got no answer), then less and less often (lib/cloud-work.ts).
  const syncing = stage === "syncing";
  const work = useCloudWork(!connected && !syncing && !asleep && online, late);
  const now = useNow(Boolean(work));
  if (asleep) return null;
  if (online && connected) return null;
  if (online && !syncing && work) {
    return <div role="status" data-live-connection="working" className="flex flex-wrap items-center justify-center gap-2 border-b border-hairline/40 bg-panel px-3 py-1.5 text-[13px] text-ink-secondary">
      <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true" />
      <span>{cloudWorkLine(work, now)}</span>
    </div>;
  }
  if (online && (!late || (!hydrated && !help))) return null;
  const notice = !online ? "offline" : syncing ? "syncing" : "reconnecting";
  return <div role="status" data-live-connection={notice} className="flex flex-wrap items-center justify-center gap-2 border-b border-hairline/40 bg-panel px-3 py-1.5 text-[13px] text-ink-secondary">
    {notice === "offline" ? <CloudOff size={14} className="shrink-0" aria-hidden="true" /> : <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true" />}
    <span className={notice === "syncing" && help ? "py-1" : undefined}>{t(notice === "offline" ? "liveConnection.offline" : notice === "syncing" ? "liveConnection.syncing" : help ? "liveConnection.stillDown" : "liveConnection.reconnecting")}</span>
    {notice === "reconnecting" && help && <button type="button" onClick={retryLiveEvents} disabled={stage === "opening"} className="shrink-0 rounded px-2 py-1 text-ink underline underline-offset-2 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:no-underline">
      {t(stage === "opening" ? "liveConnection.opening" : desktopAdvanced ? "liveConnection.retryNow" : "liveConnection.retry")}
    </button>}
  </div>;
}
