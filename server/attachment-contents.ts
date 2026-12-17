import { closeSync, lstatSync, openSync, readSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";

import { byteOrderMark, guessTextEncoding, type TextEncoding } from "../shared/text-encoding.ts";
import { decodeAttachmentAttribute } from "../src/lib/composer-attachments.ts";
import { ATTACHMENTS_DIR } from "./attachments.ts";
import { listZipSync, readZipMemberSync, type ZipMember } from "./zip-archive.ts";

/** Enough of the list to see an archive's shape; the rest is a count. */
const ZIP_LISTED_ENTRIES = 200;
/** 200 records with long paths fit; a directory larger than this is not read at all. */
const ZIP_DIRECTORY_MAX_BYTES = 1024 * 1024;
/** One archive member's text never crowds out its siblings. */
const ZIP_MEMBER_MAX_BYTES = 16 * 1024;
/** Everything inlined into one turn, so a model's context never fills with attachments. */
const TURN_INLINE_MAX_BYTES = 64 * 1024;
/** The JSON around each listed name, so a zip of many tiny files still spends the budget. */
const LISTED_ENTRY_BYTES = 32;

const TAG = /<attached-file[\t ]+path="([^"\r\n]*)"(?:[\t ]+name="[^"\r\n]*")?[\t ]*\/>/g;
const OWNED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]+$/;
const NOTE = "The server read this attachment for you because you cannot open files here. Text is included only for small text files; a file without text says why in `skipped`. Text not stored as UTF-8 names the `encoding` it was read as; windows-1252 or gb18030 is a guess, so garbled text means some other encoding.";
const SKIPPED = {
  unreadable: "This entry can't be opened here: it is encrypted, too large for a plain ZIP, or compressed an unusual way.",
  large: `Its text is left out: over ${ZIP_MEMBER_MAX_BYTES / 1024} KB.`,
  budget: `Its text is left out: this message already carries ${TURN_INLINE_MAX_BYTES / 1024} KB of attachment text.`,
  binary: "Not text the server can read: a binary file, or an unknown text encoding.",
} as const;

type Contents = Record<string, unknown>;
type Reader = (path: string, budget: { left: number; language?: string }) => Contents;

const TEXT_CONTROLS: ReadonlySet<number> = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);
/** Any other C0 control means a binary file, not Windows-1252 text. */
const binaryByte = (byte: number) => byte < 0x20 && !TEXT_CONTROLS.has(byte);

type Read = { text: string; encoding?: TextEncoding };

function readableText(bytes: Buffer, language?: string, partial = false): Read | null {
  if (!byteOrderMark(bytes) && bytes.includes(0)) return null;
  const found = guessTextEncoding(bytes, language, partial);
  if (!found || found.text.includes("\0")) return null;
  if (found.encoding === "utf-8") return { text: found.text };
  return (found.encoding === "windows-1252" || found.encoding === "gb18030") && bytes.some(binaryByte) ? null : found;
}

/** The longest start of `text` that fits in `bytes` of UTF-8, never cutting a character. */
function fitted(text: string, bytes: number): string {
  const utf8 = Buffer.from(text, "utf8");
  return utf8.length <= bytes ? text : new TextDecoder().decode(utf8.subarray(0, bytes), { stream: true });
}

function textFile(path: string, budget: { left: number; language?: string }): Contents {
  const fd = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(budget.left + 1);
    let read = 0;
    while (read < bytes.length) {
      const count = readSync(fd, bytes, read, bytes.length - read, read);
      if (count === 0) break;
      read += count;
    }
    const cut = read > budget.left;
    const found = readableText(bytes.subarray(0, Math.min(read, budget.left)), budget.language, cut);
    if (found === null) return { error: "This file is not text the server can read." };
    const text = fitted(found.text, budget.left), truncated = cut || text.length < found.text.length;
    budget.left -= Buffer.byteLength(text);
    return { ...found, text, ...(truncated ? { truncated } : {}) };
  } finally {
    closeSync(fd);
  }
}

function memberContents(path: string, member: ZipMember | null, bytes: number, left: number, language?: string): Read | { skipped: string } {
  if (!member) return { skipped: SKIPPED.unreadable };
  if (bytes > ZIP_MEMBER_MAX_BYTES || member.compressedBytes > ZIP_MEMBER_MAX_BYTES) return { skipped: SKIPPED.large };
  if (bytes > left) return { skipped: SKIPPED.budget };
  let raw: Buffer;
  try {
    raw = readZipMemberSync(path, member);
  } catch {
    return { skipped: SKIPPED.unreadable };
  }
  const found = readableText(raw, language);
  if (found === null) return { skipped: SKIPPED.binary };
  return Buffer.byteLength(found.text) > left ? { skipped: SKIPPED.budget } : found;
}

function zipFile(path: string, budget: { left: number; language?: string }): Contents {
  let listing: ReturnType<typeof listZipSync>;
  try {
    listing = listZipSync(path, { maxEntries: ZIP_LISTED_ENTRIES, maxDirectoryBytes: ZIP_DIRECTORY_MAX_BYTES });
  } catch {
    return { error: "The archive's file list couldn't be read." };
  }
  const files: Contents[] = [];
  let seen = 0;
  for (const { name, uncompressedBytes, member } of listing.records) {
    if (!name.endsWith("/")) {
      const listed = Buffer.byteLength(name) + LISTED_ENTRY_BYTES;
      if (listed > budget.left) break;
      budget.left -= listed;
      const contents = memberContents(path, member, uncompressedBytes, budget.left, budget.language);
      if ("text" in contents) budget.left -= Buffer.byteLength(contents.text);
      files.push({ path: name, bytes: uncompressedBytes, ...contents });
    }
    seen += 1;
  }
  const unlisted = listing.total - seen;
  return { files, ...(unlisted > 0 ? { unlisted } : {}) };
}

const READERS: Readonly<Record<string, Reader>> = {
  ".zip": zipFile,
  ".txt": textFile,
  ".md": textFile,
  ".csv": textFile,
  ".tsv": textFile,
  ".json": textFile,
};

function envelope(path: string, attachmentsDir: string, budget: { left: number; language?: string }): string {
  const name = basename(path), reader = READERS[extname(name)];
  // A tag is untrusted message text: only an upload the store wrote, directly in its folder, is ever opened.
  if (!reader || !OWNED_NAME.test(name) || resolve(dirname(path)) !== resolve(attachmentsDir) || budget.left <= 0) return "";
  try {
    if (!lstatSync(path).isFile()) return "";
    const payload = JSON.stringify({ note: NOTE, ...reader(path, budget) }).replaceAll("<", "\\u003c");
    return `\n\n<attachment-contents>${payload}</attachment-contents>\n`;
  } catch {
    return "";
  }
}

/**
 * For a turn whose engine cannot open files (an API-only engine, or a confined guest turn), puts what the
 * server can read of each uploaded zip or text file right after its `<attached-file>` tag. The payload is JSON with
 * every `<` escaped, so nothing in a file can close the envelope or pass for an attachment tag. The newest tags are
 * read first, so an old attachment in the replayed conversation never spends the budget the latest message needs.
 */
export function withAttachmentContents(text: string, inline: boolean, attachmentsDir = ATTACHMENTS_DIR, language?: string): string {
  if (!inline || !text.includes("<attached-file")) return text;
  const tags = [...text.matchAll(TAG)];
  const budget = { left: TURN_INLINE_MAX_BYTES, language };
  const added = tags.toReversed().map((tag) => envelope(decodeAttachmentAttribute(tag[1]!), attachmentsDir, budget)).toReversed();
  let out = "", from = 0;
  tags.forEach((tag, index) => {
    const end = tag.index + tag[0].length;
    out += text.slice(from, end) + added[index];
    from = end;
  });
  return out + text.slice(from);
}
