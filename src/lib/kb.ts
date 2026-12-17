import type { KbPracticeStatus } from "../../shared/kb-practice";
import type { KbReviewState } from "../../shared/kb-review";
import type { WireKbCapture } from "../../shared/kb-capture";
import { api } from "@/state/api";

export type KbEntry = { name: string; path: string; kind: "dir" | "file"; size: number; mtimeMs: number };
export type KbDoc = { readOnly?: boolean; path: string; text: string; hash: string; exists: boolean };
export type KbPage = {
  path: string;
  title: string;
  props: Record<string, unknown>;
  propsError?: true;
  links: string[];
  deadLinks: string[];
  mtimeMs: number;
  practice?: KbPracticeStatus;
};
export type KbHit = { path: string; title: string; snippets: { text: string; start: number; end: number }[]; score: number };
export type KbChange = { hash: string; at: number; author: string; subject: string; files: { status: string; path: string }[] };
export type KbStatus = { ready: boolean; root: string; pushFailed: string | null; deepSearch: boolean; /** The steward bot's id; null when none is chosen. */ steward: string | null };
export type KbCaptureSource = "shortcut" | "page" | "extension";

const route = (path: string, query: Record<string, string | undefined> = {}) => {
  const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const text = params.toString().replaceAll("+", "%20");
  return `/api/kb${path}${text ? `?${text}` : ""}`;
};

const rawBytes = async (path: string, name: string, bytes: Blob): Promise<{ capture?: unknown; path?: string }> =>
  api(route(path, { name }), { method: "POST", body: bytes, headers: { "content-type": "application/octet-stream" } });

export const fetchKbStatus = (): Promise<KbStatus> => api(route("/status"));
export const createKb = (): Promise<{ ready: boolean; root: string }> => api(route("/init"), { method: "POST" });
export const fetchKbTree = async (dir = ""): Promise<KbEntry[]> => (await api<{ entries: KbEntry[] }>(route("/tree", { dir: dir || undefined }))).entries;
/** `view`: a person opened it, so it counts as a reading; a refresh after a change does not. */
export const fetchKbDoc = (path: string, view = false): Promise<KbDoc> => api(route("/doc", { path, view: view ? "1" : undefined }));
export const saveKbDoc = (path: string, text: string, expectedHash?: string): Promise<KbDoc> =>
  api(route("/doc"), { method: "PUT", body: JSON.stringify({ path, text, expectedHash }) });
export const confirmKb = (path: string): Promise<{ path: string }> => api(route("/confirm"), { method: "POST", body: JSON.stringify({ path }) });
export const fetchKbPages = async (): Promise<KbPage[]> => (await api<{ pages: KbPage[] }>(route("/pages", { all: "1" }))).pages;
export const setKbPractice = (path: string, status: KbPracticeStatus): Promise<{ path: string; status: KbPracticeStatus }> =>
  api(route("/practice"), { method: "PUT", body: JSON.stringify({ path, status }) });
export const searchKb = async (q: string, filters: Record<string, string> = {}, mode?: "deep"): Promise<KbHit[]> =>
  (await api<{ hits: KbHit[] }>(route("/search", { q, mode, ...filters }))).hits;
export const fetchKbRecent = async (limit = 20): Promise<KbChange[]> => (await api<{ changes: KbChange[] }>(route("/recent", { limit: String(limit) }))).changes;
export const uploadKbAsset = async (file: File): Promise<{ path: string }> => (await rawBytes("/assets", file.name, file)) as { path: string };
export const uploadKbInbox = (file: File) => rawBytes("/inbox", file.name, file);
export const postKbCapture = (capture: { url?: string; title?: string; source?: KbCaptureSource }) =>
  api(route("/captures"), { method: "POST", body: JSON.stringify(capture) });
export const fetchKbCaptures = async (): Promise<WireKbCapture[]> => (await api<{ captures: WireKbCapture[] }>(route("/captures"))).captures;
export const kbRawUrl =(path: string) => route("/raw", { path });
export const fetchKbReview = (): Promise<KbReviewState> => api(route("/review"));
export const decideKbReview = (id: string, decision: "accept" | "reject") =>
  api(route(`/review/${encodeURIComponent(id)}`), { method: "POST", body: JSON.stringify({ decision }) });
export const acceptKbMechanical = () => api<{ accepted: number; conflicts: string[] }>(route("/review/accept-mechanical"), { method: "POST" });
export const undoKbBatch = (batchId: string) => api<{ ok: true } | { ok: false; conflict: string[] }>(route("/review/undo"), { method: "POST", body: JSON.stringify({ batchId }) });
export const setKbPaused = (paused: boolean) => api(route("/review/paused"), { method: "PUT", body: JSON.stringify({ paused }) });
export const askKb =(question: string): Promise<{ botId: string; threadId: string; since: number }> =>
  api(route("/ask"), { method: "POST", body: JSON.stringify({ question }) });
