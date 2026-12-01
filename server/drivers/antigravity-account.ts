import { readFile, stat } from "node:fs/promises";

type Identity = { email: string; method: "login" } | undefined;

/** The email the native CLI saved beside its sign-in (`id_token_email`), read from the file alone. Antigravity's terms
 * (antigravity.google/terms §6a) forbid using its OAuth tokens outside the official runtime, so no token leaves the file. */
export async function antigravityAccount(tokenPath: string): Promise<Identity> {
  try {
    const info = await stat(tokenPath);
    if (!info.isFile() || info.size > 1024 * 1024) return undefined;
    const email = (JSON.parse(await readFile(tokenPath, "utf8")) as { id_token_email?: unknown } | null)?.id_token_email;
    return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { email, method: "login" } : undefined;
  } catch {
    return undefined;
  }
}

export interface AntigravityStoredSignIn { client_id: string; client_secret: string; refresh_token: string }

/** The access token in the native CLI's sign-in file (`{"token":{"access_token","expiry",…}}`) while it has more than a
 * minute left; null for any other file or a stale token. */
export function antigravityCliAccessToken(file: unknown, now = Date.now()): { accessToken: string; expiresAt: number } | null {
  const token = (file as { token?: { access_token?: unknown; expiry?: unknown } } | null)?.token;
  if (!token || typeof token.access_token !== "string" || !token.access_token || typeof token.expiry !== "string") return null;
  const expiresAt = Date.parse(token.expiry);
  return Number.isFinite(expiresAt) && expiresAt > now + 60_000 ? { accessToken: token.access_token, expiresAt } : null;
}
type AccessFetch = (url: string, init: { method?: "POST"; headers?: Record<string, string>; body?: string | URLSearchParams; redirect: "error" | "manual"; signal: AbortSignal }) => Promise<Pick<Response, "ok" | "json">>;

/** A short-lived access token for the stored sign-in, from Google only. The token stays in memory: it is never logged,
 * written or returned to a client. Undefined when Google refuses or cannot be reached. */
export async function refreshAntigravityAccess(
  credentials: AntigravityStoredSignIn,
  signal: AbortSignal,
  fetchImpl: AccessFetch = fetch,
  redirect: "error" | "manual" = "error",
): Promise<{ accessToken: string; expiresInSeconds: number | null } | undefined> {
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST", redirect, signal,
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: credentials.client_id,
      client_secret: credentials.client_secret, refresh_token: credentials.refresh_token }),
  });
  if (!response.ok) return undefined;
  const token = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof token.access_token !== "string" || !token.access_token) return undefined;
  return { accessToken: token.access_token, expiresInSeconds: typeof token.expires_in === "number" && token.expires_in > 0 ? token.expires_in : null };
}
