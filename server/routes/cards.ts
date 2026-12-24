// The owner's cards: GET /api/cards lists what waits, POST /api/cards/<id> is one press on a card.
import { z } from "zod";

import type { TodoTurn } from "./todo-tool.ts";
import { reportBlocks } from "../todo/reports.ts";
import type { createCards } from "../cards/store.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

const changeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["done", "todo", "reopen", "saved"]) }),
  z.strictObject({ action: z.literal("later"), until: z.int().positive() }),
  z.strictObject({ action: z.literal("job"), threadId: z.string().min(1).max(200) }),
]);

export function createCardRoutes({ cards, teamCloud }: { cards: Pick<ReturnType<typeof createCards>, "view" | "change">; teamCloud: boolean }): RouteHandler {
  return async function cardRoutes({ req, res, path, method, auth, json, readBody }) {
    const id = /^\/api\/cards(?:\/([\w-]{1,80}))?$/.exec(path);
    if (!id) return PASS;
    if (teamCloud) return json(res, 404, { error: "Cards are not available on a team Cloud." });
    // Security: a bot's shell is a loopback caller too; one that brings any credential of its own is not the person.
    if (!ownerOrAdmin(auth) || (auth.kind === "loopback" && req.headers.authorization !== undefined)) return json(res, 403, { error: "Only the owner can use cards." });
    if (method !== (id[1] ? "POST" : "GET")) return json(res, 405, { error: "method not allowed" });
    if (id[1]) {
      const change = changeSchema.safeParse(await readBody(req));
      if (!change.success) return json(res, 400, { error: "That card request is not valid." });
      if (!cards.change(id[1], change.data)) return json(res, 404, { error: "That card is gone." });
    }
    return json(res, 200, cards.view());
  };
}

const leaveSchema = z.strictObject({ title: z.string().trim().min(1).max(200), detail: z.string().max(4000).optional(), choices: z.array(z.string().trim().min(1).max(40)).min(2).max(4).optional() });

/** The leave_card tool's route. `turn()`: the person's own turn that calls, null for any other. */
export function createCardToolRoutes(deps: { cards: Pick<ReturnType<typeof createCards>, "add">; turn(): Pick<TodoTurn, "botId" | "botName" | "threadId" | "turnId"> | null; requireActive(): void; readBody(): Promise<unknown> }): RouteHandler {
  return async ({ res, path, method, json }) => {
    if (path !== "/api/internal/cards") return PASS;
    if (method !== "POST") return json(res, 405, { error: "method not allowed" });
    deps.requireActive();
    const card = leaveSchema.safeParse(await deps.readBody());
    deps.requireActive();
    const turn = deps.turn();
    if (!turn) return json(res, 403, { error: "No card was left: this is not a turn of the person's own. Say it in your reply." });
    if (!card.success) return json(res, 400, { error: `No card was left. ${card.error.issues[0]!.path.join(".")}: ${card.error.issues[0]!.message}` });
    const { title, detail, choices } = card.data;
    deps.cards.add({ key: `turn:${turn.turnId}:${title}`, kind: "act", from: turn.botName, botId: turn.botId, threadId: turn.threadId }, [{ title, blocks: reportBlocks(detail ?? ""), choices }], choices !== undefined);
    return json(res, 200, { text: "The card waits for them. Still say it in your reply." });
  };
}
