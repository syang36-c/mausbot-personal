import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { List } from "lucide-react";
import { Switch } from "./SettingsPrimitives";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";

const TOOLS_KEY = "omb-advanced-chat-tools";
let sessionTools: boolean | undefined;
function readTools() {
  try { return sessionTools ?? localStorage.getItem(TOOLS_KEY) === "show"; }
  catch { return false; }
}

function subscribeTools(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(TOOLS_KEY, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(TOOLS_KEY, update);
  };
}

export function useToolCalls() {
  return useSyncExternalStore(subscribeTools, readTools, readTools);
}

export function toggleTools() {
  const next = !readTools();
  try {
    localStorage.setItem(TOOLS_KEY, next ? "show" : "hide");
    sessionTools = undefined;
  } catch { sessionTools = next; }
  window.dispatchEvent(new Event(TOOLS_KEY));
}

export function useChatActivity() {
  const key = "omb-advanced-chat-automation";
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(key) !== "hide"; }
    catch { return true; }
  });
  const toggle = () => {
    setVisible(!visible);
    try { localStorage.setItem(key, visible ? "hide" : "show"); }
    catch { /* Keep the preference for this visit. */ }
  };
  return { routines: visible, toggleRoutines: toggle };
}

export function chatActivityMessages(messages: Message[], routines: boolean, tools: boolean, pinnedMessageId?: string): Message[] {
  if (routines && tools) return messages;
  return messages.filter((message) => {
    if (message.role !== "bot" || message.id === pinnedMessageId) return true;
    const approval = message.kind === "options" && message.card?.requestId && message.card.tool ? message.card : undefined;
    if (approval && !approval.answered && !approval.dismissed && !approval.expired) return true;
    if (approval && !tools) return false;
    if (routines) return true;
    if (message.kind === "routine.run") return message.routineRun?.status === "waiting" || message.routineRun?.status === "failed";
    return !message.automation || Boolean(message.automation.needsYou || message.automation.failed || message.automation.partial || message.automation.copyOf);
  });
}

export function ChatActivityControls({ activity, botId, style }: { activity: ReturnType<typeof useChatActivity>; botId: string; style?: CSSProperties }) {
  const dispatch = useStoreDispatch();
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={t("chat.automation.activity")} className="flex min-w-0 flex-wrap items-center gap-1.5" style={style}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="ui-pill shrink-0"
      ><List size={14} aria-hidden="true" />{t("chat.automation.activity")}</button>
      {open && (
        <section className="chat-run-log-actions flex min-w-0 flex-wrap items-center gap-1.5">
          <label className="ui-pill shrink-0">
            {t("chat.automation.showInChat")}
            <Switch compact aria-label={t("chat.automation.showInChat")} checked={activity.routines} onClick={activity.toggleRoutines} />
          </label>
          <button type="button" className="ui-pill" onClick={() => dispatch({ type: "showRoutines", section: "logs", botId })}>
            {t("chat.automation.openLogs")}
          </button>
        </section>
      )}
    </section>
  );
}
