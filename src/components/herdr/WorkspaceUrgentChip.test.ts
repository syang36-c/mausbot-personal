import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { AttentionThread } from "@/components/SidebarBotActivity";
import { urgentThreads, WorkspaceUrgentChip } from "./WorkspaceUrgentChip";

const entry = (threadId: string, task: Partial<AttentionThread["task"]>): AttentionThread =>
  ({ kind: "bot", botId: "b1", botName: "MausBot", task: { threadId, title: threadId, createdAt: 0, queued: false, ...task } }) as AttentionThread;

const render = (state: Partial<AppState>) => renderToStaticMarkup(createElement(StoreContext.Provider, {
  value: { state: { ...initialState, ...state } as AppState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() },
}, createElement(WorkspaceUrgentChip)));

describe("urgentThreads", () => {
  it("puts a wait on the person first, then unread replies, and leaves out work still running", () => {
    const got = urgentThreads([
      entry("read", { unread: true }),
      entry("busy", { unread: true, busy: true }),
      entry("queued", { unread: true, queued: true }),
      entry("ask", { activity: "waiting-on-you" }),
      entry("plain", {}),
    ]);
    expect(got.map((e) => e.task.threadId)).toEqual(["ask", "read"]);
  });

  it("is empty when nothing waits and nothing is unread", () => {
    expect(urgentThreads([entry("working", { activity: "working", unread: true }), entry("plain", {})])).toEqual([]);
  });
});

describe("WorkspaceUrgentChip", () => {
  it("takes no room when nothing needs the person", () => {
    expect(render({})).toBe("");
  });

  it("names the bot and the conversation that waits, with how many more there are", () => {
    const bot = { id: "b1", name: "MausBot", tasks: [
      { threadId: "t-mail", title: "Chunyi Zhi 的邮件已经单独整理", createdAt: 1, unread: true },
      { threadId: "t-ask", title: "Approve the send", createdAt: 2, activity: "waiting-on-you" },
    ] };
    const html = render({ bots: [bot] as unknown as AppState["bots"] });
    expect(html).toContain('data-workspace-urgent="waiting"');
    expect(html).toContain("MausBot");
    expect(html).toContain("Approve the send");
    expect(html).toContain("+1");
  });
});
