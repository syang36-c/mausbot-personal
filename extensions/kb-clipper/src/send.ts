export type Page = { url: string; title: string; markdown: string; imageUrls: string[] };
export type ClipImage = { url: string; type: string; dataBase64: string };
export type ClipBody = { id: string; url: string; title: string; markdown: string; images: ClipImage[] };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// The server refuses more images or bigger ones (server/routes/kb.ts); the rest stay as links in the Markdown.
export const MAX_IMAGES = 12;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const IMAGE_TIMEOUT_MS = 15_000;

/** The desktop's own address only: the pairing code and the token must never leave this computer. */
function loopbackOrigin(server: string): string {
  const url = new URL(server);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("The server address must be 127.0.0.1 or localhost");
  return url.origin;
}

const jsonPost = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  ({ url, init: { method: "POST", redirect: "error" as const, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) } });

export function pairRequest(server: string, code: string) {
  return jsonPost(`${loopbackOrigin(server)}/api/auth/pair`, { code, label: "kb-clipper" });
}

export function clipRequest(server: string, token: string, body: ClipBody) {
  if (!token) throw new Error("Pair this browser with the desktop app first");
  return jsonPost(`${loopbackOrigin(server)}/api/kb/clips`, body, { authorization: `Bearer ${token}` });
}

// A service worker has no Buffer; chunks keep String.fromCharCode under the argument limit.
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** The first 12 images that arrive whole and small carry their bytes; the id is fixed here so a resend is recognised. */
export async function buildClip(page: Page, fetchImage: Fetch): Promise<ClipBody> {
  const images = (await Promise.all(page.imageUrls.slice(0, MAX_IMAGES).map(async (url): Promise<ClipImage | null> => {
    try {
      const response = await fetchImage(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      if (!response.ok || !IMAGE_TYPES.includes(type) || Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) return null;
      return { url, type, dataBase64: base64(bytes) };
    } catch {
      return null;
    }
  }))).filter((image): image is ClipImage => image !== null);
  return { id: crypto.randomUUID(), url: page.url, title: page.title, markdown: page.markdown, images };
}

/** One body, sent again unchanged when the network or the server fails, so the desktop keeps a single original. */
export async function sendClip(fetcher: Fetch, server: string, token: string, body: ClipBody): Promise<Response> {
  const attempts = 2;
  const { url, init } = clipRequest(server, token, body);
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetcher(url, init);
      if (response.status < 500 || attempt >= attempts) return response;
    } catch (error) {
      if (attempt >= attempts) throw error;
    }
  }
}
