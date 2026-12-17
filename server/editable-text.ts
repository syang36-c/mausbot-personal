import iconv from "iconv-lite";
import { byteOrderMark, guessTextEncoding, type TextEncoding } from "../shared/text-encoding.ts";

export type FileText = { text: string; encoding?: TextEncoding; readOnly?: boolean };

export function encodeText(text: string, encoding?: TextEncoding): Buffer | null {
  if (/[\uD800-\uDFFF]/u.test(text)) return null;
  if (!encoding) return Buffer.from(text);
  const bytes = iconv.encode(text, encoding, { addBOM: encoding !== "gb18030" });
  return new TextDecoder(encoding).decode(bytes) === text ? bytes : null;
}

export function fileText(bytes: Buffer, partial = false): FileText {
  const decoded = guessTextEncoding(bytes, "zh", partial);
  if (!decoded) return { text: bytes.toString(), readOnly: true };
  const { text, encoding } = decoded;
  if (encoding === "utf-8" && !byteOrderMark(bytes)) return { text };
  return encodeText(text, encoding)?.equals(bytes) ? decoded : { text, readOnly: true };
}
