import { useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { List } from "lucide-react";
import { Switch } from "./SettingsPrimitives";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";

/** Advanced mode's "Chat activity": whether routine updates and finished tool entries show in the chat, kept on this device. */
export interface ChatActivity {
  routines: boolean;
  tools: boolean;
  toggleRoutines(): void;
  toggleTools(): void;
}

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

export function useChatActivity(): ChatActivity {
  const tools = useToolCalls();
  const [routines, setRoutines] = useState(() => {
    try { return localStorage.getItem("omb-advanced-chat-automation") !== "hide"; }
    catch { return true; }
  });
  return useMemo(() => ({
    routines, tools, toggleTools,
    toggleRoutines() {
      setRoutines(!routines);
      try { localStorage.setItem("omb-advanced-chat-automation", routines ? "hide" : "show"); }
      catch { /* Keep the preference for this visit. */ }
    },
  }), [routines, tools]);
}

/** The messages the chat draws: everything outside Advanced mode; there, without what the person hid. Anything that
 * still needs the person (a pending approval, a waiting or failed run) always stays. */
export function chatActivityMessages(messages: Message[], advanced: boolean, activity: ChatActivity, pinnedMessageId?: string): Message[] {
  if (!advanced || (activity.routines && activity.tools)) return messages;
  return messages.filter((message) => {
    if (message.role !== "bot" || message.id === pinnedMessageId) return true;
    const approval = message.kind === "options" && message.card?.requestId && message.card.tool ? message.card : undefined;
    if (approval && !approval.answered && !approval.dismissed && !approval.expired) return true;
    if (approval && !activity.tools) return false;
    if (activity.routines) return true;
    if (message.kind === "routine.run") return message.routineRun?.status === "waiting" || message.routineRun?.status === "failed";
    return !message.automation || Boolean(message.automation.needsYou || message.automation.failed || message.automation.partial || message.automation.copyOf);
  });
}

/** The chat header's Chat activity button and, once opened, its two switches and the way to the bot's run history. */
export function ChatActivityControls({ activity, botId, style }: { activity: ChatActivity; botId: string; style?: CSSProperties }) {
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
          <label className="ui-pill shrink-0">
            {t("chat.automation.showTools")}
            <Switch compact aria-label={t("chat.automation.showTools")} checked={activity.tools} onClick={activity.toggleTools} />
          </label>
          <button type="button" className="ui-pill" onClick={() => dispatch({ type: "showRoutines", section: "logs", botId })}>
            {t("chat.automation.openLogs")}
          </button>
        </section>
      )}
    </section>
  );
}
