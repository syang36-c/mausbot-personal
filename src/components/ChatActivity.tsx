import { useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { MENU_NOTE, MENU_ROW, MENU_SHEET } from "./menu-recipe";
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

export function ChatActivityControls({ activity, botId, style, desktopAdvanced }: { activity: ReturnType<typeof useChatActivity>; botId: string; style?: CSSProperties; desktopAdvanced?: boolean }) {
  const dispatch = useStoreDispatch();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  usePopoverDismiss(open && !!desktopAdvanced, root, () => {
    setOpen(false);
    trigger.current?.focus();
  });
  if (desktopAdvanced) {
    const label = t("chat.automation.routines");
    const name = activity.routines ? label : label + " · " + t("chat.automation.filtered");
    return (
      <section ref={root} aria-label={label} className="relative w-fit justify-self-start" style={style}>
        <button ref={trigger} data-routine-trigger type="button" aria-label={name} title={name} aria-expanded={open} aria-controls={open ? id : undefined}
          className="ui-pill relative h-8" onClick={() => setOpen(!open)}>
          <List size={14} aria-hidden="true" />
          <span>{label}</span>
          {!activity.routines && <span data-routine-filtered className="text-accent-text">{t("chat.automation.filtered")}</span>}
        </button>
        {open && <div id={id} className={MENU_SHEET + " absolute start-0 top-full z-50 mt-1.5 w-60 animate-menu-in"}>
          <label className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-[13px] text-ink">
            {t("chat.automation.showUpdates")}
            <Switch compact aria-label={t("chat.automation.showUpdates")} aria-describedby={id + "-hint"} checked={activity.routines} onClick={activity.toggleRoutines} />
          </label>
          <p id={id + "-hint"} className={MENU_NOTE}>{t("chat.automation.filterHint")}</p>
          <button type="button" className={MENU_ROW} onClick={() => { setOpen(false); dispatch({ type: "showRoutines", section: "logs", botId }); }}>
            {t("chat.automation.history")}
          </button>
        </div>}
      </section>
    );
  }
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
