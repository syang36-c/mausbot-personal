import type { Message, Store } from "../store.ts";
import { messagesAround } from "../thread-history.ts";
import { toolResultPrefix } from "../tool-results.ts";

const MESSAGE_PAGE_MAX = 200;
/** How much of a tool step's output a conversation page or a live frame carries: the rest is fetched when the step is
 * opened, so switching to a conversation full of tool steps stays light. */
export const TOOL_OUTPUT_PREVIEW = 1_000;

/** undefined = absent, null = present but unusable (the caller answers 400). */
export function pageSize(raw: string | null): number | null | undefined {
  if (raw === null) return undefined;
  const size = Number(raw);
  if (!Number.isInteger(size) || size < 0) return null;
  return Math.min(size, MESSAGE_PAGE_MAX);
}

export function slimMessage(message: Message): Message | Record<string, unknown> {
  if (message.kind !== "screen" || !message.png) return message;
  const { png: _png, ...rest } = message;
  return { ...rest, hasImage: true };
}

/** A message as a conversation page and a live `message` or `message.patch` frame carry it: slimmed, and a plain tool
 * step's long output cut to a preview marked `clipped`. Input stays whole (labels parse it), and so do rows whose tool output is the reply itself (a teammate's
 * result, a relayed message, a handoff). */
export function pageMessage(message: Message): Message | Record<string, unknown> {
  const slim = slimMessage(message);
  const tool = message.tool;
  if (!tool || message.kind !== "activity" || message.relay || message.roomRequest || message.comm || message.threadRef) return slim;
  const output = tool.output;
  if (output === undefined || output.length <= TOOL_OUTPUT_PREVIEW) return slim;
  return { ...slim, tool: { ...tool, output: toolResultPrefix(output, TOOL_OUTPUT_PREVIEW), clipped: true } };
}

/** A conversation's messages one page at a time (newest first when `before` is absent), and the page around one message.
 * With `through`, a page reaches back until that message is in it, so a jump to an old message takes one answer. */
export function messagePages(store: Pick<Store, "messagesFor" | "messagesTail" | "messagesBefore" | "activeLeaf">) {
  function reachBack<T extends { messages: Message[]; hasMore: boolean }>(threadId: string, page: T, through: string | undefined): T {
    if (!through) return page;
    const messages = [...page.messages];
    let hasMore = page.hasMore;
    while (hasMore && messages[0] && !messages.some((message) => message.id === through)) {
      const older = store.messagesBefore(threadId, messages[0].id, MESSAGE_PAGE_MAX);
      if (!older?.messages.length) break;
      messages.unshift(...older.messages);
      hasMore = older.hasMore;
    }
    return { ...page, messages, hasMore };
  }

  function messagePage(threadId: string, limit: number | undefined, through?: string) {
    if (limit === undefined) {
      return { messages: store.messagesFor(threadId).map(pageMessage), activeLeafId: store.activeLeaf(threadId) };
    }
    const tail = reachBack(threadId, store.messagesTail(threadId, limit), through);
    return { ...tail, messages: tail.messages.map(pageMessage) };
  }

  function messagePageBefore(threadId: string, before: string, limit: number, through?: string) {
    const found = store.messagesBefore(threadId, before, limit);
    if (!found) return null;
    const page = reachBack(threadId, found, through);
    return { ...page, messages: page.messages.map(pageMessage) };
  }

  function messageWindow(threadId: string, messageId: string, limit: number) {
    const page = messagesAround(threadId, messageId, limit, () => ({ messages: store.messagesFor(threadId), activeLeafId: store.activeLeaf(threadId) }));
    return page ? { ...page, messages: page.messages.map(pageMessage) } : null;
  }

  return { messagePage, messagePageBefore, messageWindow };
}
