// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, type Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("@/lib/thread-preferences", async (original) => ({ ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => true }));

const { BotListItem, BotThreadList, botRowProps } = await import("./Sidebar");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const loose = Array.from({ length: 9 }, (_, index) => ({
  threadId: `loose-${index}`, title: `Loose chat ${index}`, createdAt: 100 + index, ...(index === 3 ? { unread: true } : {}),
}));
const bot: Bot = {
  id: "maus", threadId: "loose-8", mainThreadId: "main", name: "Maus", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
  projects: [{ id: "folder", name: "Taxes" }],
  tasks: [
    { threadId: "main", title: "Main chat", createdAt: 1 },
    ...loose,
    { threadId: "taxes-1", title: "Taxes one", createdAt: 1_000, projectId: "folder" },
  ],
};

let host: HTMLElement;
let root: Root;
const render = async (candidate: Bot = bot, query = "") => act(async () => {
  root.render(createElement(BotThreadList, { ...botRowProps(initialState, vi.fn(), candidate, { density: "comfortable", query, onMenu: vi.fn() }), selected: true }));
});
const mount = async (candidate: Bot = bot, query = "") => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await render(candidate, query);
};
const rows = () => [...host.querySelectorAll("[data-sidebar-thread-row]")].map((row) => row.getAttribute("data-sidebar-thread-row"));
const unmount = async () => {
  await act(async () => { root.unmount(); });
  host.remove();
};
const clickFold = async () => act(async () => { fold()!.click(); });
const fold = () => host.querySelector<HTMLElement>("[data-sidebar-other-threads]");

beforeEach(() => { localStorage.clear(); });
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe("a folded bot's thread list", () => {
  it("lists the main thread, the open one and the unread one, and folds the rest into Other threads", async () => {
    await mount();
    expect(rows().sort()).toEqual(["loose-3", "loose-8", "main"]);
    expect(host.querySelector("[data-sidebar-folder-row]")).toBeNull();
    expect(host.querySelector("[data-sidebar-helper-threads]")).toBeNull();
    expect(host.textContent).not.toContain("Select threads");
    const row = fold();
    expect(row?.getAttribute("aria-expanded")).toBe("false");
    expect(row?.textContent).toContain("Other threads");
    expect(row?.textContent).toContain("8");
  });

  it("shows no Other threads row without folded threads, and a bare one for an empty folder", async () => {
    const mainOnly: Bot = { ...bot, threadId: "main", projects: [], tasks: [{ threadId: "main", title: "Main chat", createdAt: 1 }] };
    await mount(mainOnly);
    expect(fold()).toBeNull();
    await render({ ...mainOnly, projects: [{ id: "folder", name: "Taxes" }] });
    expect(fold()).not.toBeNull();
    expect(fold()!.textContent).toContain("Other threads");
    expect(fold()!.textContent).not.toMatch(/\d/);
  });

  it("keeps Select threads below when every thread is already shown and there is no Other threads row", async () => {
    await mount({ ...bot, threadId: "main", projects: [], tasks: [{ threadId: "main", title: "Main chat", createdAt: 1 }, { ...loose[1]!, pinned: true }] });
    expect(fold()).toBeNull();
    expect(rows().sort()).toEqual(["loose-1", "main"]);
    expect(host.textContent).toContain("Select threads");
  });

  it("lists a pinned thread and one waiting on you ahead of the Other threads row", async () => {
    const attention: Bot = {
      ...bot,
      tasks: bot.tasks!.filter((task) => task.threadId !== "loose-3").map((task) =>
        task.threadId === "loose-1" ? { ...task, pinned: true } : task.threadId === "loose-2" ? { ...task, activity: "waiting-on-you" as const } : task),
    };
    await mount(attention);
    expect(rows().sort()).toEqual(["loose-1", "loose-2", "loose-8", "main"]);
    for (const row of host.querySelectorAll("[data-sidebar-thread-row]")) {
      expect(row.compareDocumentPosition(fold()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("archived threads of a folded bot", () => {
  const archived: Bot = {
    ...bot, threadId: "main", projects: [],
    tasks: [
      { threadId: "main", title: "Main chat", createdAt: 1 },
      { threadId: "other", title: "Other chat", createdAt: 2 },
      { threadId: "arch-pinned", title: "Archived pinned", createdAt: 3, archivedAt: 10, pinned: true },
      { threadId: "arch-plain", title: "Archived plain", createdAt: 4, archivedAt: 11 },
    ],
  };

  it("counts them, pinned ones too, in Other threads and shows no archived group", async () => {
    await mount(archived);
    expect(rows()).toEqual(["main"]);
    expect(fold()!.textContent).toContain("3");
    expect(host.querySelector("[data-sidebar-archived-threads]")).toBeNull();
    await clickFold();
    expect(rows().sort()).toEqual(["arch-pinned", "arch-plain", "main", "other"]);
  });
});

describe("opening Other threads", () => {
  const foldedRows = ["loose-3", "loose-8", "main"];

  it("lists the folder and every thread in place, with only Select threads below, and folds again on a second click", async () => {
    await mount();
    await clickFold();
    expect(fold()?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector('[data-sidebar-folder-row="folder"]')?.textContent).toContain("Taxes");
    expect(rows().sort()).toEqual(["loose-0", "loose-1", "loose-2", "loose-3", "loose-4", "loose-5", "loose-6", "loose-7", "loose-8", "main", "taxes-1"]);
    expect(host.textContent).toContain("Select threads");
    expect(host.textContent).not.toContain("Show all");
    expect(host.textContent).not.toContain("Show fewer threads");
    await clickFold();
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(rows().sort()).toEqual(foldedRows);
    expect(host.querySelector("[data-sidebar-folder-row]")).toBeNull();
    expect(host.textContent).not.toContain("Select threads");
  });

  it("starts folded again when the list mounts again", async () => {
    await mount();
    await clickFold();
    await unmount();
    await mount();
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(rows().sort()).toEqual(foldedRows);
  });

  it("gives way to the filtered list while searching and to the checklist while selecting", async () => {
    await mount(bot, "Loose chat 0");
    expect(rows()).toEqual(["loose-0"]);
    expect(fold()).toBeNull();
    await unmount();

    await mount();
    await clickFold();
    const select = [...host.querySelectorAll("button")].find((element) => element.textContent?.trim() === "Select threads");
    await act(async () => { select!.click(); });
    expect(rows()).toHaveLength(11);
    expect(host.querySelectorAll('[data-sidebar-thread-row] [role="checkbox"], [data-sidebar-thread-row][role="checkbox"]')).toHaveLength(11);
    expect(fold()).toBeNull();
  });
});

describe("Other threads on an open bot row", () => {
  it("sits on the bot's own row, not as a row of the list, and opens the list from there", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(createElement(BotListItem, { ...botRowProps(initialState, vi.fn(), bot, { density: "comfortable", query: "", onMenu: vi.fn() }), selected: true }));
    });
    await act(async () => { host.querySelector<HTMLElement>('[aria-label="Expand Maus threads"]')!.click(); });
    expect(rows().sort()).toEqual(["loose-3", "loose-8", "main"]);
    const toggle = fold()!;
    expect(toggle.closest('[role="group"]')).toBeNull();
    expect(toggle.textContent).toBe("8");
    expect(toggle.getAttribute("aria-label")).toBe("Other threads");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await clickFold();
    expect(fold()!.getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toHaveLength(11);
  });
});
