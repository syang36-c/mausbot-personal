import { useCallback } from "react";

import { useCardsPlace } from "@/state/cards";
import { useShowThreads } from "@/lib/thread-preferences";
import { openNotificationTarget } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { CardDeck } from "./CardDeck";

/** The cards kept in the app, beside the conversation. */
export function CardPanel() {
  const place = useCardsPlace(), store = useStoreRef(), showThreads = useShowThreads();
  const openChat = useCallback((_botId: string, threadId: string, messageId?: string) =>
    openNotificationTarget(store.dispatch, { threadId, messageId }, store.state(), showThreads), [store, showThreads]);
  if (place.where !== "app") return null;
  return <aside className="h-full w-[min(400px,45vw)] shrink-0 pb-7 pe-2 pt-2"><CardDeck onChat={openChat} /></aside>;
}
