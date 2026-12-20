import type { Message, Store } from "../store.ts";
import { messagesAround } from "../thread-history.ts";
import { toolResultPrefix } from "../tool-results.ts";

const MESSAGE_PAGE_MAX = 200;
const JUMP_MAX_BYTES = 2 * 1024 * 1024;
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

export function messagePages(store: Pick<Store, "messagesFor" | "messagesTail" | "messagesBefore" | "activeLeaf">) {
  function reachBack(threadId: string, page: ReturnType<Store["messagesTail"]>, through?: string) {
    if (!through) {
      const rows = page.messages.map(pageMessage);
      let bytes = 2;
      let start = rows.length;
      while (start > 0) {
        bytes += Buffer.byteLength(JSON.stringify(rows[start - 1])) + 1;
        if (start < rows.length && bytes > JUMP_MAX_BYTES) break;
        start--;
      }
      return start === 0 ? { ...page, messages: rows } : { ...page, messages: rows.slice(start), hasMore: true };
    }
    const messages: ReturnType<typeof pageMessage>[] = [];
    let bytes = 2;
    let found = false;
    let current = page;
    for (let count = 1; ; count++) {
      for (let i = current.messages.length - 1; i >= 0; i--) {
        const row = current.messages[i]!;
        const slim = pageMessage(row);
        bytes += Buffer.byteLength(JSON.stringify(slim)) + 1;
        if (messages.length && bytes > JUMP_MAX_BYTES) return { ...page, messages: messages.reverse(), hasMore: true };
        messages.push(slim);
        if (row.id === through) found = true;
      }
      const before = current.messages[0]?.id;
      if (found || count === 2 || !current.hasMore || !before) break;
      const outputBytes = current.messages.reduce((total, row) => total + Buffer.byteLength(row.tool?.output ?? ""), 0);
      if (outputBytes >= JUMP_MAX_BYTES) break;
      const older = store.messagesBefore(threadId, before, MESSAGE_PAGE_MAX);
      if (!older?.messages.length) break;
      current = older;
    }
    return { ...page, messages: messages.reverse(), hasMore: current.hasMore };
  }

  function messagePage(threadId: string, limit: number | undefined, through?: string) {
    if (limit === undefined) {
      return { messages: store.messagesFor(threadId).map(pageMessage), activeLeafId: store.activeLeaf(threadId) };
    }
    return reachBack(threadId, store.messagesTail(threadId, limit), through);
  }

  function messagePageBefore(threadId: string, before: string, limit: number, through?: string) {
    const found = store.messagesBefore(threadId, before, limit);
    return found && reachBack(threadId, found, through);
  }

  function messageWindow(threadId: string, messageId: string, limit: number) {
    const page = messagesAround(threadId, messageId, limit, () => ({ messages: store.messagesFor(threadId), activeLeafId: store.activeLeaf(threadId) }));
    return page ? { ...page, messages: page.messages.map(pageMessage) } : null;
  }

  return { messagePage, messagePageBefore, messageWindow };
}
