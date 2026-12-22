// Keeps on the conversation that its engine session read outside text, or ran a command, for the todo gate.
import type { Message, Store } from "../store.ts";
import type { ToolReads } from "../tool-reads.ts";

type Line = Pick<Message, "role" | "automated" | "peerAsk" | "relayed" | "aside" | "steered">;
/** A line a person wrote to the bot themselves: not a routine's, another bot's, a relayed one or talk between people. */
export const saidByThePerson = (line: Line) => line.role === "user" && !line.automated && !line.peerAsk && !line.relayed && !line.aside;
/** A steered line joins the turn that is running. */
export const opensATurn = (line: Line) => saidByThePerson(line) && !line.steered;

/** Calls still running whose level their driver has said. */
const judged = new Set<string>();

/** A call whose level is not known yet (`reads` absent) writes nothing until it ends; ending so, it read outside. */
export function noteRead(store: Store, botId: string, event: { type: string; threadId: string; providerInstanceId?: string; itemType?: string; itemId?: string; reads?: ToolReads }): void {
  if (event.itemType !== "tool") return;
  const call = `${event.threadId}\n${event.itemId}`;
  let reads = event.reads;
  if (event.type === "item.completed") {
    if (judged.delete(call)) return;
    reads = "outside";
  } else if (reads) judged.add(call);
  if (!reads || reads === "none") return;
  const task = store.taskByThread(botId, event.threadId);
  if (!task) return;
  const cursor = task.resumeCursors[event.providerInstanceId ?? ""];
  const sessionId = typeof cursor === "string" ? cursor : "";
  if (reads === "local") {
    if (task.localRead?.sessionId !== sessionId) store.patchTask(botId, event.threadId, { localRead: { sessionId } });
    return;
  }
  const messageId = store.messagesFor(event.threadId).findLast(opensATurn)?.id ?? "";
  if (task.externalRead?.sessionId === sessionId && task.externalRead.messageId === messageId) return;
  store.patchTask(botId, event.threadId, { externalRead: { messageId, sessionId } });
}
