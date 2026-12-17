import { describe, expect, it } from "vitest";

import type { Message } from "../store.ts";
import { messagePages, pageMessage, TOOL_OUTPUT_PREVIEW } from "./message-pages.ts";

const step = (output: string | undefined, extra: Partial<Message> = {}): Message => ({
  id: "m1", role: "bot", kind: "activity", at: 1, text: "", turnId: "t1",
  tool: { name: "Read", ok: true, summary: "read notes.md", input: JSON.stringify({ path: "notes.md", text: "x".repeat(5_000) }), output },
  ...extra,
} as Message);

describe("pageMessage", () => {
  it("leaves a step whose output fits the preview exactly as stored", () => {
    for (const output of [undefined, "", "short", "y".repeat(TOOL_OUTPUT_PREVIEW)]) {
      const message = step(output);
      expect(pageMessage(message)).toBe(message);
    }
  });

  it("cuts a long output to its start, marks it clipped and keeps everything else", () => {
    const message = step("z".repeat(6_000));
    const paged = pageMessage(message) as Message;
    expect(paged.tool).toEqual({ ...message.tool, output: "z".repeat(TOOL_OUTPUT_PREVIEW), clipped: true });
    expect(paged.tool!.input).toBe(message.tool!.input);
    expect({ ...paged, tool: undefined }).toEqual({ ...message, tool: undefined });
    expect(message.tool!.output).toHaveLength(6_000);
    expect(message.tool).not.toHaveProperty("clipped");
  });

  it("never splits a surrogate pair at the cut", () => {
    const output = `${"a".repeat(TOOL_OUTPUT_PREVIEW - 1)}😀${"b".repeat(50)}`;
    const paged = pageMessage(step(output)) as Message;
    expect(paged.tool!.output).toBe("a".repeat(TOOL_OUTPUT_PREVIEW - 1));
    expect(paged.tool).toHaveProperty("clipped", true);
  });

  it("keeps whole the rows whose output is the reply itself", () => {
    const long = "r".repeat(6_000);
    const rows: Array<Partial<Message>> = [
      { relay: { kind: "told", email: "bob@example.com", name: "Bob" } },
      { roomRequest: { id: "q1", phase: "result" } },
      { comm: { groupId: "g1", withBotId: "b2", withName: "Ada", withColor: "blue" } },
      { threadRef: { botId: "b1", threadId: "th2", title: "Side job" } },
      { kind: "text" },
    ];
    for (const extra of rows) {
      const message = step(long, extra);
      expect(pageMessage(message)).toBe(message);
    }
  });

  it("still drops a screen's picture", () => {
    const screen = { id: "s1", role: "bot", kind: "screen", at: 1, text: "", png: "iVBOR" } as Message;
    expect(pageMessage(screen)).toEqual({ id: "s1", role: "bot", kind: "screen", at: 1, text: "", hasImage: true });
  });
});

describe("a jump to an old message", () => {
  const all = Array.from({ length: 600 }, (_, n) => ({ id: `m${n}`, role: "bot", kind: "activity", at: n, text: "", tool: { name: "Bash", ok: true, output: "o".repeat(5_000) } }) as Message);
  const before = (id: string, limit: number) => {
    const end = all.findIndex((message) => message.id === id);
    const start = Math.max(0, end - limit);
    return { messages: all.slice(start, end), hasMore: start > 0, activeLeafId: "m599" };
  };
  const asked: string[] = [];
  const pages = messagePages({
    messagesFor: () => all,
    messagesTail: (_threadId, limit) => ({ messages: all.slice(-limit), hasMore: all.length > limit, activeLeafId: "m599" }),
    messagesBefore: (_threadId, id, limit) => { asked.push(id); return before(id, limit); },
    activeLeaf: () => "m599",
  });

  it("is answered in one reply that reaches back through the message, every step's output clipped", () => {
    asked.length = 0;
    const page = pages.messagePageBefore("t", "m400", 200, "m50")!;
    expect(page.messages.map((message) => message.id)).toEqual(all.slice(0, 400).map((message) => message.id));
    expect(page.hasMore).toBe(false);
    expect((page.messages[0] as Message).tool).toHaveProperty("clipped", true);

    const switched = pages.messagePage("t", 80, "m450");
    expect(switched.messages.map((message) => message.id)).toEqual(all.slice(320).map((message) => message.id));
    expect(switched).toHaveProperty("hasMore", true);
  });

  it("sends a whole conversation with its steps' outputs clipped too", () => {
    expect((pages.messagePage("t", undefined).messages[0] as Message).tool).toHaveProperty("clipped", true);
  });
});
