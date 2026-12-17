import { expect, it, vi } from "vitest";
import { formatQuestionAnswers } from "../../shared/ask-question.ts";
import type { CodexAsk } from "./codex-questions.ts";
import { openCodexElicitationForm } from "./mcp-elicitation-form.ts";

it("passes numeric limits to the card and waits for a valid answer", async () => {
  const asks = new Map<string, CodexAsk>();
  const send = vi.fn(), emit = vi.fn();
  const attendees = { type: "integer", minimum: 1, maximum: 12 };
  const params = { serverName: "Calendar", message: "Reserve a room", requestedSchema: { properties: { attendees }, required: ["attendees"] } };
  openCodexElicitationForm({ params, cardId: "c", frameId: 1, asks, send, emit });
  const { questions } = emit.mock.calls[0]![0];
  expect.soft(questions[0].input).toEqual(attendees);
  await asks.get("c")!("answer", formatQuestionAnswers(questions, [["15"]]));
  expect(send).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledTimes(1);
  await asks.get("c")!("answer", formatQuestionAnswers(questions, [["12"]]));
  expect(send).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 1, result: { action: "accept", content: { attendees: 12 } } });
  expect(asks.size).toBe(0);
});
