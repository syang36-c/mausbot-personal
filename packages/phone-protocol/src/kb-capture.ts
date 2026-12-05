/** One knowledge base capture as the admin stream carries it (`server/kb-captures.ts::KbCapture`). */
export interface WireKbCapture {
  id: string; url?: string; file?: string; title: string; source: "shortcut" | "page" | "extension";
  state: "queued" | "running" | "done" | "failed"; at: number; botId?: string; threadId?: string;
  added?: number; updated?: number; page?: string; backupError?: string; error?: string; reason?: "no-steward" | "unfinished" | "error";
}

/** On admin streams only: a capture moved on, or the knowledge base changed on disk. */
export type KbFrame = { kind: "kb.capture"; capture: WireKbCapture } | { kind: "kb.changed" };
