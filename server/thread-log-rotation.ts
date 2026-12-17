// Opt-in size cap for per-thread NDJSON logs: keep the newest half, cut on a line boundary, same filename.
import { closeSync, fstatSync, openSync, readdirSync, readSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { open, rm, stat, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

/** Where no limit is set, each conversation's event log is still trimmed (to its newest half) past this: one runaway
 * conversation, or hundreds of long ones across many bots, cannot fill the disk. Transcripts are never trimmed. */
export const DEFAULT_THREAD_EVENT_LOG_MAX_BYTES = 256 * 1024 * 1024;

/** The cap the logs are trimmed to: the person's limit (config's threadEventLogMaxBytes), or the default ceiling. */
export const threadLogCapOrDefault = (cap: number | null): number => cap ?? DEFAULT_THREAD_EVENT_LOG_MAX_BYTES;

let capProvider: () => number | null = () => null;

export function bindThreadLogCapProvider(provider: () => number | null): void {
  capProvider = provider;
}

export function currentThreadLogCap(): number | null {
  try {
    return capProvider();
  } catch {
    return null;
  }
}

const CHUNK_BYTES = 1024 * 1024;
const trimming = new Set<string>();

export function clearInterruptedTrims(...dirs: string[]): void {
  for (const dir of dirs) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ndjson.trim")) continue;
      try { unlinkSync(join(dir, entry.name)); }
      catch (error) { console.warn("Could not remove interrupted log copy", error); }
    }
  }
}

/** Trims `file` to its newest half once it is over `maxBytes`; a file already being trimmed is left to that trim. */
export async function capThreadLog(file: string, maxBytes: number | null): Promise<void> {
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0 || trimming.has(file)) return;
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return;
  }
  if (size <= maxBytes || trimming.has(file)) return;
  trimming.add(file);
  let trimmed = false;
  try {
    trimmed = await trimToTail(file, Math.max(1, Math.floor(maxBytes / 2)));
  } finally {
    trimming.delete(file);
  }
  if (trimmed) await capThreadLog(file, maxBytes);
}

async function trimToTail(file: string, keepBytes: number): Promise<boolean> {
  const staging = `${file}.trim`;
  let source: FileHandle | undefined;
  let target: FileHandle | undefined;
  try {
    source = await open(file, "r");
    const size = (await source.stat()).size;
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    // Start on a record boundary; a tail with no newline is one oversized record, so leave the file alone.
    let start = -1;
    for (let at = Math.max(0, size - keepBytes); at < size && start < 0;) {
      const { bytesRead } = await source.read(chunk, 0, Math.min(CHUNK_BYTES, size - at), at);
      if (bytesRead === 0) return false;
      const newline = chunk.subarray(0, bytesRead).indexOf(0x0a);
      if (newline >= 0) start = at + newline + 1;
      else at += bytesRead;
    }
    if (start < 0 || start >= size) return false;
    target = await open(staging, "w", 0o600);
    for (let at = start; at < size;) {
      const { bytesRead } = await source.read(chunk, 0, Math.min(CHUNK_BYTES, size - at), at);
      if (!bytesRead) throw new Error("Unexpected EOF trimming a thread log");
      for (let written = 0; written < bytesRead;) {
        const { bytesWritten } = await target.write(chunk, written, bytesRead - written);
        if (!bytesWritten) throw new Error("no progress trimming a thread log");
        written += bytesWritten;
      }
      at += bytesRead;
    }
    await target.close();
    target = undefined;
    await source.close();
    source = undefined;
    // Lines appended during the copy are copied too, and the swap follows with no await in between, so none is lost.
    const from = openSync(file, "r");
    try {
      const to = openSync(staging, "a");
      try {
        copyRangeSync(from, to, size, fstatSync(from).size, chunk);
      } finally {
        closeSync(to);
      }
    } finally {
      closeSync(from);
    }
    renameSync(staging, file);
    return true;
  } catch {
    await target?.close().catch(() => {});
    await rm(staging, { force: true }).catch(() => {});
    return false;
  } finally {
    await source?.close().catch(() => {});
  }
}

function copyRangeSync(from: number, to: number, start: number, end: number, chunk: Buffer): void {
  for (let at = start; at < end;) {
    const count = readSync(from, chunk, 0, Math.min(chunk.length, end - at), at);
    if (!count) throw new Error("Unexpected EOF trimming a thread log");
    // writeSync can stop short; zero progress is a failure.
    for (let written = 0; written < count;) {
      const wrote = writeSync(to, chunk, written, count - written);
      if (wrote === 0) throw new Error("no progress trimming a thread log");
      written += wrote;
    }
    at += count;
  }
}
