// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, type Bot } from "@/state/store";
import { forgetSidebarCollapsedFoldersForTests } from "@/lib/sidebar-preferences";

vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/interface-mode", async (original) => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));

const { BotThreadList, botRowProps } = await import("./Sidebar");
const { SidebarBotActivity } = await import("./SidebarBotActivity");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Nine loose threads: the folded list keeps only the open one, so the rest are hidden until "Other threads" is opened.
const loose = Array.from({ length: 9 }, (_, index) => ({ threadId: `loose-${index}`, title: `Loose chat ${index}`, createdAt: 100 + index }));
const filed = [
  { threadId: "filed-pinned", title: "Filed pinned", createdAt: 1_000, projectId: "folder", pinned: true },
  { threadId: "filed-plain", title: "Filed plain", createdAt: 1_001, projectId: "folder" },
];
const bot: Bot = {
  id: "maus", threadId: "loose-8", name: "Maus", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
  projects: [{ id: "folder", name: "Taxes" }],
  tasks: [...loose, ...filed],
};
const crowded: Bot = {
  ...bot,
  threadId: "loose-12",
  tasks: [
    ...Array.from({ length: 13 }, (_, index) => ({ threadId: `loose-${index}`, title: `Loose chat ${index}`, createdAt: 100 + index, unread: true, pinned: index < 2 })),
    ...filed.map((task) => task.threadId === "filed-plain" ? { ...task, archivedAt: 1 } : task),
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
const unmount = async () => {
  await act(async () => { root.unmount(); });
  host.remove();
};
const button = (label: string) => [...host.querySelectorAll("button")]
  .find((element) => element.textContent?.trim() === label || element.getAttribute("aria-label") === label);
const click = async (label: string) => {
  const target = button(label);
  expect(target, label).toBeTruthy();
  await act(async () => { target!.click(); });
};
const toggleOtherThreads = async () => act(async () => { host.querySelector<HTMLElement>("[data-sidebar-other-threads]")!.click(); });

beforeEach(() => { localStorage.clear(); forgetSidebarCollapsedFoldersForTests(); });
afterEach(() => { document.body.innerHTML = ""; });

describe("a bot's Other threads", () => {
  it("starts folded every time the list mounts, even after an older version remembered it open", async () => {
    localStorage.setItem("openmausbot.sidebarShowAllThreads.v1", JSON.stringify(["maus"]));
    await mount();
    expect(host.textContent).not.toContain("Loose chat 0");
    expect(host.querySelector("[data-sidebar-other-threads]")?.getAttribute("aria-expanded")).toBe("false");
    await toggleOtherThreads();
    expect(host.textContent).toContain("Loose chat 0");
    await unmount();
    await mount();
    expect(host.textContent).not.toContain("Loose chat 0");
    expect(host.querySelector("[data-sidebar-other-threads]")?.getAttribute("aria-expanded")).toBe("false");
    await unmount();
  });

  it("folds again once a thread from it is picked", async () => {
    await mount();
    await toggleOtherThreads();
    await act(async () => { host.querySelector<HTMLElement>('[data-sidebar-thread-row="loose-0"]')!.click(); });
    expect(host.querySelector("[data-sidebar-other-threads]")?.getAttribute("aria-expanded")).toBe("false");
    await unmount();
  });
});

describe("a bot's ungrouped threads", () => {
  const looseRows = () => [...host.querySelectorAll('[data-sidebar-thread-row^="loose-"]')];

  it("folds ordinary ungrouped threads behind Other threads and lists them all once it is open", async () => {
    const ordinary: Bot = {
      ...bot,
      threadId: "loose-14",
      tasks: Array.from({ length: 15 }, (_, index) => ({ threadId: `loose-${index}`, title: `Loose chat ${index}`, createdAt: 100 + index })),
    };
    await mount(ordinary);
    expect(looseRows()).toHaveLength(1);
    expect(host.querySelector("[data-sidebar-other-threads]")?.textContent).toContain("14");
    await toggleOtherThreads();
    expect(looseRows()).toHaveLength(15);
  });

  it("lists every thread that needs attention, and keeps the full list, search and bulk selection available", async () => {
    await mount(crowded);
    expect(looseRows()).toHaveLength(13);
    expect(host.querySelectorAll("[data-sidebar-thread-row]")).toHaveLength(14);
    expect(host.querySelector("[data-sidebar-other-threads]")?.textContent).toContain("1");

    await toggleOtherThreads();
    expect(host.querySelectorAll("[data-sidebar-thread-row]")).toHaveLength(15);
    await toggleOtherThreads();

    await render(crowded, "Loose chat");
    expect(looseRows()).toHaveLength(13);
    expect(host.querySelector("[data-sidebar-other-threads]")).toBeNull();
    await render(crowded);
    await toggleOtherThreads();
    await click("Select threads");
    expect(looseRows()).toHaveLength(13);
    await click("Done");
  });
});

describe("a bot's main thread", () => {
  const rows = () => [...host.querySelectorAll("[data-sidebar-thread-row]")].map((row) => row.getAttribute("data-sidebar-thread-row"));
  const marked = () => [...host.querySelectorAll("[data-main-thread-mark]")].map((mark) => mark.closest("[data-sidebar-thread-row]")?.getAttribute("data-sidebar-thread-row"));

  it("is marked in the thread list and stays listed when it is older than the short list", async () => {
    bot.mainThreadId = "loose-0";
    await mount();
    expect(marked()).toEqual(["loose-0"]);
    const mark = host.querySelector("[data-main-thread-mark]")!;
    expect([mark.getAttribute("role"), mark.getAttribute("aria-label"), mark.textContent]).toEqual(["img", "Main thread", "Main"]);
    expect(host.textContent).not.toContain("Loose chat 1");
    await unmount();
    delete bot.mainThreadId;
    await mount();
    expect(marked()).toEqual([]);
    await unmount();
  });

  it("leads the list, above folders and pinned threads, folded or open, and is listed once", async () => {
    bot.mainThreadId = "loose-0";
    await mount();
    expect(rows().slice(0, 2)).toEqual(["loose-0", "filed-pinned"]);
    await toggleOtherThreads();
    expect(rows().slice(0, 3)).toEqual(["loose-0", "filed-pinned", "filed-plain"]);
    expect(rows().filter((id) => id === "loose-0")).toHaveLength(1);
    expect(rows()).toHaveLength(11);
    await unmount();
    bot.mainThreadId = "filed-plain";
    await mount();
    expect(rows().slice(0, 2)).toEqual(["filed-plain", "filed-pinned"]);
    await toggleOtherThreads();
    expect(rows().filter((id) => id === "filed-plain")).toHaveLength(1);
    await click("Collapse Taxes threads");
    expect(rows().slice(0, 2)).toEqual(["filed-plain", "filed-pinned"]);
    await unmount();
    delete bot.mainThreadId;
  });

  it("keeps saved folder order when the last folder has the newest conversation", async () => {
    const projects = [...bot.projects!, { id: "later", name: "Later" }];
    const tasks = [
      { threadId: "older", title: "Older", createdAt: 1, projectId: "folder" },
      { threadId: "newer", title: "Newer", createdAt: 2, projectId: "folder" },
      { threadId: "newest", title: "Newest", createdAt: 3, projectId: "later" },
    ];
    await mount({ ...bot, projects, tasks, threadId: "newest" });
    await toggleOtherThreads();
    expect(rows()).toEqual(["newer", "older", "newest"]);
    await render({ ...bot, projects: [...projects].reverse(), tasks, threadId: "newest" });
    expect(rows()).toEqual(["newest", "newer", "older"]);
    await unmount();
  });

  it("keeps the main thread apart from the saved folder order", async () => {
    const folders = () => [...host.querySelectorAll("[data-sidebar-folder-row]")].map((row) => row.getAttribute("data-sidebar-folder-row"));
    const before = { projects: bot.projects, tasks: bot.tasks };
    bot.projects = [...bot.projects!, { id: "later", name: "Later" }];
    bot.tasks = [...bot.tasks!, { threadId: "later-pinned", title: "Later pinned", createdAt: 2_000, projectId: "later", pinned: true }];
    bot.mainThreadId = "later-pinned";
    await mount();
    await toggleOtherThreads();
    expect(folders()).toEqual(["folder", "later"]);
    await unmount();
    Object.assign(bot, before);
    delete bot.mainThreadId;
  });

  it("is marked on a collapsed bot's row for it", () => {
    const html = renderToStaticMarkup(createElement(SidebarBotActivity, {
      bot: { ...bot, mainThreadId: "filed-pinned" }, rowThreadId: bot.threadId, density: "comfortable", pendingQueued: {}, dispatch: vi.fn(),
    }));
    expect(html.match(/data-main-thread-mark/g)).toHaveLength(1);
  });
});

describe("a collapsed folder", () => {
  it("keeps showing its pinned threads and hides the rest", async () => {
    await mount();
    await toggleOtherThreads();
    expect(host.textContent).toContain("Filed plain");
    await click("Collapse Taxes threads");
    expect(host.textContent).toContain("Filed pinned");
    expect(host.textContent).not.toContain("Filed plain");
    await unmount();
  });
});

describe("a collapsed bot's pinned thread", () => {
  it("is marked pinned, not unread, when nothing is going on in it", () => {
    const html = renderToStaticMarkup(createElement(SidebarBotActivity, {
      bot, rowThreadId: bot.threadId, density: "comfortable", pendingQueued: {}, dispatch: vi.fn(),
    }));
    expect(html).toContain('aria-label="Maus: Filed pinned · Pinned"');
    expect(html).not.toContain("Unread");
  });
});
