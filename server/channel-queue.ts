// Follow-ups sent while a channel works stay off the transcript until it settles, so the current responder cannot appear
// to answer words it never saw.

import { newId } from "./contracts.ts";
import { chatFollowups, editChatFollowupPayload, saveChatFollowup, settleChatFollowups } from "./message-db-followups.ts";
import { drainCoalesceHead, DRAIN_COALESCE_MAX_ITEMS } from "./admission.ts";
import { fitsTurnImages } from "./turn-images.ts";
import type { BotQueuedMessages, ResolvedSender } from "../shared/wire.ts";
import type { UsageTrigger } from "./usage-ledger.ts";
import type { RoomPick } from "./room-pointed.ts";

export interface ChannelQueueItem {
  id: string;
  text: string;
  replyToId?: string;
  sendId?: string;
  mode: "chat" | "goal";
  via?: "api";
  sender?: ResolvedSender;
  trigger?: UsageTrigger;
  reaction?: string;
  /** Bot ids picked from the @ list; the turn that drains this line reads its @names with them. */
  mentions?: string[];
  /** What the person pointed at in a member's page; only that page's bot reads it. */
  pointed?: RoomPick;
  queuedAt: number;
}

interface ChannelQueueEntry {
  groupId: string;
  items: ChannelQueueItem[];
}

const queues = new Map<string, ChannelQueueEntry>();
const heldQueues = new Map<string, HeldChannelQueue>();

export function restoreChannelMessages(): void {
  queues.clear();
  heldQueues.clear();
  for (const row of chatFollowups("channel")) {
    if (row.status !== "pending") continue;
    const entry = queues.get(row.threadId) ?? { groupId: row.ownerId, items: [] };
    if (entry.groupId !== row.ownerId) throw new Error("queued task belongs to another channel");
    // a channel line is only ever stamped "api"; "call" belongs to 1:1 rows
    const { via, ...payload } = row.payload;
    entry.items.push({
      ...payload,
      ...(via === "api" ? { via } : {}),
      id: row.id,
      mode: row.payload.mode ?? "chat",
      queuedAt: row.payload.queuedAt ?? Date.now(),
    });
    queues.set(row.threadId, entry);
  }
}

/** The room lines still waiting, by thread, as the chips a window that was not there when they were queued shows. `shownSender`:
 * where several people write, who a line is shown as coming from. */
export function queuedChannelSnapshot(shownSender: (threadId: string, sender: ResolvedSender) => ResolvedSender | undefined = () => undefined): BotQueuedMessages {
  return Object.fromEntries([...queues].map(([threadId, entry]) => [threadId, entry.items.map((item) => {
    const sender = item.sender && shownSender(threadId, item.sender);
    return { queueId: item.id, text: item.text, ...(sender ? { sender } : {}) };
  })]));
}

export interface QueuedChannelMessage {
  id: string;
  queuedAt: number;
}

export function queueChannelMessage(
  groupId: string,
  threadId: string,
  text: string,
  options: {
    replyToId?: string;
    sendId?: string;
    mode?: "chat" | "goal";
    via?: "api";
    sender?: ResolvedSender;
    trigger?: UsageTrigger;
    reaction?: string;
    mentions?: string[];
    pointed?: RoomPick;
  } = {},
): QueuedChannelMessage {
  const entry = queues.get(threadId) ?? { groupId, items: [] };
  if (entry.groupId !== groupId) throw new Error("queued task belongs to another channel");
  const item: ChannelQueueItem = {
    id: newId(),
    text,
    replyToId: options.replyToId,
    sendId: options.sendId,
    mode: options.mode ?? "chat",
    via: options.via,
    sender: options.sender,
    trigger: options.trigger,
    ...(options.reaction ? { reaction: options.reaction } : {}),
    ...(options.mentions?.length ? { mentions: options.mentions } : {}),
    ...(options.pointed ? { pointed: options.pointed } : {}),
    queuedAt: Date.now(),
  };
  saveChatFollowup({ id: item.id, kind: "channel", ownerId: groupId, threadId, payload: item });
  entry.items.push(item);
  queues.set(threadId, entry);
  return { id: item.id, queuedAt: item.queuedAt };
}

export function queuedChannelMessage(
  groupId: string,
  threadId: string,
  sendId: string,
): ChannelQueueItem | null {
  const entry = queues.get(threadId) ?? heldQueues.get(threadId);
  if (!entry || entry.groupId !== groupId) return null;
  return entry.items.find((item) => item.sendId === sendId) ?? null;
}

/** The words still held in each room conversation, lifted ones included: what a phone should still show as waiting. */
export function channelQueueSnapshot(): Record<string, { queueId: string; text: string }[]> {
  const waiting: Record<string, { queueId: string; text: string }[]> = {};
  for (const [threadId, entry] of [...queues, ...heldQueues]) {
    waiting[threadId] = [...(waiting[threadId] ?? []), ...entry.items.map((item) => ({ queueId: item.id, text: item.text }))];
  }
  return waiting;
}

/** The waiting line under that id, and the conversation it waits in. */
export function channelQueueItem(groupId: string, queueId: string): { threadId: string; item: ChannelQueueItem } | null {
  for (const [threadId, entry] of [...queues, ...heldQueues]) {
    const item = entry.groupId === groupId ? entry.items.find((candidate) => candidate.id === queueId) : undefined;
    if (item) return { threadId, item };
  }
  return null;
}

/** Rewrites the words of a line still waiting where it stands, with its place, mode, reply target and mentions kept.
 * False when no such line waits any more (it started, or was cancelled). */
export function editChannelMessage(groupId: string, queueId: string, text: string): boolean {
  for (const entry of queues.values()) {
    const item = entry.groupId === groupId ? entry.items.find((candidate) => candidate.id === queueId) : undefined;
    if (!item) continue;
    item.text = text;
    editChatFollowupPayload(item.id, item);
    return true;
  }
  return false;
}

export function cancelChannelMessage(groupId: string, queueId: string): boolean {
  for (const [threadId, entry] of queues) {
    if (entry.groupId !== groupId) continue;
    const items = entry.items.filter((item) => item.id !== queueId);
    if (items.length === entry.items.length) continue;
    settleChatFollowups([queueId], "cancelled");
    if (items.length === 0) queues.delete(threadId);
    else queues.set(threadId, { groupId, items });
    return true;
  }
  return false;
}

export interface HeldChannelQueue {
  groupId: string;
  threadId: string;
  items: ChannelQueueItem[];
}

/** The entry leaves first, so a room settling meanwhile can never also drain the same words. Only the head group can be
 * lifted, and the caller must either restore the held queue or settle its head group. */
export function holdChannelQueue(groupId: string, threadId: string, queueId: string): HeldChannelQueue | null {
  const entry = queues.get(threadId);
  if (!entry || entry.groupId !== groupId || entry.items[0]?.id !== queueId) return null;
  queues.delete(threadId);
  const held = { groupId, threadId, items: entry.items };
  heldQueues.set(threadId, held);
  return held;
}

/** Words queued while the hold was open keep their place behind the restored items. */
export function restoreHeldChannelQueue(held: HeldChannelQueue): void {
  heldQueues.delete(held.threadId);
  const existing = queues.get(held.threadId);
  if (existing && existing.groupId !== held.groupId) throw new Error("queued task belongs to another channel");
  queues.set(held.threadId, {
    groupId: held.groupId,
    items: existing ? [...held.items, ...existing.items] : held.items,
  });
}

/** The queue is already lifted, so restore first, then let the error reach the request. */
export function resolveHeldReplyTarget<T>(
  held: HeldChannelQueue,
  resolve: (threadId: string, replyToId: string) => T,
): T | undefined {
  const head = held.items[0];
  if (!head?.replyToId) return undefined;
  try {
    return resolve(held.threadId, head.replyToId);
  } catch (error) {
    restoreHeldChannelQueue(held);
    throw error;
  }
}

/** A restart must not replay the steered words as a fresh follow-up. */
export function settleHeldChannelQueueHead(held: HeldChannelQueue): void {
  const head = headChannelGroup(held.items);
  const rest = held.items.slice(head.length);
  settleChatFollowups(head.map((item) => item.id), null);
  heldQueues.delete(held.threadId);
  if (rest.length === 0) return;
  const existing = queues.get(held.threadId);
  if (existing && existing.groupId !== held.groupId) throw new Error("queued task belongs to another channel");
  queues.set(held.threadId, {
    groupId: held.groupId,
    items: existing ? [...rest, ...existing.items] : rest,
  });
}

export function claimHeldChannelQueueHead(held: HeldChannelQueue): void {
  settleChatFollowups(headChannelGroup(held.items).map((item) => item.id), "dispatching");
}

export function refuseHeldChannelQueueHead(held: HeldChannelQueue): void {
  settleChatFollowups(headChannelGroup(held.items).map((item) => item.id), "pending");
  restoreHeldChannelQueue(held);
}

/** Removing first makes repeated settle notifications harmless. */
export function drainChannelMessages(
  isWorking: (groupId: string, threadId: string) => boolean,
  run: (input: { groupId: string; threadId: string; items: ChannelQueueItem[] }) => void | Promise<void>,
): void {
  for (const [threadId, entry] of queues) {
    if (isWorking(entry.groupId, threadId)) continue;
    if (entry.items.length === 0) {
      queues.delete(threadId);
      continue;
    }
    // A drained turn shares one routing target; an explicit steer keeps each line's reply context.
    const group = drainCoalesceHead(entry.items, (item) => JSON.stringify([coalesceIdentity(item), item.replyToId ?? null]),
      (item) => item.queuedAt, DRAIN_COALESCE_MAX_ITEMS, fitsChannelTurn);
    const ids = group.map((item) => item.id);
    settleChatFollowups(ids, "dispatching");
    entry.items.splice(0, group.length);
    if (entry.items.length === 0) queues.delete(threadId);
    let running: void | Promise<void>;
    try { running = run({ groupId: entry.groupId, threadId, items: group }); }
    catch (error) { console.warn("channel-queue: queued dispatch threw", error); running = Promise.reject(error); }
    void Promise.resolve(running).then(
      () => settleChatFollowups(ids, null),
      () => settleChatFollowups(ids, "interrupted"),
    ).catch((error) => console.warn("channel-queue: could not settle durable follow-up", error));
  }
}

const fitsChannelTurn = (group: readonly ChannelQueueItem[]) => fitsTurnImages(group.map((item) => item.text));

export function headChannelGroup(items: readonly ChannelQueueItem[]): ChannelQueueItem[] {
  return drainCoalesceHead(items, coalesceIdentity, (item) => item.queuedAt, DRAIN_COALESCE_MAX_ITEMS, fitsChannelTurn);
}

function coalesceIdentity(item: ChannelQueueItem): string {
  if (item.via === "api") return `api:${item.id}`;
  if (item.mode !== "chat") return `mode:${item.mode}:${item.id}`;
  if (item.pointed) return `pointed:${item.id}`;
  return item.sender ? `person:${item.sender.id ?? item.sender.name}` : "person:local";
}

export function queuedChannelSends(threadId: string): number {
  return queues.get(threadId)?.items.length ?? 0;
}

export function channelQueueIsHeld(threadId: string): boolean {
  return heldQueues.has(threadId);
}

export const _queuedChannelCount = queuedChannelSends;
