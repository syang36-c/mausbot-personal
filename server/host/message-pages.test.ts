import { describe, expect, it, vi } from "vitest";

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

  it.each(["m0", "deleted"])("bounds rows read per request while reaching for %s", (through) => {
    asked.length = 0;
    const page = pages.messagePageBefore("t", "m599", 200, through)!;
    expect(asked).toEqual(["m599", "m399"]);
    expect(page.messages).toHaveLength(400);
    expect(page.hasMore).toBe(true);
    expect(pages.messagePageBefore("t", String(page.messages[0]!.id), 200, through)?.messages[0]?.id).toBe("m0");
  });

  it.each(["", "界".repeat(4096)])("bounds the bytes of long output while keeping a contiguous tail %#", (text) => {
    const messages = all.map((row) => ({ ...row, tool: { ...row.tool!, output: "x".repeat(16_384) }, text }));
    const read = vi.fn((_thread: string, id: string, limit: number) => {
      const end = Number(id.slice(1));
      return { ...before(id, limit), messages: messages.slice(Math.max(0, end - limit), end) };
    });
    const page = messagePages({ messagesBefore: read, messagesFor: () => messages, activeLeaf: () => "m599",
      messagesTail: () => ({ messages: messages.slice(-200), activeLeafId: "m599", hasMore: true }),
    }).messagePageBefore("t", "m599", 200, "m0")!;
    expect(read).toHaveBeenCalledOnce();
    expect(Buffer.byteLength(JSON.stringify(page.messages))).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(page.hasMore).toBe(true);
    expect(page.messages.map((row) => row.id)).toEqual(messages.slice(599 - page.messages.length, 599).map((row) => row.id));
    expect((page.messages[0] as Message).tool?.output).toHaveLength(TOOL_OUTPUT_PREVIEW);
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

  it("keeps a switch's newest page under the byte budget, whatever the rows hold", () => {
    const pastes = Array.from({ length: 6 }, (_, n) => ({ id: `p${n}`, role: "user", kind: "text", at: n, text: "p".repeat(750_000) })) as Message[];
    const page = messagePages({
      messagesFor: () => pastes, messagesBefore: () => null, activeLeaf: () => "p5",
      messagesTail: () => ({ messages: pastes, hasMore: false, activeLeafId: "p5" }),
    }).messagePage("t", 50);
    expect(Buffer.byteLength(JSON.stringify(page.messages))).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(page.messages.map((row) => (row as Message).id)).toEqual(["p4", "p5"]);
    expect(page).toHaveProperty("hasMore", true);
  });
});
