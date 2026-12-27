import { useSyncExternalStore } from "react";
import type { ImageAttachment } from "@/lib/composer-attachments";
import { cleanHarnessStepText } from "@/lib/external-agents-store";
import { api } from "@/state/store";
import type { ExternalAgentPasteImageResult, ExternalAgentStep } from "../../shared/external-agents";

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

/** Puts a picture where the terminal's machine reads it. */
export async function stageTerminalImage(agentId: string, image: Blob, signal?: AbortSignal): Promise<ExternalAgentPasteImageResult> {
  const fileName = image instanceof File ? image.name : undefined;
  const dataBase64 = encodeBytesToBase64(new Uint8Array(await image.arrayBuffer()));
  signal?.throwIfAborted();
  return api<ExternalAgentPasteImageResult>(`/api/external-agents/${encodeURIComponent(agentId)}/paste-image`, {
    method: "POST", signal,
    body: JSON.stringify({ mimeType: normalizeImageMimeType(image.type, fileName), dataBase64, fileName }),
  });
}

/** Claude Code's wrappers around a long message typed into its prompt, and around a skill called by name. */
const PASTE_WRAPPER = /<pasted_content id="[^"]*">\n?|\n?<\/pasted_content id="[^"]*">/g;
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
}

function messageKey(raw: string, hasImages = false): string {
  const { text, imagePaths } = readOwnMessage(cleanHarnessStepText(raw), hasImages);
  return text.replace(new RegExp(IMAGE_MARKER, "g"), "").replace(/\s+/g, "") || (hasImages || imagePaths.length ? "\0image" : "");
}

/** The messages the conversation has not recorded yet. A terminal reads messages in the order they were sent, so one it has recorded also ends the wait of those before it. */
export function unreadMessages(sent: readonly SentMessage[], steps: readonly ExternalAgentStep[]): readonly SentMessage[] {
  const newest = steps.at(-1)?.index;
  if (!sent.length || newest === undefined) return sent;
  // A conversation that started over counts its steps from zero again.
  const startOf = (message: SentMessage) => (message.after > newest ? -1 : message.after);
  let left = sent;
  for (const step of steps) {
    if (step.role !== "user" || !left.length || step.index <= startOf(left[0]!)) continue;
    const key = messageKey(step.content || step.summary, Boolean(step.images?.length));
    const read = left.findIndex((message) => step.index > startOf(message) && messageKey(message.text) === key);
    if (read >= 0) left = left.slice(read + 1).map((message) => ({ ...message, after: Math.max(startOf(message), step.index) }));
  }
  return left;
}

export interface TerminalComposer {
  text: string;
  images: readonly ImageAttachment[];
  sent: readonly SentMessage[];
}

const EMPTY: TerminalComposer = { text: "", images: [], sent: [] };
const composers = new Map<string, TerminalComposer>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function updateTerminalComposer(agentId: string, change: (now: TerminalComposer) => Partial<TerminalComposer>): void {
  const now = composers.get(agentId) ?? EMPTY;
  const next = { ...now, ...change(now) };
  if (next.text || next.images.length || next.sent.length) composers.set(agentId, next);
  else composers.delete(agentId);
  for (const listener of listeners) listener();
}

/** What a terminal's composer holds, and what was sent from it and is not read yet, kept across pane, tab and view-mode changes. */
export function useTerminalComposer(agentId: string): TerminalComposer {
  const read = () => composers.get(agentId) ?? EMPTY;
  return useSyncExternalStore(subscribe, read, read);
}
