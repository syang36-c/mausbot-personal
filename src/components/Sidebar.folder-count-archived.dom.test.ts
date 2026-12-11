// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, type Bot } from "@/state/store";
import { forgetSidebarShowAllForTests } from "@/lib/sidebar-preferences";

vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));

const { BotThreadList, botRowProps } = await import("./Sidebar");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeBot = (tasks: NonNullable<Bot["tasks"]>, threadId = "open-main"): Bot => ({
  id: "maus", threadId, name: "Maus", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
  projects: [{ id: "taxes", name: "Taxes" }],
  tasks,
});

let host: HTMLElement;
let root: Root;
const mount = async (candidate: Bot) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(BotThreadList, { ...botRowProps(initialState, vi.fn(), candidate, { density: "comfortable", query: "", onMenu: vi.fn() }), selected: true }));
  });
};
const unmount = async () => {
  await act(async () => { root.unmount(); });
  host.remove();
};
const folderCount = () => host.querySelectorAll('[data-sidebar-folder-label="taxes"] > span')[1]?.textContent;

beforeEach(() => {
  localStorage.clear();
  forgetSidebarShowAllForTests();
});
afterEach(() => { document.body.innerHTML = ""; });

const otherThreads = () => host.querySelector<HTMLButtonElement>("[data-sidebar-other-threads]");

describe("folder header count with archived threads", () => {
  it("keeps the folder behind Other threads, and counts its archived threads once the list is open", async () => {
    await mount(makeBot([
      { threadId: "open-main", title: "Main chat", createdAt: 10 },
      { threadId: "arch-1", title: "Q1 filing", createdAt: 5, projectId: "taxes", archivedAt: 20 },
      { threadId: "arch-2", title: "Q2 filing", createdAt: 6, projectId: "taxes", archivedAt: 25 },
    ]));

    expect(host.querySelector('[data-sidebar-project="taxes"]')).toBeNull();
    expect(otherThreads()?.textContent).toContain("2");
    await act(async () => {
      otherThreads()!.click();
    });
    expect(folderCount()).toBe("2");
    expect(host.querySelectorAll('[data-sidebar-project="taxes"] [data-sidebar-thread-row]')).toHaveLength(2);
    await unmount();
  });

  it("lists an archived thread open in chat while the rest of its folder stays folded", async () => {
    await mount(makeBot([
      { threadId: "open-main", title: "Main chat", createdAt: 10 },
      { threadId: "open-filed", title: "Current return", createdAt: 9, projectId: "taxes" },
      { threadId: "arch-active", title: "Viewing archived return", createdAt: 8, projectId: "taxes", archivedAt: 20 },
    ], "arch-active"));
    expect([...host.querySelectorAll("[data-sidebar-thread-row]")].map((row) => row.getAttribute("data-sidebar-thread-row"))).toEqual(["arch-active"]);
    expect(host.querySelector('[data-sidebar-project="taxes"]')).toBeNull();
    expect(otherThreads()?.textContent).toContain("2");
    await unmount();
  });
});
