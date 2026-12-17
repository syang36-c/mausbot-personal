import { open, stat } from "node:fs/promises";

export interface JsonlParse<T> { value: T; lines: number }

interface Entry<T> extends JsonlParse<T> { ino: number; size: number; mtimeMs: number; offset: number; shown: T }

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
      const previous = entry && { value: entry.value, lines: entry.lines };
      const complete = text.subarray(0, end).toString("utf8");
      const committed = end > 0 || !previous ? { value: parse(complete, previous), lines: (previous?.lines ?? 0) + countLines(text, end) } : previous;
      const rest = text.subarray(end).toString("utf8");
      entry = { ...committed, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, offset: from + end, shown: rest.trim() ? parse(rest, committed) : committed.value };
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
