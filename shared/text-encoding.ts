export type TextEncoding = "utf-8" | "utf-16le" | "utf-16be" | "gb18030" | "windows-1252";

export function byteOrderMark(bytes: Uint8Array): TextEncoding | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
}

export function guessTextEncoding(bytes: Uint8Array, language?: string, partial = false) {
  const mark = byteOrderMark(bytes);
  for (const encoding of mark ? [mark] : ["utf-8", language?.startsWith("zh") ? "gb18030" : "windows-1252"] as const) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: partial });
      return { text, encoding };
    } catch {
      continue;
    }
  }
  return null;
}
