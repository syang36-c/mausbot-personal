import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

/** Fills fixed-size backup metadata at its file offset, returning false only at an early EOF. */
export function readBackupBytes(fd: number, bytes: Buffer, position: number): boolean {
  let offset = 0;
  while (offset < bytes.length) {
    const count = readSync(fd, bytes, offset, bytes.length - offset, position + offset);
    if (count === 0) return false;
    offset += count;
  }
  return true;
}

export function hashFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("The workspace archive contains an unsafe file.");
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const count = readSync(fd, chunk, 0, chunk.length, null);
      if (!count) return hash.digest("hex");
      hash.update(chunk.subarray(0, count));
    }
  } finally { closeSync(fd); }
}
