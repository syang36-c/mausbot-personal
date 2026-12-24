// leave_card: what a bot's reply leaves the person to decide or do waits for them as a card.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const LEAVE_CARD_TOOL_NAMES: ReadonlySet<string> = new Set(["leave_card"]);

export async function callLeaveCardTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/cards", { method: "POST", body: JSON.stringify(args) });
  return ok ? { text: String(body.text ?? "") } : { text: String(body.error ?? "No card was left. Say it in your reply."), isError: true };
}

export const LEAVE_CARD_TOOL_DEFINITIONS = [
  {
    name: "leave_card",
    description: "When your finished reply leaves the person something only they can decide or do, leave it as a card too, so they need not search the chat. One call for each separate thing. Not for a question you need answered to go on, nor for a to-do they asked you to note.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: {
        title: { type: "string", description: "The one thing to decide or do, in their language." },
        detail: { type: "string", description: "Markdown: all they need for it. Link every page and file it names, a file by its full path (file:///...)." },
        choices: { type: "array", items: { type: "string" }, description: "2 to 4 short answers, when a pick settles it." },
      },
    },
  },
];
