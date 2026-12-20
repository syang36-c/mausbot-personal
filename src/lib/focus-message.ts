// Rows are `display: contents` wrappers with no box, so their last child is what gets scrolled and highlighted.
import { useEffect, type RefObject } from "react";
import { api, MESSAGE_PAGE_SIZE, type Action, type AppState, type Message } from "@/state/store";
import { messagesThrough } from "@/state/message-history";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import type { SearchHit } from "@/lib/search-hit";
import { t } from "@/lib/i18n";
import { scrollToCenter } from "@/lib/scroll-within";
import { clearWorkspaceSelection } from "@/lib/external-agents-store";
import { openFeedThread, roomFeedShows } from "@/lib/room-feed";

const FLASH_CLASSES = ["ring-2", "ring-accent/70", "rounded-2xl", "transition-shadow"];

export async function loadThroughMessage(
  owner: { threadId: string; messages: Message[]; hasMore?: boolean },
  messageId: string,
  generation: number,
  dispatch: React.Dispatch<Action>,
  signal?: AbortSignal,
  leaf: string | null = null,
): Promise<void> {
  const page = await messagesThrough(owner, messageId, signal, leaf);
  if (page === owner) return;
  dispatch({ type: "olderMessages", threadId: owner.threadId, generation, before: owner.messages[0]!.id,
    messages: page.messages.slice(0, -owner.messages.length), hasMore: Boolean(page.hasMore) });
}

const searches = new WeakMap<React.Dispatch<Action>, AbortController>();

export async function landOnSearchHit(
  hit: SearchHit,
  state: Pick<AppState, "bots" | "groups" | "transcriptGeneration" | "config">,
  dispatch: React.Dispatch<Action>,
  threadsShown: boolean,
): Promise<void> {
  clearWorkspaceSelection();
  searches.get(dispatch)?.abort();
  const controller = new AbortController();
  searches.set(dispatch, controller);
  try {
    await openHit(hit, state, dispatch, threadsShown, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  }
}

async function openHit(
  hit: SearchHit, state: Pick<AppState, "bots" | "groups" | "transcriptGeneration" | "config">, dispatch: React.Dispatch<Action>,
  threadsShown: boolean, signal: AbortSignal,
) {
  const ownerId = hit.botId ?? hit.groupId;
  const bot = hit.botId ? state.bots.find((candidate) => candidate.id === hit.botId) : undefined;
  const group = hit.groupId ? state.groups.find((candidate) => candidate.id === hit.groupId) : undefined;
  if (!ownerId || (!bot && !group)) throw new Error(t("chat.conversationGone"));

  const switchAlone = bot && bot.threadId !== hit.threadId && !threadsShown ? bot : undefined;
  const throughHit = `messages=${MESSAGE_PAGE_SIZE}&through=${encodeURIComponent(hit.messageId)}`;
  if (!switchAlone) dispatch({ type: "select", id: ownerId });
  const branch = bot && !hit.onActivePath ? await api<{ activeLeafId: string }>(`/api/bots/${bot.id}/active-branch`, {
    method: "POST", signal, body: JSON.stringify({ messageId: hit.messageId, threadId: hit.threadId }),
  }) : undefined;
  signal.throwIfAborted();
  if (bot && bot.threadId !== hit.threadId && !switchAlone) {
    const result = await api(`/api/bots/${bot.id}/tasks/${hit.threadId}?${throughHit}`, { method: "POST", signal });
    if (result?.bot) dispatch({ type: "taskSwitched", bot: await messagesThrough(result.bot, hit.messageId, signal) });
  }
  // A feed room's thread opens beside the feed rather than becoming the room's current thread, which is everyone's.
  const inFeed = group !== undefined && roomFeedShows(state.config, group);
  if (inFeed) dispatch(openFeedThread(group.id, hit.threadId));
  else if (group && group.threadId !== hit.threadId) {
    const result = await api(`/api/groups/${group.id}/tasks/${hit.threadId}?${throughHit}`, { method: "POST", signal });
    if (result?.group) dispatch({ type: "groupPatched", group: await messagesThrough(result.group, hit.messageId, signal) });
  }
  const open = bot?.threadId === hit.threadId ? bot : !inFeed && group?.threadId === hit.threadId ? group : undefined;
  if (open) await loadThroughMessage(open, hit.messageId, state.transcriptGeneration[hit.threadId] ?? 0, dispatch, signal, branch?.activeLeafId ?? bot?.activeLeafId);
  signal.throwIfAborted();
  if (branch) dispatch({ type: "threadActive", threadId: hit.threadId, activeLeafId: branch.activeLeafId });
  if (switchAlone) dispatch({ type: "switchTask", botId: switchAlone.id, threadId: hit.threadId, through: hit.messageId, signal });
  dispatch({
    type: "focusMessage",
    threadId: hit.threadId,
    messageId: hit.messageId,
    matchText: hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength),
  });
}

function matchRange(root: HTMLElement, text: string): Range | null {
  const needle = text.trim();
  if (!needle) return null;
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let rendered = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push(node);
    rendered += node.data;
  }
  const pattern = needle.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const match = new RegExp(pattern, "iu").exec(rendered);
  if (!match) return null;
  const range = document.createRange();
  let offset = 0;
  for (const node of nodes) {
    const end = offset + node.length;
    if (match.index >= offset && match.index < end) range.setStart(node, match.index - offset);
    if (match.index + match[0].length <= end) {
      range.setEnd(node, match.index + match[0].length - offset);
      return range;
    }
    offset = end;
  }
  return null;
}

export function useFocusMessage(threadId: string, ready: boolean, rootRef?: RefObject<HTMLElement | null>) {
  const focus = useStoreSelector((state) => state.focusMessage), dispatch = useStoreDispatch();
  useEffect(() => {
    if (!focus || focus.consumed || focus.threadId !== threadId || !ready) return;
    let tries = 0;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollFrame: number | null = null;
    let target: HTMLElement | null = null;
    let highlight: Highlight | null = null;
    const attempt = () => {
      if (cancelled) return;
      const wrapper = (rootRef?.current ?? document).querySelector<HTMLElement>(`[data-mid="${CSS.escape(focus.messageId)}"]`);
      const row = wrapper?.lastElementChild as HTMLElement | null;
      target = focus.matchText ? row?.querySelector<HTMLElement>("[data-chat-bubble]") ?? row : row;
      if (!target) {
        if (tries++ < 20) retryTimer = setTimeout(attempt, 100);
        return;
      }
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      scrollToCenter(target, reducedMotion ? "auto" : "smooth");
      target.classList.add(...FLASH_CLASSES);
      // A reply split into bubbles and table cards has several text roots; a quoted reply's text is not the message's.
      const found = target.querySelectorAll<HTMLElement>(".chat-md, .chat-text");
      const textRoots: HTMLElement[] = [];
      for (let index = 0; index < found.length; index++) {
        const root = found.item(index);
        if (root && !root.closest?.("[data-reply-quote]")) textRoots.push(root);
      }
      let range: Range | null = null;
      for (const root of textRoots.length ? textRoots : [target]) if ((range = matchRange(root, focus.matchText ?? ""))) break;
      if (range && CSS.highlights) {
        highlight = new Highlight(range);
        CSS.highlights.set("search-result-text", highlight);
        scrollFrame = requestAnimationFrame(() => {
          const scroller = target?.closest<HTMLElement>(".overflow-y-auto");
          if (!scroller) return;
          const match = range.getBoundingClientRect();
          const viewport = scroller.getBoundingClientRect();
          scroller.scrollTop += match.top + match.height / 2 - viewport.top - viewport.height / 2;
        });
      }
      // `consumed` is deliberately not a dependency, so this flash survives the bookkeeping update.
      dispatch({ type: "focusMessageConsumed", nonce: focus.nonce });
      flashTimer = setTimeout(() => target?.classList.remove(...FLASH_CLASSES), 1800);
    };
    attempt();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (flashTimer) clearTimeout(flashTimer);
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
      target?.classList.remove(...FLASH_CLASSES);
      if (highlight && CSS.highlights.get("search-result-text") === highlight) CSS.highlights.delete("search-result-text");
    };
  }, [dispatch, focus?.nonce, focus?.threadId, focus?.messageId, threadId, ready]);
}
