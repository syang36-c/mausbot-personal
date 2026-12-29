import { useSyncExternalStore } from "react";
import type { ImageAttachment } from "@/lib/composer-attachments";
import { cleanHarnessStepText } from "@/lib/external-agents-store";
import { api } from "@/state/store";
import { holdsMessage, PASTE_WRAPPER, type ExternalAgentPasteImageResult, type ExternalAgentSendRequest, type ExternalAgentSendResult, type ExternalAgentStep } from "../../shared/external-agents";

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 8_192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function normalizeImageMimeType(rawType: string | undefined, fileName?: string): string {
  const lower = String(rawType ?? "").trim().toLowerCase();
  if (lower === "image/png" || lower === "image/jpeg" || lower === "image/webp" || lower === "image/gif") return lower;
  const nameLower = String(fileName ?? "").trim().toLowerCase();
  if (nameLower.endsWith(".jpg") || nameLower.endsWith(".jpeg")) return "image/jpeg";
  if (nameLower.endsWith(".webp")) return "image/webp";
  if (nameLower.endsWith(".gif")) return "image/gif";
  return "image/png";
}

const STAGE_TIMEOUT_MS = 60_000;
/** Puts a picture where the terminal's machine reads it. */
export async function stageTerminalImage(agentId: string, image: Blob, signal?: AbortSignal): Promise<ExternalAgentPasteImageResult> {
  const fileName = image instanceof File ? image.name : undefined;
  const dataBase64 = encodeBytesToBase64(new Uint8Array(await image.arrayBuffer()));
  signal?.throwIfAborted();
  return api<ExternalAgentPasteImageResult>(`/api/external-agents/${encodeURIComponent(agentId)}/paste-image`, {
    method: "POST", signal, timeoutMs: STAGE_TIMEOUT_MS,
    body: JSON.stringify({ mimeType: normalizeImageMimeType(image.type, fileName), dataBase64, fileName }),
  });
}

/** Claude Code's wrapper around a skill called by name. */
const SKILL_CALL = /^<command-message>[^<]*<\/command-message>\s*<command-name>(\/[^\s<]+)<\/command-name>(?:\s*<command-args>([\s\S]*)<\/command-args>)?$/;
const STAGED_IMAGE = /(["']?)((?:\/tmp|[A-Za-z]:\\[^\n"']*?)[\\/]openmausbot-clipboard[\\/]paste-\d+-[0-9a-f]{8}\.(?:png|jpg|webp|gif))\1/g;
const IMAGE_MARKER = String.raw`\[Image #\d+\]`;
const EDGE_IMAGE_MARKERS = new RegExp(`^(?:${IMAGE_MARKER}\\s*)+|(?:\\s*${IMAGE_MARKER})+$`, "g");

/** A person's message as they wrote it: without the program's wrappers, and with staged pictures apart from the words. */
export function readOwnMessage(recorded: string, hasImages = false): { text: string; imagePaths: string[] } {
  const imagePaths: string[] = [];
  const unwrapped = recorded.replace(PASTE_WRAPPER, "").trim()
    .replace(SKILL_CALL, (_, name: string, args = "") => `${name} ${args}`)
    .replace(STAGED_IMAGE, (_, _quote, path: string) => { imagePaths.push(path); return ""; });
  const text = hasImages || imagePaths.length ? unwrapped.trim().replace(EDGE_IMAGE_MARKERS, "") : unwrapped;
  return { text: text.trim(), imagePaths };
}

export interface SentMessage {
  id: number;
  /** What was sent, staged picture paths included. */
  text: string;
  at: string;
  /** The index of the newest step when it was sent; the conversation records it after that one. */
  after: number;
  /** The question of a coordinator's overview it answers. */
  question?: string;
  /** The AI was told to read it at once. */
  hurried?: boolean;
  /** Its conversation may never record it: a command that opens a panel, or another the program runs there and then. */
  passing?: "opens" | "runs";
}

export type SendsMessage = (text: string, options?: Pick<ExternalAgentSendRequest, "force" | "now" | "about">) => Promise<ExternalAgentSendResult | void> | void;

const UNKNOWN_COMMAND = /^Unknown command: (\/[^\s.]+)/;
const TRUNCATED_GAP = /\r?\n<truncated \d+ bytes>\r?\n/;

function messageKey(raw: string, hasImages = false): string {
  const { text, imagePaths } = readOwnMessage(cleanHarnessStepText(raw), hasImages);
  // A plugin's command answers to its short name too, and is recorded by its full one.
  return text.replace(new RegExp(IMAGE_MARKER, "g"), "").replace(/^\/(?:[^\s:]+:)+/, "/").replace(/\s+/g, "") || (hasImages || imagePaths.length ? "\0image" : "");
}

function matchesTruncated(recorded: string, sent: string, hasImages: boolean): boolean {
  const gap = TRUNCATED_GAP.exec(recorded);
  if (!gap) return false;
  const head = messageKey(recorded.slice(0, gap.index), hasImages);
  const tail = messageKey(recorded.slice(gap.index + gap[0].length), hasImages);
  const full = messageKey(sent);
  return Boolean(head && tail) && full.length > head.length + tail.length && full.startsWith(head) && full.endsWith(tail);
}

/** The messages the conversation has not recorded yet. A terminal reads messages in the order they were sent, so one it has recorded also ends the wait of those before it.
 * Antigravity records those that waited together as one. */
export function unreadMessages(sent: readonly SentMessage[], steps: readonly ExternalAgentStep[]): readonly SentMessage[] {
  const newest = steps.at(-1)?.index;
  if (!sent.length || newest === undefined) return sent;
  // A conversation that started over counts its steps from zero again.
  const startOf = (message: SentMessage) => (message.after > newest ? -1 : message.after);
  let left = sent;
  for (const step of steps) {
    const unknown = step.role === "assistant" ? UNKNOWN_COMMAND.exec(step.content ?? "")?.[1] : undefined;
    const dropped = unknown ? left.findIndex((message) => step.index > startOf(message) && message.text.split(/\s/, 1)[0] === unknown) : -1;
    if (dropped >= 0) left = left.toSpliced(dropped, 1);
    if (step.role !== "user" || !left.length || step.index <= startOf(left[0]!)) continue;
    const recorded = step.content || step.summary;
    const hasImages = Boolean(step.images?.length);
    const key = messageKey(recorded, hasImages);
    const itself = left.findIndex((message) => step.index > startOf(message) && (messageKey(message.text) === key || matchesTruncated(recorded, message.text, hasImages)));
    const read = itself >= 0 ? itself : left.findLastIndex((message) => step.index > startOf(message) && holdsMessage(step.content ?? "", message.text));
    if (read >= 0) left = left.slice(read + 1).map((message) => ({ ...message, after: Math.max(startOf(message), step.index) }));
  }
  return left;
}

/** Whether the conversation has not recorded a message sent from here, and its sending has not failed. */
export const isUnread = (agentId: string, { id }: SentMessage): boolean => Boolean(composers.get(agentId)?.sent.some((message) => message.id === id));

const sending = new Map<string, Promise<unknown>>();

/** Sends a terminal's messages one after another, in the order they were written. */
export function inTurn<T>(agentId: string, send: () => T | Promise<T>): Promise<T> {
  const before = sending.get(agentId);
  const mine = before ? before.then(send, send) : Promise.resolve(send());
  sending.set(agentId, mine);
  const done = () => { if (sending.get(agentId) === mine) sending.delete(agentId); };
  mine.then(done, done);
  return mine;
}

const OPENS_AT_ONCE = /^\/(?:model|effort|usage|clear)\b/;

/** Whether a command does not wait for the turn to end: it opens a panel, or Codex runs or refuses it there and then. */
export const runsWhileWorking = (program: string, command: string): boolean =>
  program === "codex" || OPENS_AT_ONCE.test(command) || (program === "antigravity" && /^\/context\b/.test(command));

export interface TerminalComposer {
  text: string;
  images: readonly ImageAttachment[];
  sent: readonly SentMessage[];
}

const EMPTY: TerminalComposer = { text: "", images: [], sent: [] };
const DRAFTS_KEY = "omb-terminal-drafts";
/** The server keeps a staged picture for a day. */
const PICTURE_KEPT_MS = 24 * 3_600_000;
type Draft = Pick<TerminalComposer, "text" | "images">;

function keptDrafts(): Record<string, Draft> {
  try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}") as Record<string, Draft>; } catch { return {}; }
}

function keepDraft(agentId: string, { text, images }: Draft): void {
  const drafts = keptDrafts();
  const staged = images.filter((image) => image.path).map((image) => ({ ...image, previewUrl: undefined, uploading: undefined }));
  if (text || staged.length) drafts[agentId] = { text, images: staged };
  else if (drafts[agentId]) delete drafts[agentId];
  else return;
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); } catch { /* kept until the app closes */ }
}

const isKept = ({ path }: ImageAttachment) => Date.now() - Number(/paste-(\d+)-/.exec(path)?.[1] ?? 0) < PICTURE_KEPT_MS;
const composers = new Map<string, TerminalComposer>(Object.entries(keptDrafts())
  .map(([agentId, { text, images }]) => [agentId, { text, images: images.filter(isKept), sent: [] }]));
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function updateTerminalComposer(agentId: string, change: (now: TerminalComposer) => Partial<TerminalComposer>): void {
  const now = composers.get(agentId) ?? EMPTY;
  const next = { ...now, ...change(now) };
  if (next.text || next.images.length || next.sent.length) composers.set(agentId, next);
  else composers.delete(agentId);
  if (next.text !== now.text || next.images !== now.images) keepDraft(agentId, next);
  for (const listener of listeners) listener();
}

/** Puts what is still unsent in one terminal's box into another's. */
export function moveTerminalDraft(from: string, to: string): void {
  const { text, images } = composers.get(from) ?? EMPTY;
  if (!text && !images.length) return;
  updateTerminalComposer(to, (now) => ({ text: [now.text, text].filter(Boolean).join("\n"), images: [...now.images, ...images] }));
  updateTerminalComposer(from, () => ({ text: "", images: [] }));
}

/** Changes a picture that is not sent yet, in whichever terminal's box it is by now. */
export function updateDraftImage(id: string, change: Partial<ImageAttachment>): void {
  for (const [agentId, { images }] of composers) {
    if (images.some((image) => image.id === id)) updateTerminalComposer(agentId, () => ({ images: images.map((image) => (image.id === id ? { ...image, ...change } : image)) }));
  }
}

/** What a terminal's composer holds, and what was sent from it and is not read yet, kept across pane, tab and view-mode changes; what is not sent yet is kept through a restart too. */
export function useTerminalComposer(agentId: string): TerminalComposer {
  const read = () => composers.get(agentId) ?? EMPTY;
  return useSyncExternalStore(subscribe, read, read);
}
