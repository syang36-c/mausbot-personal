import { useEffect } from "react";
import { panelShortcut } from "@/lib/keyboard-shortcuts";
import { closeInbox, currentInboxPanel, openInbox, useInboxSupport } from "@/state/inbox";
import { useStoreDispatch } from "@/state/store-select";

// On a narrow window the Inbox is a modal sheet itself, and its own key still closes it.
const BLOCKED_BY = {
  inbox: 'dialog[open], [aria-modal="true"]:not([data-inbox-panel])',
  notifications: 'dialog[open], [aria-modal="true"]',
};

let notificationEntry: { opener: HTMLElement | null; keyboard: boolean } | null = null;

export function rememberNotificationEntry(opener: Element | null, keyboard: boolean) {
  notificationEntry = { opener: opener instanceof HTMLElement ? opener : null, keyboard };
}

export function takeNotificationEntry() {
  const entry = notificationEntry;
  notificationEntry = null;
  return entry;
}

export function usePanelKeys({ notifications, uncover }: { notifications: boolean; uncover: () => void }): void {
  const dispatch = useStoreDispatch();
  const inbox = useInboxSupport() !== "no";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const panel = panelShortcut(event);
      if (panel === null || !(panel === "inbox" ? inbox : notifications) || document.querySelector(BLOCKED_BY[panel])) return;
      event.preventDefault();
      if (event.repeat) return;
      if (panel === "notifications") rememberNotificationEntry(document.activeElement, true);
      uncover();
      if (panel === "notifications") dispatch({ type: "toggleNotifications" });
      else if (currentInboxPanel().open) closeInbox();
      else openInbox();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inbox, notifications, uncover, dispatch]);
}
