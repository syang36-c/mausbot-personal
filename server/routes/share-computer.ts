import { isLoopbackHost, ownerOrAdmin } from "../request-auth.ts";
import { formatPairingCode, type Scope, type SessionRegistry, type ShareAudience } from "../sessions.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";

export const SHARE_ADDRESSES_PATH = "/api/share/addresses";
export const SHARE_LINK_PATH = "/api/share/link";

export interface ShareAddress {
  kind: "tailnet" | "https";
  origin: string;
}

export type ShareLinkProblem = "address" | "policy" | "session-ended";

export interface ShareComputerDeps {
  port: number;
  sessions: Pick<SessionRegistry, "openPairing" | "isLive">;
  tailnetOrigin: () => string | null;
  publicUrl: () => string | null;
  remoteRefusal: () => string | null;
}

export function shareAddresses(deps: ShareComputerDeps) {
  const addresses: ShareAddress[] = [];
  const tailnet = deps.tailnetOrigin();
  if (tailnet) addresses.push({ kind: "tailnet", origin: tailnet });
  const https = linkOrigin(deps.publicUrl(), []);
  if (https && https !== tailnet) addresses.push({ kind: "https", origin: https });
  return { port: deps.port, addresses };
}

export function linkOrigin(input: unknown, listed: readonly ShareAddress[]): string | null {
  if (typeof input !== "string" || input.length > 300) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null;
  if (isLoopbackHost(url.host)) return null;
  // Only the active Tailscale listener can vouch for an HTTP origin.
  if (url.protocol === "http:" && listed.some((address) => address.kind === "tailnet" && address.origin === url.origin)) return url.origin;
  return url.protocol === "https:" ? url.origin : null;
}

async function link(deps: ShareComputerDeps, { req, res, auth, json, readBody }: RouteContext) {
  const refusal = deps.remoteRefusal();
  if (refusal) return json(res, 403, { error: refusal, code: "policy" satisfies ShareLinkProblem });
  const body = await readBody(req);
  if (auth.kind === "session" && !deps.sessions.isLive(auth.session.id)) {
    return json(res, 401, { error: "Your session ended. Sign in again before sharing this computer.", code: "session-ended" satisfies ShareLinkProblem });
  }
  const listed = shareAddresses(deps);
  const chosen = linkOrigin(body?.address, listed.addresses);
  if (!chosen) return json(res, 400, { error: "That address can't be opened from another device.", code: "address" satisfies ShareLinkProblem });
  // Security: only a link for the person's own computer may open an admin session; someone else's chats and approves.
  const audience: ShareAudience = body?.audience === "own" ? "own" : "guest";
  const scopes: Scope[] = audience === "own" && body?.scope !== "chat" ? ["admin", "client"] : ["client"];
  let opened: ReturnType<ShareComputerDeps["sessions"]["openPairing"]>;
  try {
    opened = deps.sessions.openPairing({ scopes, audience });
  } catch (error) {
    const status = (error as { status?: unknown }).status;
    if (status === 403) return json(res, 403, { error: (error as Error).message, code: "policy" satisfies ShareLinkProblem });
    throw error;
  }
  const code = formatPairingCode(opened.code);
  return json(res, 200, {
    id: opened.id, code, expiresAt: opened.expiresAt, link: `${chosen}/pair#code=${code}`,
  });
}

export function createShareComputerRoutes(deps: ShareComputerDeps): RouteHandler {
  return async (ctx) => {
    if (ctx.path !== SHARE_ADDRESSES_PATH && ctx.path !== SHARE_LINK_PATH) return PASS;
    if (!ownerOrAdmin(ctx.auth)) return ctx.json(ctx.res, 403, { error: "Only this computer's owner can share it." });
    if (ctx.method === "GET" && ctx.path === SHARE_ADDRESSES_PATH) return ctx.json(ctx.res, 200, shareAddresses(deps));
    if (ctx.method === "POST" && ctx.path === SHARE_LINK_PATH) return link(deps, ctx);
    return PASS;
  };
}
