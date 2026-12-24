// person_todos: the person's own to-do list (todo-system-design/2-capture.md §13).
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const TODO_TOOL_NAMES: ReadonlySet<string> = new Set(["person_todos"]);

export async function callTodoTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/todos", { method: "POST", body: JSON.stringify(args) });
  return ok ? { text: String(body.text ?? "") } : { text: String(body.error ?? "Not saved: the to-do store is unavailable. Tell the person it was not saved."), isError: true };
}

export const TODO_TOOL_DEFINITIONS = [
  {
    name: "person_todos",
    description: "Use for what the person must do, did, moved or dropped, or asks is left. Their own to-do list, shared by every bot; not your plan. An item with no id is added; with an id, changed. All of a call is saved or none of it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        said: { type: "string", description: "Their exact words for it." },
        items: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              id: { type: "string", description: '"#12", or a group: today, earlier, late, all.' },
              title: { type: "string", description: "Short, in their words, no time." },
              state: { type: "string", enum: ["open", "done", "cancelled", "skipped"] },
              when: { type: "string", description: '"Tue 2026-12-22", plus " 09:00" to ring, or "in 20 minutes". "" means no date. May end with an IANA zone. With done: the day it was done.' },
              by: { type: "string", description: "Deadline, same form." },
              remind: { type: "array", items: { type: "string" }, description: 'Rings instead of the default one: "-10m", "-1d 09:00", "by -1d 09:00" or a time.' },
              repeat: { type: "string", description: 'RRULE, or "after 3 days" from done.' },
              under: { type: "string", description: 'It is a step of this to-do: "#4", or "@1" for item 1 of this call.' },
              list: { type: "string", description: "Only a list they named." },
              note: { type: "string" },
              insist: { type: "boolean", description: "Keep ringing until handled; only if asked." },
              once: { type: "boolean", description: "True for a nudge with nothing to tick: 叫我起床." },
              loud: { type: "string", enum: ["full", "banner", "alarm"], description: "alarm: only if it must ring on silent." },
            },
          },
        },
        takes_over: { type: "string", description: "Id of a reminder-only automation these items replace." },
        find: { type: "string", description: "Words, a list, or today, earlier, late, week, all, done." },
        quiet: { type: "string", description: 'Their wish about your check-ins: "today", "week", "always", "morning", "evening", "evening 21:00", "evening card only", "suggestions", "hide titles", "resume"; about rings: "rings today" or "rings until Sun 2026-12-27".' },
        undo: { type: "boolean", description: "Undo the last change here." },
      },
    },
  },
];
