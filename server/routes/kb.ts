import { z } from "zod";

import type { createKbCaptures } from "../kb-captures.ts";
import { PASS, type RouteHandler } from "./pass.ts";

export interface KbRouteDeps {
  captures: Pick<ReturnType<typeof createKbCaptures>, "enqueue" | "list">;
}

const captureBody = z.object({
  // The steward writes it as the last line of a commit message: one word, or it could never be matched.
  id: z.string().regex(/^[\w-]{1,64}$/).optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  source: z.enum(["shortcut", "page", "extension"]).default("shortcut"),
});

function isWebLink(value: string | undefined): value is string {
  try { return ["http:", "https:"].includes(new URL(value ?? "").protocol); } catch { return false; }
}

/** Admin only, as every `/api` path not on the client allow list. The queue is started by the caller once the server is up. */
export function createKbRoutes(deps: KbRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json, readBody }) => {
    if (path !== "/api/kb/captures") return PASS;
    if (method === "GET") return json(res, 200, { captures: deps.captures.list().reverse() });
    if (method !== "POST") return PASS;
    const parsed = captureBody.safeParse(await readBody(req));
    if (!parsed.success) return json(res, 400, { error: "id, title and source must be valid strings", code: "body" });
    if (!isWebLink(parsed.data.url)) return json(res, 400, { error: "url must be an http(s) link", code: "url" });
    // As parsed: a line break in the text would otherwise reach the steward's prompt as a line of its own.
    return json(res, 202, { capture: deps.captures.enqueue({ ...parsed.data, url: new URL(parsed.data.url).href }) });
  };
}
