import { useEffect, useState } from "react";
import { openChatLink } from "@/components/ThreadRefs";
import { useShowThreads } from "@/lib/thread-preferences";
import { takeThreadLinkFromLocation } from "@/lib/thread-refs";
import type { NotificationOpenTarget } from "@/lib/notify";
import { openNotificationTarget, type AppState } from "@/state/store"; import type { Action } from "@/state/actions";

type ExternalLinkSource = AppState | { hydrated?: boolean; read: () => AppState };
const readState = (source: ExternalLinkSource): AppState => ("read" in source ? source.read() : source);

export function useExternalChatLinks(source: ExternalLinkSource, dispatch: (action: Action) => void): void {
  const [link, setLink] = useState<string | null>(null);
  const showThreads = useShowThreads();
  const hydrated = source.hydrated === true;
  useEffect(() => {
    const fromAddress = takeThreadLinkFromLocation();
    if (fromAddress) setLink(fromAddress);
    return window.ogb?.onChatLink?.(setLink);
  }, []);
  useEffect(() => {
    if (!link || !hydrated) return;
    const state = readState(source);
    setLink(null);
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
    if (state.shortcutsOpen) dispatch({ type: "toggleShortcuts", open: false });
    openChatLink(dispatch, link, state, showThreads);
  }, [link, hydrated, source, showThreads, dispatch]);
}

/** A click on a notification main showed brought this page up, maybe a page just loaded for it. */
export function useDesktopNotificationOpens(source: ExternalLinkSource, dispatch: (action: Action) => void): void {
  const [target, setTarget] = useState<NotificationOpenTarget | null>(null);
  const showThreads = useShowThreads();
  const hydrated = source.hydrated === true;
  useEffect(() => window.ogb?.desktopNotifications?.onOpen(setTarget), []);
  useEffect(() => {
    if (!target || !hydrated) return;
    const state = readState(source);
    setTarget(null);
    openNotificationTarget(dispatch, target, state, showThreads);
  }, [target, hydrated, source, showThreads, dispatch]);
}
