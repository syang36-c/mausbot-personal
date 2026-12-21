import { useEffect, useRef } from "react";
import { shownChatIsUnread } from "@/lib/shown-chat-unread";
import { chatShows, shownChatHeldUnread } from "@/state/read-visible";
import { useStoreRef } from "@/state/store-ref";

/** Replies that reached the shown chat while the window was in the background, or while the app's settings covered it
 * (`covered`), stay unread; once the window has focus again or the settings close, that chat is read through `select`,
 * which also puts the "New" divider above them and keeps a thread or fork open beside it. A chat the person marked
 * unread stays so when nothing newer reached it. */
export function useReadShownChatOnFocus(covered: boolean): void {
  const store = useStoreRef();
  const latest = useRef({ store, covered });
  latest.current = { store, covered };
  const wasCovered = useRef(covered);
  const readShownChat = useRef(() => {
    const state = latest.current.store.state();
    const { selectedId } = state;
    if (!latest.current.covered && selectedId && chatShows(state, selectedId) && shownChatIsUnread(state) && !shownChatHeldUnread(state)) {
      latest.current.store.dispatch({ type: "select", id: selectedId, keepPanel: true });
    }
  }).current;
  useEffect(() => {
    window.addEventListener("focus", readShownChat);
    return () => window.removeEventListener("focus", readShownChat);
  }, []);
  useEffect(() => {
    if (wasCovered.current && !covered && document.hasFocus()) readShownChat();
    wasCovered.current = covered;
  }, [covered]);
}
