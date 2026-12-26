import { open, stat } from "node:fs/promises";

/** What a file held up to `offset` bytes, where the next text starts. */
export interface JsonlParse<T> { value: T; lines: number; offset: number }

interface Entry<T> extends JsonlParse<T> { ino: number; size: number; mtimeMs: number; shown: T }

/** The JSON rows of `text`, each with its line number and the byte it starts at in the file. */
export function* jsonlRows(text: string, from: { lines: number; offset: number } = { lines: 0, offset: 0 }) {
  let { lines: line, offset } = from;
  for (const raw of text.split("\n")) {
    let entry: Record<string, unknown> | undefined;
    try { entry = raw.trim() ? JSON.parse(raw) as Record<string, unknown> : undefined; } catch { /* a line cut short or not JSON */ }
    if (entry && typeof entry === "object") yield { entry, line, offset };
    line++;
    offset += Buffer.byteLength(raw) + 1;
  }
}

export function appendedJsonl<T>(parse: (text: string, previous?: JsonlParse<T>) => T, max = 16) {
  const entries = new Map<string, Entry<T>>();

  async function read(path: string, retry = true): Promise<T & { mtimeMs: number }> {
    const info = await stat(path);
    let entry = entries.get(path);
    entries.delete(path);
    if (!entry || entry.ino !== info.ino || entry.size !== info.size || entry.mtimeMs !== info.mtimeMs) {
      if (entry && (entry.ino !== info.ino || info.size <= entry.size)) entry = undefined;
      const from = entry?.offset ?? 0;
      const text = Buffer.allocUnsafe(info.size - from);
      const handle = await open(path, "r");
      try {
        for (let at = 0; at < text.length;) {
          const { bytesRead } = await handle.read(text, at, text.length - at, from + at);
          if (!bytesRead) {
            if (retry) return read(path, false);
            throw new Error("Unexpected EOF reading session log");
          }
          at += bytesRead;
        }
      } finally {
        await handle.close();
      }
      const end = text.lastIndexOf(0x0a) + 1;
      const previous = entry && { value: entry.value, lines: entry.lines, offset: from };
      const complete = text.subarray(0, end).toString("utf8");
      const committed = end > 0 || !previous ? { value: parse(complete, previous), lines: (previous?.lines ?? 0) + countLines(text, end), offset: from + end } : previous;
      const rest = text.subarray(end).toString("utf8");
      entry = { ...committed, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, shown: rest.trim() ? parse(rest, committed) : committed.value };
    }
    entries.set(path, entry);
    if (entries.size > max) entries.delete(entries.keys().next().value!);
    return { ...entry.shown, mtimeMs: entry.mtimeMs };
  }

  function peek(path: string): { size: number; mtimeMs: number; value: T } | undefined {
    const entry = entries.get(path);
    return entry && { size: entry.size, mtimeMs: entry.mtimeMs, value: entry.shown };
  }

  return { read, peek };
}

function countLines(text: Buffer, end: number): number {
  let lines = 0;
  for (let at = text.indexOf(0x0a); at >= 0 && at < end; at = text.indexOf(0x0a, at + 1)) lines++;
  return lines;
}
