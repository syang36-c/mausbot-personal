// The owner's todo endpoints: a read of what changed, a write of commands, and the past a page at a time.
import { z } from "zod";

import { ownerOrAdmin } from "../request-auth.ts";
import type { createTodos } from "../todo/apply.ts";
import { PASS, type RouteHandler } from "./table.ts";

const id = z.string().min(1).max(200);
const opsSchema = z.object({
  batchId: id.optional(),
  sentAt: z.int(),
  ops: z.array(z.object({
    opId: id, at: z.int(), kind: id,
    target: z.object({ id: id.optional(), seriesId: id.optional(), occurrenceDate: z.string().optional(), ringId: id.optional(), attempt: z.number().optional() }).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })).max(50),
});
const sinceSchema = z.object({ since: z.string().regex(/^\d{1,15}$/).transform(Number).optional(), epoch: z.string().optional() });
const historySchema = z.discriminatedUnion("view", [
  z.object({ view: z.enum(["done", "trash"]), todoId: z.string().default(""), before: z.string().regex(/^\d{1,15}:\d{1,15}$/).optional() }),
  z.object({ view: z.literal("item"), todoId: id, before: z.string().regex(/^\d{1,15}$/).optional() }),
]);

export function createTodoRoutes({ todos, teamCloud }: { todos: ReturnType<typeof createTodos>; teamCloud: boolean }): RouteHandler {
  return async function todoRoutes({ req, res, url, path, method, auth, json, readBody }) {
    const route = `${method} ${path}`;
    if (route !== "GET /api/todos" && route !== "POST /api/todos/ops" && route !== "GET /api/todos/history") return PASS;
    if (teamCloud) return json(res, 404, { error: "Todos are not available on a team Cloud." });
    // A bot's shell is a loopback caller too: one that brings any credential of its own is not the person.
    if (!ownerOrAdmin(auth) || (auth.kind === "loopback" && req.headers.authorization !== undefined)) return json(res, 403, { error: "Only the owner can use todos." });
    const invalid = () => json(res, 400, { error: "That todo request is not valid." });
    const query = Object.fromEntries(url.searchParams);
    if (path === "/api/todos/history") {
      const asked = historySchema.safeParse(query);
      return asked.success ? json(res, 200, todos.history(asked.data.view, asked.data.todoId, asked.data.before)) : invalid();
    }
    const from = sinceSchema.safeParse(query);
    if (!from.success) return invalid();
    if (method === "GET") return json(res, 200, todos.sync(from.data.since, from.data.epoch));
    const body = opsSchema.safeParse(await readBody(req));
    if (!body.success) return invalid();
    const results = todos.apply(body.data, { actor: "you", device: auth.kind === "session" ? auth.session.id : auth.companionDevice });
    return json(res, 200, { ...todos.sync(from.data.since, from.data.epoch), results });
  };
}
