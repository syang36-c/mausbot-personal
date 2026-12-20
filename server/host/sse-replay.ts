import type { BotFrameForm } from "./bot-frames.ts";

export interface ReplayFrame {
  seq: number;
  kind: string;
  json: string | null;
  clientJson: string | null;
  payload: Record<string, unknown> | null;
  /** Only this person's streams get it (a Team Cloud's room as they read it). */
  person?: string;
  /** Only streams that take this form of bot frame get it. */
  frames?: BotFrameForm;
}

export const REPLAY_MAX_FRAMES = 500;
/** A bot frame carries every task the bot has, so a few hundred of them can hold hundreds of megabytes. */
export const REPLAY_MAX_CHARS = 8_000_000;

/** A frame's payload is kept beside its serialization and costs about as much again. */
function retainedChars(entry: ReplayFrame): number {
  const chars = entry.json?.length ?? 0;
  const clientChars = entry.clientJson !== entry.json ? entry.clientJson?.length ?? 0 : 0;
  return chars + clientChars + (entry.payload ? chars : 0);
}

/** Kinds that mean something only live: the buffer never keeps them. A screen is a large picture, stale at once; a Cloud home's `power` frame ("going to sleep"), replayed
 * to a page that reconnects after waking the home, would send that page straight back to sleep. */
const LIVE_ONLY = new Set(["screen", "power"]);

/** The newest frames for reconnecting streams, oldest first; the newest frame always stays. */
export class ReplayBuffer {
  private frames: ReplayFrame[] = [];
  private chars = 0;
  private dropped = 0;
  private readonly maxFrames: number;
  private readonly maxChars: number;

  constructor(maxFrames = REPLAY_MAX_FRAMES, maxChars = REPLAY_MAX_CHARS) {
    this.maxFrames = maxFrames;
    this.maxChars = maxChars;
  }

  push(entry: ReplayFrame): void {
    if (LIVE_ONLY.has(entry.kind)) return;
    this.frames.push(entry);
    this.chars += retainedChars(entry);
    while (this.frames.length > 1 && (this.frames.length > this.maxFrames || this.chars > this.maxChars)) {
      const oldest = this.frames.shift()!;
      this.chars -= retainedChars(oldest);
      this.dropped = oldest.seq;
    }
  }

  /** Whether every frame after `since` is still here, so a stream resuming from it misses nothing. */
  covers(since: number): boolean {
    return since >= this.dropped;
  }

  [Symbol.iterator](): Iterator<ReplayFrame> {
    return this.frames[Symbol.iterator]();
  }
}
