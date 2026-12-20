// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Group, GroupTask } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), find: vi.fn(), team: false, api: vi.fn((..._args: unknown[]) => new Promise(() => {})), download: vi.fn() }));
vi.mock("@/state/api", async (original) => ({ ...(await original<typeof import("@/state/api")>()), api: fixture.api }));
vi.mock("@/lib/export-transcript", async (original) => ({ ...(await original<typeof import("@/lib/export-transcript")>()), downloadMarkdownTranscript: fixture.download }));
vi.mock("@/lib/chat-find", async (original) => ({ ...(await original<typeof import("@/lib/chat-find")>()), requestChatFind: fixture.find }));
vi.mock("@/state/store", async (original) => {
  const real = await original<typeof import("@/state/store")>();
  return { ...real, useStore: () => ({ state: { ...real.initialState, config: { rooms: { turnTimeoutMinutes: 5 }, ...(fixture.team ? { team: { id: "acme", name: "Acme" } } : {}) } }, dispatch: fixture.dispatch }) };
});
vi.mock("@/state/store-ref", () => ({ useStoreRef: () => ({ dispatch: fixture.dispatch, state: () => ({}) }) }));

const { ThreadPanelHeading } = await import("./ThreadPanelHeading");

const task: GroupTask = { threadId: "side", title: "Logo files", createdAt: 2, turnTimeoutMinutes: 60 };
const group = { id: "room", name: "Launch room", threadId: "current", memberIds: [], messages: [], bulletin: "", unread: false, createdAt: 1,
  defaultResponder: { kind: "auto" }, tasks: [{ threadId: "current", title: "", createdAt: 1 }, task] } as unknown as Group;

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; fixture.dispatch.mockClear(); fixture.find.mockClear(); fixture.api.mockReset(); fixture.download.mockClear(); });
const show = (work?: { kind: "needs" | "done"; label: string }, extra: Partial<Parameters<typeof ThreadPanelHeading>[0]> = {}) => {
  root = createRoot(document.body.appendChild(document.createElement("header")));
  act(() => root!.render(createElement(ThreadPanelHeading, { group, task, messages: [], working: false, work, onClose: vi.fn(), ...extra })));
};
const open = (extra: Partial<Parameters<typeof ThreadPanelHeading>[0]> = {}) => {
  show(undefined, extra);
  act(() => document.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
};
const menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-thread-overlay] button")].find((button) => button.textContent?.trim() === label);

describe("the heading of a room thread beside its feed", () => {
  it("on a team, says who reads the thread only when its room's own header is not beside it", () => {
    fixture.team = true;
    try {
      for (const roomShown of [true, false]) {
        root = createRoot(document.body.appendChild(document.createElement("header")));
        act(() => root!.render(createElement(ThreadPanelHeading, { group, task, messages: [], working: false, onClose: vi.fn(), roomShown })));
        expect(document.querySelectorAll("[data-room-audience]").length, `room shown: ${roomShown}`).toBe(roomShown ? 0 : 1);
        act(() => root!.unmount());
        document.body.innerHTML = "";
      }
    } finally {
      fixture.team = false;
      root = null;
    }
  });

  it("says where its piece of work stands after the room's name, and nothing for a thread that is not one", () => {
    show({ kind: "needs", label: "Needs Mira" });
    expect(document.querySelector("header p")!.textContent).toBe("Launch room · Needs Mira");
    expect(document.querySelector("[data-thread-work]")?.getAttribute("data-thread-work")).toBe("needs");
    act(() => root!.unmount());
    show();
    expect(document.querySelector("header p")!.textContent).toBe("Launch room");
    expect(document.querySelector("[data-thread-work]")).toBeNull();
  });
});

describe("the menu of a room thread beside its feed", () => {
  it("finds in that thread, not the room's current one", () => {
    open();
    act(() => menuItem("Find in conversation")!.click());
    expect(fixture.find).toHaveBeenCalledWith("side");
  });

  it("sets that thread's time per turn, showing the one it has", () => {
    open();
    expect(menuItem("60 minutes")!.getAttribute("aria-pressed")).toBe("true");
    act(() => menuItem("120 minutes")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "setConversationTurnLimit", groupId: "room", threadId: "side", minutes: 120, dm: false });
  });
});

describe("exporting a room thread whose older messages are still loading", () => {
  const message = (id: string, text: string, parentId?: string) => ({ id, role: "user", kind: "text", text, at: 1, ...(parentId ? { parentId } : {}) }) as never;

  it("downloads the whole thread, not only the page shown so far", async () => {
    fixture.api.mockImplementation(async (path: unknown) => String(path).startsWith("/api/threads/side/messages")
      ? { messages: [message("m1", "Older question"), message("m2", "Newest question", "m1")], hasMore: false, activeLeafId: "m2" } : new Promise(() => {}));
    open({ messages: [message("m2", "Newest question", "m1")], olderPending: true, activeLeafId: "m2" });
    await act(async () => { menuItem("Download as .md")!.click(); });
    await vi.waitFor(() => expect(fixture.download).toHaveBeenCalled());
    const content = fixture.download.mock.calls[0]![1] as string;
    expect(content).toContain("Older question");
    expect(content).toContain("Newest question");
  });
});
