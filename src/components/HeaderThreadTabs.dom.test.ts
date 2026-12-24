// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale, setLocale, t } from "@/lib/i18n";
import type { Bot, Task } from "@/state/store"; import type { Action } from "@/state/actions";
import { newChatThreadId } from "@/state/new-chat";

const feature = vi.hoisted(() => ({ on: true }));
const dispatch = vi.hoisted(() => vi.fn());
const store = vi.hoisted(() => ({ state: { bots: [] as unknown[], newChat: null } }));
vi.mock("@/lib/use-feature", () => ({ useFeature: (name: string) => name === "threadTabs" && feature.on }));
vi.mock("@/state/store-select", () => ({ useStoreDispatch: () => dispatch, useStoreSelector: (select: (state: unknown) => unknown) => select(store.state) }));

import { HeaderThreadTabs, useBotHasThreads, useThreadTabsShown } from "./HeaderThreadTabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (threadId: string, title: string, at: number, extra: Partial<Task> = {}): Task => ({ threadId, title, createdAt: at, lastThreadOrderAt: at, ...extra });
const kiwi = (tasks: Task[], threadId: string): Bot => ({ id: "kiwi", name: "Kiwi", threadId, mainThreadId: "main", tasks, messages: [] } as unknown as Bot);
const FIVE = [
  task("main", "Weekly sales", 5, { busy: true }), task("launch", "Launch plan", 1, { pinned: true }),
  task("invoice", "Invoice for Acme", 4), task("trip", "Berlin trip", 3), task("notes", "Call notes", 2),
];

let root: Root | null = null;
const render = (bot: Bot) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root!.render(createElement(HeaderThreadTabs, { bot })));
};
const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
const tab = (title: string) => tabs().find((element) => element.textContent?.includes(title))!;
const closeOf = (title: string) => tab(title).querySelector<HTMLButtonElement>("button")!;
const sent = () => dispatch.mock.calls.map(([action]) => action as Action);

beforeEach(() => { feature.on = true; dispatch.mockClear(); });
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; setLocale("en"); });

describe("thread tab strip", () => {
  it("is not there while Thread tabs is off, even for a bot with many threads", () => {
    feature.on = false;
    render(kiwi(FIVE, "launch"));
    expect(document.querySelector("[data-thread-tabs]")).toBeNull();
    act(() => root!.unmount());
    render(kiwi([task("main", "Only", 1)], "main"));
    expect(document.querySelector("[data-thread-tabs]")).toBeNull();
  });

  it("shows for a bot with one thread once Thread tabs is on: one tab with no close, and the + for a new one", () => {
    render(kiwi([task("main", "Only", 1)], "main"));
    expect(document.querySelector("[data-thread-tabs]")).not.toBeNull();
    expect(tabs().map((element) => element.getAttribute("data-tab-id"))).toEqual(["main"]);
    expect(tab("Only").getAttribute("aria-selected")).toBe("true");
    expect(closeOf("Only")).toBeNull();
    act(() => document.querySelector<HTMLButtonElement>("[data-thread-tabs-new]")!.click());
    expect(sent()).toEqual([{ type: "newTask", botId: "kiwi" }]);
  });

  it("shows a brand-new bot's open thread as a tab before it has a thread row", () => {
    render(kiwi([], "main"));
    expect(tabs().map((element) => element.getAttribute("data-tab-id"))).toEqual(["main"]);
    expect(tab("Untitled chat").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("[data-thread-tabs-new]")).not.toBeNull();
  });

  it("switches to another bot's tabs at once, with no tab folding away or widening in", () => {
    render(kiwi(FIVE, "main"));
    const pear = { ...kiwi([task("garden", "Garden plan", 6), task("pmain", "Pear main", 7)], "pmain"), id: "pear", name: "Pear", mainThreadId: "pmain" } as Bot;
    act(() => root!.render(createElement(HeaderThreadTabs, { bot: pear })));
    expect(tabs().map((element) => element.getAttribute("data-tab-id"))).toEqual(["pmain", "garden"]);
    expect(document.querySelector("[data-leaving]")).toBeNull();
    expect(document.querySelector("[data-entering]")).toBeNull();
  });

  it("lists pinned threads first, then by recent use, with the open one selected", () => {
    render(kiwi(FIVE, "launch"));
    expect(tabs().map((element) => element.querySelector("[data-tab-label] > span")?.textContent)).toEqual(["Launch plan", "Weekly sales", "Invoice for Acme", "Berlin trip", "Call notes"]);
    expect(tab("Launch plan").getAttribute("aria-selected")).toBe("true");
    expect(tab("Weekly sales").querySelector('[aria-label="Working"]')).not.toBeNull();
    expect(tab("Launch plan").querySelector('[aria-label="Pinned"]')).not.toBeNull();
    expect(closeOf("Weekly sales"), "no close on the main or a running thread").toBeNull();
  });

  it("keeps the archive tooltip and notice in the thread list language", async () => {
    await loadLocale("de");
    render(kiwi(FIVE, "launch"));
    expect(closeOf("Berlin trip").title).toBe("Berlin trip archivieren");
    act(() => closeOf("Berlin trip").click());
    expect(document.body.textContent).toContain("Archiviert");
  });

  it("archives with ✕, never deletes, and gives Undo", () => {
    render(kiwi(FIVE, "launch"));
    expect(closeOf("Berlin trip").title).toBe("Archive Berlin trip");
    expect(closeOf("Berlin trip").getAttribute("aria-label")).toBe("Archive Berlin trip");
    act(() => closeOf("Berlin trip").click());
    expect(document.body.textContent).toContain("Archived");
    expect(sent()).toEqual([expect.objectContaining({ type: "updateTask", botId: "kiwi", threadId: "trip", patch: { archivedAt: expect.any(Number) } })]);
    expect(sent().some((action) => action.type === "deleteTask" || action.type === "switchTask")).toBe(false);
    const undo = [...document.querySelectorAll("button")].find((button) => button.textContent === "Undo")!;
    act(() => undo.click());
    expect(sent().at(-1)).toMatchObject({ type: "updateTask", threadId: "trip", patch: { archivedAt: null } });
  });

  it("moves to the neighbouring tab when the open one is archived", () => {
    render(kiwi(FIVE, "invoice"));
    act(() => closeOf("Invoice for Acme").click());
    expect(sent().map((action) => action.type)).toEqual(["switchTask", "updateTask"]);
    expect(sent()[0]).toMatchObject({ botId: "kiwi", threadId: "trip" });
  });

  it("closes the blank New thread tab by going back to the thread open before it, archiving nothing", () => {
    store.state = { bots: [{ id: "kiwi", threadId: "launch" }], newChat: null };
    render(kiwi(FIVE, newChatThreadId("kiwi")));
    expect(tab("New thread").getAttribute("aria-selected")).toBe("true");
    expect(closeOf("New thread").title).toBe("Close");
    act(() => closeOf("New thread").click());
    expect(sent()).toEqual([{ type: "switchTask", botId: "kiwi", threadId: "launch" }]);
  });

  it("archives on a middle click", () => {
    render(kiwi(FIVE, "launch"));
    act(() => { tab("Call notes").dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 })); });
    expect(sent()).toEqual([expect.objectContaining({ type: "updateTask", threadId: "notes", patch: { archivedAt: expect.any(Number) } })]);
  });

  it("leads with the bot's avatar and name, which open its panel", () => {
    render(kiwi(FIVE, "launch"));
    const chip = document.querySelector<HTMLButtonElement>("[data-thread-tabs-bot]")!;
    expect(chip.textContent).toBe("Kiwi");
    act(() => chip.click());
    expect(sent()).toEqual([{ type: "toggleSettings", open: true }]);
  });

  it("opens a tab on click and makes a new thread with +", () => {
    render(kiwi(FIVE, "launch"));
    act(() => tab("Berlin trip").click());
    act(() => document.querySelector<HTMLButtonElement>("[data-thread-tabs-new]")!.click());
    expect(sent()).toEqual([{ type: "switchTask", botId: "kiwi", threadId: "trip" }, { type: "newTask", botId: "kiwi" }]);
  });

  it("renames a tab in place on a double-click", () => {
    render(kiwi(FIVE, "launch"));
    act(() => { tab("Call notes").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Rename thread"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => { setValue.call(input, "Call with Dana"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(sent()).toEqual([{ type: "renameTask", botId: "kiwi", threadId: "notes", title: "Call with Dana" }]);
  });
});

describe("whether the header shows tabs, and Simple's pill switcher", () => {
  const Probe = () => createElement("output", { "data-tabs": String(useThreadTabsShown()), "data-pill": String(useBotHasThreads("kiwi")) });
  const render2 = (element: ReturnType<typeof createElement>) => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root!.render(element));
  };
  const probe = (bot: Bot) => {
    store.state = { bots: [bot], newChat: null };
    render2(createElement(Probe));
    const out = document.querySelector("output")!;
    return { tabs: out.dataset.tabs, pill: out.dataset.pill };
  };

  it("shows tabs for one thread with Thread tabs on, and keeps the pill switcher for two threads or more either way", () => {
    expect(probe(kiwi([task("main", "Only", 1)], "main"))).toEqual({ tabs: "true", pill: "false" });
    act(() => root!.unmount());
    feature.on = false;
    expect(probe(kiwi([task("main", "Only", 1)], "main"))).toEqual({ tabs: "false", pill: "false" });
    act(() => root!.unmount());
    expect(probe(kiwi(FIVE, "launch"))).toEqual({ tabs: "false", pill: "true" });
  });
});

describe("desktop Advanced tabs", () => {
  const draw = (bot: Bot) => {
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root!.render(createElement(HeaderThreadTabs, { bot, desktopAdvanced: true })));
  };
  const press = (element: HTMLElement, key: string, isComposing = false) => act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true }));
  });
  const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  const undo = () => act(() => [...document.querySelectorAll("button")].find((button) => button.textContent === "Undo")!.click());

  it("selects the actual page, marks only its pending target and resumes on prefetch or failure", () => {
    const pending = { ...kiwi(FIVE, "trip"), switchingTo: "invoice" };
    draw(pending);
    expect(tab("Berlin trip").getAttribute("aria-selected")).toBe("true");
    expect(tab("Invoice").querySelector('[role="status"]')?.textContent).toBe("Switching");
    expect(closeOf("Berlin trip")).toBeNull();
    press(tab("Berlin trip"), "F2");
    expect(document.querySelector("input")).toBeNull();
    act(() => tab("Call notes").click());
    expect(sent()).toEqual([{ type: "switchTask", botId: "kiwi", threadId: "notes" }]);
    draw({ ...pending, switchingTo: undefined });
    expect(tab("Invoice").querySelector('[role="status"]')).toBeNull();
    expect(closeOf("Berlin trip")).not.toBeNull();
    draw({ ...pending, threadId: "invoice", awaitingThreadSnapshot: true });
    expect(tab("Invoice").querySelector('[role="status"]')?.textContent).toBe("Switching");
    expect(closeOf("Invoice")).toBeNull();
    draw({ ...pending, threadId: "invoice" });
    expect(tab("Invoice").getAttribute("aria-selected")).toBe("true");
    expect(closeOf("Invoice")).not.toBeNull();
  });

  it("keeps the keyboard focus outline inside the clipped tab strip", async () => {
    draw(kiwi(FIVE, "launch"));
    const first = tab("Launch plan");
    act(() => first.focus());
    press(first, "ArrowRight");
    await frame();
    expect(document.activeElement).toBe(tab("Weekly sales"));
    expect(document.activeElement?.classList.contains("focus-visible:-outline-offset-2!")).toBe(true);
  });

  it("reads ahead on mouse and focus, leaving touch alone", async () => {
    const { threadPrefetch } = await import("@/state/use-thread-prefetch");
    const intend = vi.spyOn(threadPrefetch, "intend").mockImplementation(() => {});
    draw(kiwi(FIVE, "main"));
    const target = tab("Invoice");
    act(() => { target.dispatchEvent(new PointerEvent("pointerover", { pointerType: "touch", bubbles: true })); });
    expect(intend).not.toHaveBeenCalled();
    act(() => { target.dispatchEvent(new PointerEvent("pointerover", { pointerType: "mouse", bubbles: true })); });
    expect(intend).toHaveBeenCalledWith("kiwi", "invoice");
    intend.mockClear();
    act(() => target.focus());
    expect(intend).toHaveBeenCalledWith("kiwi", "invoice");
    intend.mockRestore();
  });

  it("archives a named tab, returning on undo only for the current one", () => {
    draw(kiwi(FIVE, "invoice"));
    expect(closeOf("Invoice").classList.contains("size-6")).toBe(true);
    expect(closeOf("Invoice").querySelector(".lucide-archive")?.getAttribute("width")).toBe("14");
    act(() => closeOf("Invoice").click());
    expect(document.body.textContent).toContain("Archived “Invoice for Acme”");
    undo();
    expect(sent().slice(-2)).toEqual([
      { type: "updateTask", botId: "kiwi", threadId: "invoice", patch: { archivedAt: null } },
      { type: "switchTask", botId: "kiwi", threadId: "invoice" },
    ]);
    dispatch.mockClear();
    act(() => closeOf("Berlin trip").click());
    undo();
    expect(sent().map((action) => action.type)).toEqual(["updateTask", "updateTask"]);
  });

  it("leaves protected tabs focused on Delete and restores the tab behind a closed draft", async () => {
    store.state = { bots: [{ id: "kiwi", threadId: "notes" }], newChat: null };
    draw(kiwi(FIVE, newChatThreadId("kiwi")));
    const main = tab("Weekly sales");
    act(() => main.focus());
    press(main, "Delete");
    await frame();
    expect(document.activeElement).toBe(main);
    expect(sent()).toEqual([]);
    expect(closeOf("New thread").querySelector(".lucide-x")).not.toBeNull();
    press(tab("New thread"), "Delete");
    await frame();
    expect(sent()).toEqual([{ type: "switchTask", botId: "kiwi", threadId: "notes" }]);
    expect(document.activeElement).toBe(tab("Call notes"));
  });

  it.each([
    ["zh", "主对话", "未命名对话"],
    ["zh-tw", "主對話", "未命名對話"],
  ])("edits localized factory titles without committing untouched or composing text in %s", async (locale, main, untitled) => {
    await loadLocale(locale);
    draw(kiwi([task("main", "Main", 1), task("blank", "New thread", 2)], "main"));
    expect(t("task.mainPinHint")).toContain(main);
    expect(t("sidebar.bot.simple.setMainThread")).toContain(main);
    expect(t("sidebar.bot.simple.isMainThread")).toContain(main);
    for (const title of [main, untitled]) {
      press(tab(title), "F2");
      const field = document.querySelector("input")!;
      expect(field.value).toBe(title);
      press(field, "Escape", true);
      press(field, "Enter", true);
      expect(document.activeElement).toBe(field);
      act(() => field.blur());
      expect(document.querySelector("input")).toBeNull();
    }
    expect(sent()).toEqual([]);
  });

  it("keeps a visible tab in reach on resize and reorder without undoing manual scrolling", () => {
    const resize: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize.push(callback); }
      observe() {}
      disconnect() {}
    });
    try {
      draw(kiwi(FIVE, "trip"));
      const list = document.querySelector<HTMLElement>("[role=tablist]")!;
      const active = tab("Berlin trip");
      let left = 120, width = 240;
      Object.defineProperties(list, { clientWidth: { get: () => width }, scrollWidth: { value: 720 } });
      Object.defineProperties(active, { offsetWidth: { value: 96 }, offsetLeft: { get: () => left } });
      const resized = () => act(() => resize.slice().forEach((callback) => callback()));
      resized();
      width = 180;
      resized();
      expect(list.scrollLeft).toBe(36);
      left = 240;
      draw(kiwi([...FIVE, task("added", "Added", 9)], "trip"));
      expect(list.scrollLeft).toBe(156);
      list.scrollLeft = 0;
      act(() => { list.dispatchEvent(new Event("scroll")); });
      width = 150;
      resized();
      expect(list.scrollLeft).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
