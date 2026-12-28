import { createReadStream } from "node:fs";
import { pictureKind } from "../../themes/store.ts";

type TranscriptImage = { base64: string } | { uri: string };

export interface TranscriptImageFile { bytes: Buffer; mimeType: string }

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MIME_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Nothing for bytes that are no picture, or too many. */
export function imageFile(bytes: Buffer): TranscriptImageFile | undefined {
  const mimeType = bytes.length <= MAX_IMAGE_BYTES ? MIME_TYPES[pictureKind(bytes) ?? ""] : undefined;
  return mimeType ? { bytes, mimeType } : undefined;
}

/** The images in one part of a session row, in reading order. */
function imagesIn(part: unknown): TranscriptImage[] {
  if (Array.isArray(part)) return part.flatMap(imagesIn);
  if (!part || typeof part !== "object") return [];
  const { type, source, image_url: url, content, uri, mime_type: mime } = part as Record<string, unknown>;
  if (type === "tool_result") return imagesIn(content);
  if (type === "image") {
    const data = (source as { data?: unknown } | undefined)?.data;
    return typeof data === "string" ? [{ base64: data }] : [];
  }
  if (type === "input_image") return typeof url === "string" && url.startsWith("data:") ? [{ base64: url.slice(url.indexOf(",") + 1) }] : [];
  return typeof uri === "string" && Object.values(MIME_TYPES).includes(String(mime)) ? [{ uri }] : [];
}

/** Gives a row's images their refs, `<the row's byte offset>-<nth in the row>`; pass the row's parts in order. */
export function imageRefs(rowOffset: number): (part: unknown) => { images?: string[] } {
  let nth = 0;
  return (part) => {
    const images = imagesIn(part).map(() => `${rowOffset}-${nth++}`);
    return images.length ? { images } : {};
  };
}

async function rowAt(path: string, start: number): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(path, { start }) as AsyncIterable<Buffer>) {
    const end = chunk.indexOf(0x0a);
    chunks.push(end < 0 ? chunk : chunk.subarray(0, end));
    if (end >= 0) break;
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, any>;
}

/** The image a ref from this same file names; `readUri` reads the one a row only points at. */
export async function readTranscriptImage(path: string, ref: string, readUri?: (uri: string) => Promise<Buffer | undefined>): Promise<TranscriptImageFile | undefined> {
  const [offset, nth] = ref.split("-").map(Number);
  try {
    const row = await rowAt(path, offset!);
    const image = imagesIn(row.attachment?.prompt ?? row.message?.content ?? row.payload?.content ?? row.payload?.output ?? row.media)[nth!];
    if (!image) return undefined;
    const bytes = "base64" in image ? Buffer.from(image.base64, "base64") : await readUri?.(image.uri);
    return bytes && imageFile(bytes);
  } catch { return undefined; }
}
