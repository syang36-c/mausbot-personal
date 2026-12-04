export type Page = { url: string; title: string; markdown: string; imageUrls: string[] };
export type ClipImage = { url: string; type: string; dataBase64: string };
export type ClipBody = { id: string; url: string; title: string; markdown: string; images: ClipImage[] };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// The server refuses more images or bigger ones (server/routes/kb.ts); the rest stay as links in the Markdown.
export const MAX_IMAGES = 12;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const IMAGE_TIMEOUT_MS = 15_000;
// Under the 30 s Chrome gives a worker waiting on a fetch: a slow backup answers as a failure, and the next try reuses the id.
const SEND_TIMEOUT_MS = 25_000;

/** The desktop's own address only: the pairing code and the token must never leave this computer. */
function loopbackOrigin(server: string): string {
  const url = new URL(server);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("The server address must be 127.0.0.1 or localhost");
  return url.origin;
}

const jsonPost = (url: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  ({ url, init: { method: "POST", redirect: "error" as const, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), ...(signal && { signal }) } });

export function pairRequest(server: string, code: string) {
  return jsonPost(`${loopbackOrigin(server)}/api/auth/pair`, { code, label: "kb-clipper" });
}

/** The token of a pairing that may clip: a plain client code pairs, but every clip with it would be refused. */
export function pairedToken(answer: { token?: unknown; session?: { scopes?: unknown } }): string {
  if (typeof answer.token !== "string" || !answer.token) throw new Error("The desktop sent no token");
  if (!(Array.isArray(answer.session?.scopes) && answer.session.scopes.includes("admin"))) throw new Error("This code cannot clip: make an admin pairing code in the desktop app");
  return answer.token;
}

export function clipRequest(server: string, token: string, body: ClipBody) {
  if (!token) throw new Error("Pair this browser with the desktop app first");
  return jsonPost(`${loopbackOrigin(server)}/api/kb/clips`, body, { authorization: `Bearer ${token}` }, AbortSignal.timeout(SEND_TIMEOUT_MS));
}

// A service worker has no Buffer; chunks keep String.fromCharCode under the argument limit.
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** The bytes of a response, or null once they pass `limit`: a body without a length is read only that far. */
async function bytesUpTo(response: Response, limit: number): Promise<Uint8Array | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.length;
    if (size > limit) {
      void reader.cancel();
      return null;
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

/** The first 12 images that arrive whole and small carry their bytes; `id` is the one a resend of the same clip keeps. */
export async function buildClip(page: Page, fetchImage: Fetch, id: string = crypto.randomUUID()): Promise<ClipBody> {
  const images = (await Promise.all(page.imageUrls.slice(0, MAX_IMAGES).map(async (url): Promise<ClipImage | null> => {
    try {
      const response = await fetchImage(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      if (!response.ok || !IMAGE_TYPES.includes(type) || Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) return null;
      const bytes = await bytesUpTo(response, MAX_IMAGE_BYTES);
      return bytes && { url, type, dataBase64: base64(bytes) };
    } catch {
      return null;
    }
  }))).filter((image): image is ClipImage => image !== null);
  return { id, url: page.url, title: page.title, markdown: page.markdown, images };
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
