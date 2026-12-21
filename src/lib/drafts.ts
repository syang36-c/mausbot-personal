import { useCallback, useEffect, useState, useSyncExternalStore, type SetStateAction } from "react";
import type { PointedItem } from "../../shared/file-comment.js";
import type { FollowUp } from "../../shared/follow-up.js";
import type { BrowserPick } from "../../shared/browser-pick.js";
import type { ScreenPick } from "../../shared/screen-pick.js";
import type { DemonstrationPick } from "../../shared/demonstration.js";
import { isAttachment, type Attachment } from "./composer-attachments.js";

const KEY = "omb-drafts";
const ATTACHMENTS_KEY = "omb-draft-attachments";
const SEND_IDS_KEY = "omb-draft-send-ids";
const CHANNEL_MODES_KEY = "omb-draft-channel-modes";
const REPLIES_KEY = "omb-draft-replies";
// Outside React, so a late failure from an unmounted composer cannot overwrite a newer draft.
const draftRevisions = new Map<string, number>();
const replyDrafts = new Map<string, string>();
type ChannelMode = "chat" | "goal";
type DraftRestore = { text: string; attachments: Attachment[]; channelMode?: ChannelMode };
type DraftRestoreListener = (draft: DraftRestore) => void;
const restoreListeners = new Map<string, Set<DraftRestoreListener>>();
const channelModeListeners = new Map<string, Set<() => void>>();
const attachmentPendingCounts = new Map<string, number>();
const attachmentPendingListeners = new Map<string, Set<() => void>>();
const sendRequests = new Set<string>();
const sendRequestListeners = new Map<string, Set<() => void>>();
export interface FailedComposerSend {
  id: string;
  sendId: string;
  text: string;
  requestText: string;
  replyToId?: string;
  dataContext?: import("../../shared/data-context.js").DataContext;
  openPage?: import("./open-page.js").OpenPage;
  threadId: string;
  channelMode?: "chat" | "goal";
  /** Bot ids picked from the @ list. */
  mentions?: string[];
  followUp?: FollowUp;
  /** The page parts, browser picks and file comments the send carried; a retry carries the same. */
  pointed?: Array<PointedItem | BrowserPick | ScreenPick | DemonstrationPick>;
  /** The ids of the file comments in `pointed`, in their file's list. */
  commentIds?: string[];
  /** Why it did not send. */
  reason?: string;
  status?: "unconfirmed" | "retrying";
  attachments?: Attachment[];
  /** Its text went back into the message box, where Send sends it again: the row only says why. */
  inBox?: true;
}
type FailedComposerSendInput = Omit<FailedComposerSend, "id">;
export interface ComposerSendSnapshot extends Omit<FailedComposerSendInput, "reason" | "inBox" | "status"> {
  draftId: string;
  revision: number;
  attachments: Attachment[];
  reply?: { id: string } | null;
}
const failedSends = new Map<string, FailedComposerSend[]>();
const failedSendListeners = new Map<string, Set<(sends: FailedComposerSend[]) => void>>();
type RestoredSend = Pick<ComposerSendSnapshot, "sendId" | "commentIds" | "dataContext" | "openPage" | "reply" | "replyToId"> & { requestText?: string };
const restoredSends = new Map<string, RestoredSend>();
let failedSendSequence = 0;

type Values = Record<string, unknown>;
type Store = Pick<Storage, "getItem" | "setItem"> | undefined;

// localStorage can be unavailable or reject writes (private browsing, a full quota); memory answers every read.
const fallbackTextDrafts = new Map<string, string>();
const fallbackAttachmentDrafts = new Map<string, Attachment[]>();
const textDraftsByStore = new WeakMap<object, Map<string, string>>();
const attachmentDraftsByStore = new WeakMap<object, Map<string, Attachment[]>>();
const fallbackChannelModes = new Map<string, ChannelMode>();
const channelModesByStore = new WeakMap<object, Map<string, ChannelMode>>();

function memoryFor<T>(
  store: Store,
  stored: WeakMap<object, Map<string, T>>,
  fallback: Map<string, T>,
): Map<string, T> {
  if (!store) return fallback;
  const key = store as object;
  const existing = stored.get(key);
  if (existing) return existing;
  const created = new Map<string, T>();
  stored.set(key, created);
  return created;
}

function read(store: Store, key: string): Values {
  try {
    const raw = store?.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Values) : {};
  } catch {
    return {};
  }
}

export function getDraft(store: Store, id: string): string {
  const memory = memoryFor(store, textDraftsByStore, fallbackTextDrafts);
  if (memory.has(id)) return memory.get(id)!;
  const text = read(store, KEY)[id];
  const value = typeof text === "string" ? text : "";
  memory.set(id, value);
  return value;
}

export function setDraft(store: Store, id: string, text: string): void {
  memoryFor(store, textDraftsByStore, fallbackTextDrafts).set(id, text);
  if (store) saveDraftLater(store, id);
}

const SAVE_DELAY_MS = 500;
const unsavedDrafts = new Map<NonNullable<Store>, Set<string>>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const page = (globalThis as { window?: Partial<EventTarget> }).window;
page?.addEventListener?.("blur", saveDrafts);
page?.addEventListener?.("pagehide", saveDrafts);

function saveDraftLater(store: NonNullable<Store>, id: string): void {
  const ids = unsavedDrafts.get(store) ?? new Set<string>();
  ids.add(id);
  unsavedDrafts.set(store, ids);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDrafts, SAVE_DELAY_MS);
}

function saveDrafts(): void {
  clearTimeout(saveTimer);
  for (const [store, ids] of unsavedDrafts) {
    const memory = memoryFor(store, textDraftsByStore, fallbackTextDrafts);
    const drafts = read(store, KEY);
    for (const id of ids) {
      const text = memory.get(id);
      if (text) drafts[id] = text;
      else delete drafts[id];
    }
    try {
      store.setItem(KEY, JSON.stringify(drafts));
      unsavedDrafts.delete(store);
    } catch {
    }
  }
}

export function getDraftChannelMode(store: Store, id: string): ChannelMode {
  const memory = memoryFor(store, channelModesByStore, fallbackChannelModes);
  if (memory.has(id)) return memory.get(id)!;
  const mode = read(store, CHANNEL_MODES_KEY)[id] === "goal" ? "goal" : "chat";
  memory.set(id, mode);
  return mode;
}

export function setDraftChannelMode(store: Store, id: string, mode: ChannelMode): void {
  memoryFor(store, channelModesByStore, fallbackChannelModes).set(id, mode);
  const modes = read(store, CHANNEL_MODES_KEY);
  if (mode === "goal") modes[id] = mode;
  else delete modes[id];
  try {
    store?.setItem(CHANNEL_MODES_KEY, JSON.stringify(modes));
  } catch {
  }
}

export function getDraftAttachments(store: Store, id: string): Attachment[] {
  const memory = memoryFor(store, attachmentDraftsByStore, fallbackAttachmentDrafts);
  if (memory.has(id)) return [...memory.get(id)!];
  const attachments = read(store, ATTACHMENTS_KEY)[id];
  const value = Array.isArray(attachments) ? attachments.filter(isAttachment) : [];
  memory.set(id, value);
  return [...value];
}

export function setDraftAttachments(store: Store, id: string, attachments: Attachment[]): void {
  memoryFor(store, attachmentDraftsByStore, fallbackAttachmentDrafts).set(id, [...attachments]);
  const drafts = read(store, ATTACHMENTS_KEY);
  // Blob URLs exist only for this document: persist only upload-complete attachments.
  const durable = attachments.flatMap((attachment): Attachment[] => {
    if (attachment.kind !== "image") return [attachment];
    if (!attachment.path || attachment.uploading) return [];
    return [{
      kind: "image",
      id: attachment.id,
      path: attachment.path,
      name: attachment.name,
      size: attachment.size,
      mime: attachment.mime,
    }];
  });
  if (durable.length) drafts[id] = durable;
  else delete drafts[id];
  try {
    store?.setItem(ATTACHMENTS_KEY, JSON.stringify(drafts));
  } catch {
  }
}

function saveReply(threadId: string, messageId: string | undefined): void {
  const store = getStore(), saved = read(store, REPLIES_KEY);
  if (messageId) saved[threadId] = messageId;
  else delete saved[threadId];
  try {
    store?.setItem(REPLIES_KEY, JSON.stringify(saved));
  } catch {
  }
}

export function rememberReplyDraft(threadId: string, messageId: string): void {
  replyDrafts.set(threadId, messageId);
  saveReply(threadId, messageId);
}

export function replyDraft(threadId: string): string | undefined {
  const stored = read(getStore(), REPLIES_KEY)[threadId];
  return replyDrafts.get(threadId) ?? (typeof stored === "string" ? stored : undefined);
}

export function clearReplyDraft(threadId: string): void {
  replyDrafts.delete(threadId);
  saveReply(threadId, undefined);
}

export function selectReplyDraft(draftId: string, threadId: string, messageId: string): void {
  markDraftEdited(draftId);
  rememberReplyDraft(threadId, messageId);
}

export function discardReplyDraft(draftId: string, threadId: string): void {
  markDraftEdited(draftId);
  clearReplyDraft(threadId);
}

export function useReplyDraft<T extends { id: string }>(
  threadId: string,
  draftId: string,
  messages: T[],
) {
  const resolveReplyMessage = () => {
    const id = replyDraft(threadId);
    if (!id) return null;
    const reply = restoredSends.get(draftId)?.reply;
    return messages.find((message) => message.id === id) ?? (reply?.id === id ? reply as T : null);
  };
  const [replyState, setReplyState] = useState<{ threadId: string; message: T | null }>(() => ({
    threadId,
    message: resolveReplyMessage(),
  }));
  const replyTo =
    replyState.threadId === threadId
      ? replyState.message
      : resolveReplyMessage();

  useEffect(() => {
    setReplyState((current) => {
      if (current.threadId === threadId && current.message) return current;
      const message = resolveReplyMessage();
      return message || current.message ? { threadId, message } : current;
    });
  }, [messages, threadId, draftId]);

  const selectReply = useCallback((message: T) => {
    selectReplyDraft(draftId, threadId, message.id);
    setReplyState({ threadId, message });
  }, [draftId, threadId]);

  const clearReply = useCallback(() => {
    discardReplyDraft(draftId, threadId);
    setReplyState({ threadId, message: null });
  }, [draftId, threadId]);

  const consumeReply = useCallback(() => {
    clearReplyDraft(threadId);
    setReplyState({ threadId, message: null });
  }, [threadId]);

  const restoreReply = useCallback((message: T, targetThreadId: string) => {
    const currentId = replyDraft(targetThreadId);
    if (currentId && currentId !== message.id) return;
    // Persist before touching React state: this view may have unmounted mid-request.
    rememberReplyDraft(targetThreadId, message.id);
    if (threadId === targetThreadId) {
      setReplyState((current) =>
        current.threadId === targetThreadId && current.message
          ? current
          : { threadId: targetThreadId, message },
      );
    }
  }, [threadId]);

  return { replyTo, selectReply, clearReply, consumeReply, restoreReply };
}

export function draftRevision(draftId: string): number {
  return draftRevisions.get(draftId) ?? 0;
}

export function markDraftEdited(draftId: string): void {
  cancelDraftSendRequest(draftId);
  forgetUnsentInBox(draftId);
  restoredSends.delete(draftId);
  setStoredSendId(getStore(), draftId, undefined);
  draftRevisions.set(draftId, draftRevision(draftId) + 1);
}

export function restoredSendId(draftId: string): string | undefined {
  return restoredSend(draftId)?.sendId;
}

export function restoredRequestText(draftId: string): string | undefined {
  return restoredSend(draftId)?.requestText;
}

/** The send identity a restored draft may reuse with these file comments: the server answers a reused identity with
 * the first send's receipt, so a different set of comments needs a new one. */
export function takeRestoredSend(draftId: string, commentIds: readonly string[]): RestoredSend | undefined {
  const send = restoredSend(draftId);
  if (!send) return undefined;
  restoredSends.delete(draftId);
  setStoredSendId(getStore(), draftId, undefined);
  const before = [...(send.commentIds ?? [])].sort();
  const now = [...commentIds].sort();
  return before.length === now.length && before.every((id, index) => id === now[index]) ? send : undefined;
}
function restoredSend(draftId: string): RestoredSend | undefined {
  const memory = restoredSends.get(draftId);
  if (memory) return memory;
  const stored = read(getStore(), SEND_IDS_KEY)[draftId];
  if (!stored || (typeof stored !== "string" && typeof stored !== "object")) return undefined;
  const value = typeof stored === "string" ? { sendId: stored } : stored as Record<string, unknown>;
  if (typeof value.sendId !== "string" || (value.requestText !== undefined && typeof value.requestText !== "string")) return undefined;
  const commentIds = Array.isArray(value.commentIds) ? value.commentIds.filter((id): id is string => typeof id === "string") : undefined;
  const send = { sendId: value.sendId, requestText: value.requestText, replyToId: typeof value.replyToId === "string" ? value.replyToId : undefined, ...(commentIds?.length ? { commentIds } : {}) };
  restoredSends.set(draftId, send);
  return send;
}

function setStoredSendId(store: Store, draftId: string, send: RestoredSend | undefined): void {
  const ids = read(store, SEND_IDS_KEY);
  if (send) ids[draftId] = send;
  else delete ids[draftId];
  try {
    store?.setItem(SEND_IDS_KEY, JSON.stringify(ids));
  } catch {
  }
}

/** Something else the person was writing in a conversation, kept beside the composer's drafts so a reload keeps it. */
export function storedDraftPart(key: string, id: string): unknown {
  return read(getStore(), key)[id];
}

export function storeDraftPart(key: string, id: string, value: unknown): void {
  const store = getStore();
  const values = read(store, key);
  if (value === undefined) delete values[id];
  else values[id] = value;
  try {
    store?.setItem(key, JSON.stringify(values));
  } catch {
  }
}

export function restoreComposerDraft(id: string, draft: DraftRestore): void {
  const store = getStore();
  setDraft(store, id, draft.text);
  setDraftAttachments(store, id, draft.attachments);
  setDraftChannelMode(store, id, draft.channelMode ?? "chat");
  for (const listener of restoreListeners.get(id) ?? []) listener(draft);
}

export function appendComposerDraft(id: string, text: string): void {
  const store = getStore();
  const current = getDraft(store, id);
  markDraftEdited(id);
  restoreComposerDraft(id, {
    text: current ? `${current}\n\n${text}` : text,
    attachments: getDraftAttachments(store, id),
    channelMode: getDraftChannelMode(store, id),
  });
}

export function prependComposerDraft(id: string, text: string): void {
  const store = getStore();
  const current = getDraft(store, id);
  markDraftEdited(id);
  restoreComposerDraft(id, {
    text: current.trim() ? `${text}\n\n${current}` : text,
    attachments: getDraftAttachments(store, id),
    channelMode: getDraftChannelMode(store, id),
  });
}

/** Leads the draft with `text` once: asking again does not stack it. */
export function leadComposerDraft(id: string, text: string): void {
  if (!getDraft(getStore(), id).startsWith(text)) prependComposerDraft(id, text);
}

/** The names of the files a draft holds now, an image still uploading included. */
export const draftAttachmentNames = (id: string): ReadonlySet<string> => new Set(getDraftAttachments(getStore(), id).flatMap((attachment) => ("name" in attachment ? [attachment.name] : [])));
/** Puts a starter in the draft: it replaces an empty draft or another starter left as it was, and leads words already typed. */
export function startComposerDraft(id: string, text: string, starters: readonly string[]): void {
  const store = getStore(), current = getDraft(store, id);
  if (current.trim() && !starters.includes(current)) return leadComposerDraft(id, text);
  markDraftEdited(id);
  restoreComposerDraft(id, { text, attachments: getDraftAttachments(store, id), channelMode: getDraftChannelMode(store, id) });
}

export function appendDraftAttachments(id: string, additions: Attachment[]): void {
  if (additions.length === 0) return;
  markDraftEdited(id);
  finishDraftAttachments(id, additions);
}

export function finishDraftAttachments(id: string, additions: Attachment[]): void {
  const store = getStore();
  const draft = {
    text: getDraft(store, id),
    attachments: [...getDraftAttachments(store, id), ...additions],
  };
  setDraftAttachments(store, id, draft.attachments);
  for (const listener of restoreListeners.get(id) ?? []) listener(draft);
}

export function replaceDraftAttachment(
  id: string,
  attachmentId: string,
  replacement: Attachment | null,
): boolean {
  const store = getStore();
  const current = getDraftAttachments(store, id);
  const index = current.findIndex((attachment) => attachment.id === attachmentId);
  if (index === -1) return false;
  const attachments = replacement
    ? current.map((attachment, at) => (at === index ? replacement : attachment))
    : current.filter((_, at) => at !== index);
  const draft = { text: getDraft(store, id), attachments };
  setDraftAttachments(store, id, attachments);
  for (const listener of restoreListeners.get(id) ?? []) listener(draft);
  return true;
}

export function removeDraftPicture(id: string, name: string): void {
  for (const attachment of getDraftAttachments(getStore(), id)) {
    if (attachment.kind === "image" && attachment.name === name) replaceDraftAttachment(id, attachment.id, null);
  }
}

export function changeDraftAttachmentPending(id: string, pending: boolean): void {
  const previous = attachmentPendingCounts.get(id) ?? 0;
  const next = pending ? previous + 1 : Math.max(0, previous - 1);
  if (next === previous) return;
  if (next > 0) attachmentPendingCounts.set(id, next);
  else attachmentPendingCounts.delete(id);
  for (const listener of attachmentPendingListeners.get(id) ?? []) listener();
}

function subscribeToAttachmentPending(id: string, listener: () => void): () => void {
  const listeners = attachmentPendingListeners.get(id) ?? new Set<() => void>();
  listeners.add(listener);
  attachmentPendingListeners.set(id, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) attachmentPendingListeners.delete(id);
  };
}

export function isDraftAttachmentPending(id: string): boolean {
  return (attachmentPendingCounts.get(id) ?? 0) > 0;
}

export function useDraftAttachmentPending(id: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToAttachmentPending(id, listener),
    [id],
  );
  const snapshot = useCallback(() => isDraftAttachmentPending(id), [id]);
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** Adds a citation from the Cite card; `send` (Cmd/Ctrl+Enter there) also sends the message. */
export function addCitationToDraft(id: string, citation: Attachment, send: boolean): void {
  appendDraftAttachments(id, [citation]);
  if (send) requestDraftSend(id);
}

/** The names of the offered files the message box took; a full message box takes fewer. */
type DraftFileTaker = (files: File[]) => Promise<readonly string[]>;
const fileOfferListeners = new Map<string, Set<DraftFileTaker>>();

export const hasDraftComposer = (id: string): boolean => Boolean(fileOfferListeners.get(id)?.size);

/** Hands files made outside the message box (an annotated page) to the composer showing this draft, which takes them
 *  as if the person picked them. "absent" when no composer shows it, "refused" when it did not take every file. */
export async function offerDraftFiles(id: string, files: File[]): Promise<"taken" | "refused" | "absent"> {
  const [take] = fileOfferListeners.get(id) ?? [];
  if (!take) return "absent";
  const taken = new Set(await take(files));
  return files.every((file) => taken.has(file.name)) ? "taken" : "refused";
}

export function useDraftFileOffers(id: string, take: DraftFileTaker): void {
  useEffect(() => {
    const listeners = fileOfferListeners.get(id) ?? new Set<DraftFileTaker>();
    listeners.add(take);
    fileOfferListeners.set(id, listeners);
    return () => {
      listeners.delete(take);
      if (listeners.size === 0) fileOfferListeners.delete(id);
    };
  }, [id, take]);
}

const placeKeepingSends = new Set<string>();

/** A send from the Cite card leaves the reader where they were, instead of taking the conversation to its end. */
export function keepReadingPlaceFor(sendId: string): void {
  placeKeepingSends.add(sendId);
}

export function keepsReadingPlace(sendId: string): boolean {
  return placeKeepingSends.has(sendId);
}

/** Asks the composer showing this draft to send it, for a send started outside the message box (the Cite card). */
function requestDraftSend(id: string): void {
  if (!sendRequestListeners.get(id)?.size) return;
  sendRequests.add(id);
  for (const listener of sendRequestListeners.get(id) ?? []) listener();
}

function takeDraftSendRequest(id: string): boolean {
  if (!sendRequests.delete(id)) return false;
  for (const listener of sendRequestListeners.get(id) ?? []) listener();
  return true;
}

export function cancelDraftSendRequest(id: string): void {
  takeDraftSendRequest(id);
}

function subscribeToSendRequests(id: string, listener: () => void): () => void {
  const listeners = sendRequestListeners.get(id) ?? new Set<() => void>();
  listeners.add(listener);
  sendRequestListeners.set(id, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    sendRequestListeners.delete(id);
    sendRequests.delete(id);
  };
}

/** Sends the draft when the Cite card asks, from an effect: it runs after the render that holds what the card added.
 *  A request made while the composer can't send (an upload still running) waits until `ready`. */
export function useSendOnRequest(id: string, send: () => void, ready: boolean): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToSendRequests(id, listener),
    [id],
  );
  const snapshot = useCallback(() => sendRequests.has(id), [id]);
  const requested = useSyncExternalStore(subscribe, snapshot, () => false);
  useEffect(() => {
    if (requested && ready && takeDraftSendRequest(id)) send();
  }, [requested, ready, id]);
  return requested;
}

function subscribeToDraftRestores(id: string, listener: DraftRestoreListener): () => void {
  const listeners = restoreListeners.get(id) ?? new Set<DraftRestoreListener>();
  listeners.add(listener);
  restoreListeners.set(id, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) restoreListeners.delete(id);
  };
}

function publishFailedSends(id: string): void {
  const sends = failedSends.get(id) ?? [];
  for (const listener of failedSendListeners.get(id) ?? []) listener(sends);
}

export function failedComposerSends(id: string): FailedComposerSend[] {
  return failedSends.get(id) ?? [];
}

export function rememberFailedComposerSend(
  id: string,
  input: FailedComposerSendInput,
): FailedComposerSend {
  const failed = { ...input, id: `${Date.now().toString(36)}-${++failedSendSequence}` };
  failedSends.set(id, [...failedComposerSends(id), failed]);
  publishFailedSends(id);
  return failed;
}

const newChatLandings = new Map<string, string>();

export function newChatLanding(sendId: string | undefined): string | undefined {
  return sendId ? newChatLandings.get(sendId) : undefined;
}

/** The blank chat's first send is retried in the conversation it created. A failure after that lands in that conversation's draft. */
export function noteNewChatLanding(sendId: string | undefined, threadId: string): void {
  if (!sendId) return;
  newChatLandings.set(sendId, threadId);
  const pending = read(getSession(), PENDING_SENDS_KEY);
  const sent = pending[sendId] as ComposerSendSnapshot | undefined;
  if (sent) {
    pending[sendId] = landedSend(sent);
    writePendingSends(pending);
  }
}

function landedSend(sent: ComposerSendSnapshot): ComposerSendSnapshot {
  const threadId = newChatLanding(sent.sendId);
  if (!threadId || threadId === sent.threadId || !sent.draftId.endsWith(`:${sent.threadId}`)) return sent;
  const draftId = `${sent.draftId.slice(0, -sent.threadId.length)}${threadId}`;
  // The blank chat's revision is not this conversation's. An untouched new conversation takes the prompt back; one the person already edited keeps its text and holds the failure beside it.
  return { ...sent, threadId, draftId, revision: draftRevision(draftId) === 0 ? 0 : -1, reply: null, replyToId: undefined };
}

/** A failed send goes back into its untouched draft, or beside an edited one with a Retry. `keepBeside` sends it beside
 * the draft anyway, for a send whose pointed parts no longer fit back into the message box. */
export function recoverFailedComposerSend(sent: ComposerSendSnapshot, keepBeside = false, reason?: string, status?: "unconfirmed"): "restored" | "outbox" {
  const original = sent;
  sent = landedSend(sent);
  if (sent !== original && (sent.pointed?.length || sent.mentions?.length)) keepBeside = true;
  const why = status ? { status } : { reason };
  if (keepBeside || draftRevision(sent.draftId) !== sent.revision) {
    rememberFailedComposerSend(sent.draftId, { ...why,
      sendId: sent.sendId,
      text: sent.text,
      requestText: sent.requestText,
      attachments: sent.attachments,
      replyToId: sent.replyToId,
      dataContext: sent.dataContext,
      openPage: sent.openPage,
      threadId: sent.threadId,
      channelMode: sent.channelMode,
      mentions: sent.mentions,
      followUp: sent.followUp,
      ...(sent.pointed?.length ? { pointed: sent.pointed } : {}),
      ...(sent.commentIds?.length ? { commentIds: sent.commentIds } : {}),
    });
    return "outbox";
  }
  markDraftEdited(sent.draftId);
  restoreComposerDraft(sent.draftId, {
    text: sent.text,
    attachments: sent.attachments,
    channelMode: sent.channelMode,
  });
  // The response may have vanished after the server accepted it: the next Send reuses this identity.
  const retry = { sendId: sent.sendId, requestText: sent.requestText, replyToId: sent.replyToId, ...(sent.commentIds?.length ? { commentIds: sent.commentIds } : {}) };
  if (sent.replyToId) rememberReplyDraft(sent.threadId, sent.replyToId);
  restoredSends.set(sent.draftId, { ...retry, dataContext: sent.dataContext, openPage: sent.openPage, reply: sent.reply });
  setStoredSendId(getStore(), sent.draftId, retry);
  if (reason || status) rememberFailedComposerSend(sent.draftId, { sendId: sent.sendId, text: sent.text, requestText: sent.requestText, threadId: sent.threadId, ...why, inBox: true });
  return "restored";
}

const PENDING_SENDS_KEY = "omb-pending-sends";

// This tab's alone: another window's sends are still being retried by that window.
function getSession(): Store {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

function writePendingSends(pending: Values): void {
  try {
    getSession()?.setItem(PENDING_SENDS_KEY, JSON.stringify(pending));
  } catch {
  }
}

/** A send leaves its message box before the server has answered, and it may be retried for minutes: kept until it is
 * answered or refused, so a reload during that time does not take the message with it. */
export function rememberPendingSend(sent: ComposerSendSnapshot): void {
  writePendingSends({ ...read(getSession(), PENDING_SENDS_KEY), [sent.sendId]: sent });
}

export function forgetPendingSend(sendId: string): void {
  newChatLandings.delete(sendId);
  const { [sendId]: _answered, ...rest } = read(getSession(), PENDING_SENDS_KEY);
  writePendingSends(rest);
}

export function recoverPendingSends(): void {
  const store = getStore();
  const pending = Object.values(read(getSession(), PENDING_SENDS_KEY)) as ComposerSendSnapshot[];
  const byDraft = new Map<string, ComposerSendSnapshot[]>();
  for (const sent of pending) byDraft.set(sent.draftId, [...(byDraft.get(sent.draftId) ?? []), sent]);
  for (const [id, sends] of byDraft) {
    for (const sent of sends) {
      if (failedComposerSends(id).some((failed) => failed.sendId === sent.sendId)) continue;
      const beside = sends.length > 1 || !!getDraft(store, id) || getDraftAttachments(store, id).length > 0
        || !!replyDraft(sent.threadId) || getDraftChannelMode(store, id) !== "chat"
        || !!sent.pointed?.length || !!sent.mentions?.length || !!sent.followUp;
      if (recoverFailedComposerSend({ ...sent, revision: draftRevision(id) }, beside, undefined, "unconfirmed") === "restored") {
        forgetPendingSend(sent.sendId);
      }
    }
  }
}
recoverPendingSends();

export function beginFailedComposerRetry(draftId: string, failed: FailedComposerSend) {
  if (failed.inBox || failed.status === "retrying" || !failedComposerSends(draftId).includes(failed)) return;
  const { id, status: _status, reason: _reason, ...request } = failed;
  const retrying = { ...request, id, status: "retrying" as const };
  const replace = (current: FailedComposerSend, next: FailedComposerSend) => {
    failedSends.set(draftId, failedComposerSends(draftId).map((row) => row === current ? next : row));
    publishFailedSends(draftId);
  };
  const sent = { ...request, draftId, revision: draftRevision(draftId), attachments: request.attachments ?? [] };
  rememberPendingSend(sent);
  replace(failed, retrying);
  return {
    onError(reason?: string) {
      if (newChatLandings.has(request.sendId)) {
        forgetFailedComposerSend(draftId, id);
        recoverFailedComposerSend(sent, true, reason);
      } else replace(retrying, { ...request, id, reason });
      forgetPendingSend(request.sendId);
    },
    onSettled() {
      if (!failedComposerSends(draftId).includes(retrying)) return;
      forgetPendingSend(request.sendId);
      forgetFailedComposerSend(draftId, id);
    },
  };
}

export function forgetUnsentInBox(id: string): void {
  for (const failed of failedComposerSends(id)) if (failed.inBox) forgetFailedComposerSend(id, failed.id);
}

export function forgetFailedComposerSend(id: string, failedId: string): void {
  const sends = failedComposerSends(id);
  const failed = sends.find((row) => row.id === failedId);
  if (failed?.status === "unconfirmed" && !failed.inBox) forgetPendingSend(failed.sendId);
  const remaining = sends.filter((failed) => failed.id !== failedId);
  if (remaining.length > 0) failedSends.set(id, remaining);
  else failedSends.delete(id);
  publishFailedSends(id);
}

export function useFailedComposerSends(id: string): FailedComposerSend[] {
  const [sends, setSends] = useState(() => failedComposerSends(id));
  useEffect(() => {
    setSends(failedComposerSends(id));
    const listeners = failedSendListeners.get(id) ?? new Set<(next: FailedComposerSend[]) => void>();
    listeners.add(setSends);
    failedSendListeners.set(id, listeners);
    return () => {
      listeners.delete(setSends);
      if (listeners.size === 0) failedSendListeners.delete(id);
    };
  }, [id]);
  return sends;
}

// With storage blocked the localStorage getter itself throws, and `typeof` doesn't shield it.
function getStore(): Store {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** A draft's channel mode, the same in every place that shows it: the composer's chip and the bot panel's switch. */
export function useComposerChannelMode(id: string): [ChannelMode, (next: SetStateAction<ChannelMode>) => void] {
  const store = getStore();
  const [mode, setMode] = useState(() => getDraftChannelMode(store, id));
  useEffect(() => {
    const sync = () => setMode(getDraftChannelMode(store, id));
    const unsubscribe = subscribeToDraftRestores(id, sync);
    const listeners = channelModeListeners.get(id) ?? new Set<() => void>();
    listeners.add(sync);
    channelModeListeners.set(id, listeners);
    sync();
    return () => {
      unsubscribe();
      listeners.delete(sync);
      if (listeners.size === 0 && channelModeListeners.get(id) === listeners) channelModeListeners.delete(id);
    };
  }, [id, store]);
  const set = useCallback((next: SetStateAction<ChannelMode>) => {
    const value = typeof next === "function" ? next(getDraftChannelMode(store, id)) : next;
    setDraftChannelMode(store, id, value);
    setMode(value);
    for (const listener of Array.from(channelModeListeners.get(id) ?? [])) listener();
  }, [id, store]);
  return [mode, set];
}

export function useDraft(id: string, legacyId?: string): [string, (next: string) => void] {
  const store = getStore();
  const [text, setText] = useState(() => {
    const current = getDraft(store, id);
    if (current || !legacyId) return current;
    const legacy = getDraft(store, legacyId);
    if (!legacy) return "";
    setDraft(store, id, legacy);
    setDraft(store, legacyId, "");
    return legacy;
  });
  const set = useCallback(
    (next: string) => {
      setText(next);
      setDraft(store, id, next);
    },
    [store, id],
  );
  useEffect(() => {
    const unsubscribe = subscribeToDraftRestores(id, (draft) => setText(draft.text));
    // A rejected request may have restored storage between this mount's init and its listener attaching.
    setText(getDraft(store, id));
    return () => {
      unsubscribe();
      saveDrafts();
    };
  }, [id, store]);
  return [text, set];
}

export function useComposerDraft(
  id: string,
  legacyId?: string,
): [
  string,
  (next: string) => void,
  Attachment[],
  (next: SetStateAction<Attachment[]>) => void,
] {
  const store = getStore();
  const [text, setText] = useDraft(id, legacyId);
  const [attachments, setAttachmentState] = useState(() => {
    const current = getDraftAttachments(store, id);
    if (current.length > 0 || !legacyId) return current;
    const legacy = getDraftAttachments(store, legacyId);
    if (legacy.length === 0) return [];
    setDraftAttachments(store, id, legacy);
    setDraftAttachments(store, legacyId, []);
    return legacy;
  });
  useEffect(() => {
    const unsubscribe = subscribeToDraftRestores(id, (draft) => setAttachmentState(draft.attachments));
    setAttachmentState(getDraftAttachments(store, id));
    return unsubscribe;
  }, [id, store]);
  const setAttachments = useCallback(
    (next: SetStateAction<Attachment[]>) => {
      if (typeof next !== "function") {
        // Persist before rendering: this component may have unmounted while the request ran.
        setDraftAttachments(store, id, next);
        setAttachmentState(next);
        return;
      }
      setAttachmentState((previous) => {
        const value = next(previous);
        setDraftAttachments(store, id, value);
        return value;
      });
    },
    [store, id],
  );
  return [text, setText, attachments, setAttachments];
}
