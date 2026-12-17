import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, AppState, Bot, Group, Message } from "@/state/store";

const fixture = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/api", async (original) => ({
  ...await original<typeof import("@/state/api")>(),
  api: (...args: unknown[]) => fixture.api(...args),
}));

const { landOnSearchHit, loadThroughMessage } = await import("./focus-message");

const message = (n: number): Message => ({ id: `m${n}`, role: "bot", kind: "text", text: `message ${n}`, at: n });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => message(from + index));
const bot = { id: "scout", name: "Scout", threadId: "t", tasks: [], messages: range(400, 600), hasMore: true } as unknown as Bot;
const group = { id: "room", name: "Room", threadId: "rt", memberIds: [], messages: range(400, 600), hasMore: true } as unknown as Group;
const hit = { name: "Scout", role: "bot" as const, kind: "text", at: 50, snippet: "message 50", matchStart: 0, matchLength: 7, onActivePath: true, messageId: "m50" };
const reachBack = (path: string) => {
  const query = new URL(path, "http://x").searchParams;
  const end = Number(query.get("before")!.slice(1));
  const through = Number(query.get("through")!.slice(1));
  const start = Math.min(Math.max(0, end - 200), Math.floor(through / 200) * 200);
  return { messages: range(start, end), hasMore: start > 0 };
};

let actions: Action[];
const dispatch = (action: Action) => { actions.push(action); };
const state = { bots: [bot], groups: [group], transcriptGeneration: { t: 3, rt: 5 } } as unknown as AppState;

beforeEach(() => {
  actions = [];
  fixture.api.mockReset();
  fixture.api.mockImplementation(async (path: string) => reachBack(path));
});

describe("landing on a search hit older than the loaded page", () => {
  it("continues from the oldest returned id until the hit is loaded", async () => {
    fixture.api.mockResolvedValueOnce({ messages: range(200, 400), hasMore: true });
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "t" }, state, dispatch, true);
    expect(fixture.api.mock.calls[1]?.[0]).toContain("before=m200&through=m50");
    expect(actions[1]).toMatchObject({ type: "olderMessages", before: "m400", messages: range(0, 400), hasMore: false });
    expect(actions.at(-1)?.type).toBe("focusMessage");
  });

  it("cancels a jump during its second request without installing partial results", async () => {
    const controller = new AbortController();
    fixture.api.mockResolvedValueOnce({ messages: range(200, 400), hasMore: true })
      .mockImplementationOnce(() => { controller.abort(); return { messages: range(0, 200) }; });
    await expect(loadThroughMessage(bot, "m50", 3, dispatch, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(actions).toEqual([]);
  });

  it("abandons the previous jump when another search hit is chosen", async () => {
    const waiting = Promise.withResolvers<ReturnType<typeof reachBack>>();
    fixture.api.mockReturnValueOnce(waiting.promise);
    const first = landOnSearchHit({ ...hit, botId: "scout", threadId: "t" }, state, dispatch, true);
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "t", messageId: "m500" }, state, dispatch, true);
    waiting.resolve({ messages: range(200, 400), hasMore: true });
    await first;
    expect(fixture.api).toHaveBeenCalledOnce();
    expect(actions.filter((action) => action.type === "focusMessage").map((action) => action.messageId)).toEqual(["m500"]);
  });

  it("continues a switched conversation before installing the snapshot", async () => {
    fixture.api.mockResolvedValueOnce({ bot: { ...bot, threadId: "side" } });
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "side" }, state, dispatch, true);
    expect(fixture.api.mock.calls[1]?.[0]).toContain("/side/messages?limit=200&before=m400");
    expect(actions[1]).toMatchObject({ type: "taskSwitched", bot: { messages: range(0, 600), hasMore: false } });
  });

  it("asks once for everything back through the hit in the open bot thread, then focuses it", async () => {
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "t" }, state, dispatch, true);
    expect(fixture.api.mock.calls.map(([path]) => path)).toEqual([
      "/api/threads/t/messages?limit=200&before=m400&through=m50",
    ]);
    expect(actions.map((action) => action.type)).toEqual(["select", "olderMessages", "focusMessage"]);
    expect(actions[1]).toEqual({ type: "olderMessages", threadId: "t", generation: 3, before: "m400", messages: range(0, 400), hasMore: false });
  });

  it("does the same in the room's open thread", async () => {
    await landOnSearchHit({ ...hit, groupId: "room", threadId: "rt" }, state, dispatch, true);
    expect(actions[1]).toMatchObject({ type: "olderMessages", threadId: "rt", generation: 5, hasMore: false });
    expect(actions[2]).toMatchObject({ type: "focusMessage", threadId: "rt", messageId: "m50" });
  });

  it("stops at the page that holds the hit", async () => {
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "t", messageId: "m300" }, state, dispatch, true);
    expect(fixture.api).toHaveBeenCalledOnce();
    expect(actions[1]).toEqual({ type: "olderMessages", threadId: "t", generation: 3, before: "m400", messages: range(200, 400), hasMore: true });
  });

  it("opens a hit in another of the bot's threads with a page that reaches back through it, never the whole history", async () => {
    fixture.api.mockResolvedValue({});
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "side" }, state, dispatch, true);
    expect(fixture.api.mock.calls[0]![0]).toBe("/api/bots/scout/tasks/side?messages=200&through=m50");
    actions = [];
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "side" }, state, dispatch, false);
    expect(actions[0]).toMatchObject({ type: "switchTask", botId: "scout", threadId: "side", through: "m50", signal: expect.any(AbortSignal) });
  });

  it("asks for nothing when the hit is already loaded", async () => {
    await landOnSearchHit({ ...hit, botId: "scout", threadId: "t", messageId: "m450" }, state, dispatch, true);
    expect(fixture.api).not.toHaveBeenCalled();
    expect(actions.map((action) => action.type)).toEqual(["select", "focusMessage"]);
  });
});
