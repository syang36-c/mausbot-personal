// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({ calls: [] as Array<{ path: string; method: string; body?: unknown }>, view: null as null | { rows: Array<{ id: string; tab: string; kind?: string; unread?: boolean }> } }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("../../state/api", () => ({
  api: vi.fn(async (path: string, init?: RequestInit) => {
    server.calls.push({ path, method: init?.method ?? "GET", ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const done = /^\/api\/inbox\/([\w-]+)\/done$/.exec(path);
    if (done && server.view) server.view = { ...server.view, rows: server.view.rows.map((row) => (row.id === done[1] ? { ...row, tab: "done", unread: false } : row)) };
    if (path === "/api/inbox/read-all" && server.view) server.view = { ...server.view, rows: server.view.rows.map((row) => (row.unread && row.kind === "result"
      ? { ...row, unread: false, tab: "done" }
      : { ...row, unread: false })) };
    return server.view;
  }),
}));

import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { initialState, StoreContext, type AppState, type Bot } from "@/state/store";
import { BOT_BUTTON, botButtonTone } from "@/lib/bot-button";
import { closeInbox, currentInbox, currentInboxPanel, inboxVersion, openInbox, setInboxView, useInboxLoader } from "@/state/inbox";
import { approvalRow, INBOX_NOW, inboxView, messageRow, questionRow, reportRow, settledRow } from "@/testing/inbox-fixture";
import { menuOptions, openSelect, pickOption, selectTrigger } from "@/testing/select";
import type { InboxRow, InboxView } from "../../../shared/inbox";
import { InboxCardSlot } from "./InboxCard";
import { settleApproval } from "@/state/approval-decisions";
import { asMessage } from "./inbox-answer";
import { InboxPanel } from "./InboxPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const dispatch = vi.fn();
const mount = (child: ReactElement, bots: Bot[] = []) => act(async () => {
  root.render(createElement(StoreContext.Provider,
    { value: { state: { ...initialState, bots } as AppState, dispatch, flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() } as never }, child));
});
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = (selector: string) => act(async () => { document.querySelector<HTMLElement>(selector)!.click(); });
const shown = (view: InboxView) => { server.view = view; setInboxView(view); };

beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  server.calls.length = 0;
  dispatch.mockClear();
  shown(inboxView());
});
afterEach(() => {
  act(() => root.unmount());
  settleApproval("inbox", asMessage({ ...approvalRow, card: { ...approvalRow.card!, answered: "allow" } }));
  closeInbox();
  setInboxView(null);
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  setAdvancedMode(false);
  setLocale("en");
});

describe("the inbox panel", () => {
  it("is one list, newest first, with a dot on what waits on the person and no tabs, and reads one line in full", async () => {
    openInbox();
    await mount(createElement(InboxPanel));
    expect(document.querySelector("[role=tablist], [data-inbox-tab]")).toBeNull();
    const listed = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")].map((row) => row.dataset.inboxRow);
    expect(listed()).toEqual([approvalRow.id, questionRow.id, messageRow.id, reportRow.id]);
    expect(listed(), "a settled line is not listed again").not.toContain(settledRow.id);
    expect([...document.querySelectorAll<HTMLElement>("[data-inbox-row] [data-inbox-waits]")].map((dot) => dot.closest<HTMLElement>("[data-inbox-row]")!.dataset.inboxRow)).toEqual([approvalRow.id, questionRow.id]);
    expect(document.querySelector(`[data-inbox-row="${approvalRow.id}"]`)!.hasAttribute("data-unread")).toBe(true);
    await click(`[data-inbox-row="${messageRow.id}"] button`);
    expect(document.querySelector(`[data-inbox-reading="${messageRow.id}"]`)?.textContent).toContain("The launch moved to Friday.");
    expect(server.calls, "it is read after a moment on screen, not at once").not.toContainEqual({ path: `/api/inbox/${messageRow.id}/read`, method: "POST" });
    expect(document.querySelector("textarea"), "a message that waits on an answer takes a reply").not.toBeNull();
    await click('[aria-label="Back to the list"]');
    expect(listed()).toEqual([approvalRow.id, questionRow.id, messageRow.id, reportRow.id]);
  });

  it("answers an ask from its row through the copy's own card, as the chat's buttons do, and marks news done", async () => {
    openInbox();
    await mount(createElement(InboxPanel));
    await click(`[data-inbox-row="${approvalRow.id}"] [data-inbox-action="allow"]`);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", threadId: "inbox", requestId: "req-approval", behavior: "allow" }));
    await click(`[data-inbox-row="${questionRow.id}"] [data-inbox-action="close"]`);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", threadId: "inbox", requestId: "req-question", behavior: "answer" }));
    await click(`[data-inbox-row="${reportRow.id}"] [data-inbox-action="done"]`);
    expect(server.calls).toContainEqual({ path: `/api/inbox/${reportRow.id}/done`, method: "POST" });
    expect(document.querySelector(`[data-inbox-row="${reportRow.id}"]`), "it leaves the list at once").toBeNull();
  });

  it("marks every unread line read from one control that only shows while something is unread, and answers no ask", async () => {
    openInbox();
    await mount(createElement(InboxPanel));
    const rowIds = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")].map((row) => row.dataset.inboxRow);
    const unreadIds = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row][data-unread]")].map((row) => row.dataset.inboxRow);
    expect(unreadIds()).toEqual([approvalRow.id, messageRow.id, reportRow.id]);
    expect(document.querySelector("[data-inbox-mark-all]")!.textContent).toBe("Mark all as read");
    await click("[data-inbox-mark-all]");
    expect(server.calls).toContainEqual({ path: "/api/inbox/read-all", method: "POST" });
    expect(unreadIds()).toEqual([]);
    expect(rowIds(), "the finished work leaves the list, the rest stays").toEqual([approvalRow.id, questionRow.id, messageRow.id]);
    expect(document.querySelector(`[data-inbox-row="${approvalRow.id}"] [data-inbox-action="allow"]`), "the ask still waits on its answer").not.toBeNull();
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest" }));
    expect(server.calls.filter((call) => /\/(done)$/.test(call.path))).toEqual([]);
    expect(currentInbox()!.rows.map((row) => [row.id, row.tab])).toEqual(server.view!.rows.map((row) => [row.id, row.tab]));
    expect(document.querySelector("[data-inbox-mark-all]"), "nothing is unread").toBeNull();
  });

  it("keeps the control out of an inbox with nothing unread", async () => {
    shown(inboxView([{ ...approvalRow, unread: false }, { ...messageRow, unread: false }]));
    openInbox();
    await mount(createElement(InboxPanel));
    expect(document.querySelector("[data-inbox-row]")).not.toBeNull();
    expect(document.querySelector("[data-inbox-mark-all]")).toBeNull();
  });

  it("opens the conversation a finished notice came from when the person clicks it", async () => {
    const notice: InboxRow = { ...reportRow, id: "line-notice", origin: { botId: "reporter", threadId: "rep-daily", title: "Daily digest", messageId: "m-report" } };
    shown(inboxView([notice]));
    openInbox();
    await mount(createElement(InboxPanel), [{ id: "reporter", name: "Reporter", color: "orange" } as Bot]);
    await click(`[data-inbox-row="${notice.id}"] button`);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "revealThread", threadId: "rep-daily" }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "focusMessage", threadId: "rep-daily", messageId: "m-report" }));
    expect(document.querySelector(`[data-inbox-reading="${notice.id}"]`), "it is not read in the panel").toBeNull();
  });

  it("keeps what it took out of the list where the person can find it again", async () => {
    setAdvancedMode(true);
    shown(inboxView([approvalRow, { ...reportRow, tab: "done" }]));
    openInbox();
    await mount(createElement(InboxPanel));
    const listed = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")].map((row) => row.dataset.inboxRow);
    expect(listed(), "a settled line is not listed again").toEqual([approvalRow.id]);
    await click("[data-inbox-done-toggle]");
    expect(listed()).toEqual([approvalRow.id, reportRow.id]);
  });

  it.each([true, false])("opens a pinned chat and dismisses only the phone sheet (phone %s)", async (phone) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
    setAdvancedMode(true);
    openInbox();
    await mount(createElement(InboxPanel), [{ id: "reporter", name: "Reporter", threadId: "rep-main", tasks: [
      { threadId: "rep-pin", title: "Pinned digest", createdAt: 0, updatedAt: INBOX_NOW, pinned: true },
    ] } as unknown as Bot]);
    await click("[data-pinned-row]");
    expect(dispatch).toHaveBeenCalled();
    expect(currentInboxPanel().open).toBe(!phone);
  });

  it("keeps a solo approval in its actionable card without duplicate work tabs", async () => {
    shown(inboxView([approvalRow]));
    openInbox();
    await mount(createElement(InboxPanel), [{ id: "reporter", name: "Reporter", messages: [], threadId: "rep-main", tasks: [
      { threadId: "rep-main", title: "Approval", activity: "waiting-on-you", createdAt: 0, updatedAt: INBOX_NOW },
      { threadId: "other", title: "Other request", activity: "waiting-on-you", createdAt: 0, updatedAt: INBOX_NOW },
    ] } as unknown as Bot]);
    expect(document.querySelector("[data-inbox-view-tab]")).toBeNull();
    expect(document.querySelectorAll('[data-inbox-action="allow"]')).toHaveLength(1);
    expect(document.querySelector("[data-inbox-active]")?.textContent).toContain("Other request");
    expect(document.querySelector("[data-inbox-active]")?.textContent).not.toContain("Approval");
    expect(document.body.textContent).not.toContain("Open one to answer it");
  });

  it("shows the translated compact empty inbox in German", async () => {
    setLocale("de");
    setAdvancedMode(true);
    shown(inboxView([]));
    openInbox();
    await mount(createElement(InboxPanel));
    expect(document.querySelector('[data-inbox-empty="compact"]')?.textContent).toBe("Noch nichts für dich.");
  });

  it("says the phone inbox is empty once and lets a question be answered here", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
    setLocale("zh-CN");
    shown(inboxView([]));
    openInbox();
    await mount(createElement(InboxPanel));
    expect(document.querySelector("[data-inbox-panel]")!.textContent).toBe("收件箱暂无待你处理的事项。");
    await act(async () => { shown(inboxView([questionRow])); });
    expect(document.querySelector("[data-inbox-headline]")!.textContent).toBe("1 项待处理");
    await click(`[data-inbox-row="${questionRow.id}"] button`);
    expect(document.querySelector('[data-inbox-answer-kind="question"]')).not.toBeNull();
    expect(document.querySelector('[data-inbox-reading] [title="在聊天中打开"]')).toBeNull();
  });

  it("is a sheet at phone width", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
    openInbox();
    await mount(createElement(InboxPanel));
    expect(document.querySelector('[data-inbox-panel="sheet"]')).not.toBeNull();
    expect(document.querySelector('[data-inbox-panel="side"]')).toBeNull();
  });

  it("takes the focus from the button that opened the phone sheet, closes on Escape and gives the focus back", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    openInbox();
    await mount(createElement(InboxPanel));
    const sheet = document.querySelector('[data-inbox-panel="sheet"]')!;
    expect(sheet.contains(document.activeElement)).toBe(true);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(currentInboxPanel().open).toBe(false);
    await mount(createElement("div"));
    expect(document.activeElement).toBe(opener);
  });

  it("keeps pins visible and read and done work behind Show earlier in Simple mode on a desktop, without search or filters for a short list", async () => {
    const reporter = {
      id: "reporter", name: "Reporter", threadId: "rep-main", tasks: [
        { threadId: "rep-pin", title: "Pinned digest", createdAt: 0, updatedAt: INBOX_NOW, pinned: true },
        { threadId: "rep-old", title: "Older digest", createdAt: 0, updatedAt: INBOX_NOW - 60_000 },
      ],
    } as unknown as Bot;
    shown(inboxView([approvalRow, { ...reportRow, tab: "done" }]));
    openInbox();
    await mount(createElement(InboxPanel), [reporter]);
    const panel = document.querySelector<HTMLElement>("[data-inbox-panel]")!;
    expect(panel.querySelector('input[type="search"]')).toBeNull();
    expect(panel.querySelector("[data-pinned-title]")?.textContent).toBe("Pinned digest");
    for (const earlier of ["[data-inbox-thread-filter]", "[data-inbox-finished]", "[data-inbox-done]", "[data-inbox-pin]"]) expect(panel.querySelector(earlier), earlier).toBeNull();
    const toggle = panel.querySelector<HTMLElement>("[data-inbox-earlier-toggle]")!;
    expect(toggle.textContent).toBe("Show earlier");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click("[data-inbox-earlier-toggle]");
    expect(toggle.getAttribute("aria-controls")).toBe(panel.querySelector("[data-inbox-earlier]")!.id);
    expect(panel.querySelector("[data-pinned-title]")?.textContent).toBe("Pinned digest");
    expect(panel.querySelector("[data-inbox-finished]")?.textContent).toContain("Older digest");
    expect(panel.querySelector("[data-inbox-done-toggle]")).not.toBeNull();
    expect(panel.querySelector("[data-inbox-thread-filter]"), "two conversations need no filter").toBeNull();
  });

  it("shows a pinned conversation once, and counts none of its finished work", async () => {
    setAdvancedMode(true);
    const reporter = {
      id: "reporter", name: "Reporter", threadId: "rep-main", tasks: [
        { threadId: "rep-daily", title: "Daily digest", createdAt: 0, updatedAt: INBOX_NOW, pinned: true, unread: true },
        { threadId: "rep-old", title: "Older digest", createdAt: 0, updatedAt: INBOX_NOW - 60_000, pinned: true },
      ],
    } as unknown as Bot;
    shown(inboxView([{ ...reportRow, unread: true }]));
    openInbox();
    await mount(createElement(InboxPanel), [reporter]);
    expect([...document.querySelectorAll("[data-pinned-title]")].map((el) => el.textContent)).toEqual(["Daily digest", "Older digest"]);
    const active = [...document.querySelectorAll("[data-inbox-active] button")].map((button) => button.textContent).join(" ");
    expect(active, "the pinned section already shows it").not.toContain("Daily digest");
    const finished = [...document.querySelectorAll("[data-inbox-finished] button")].map((button) => button.textContent).join(" ");
    expect(finished).not.toContain("Older digest");
    expect(document.querySelector("[data-inbox-tab-count]"), "finished work is Activity, which has no number").toBeNull();
  });
});

describe("the inbox's card in the chat", () => {
  const lines = (ids: string[]) => createElement("div", null, ...ids.map((id) => createElement(InboxCardSlot, { key: id, threadId: "inbox", messageId: id })));

  it("sits once, under the newest line that needed the person, and opens the inbox", async () => {
    await mount(lines([settledRow.id, reportRow.id, messageRow.id, questionRow.id, approvalRow.id]));
    expect(document.querySelectorAll("[data-inbox-card]")).toHaveLength(1);
    expect(document.querySelector('[data-inbox-card="open"]')!.getAttribute("aria-label")).toBe("2 need you · 2 for your info");
    expect([...document.querySelectorAll("[data-inbox-card] [data-inbox-row]")].map((row) => (row as HTMLElement).dataset.inboxRow)).toEqual([approvalRow.id, questionRow.id]);
    expect([...document.querySelectorAll('[data-inbox-card] [data-inbox-action="allow"]')].filter((button) => !button.closest("[data-inbox-row]")),
      "the line the card sits under answers on its own card").toEqual([]);
    await click('[data-inbox-card] [data-inbox-choice="Pricing"]');
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", threadId: "inbox", requestId: "req-question", behavior: "answer", message: "Pricing" }));
    await click('[data-inbox-card] header button');
    expect(currentInboxPanel()).toMatchObject({ open: true, reading: null });
    await mount(createElement(InboxCardSlot, { threadId: "elsewhere", messageId: approvalRow.id }));
    expect(document.querySelector("[data-inbox-card]"), "never in another conversation").toBeNull();
  });

  it("shrinks to one line when nothing waits, and moves under a new ask once it lands", async () => {
    const caughtUp = inboxView([messageRow, reportRow, { ...settledRow }]);
    shown({ ...caughtUp, anchor: settledRow.id });
    await mount(lines([settledRow.id, reportRow.id, messageRow.id]));
    expect(document.querySelector('[data-inbox-card="caught-up"]')?.textContent).toContain("All caught up · 2 for your info");
    const later = { ...approvalRow, id: "line-later" };
    await act(async () => { shown({ ...inboxView([later, messageRow, reportRow, settledRow]), anchor: later.id }); });
    await mount(lines([settledRow.id, reportRow.id, messageRow.id, later.id]));
    const cards = document.querySelectorAll("[data-inbox-card]");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.getAttribute("data-inbox-card")).toBe("open");
  });
});

describe("answer buttons in the asking bot's colour", () => {
  const reporter = { id: "reporter", name: "Reporter", color: "orange" } as Bot;
  /** The answer under a line, not the quick action on the row itself. */
  const answer = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((button) => !button.closest("[data-inbox-row]"))!;
  const own = (selector: string) => {
    const button = answer(selector);
    expect(button.className.split(" ")).toContain(BOT_BUTTON);
    expect(button.style.getPropertyValue("--bot-button")).toBe(botButtonTone("orange").fill);
    expect(button.style.getPropertyValue("--bot-button-ink")).toBe(botButtonTone("orange").ink);
  };

  it("shares an inbox row submission with the chat's copy and unlocks both on failure", async () => {
    shown({ ...inboxView(), anchor: questionRow.id });
    await mount(createElement(InboxCardSlot, { threadId: "inbox", messageId: questionRow.id }), [reporter]);
    const quick = `[data-inbox-row="${approvalRow.id}"] [data-inbox-action="allow"]`;
    const deny = answer('[data-inbox-card] [data-inbox-action="deny"]') as HTMLButtonElement;
    await click(quick);
    expect(deny.disabled).toBe(true);
    expect(document.querySelector(quick)).toBeNull();
    await act(async () => dispatch.mock.calls.find(([action]) => action.type === "decideRequest")![0].onError("offline"));
    expect(deny.disabled).toBe(false);
    expect(document.querySelector(quick)).not.toBeNull();
  });

  it("paints Allow on the chat's card and in the panel in the colour of the bot the line is from", async () => {
    shown({ ...inboxView(), anchor: questionRow.id });
    await mount(createElement(InboxCardSlot, { threadId: "inbox", messageId: questionRow.id }), [reporter]);
    own('[data-inbox-card] [data-inbox-action="allow"]');
    expect(answer('[data-inbox-card] [data-inbox-action="deny"]').className.split(" ")).not.toContain(BOT_BUTTON);
    openInbox({ reading: approvalRow.id });
    await mount(createElement(InboxPanel), [reporter]);
    own('[data-inbox-reading] [data-inbox-action="allow"]');
  });

  it("keeps the plain primary for a teammate's line and for a bot this app does not know", async () => {
    openInbox({ reading: messageRow.id });
    await mount(createElement(InboxPanel), [reporter]);
    const send = document.querySelector<HTMLElement>('[data-inbox-reading] button[type="submit"]')!;
    expect(send.className.split(" ")).not.toContain(BOT_BUTTON);
    expect(send.className.split(" ")).toContain("bg-accent");
    shown({ ...inboxView(), anchor: questionRow.id });
    await mount(createElement(InboxCardSlot, { threadId: "inbox", messageId: questionRow.id }));
    expect(answer('[data-inbox-card] [data-inbox-action="allow"]').className.split(" ")).not.toContain(BOT_BUTTON);
  });
});

describe("keeping the list live", () => {
  function Loader({ version }: { version: string }) {
    useInboxLoader(version);
    return null;
  }

  it("reads the list again whenever what it depends on changes", async () => {
    const task = (inboxChangedAt?: number, openAsks?: number) => [{ id: "bens-chief", tasks: [{ threadId: "inbox", inbox: true as const, ...(inboxChangedAt ? { inboxChangedAt } : {}), ...(openAsks ? { openAsks } : {}) }] }];
    expect(inboxVersion([{ id: "solo", tasks: [{ threadId: "t1" }] }]), "nothing is anyone's inbox off a team").toBeNull();
    const first = inboxVersion(task(5, 2));
    expect(inboxVersion(task(6, 2))).not.toBe(first);
    expect(inboxVersion(task(5, 1))).not.toBe(first);
    await mount(createElement(Loader, { version: first! }));
    await settle();
    const reads = () => server.calls.filter((call) => call.path === "/api/inbox").length;
    expect(reads()).toBe(1);
    await mount(createElement(Loader, { version: first! }));
    await settle();
    expect(reads(), "the same version reads nothing").toBe(1);
    await mount(createElement(Loader, { version: inboxVersion(task(6, 1))! }));
    await settle();
    expect(reads()).toBe(2);
  });
});

describe("the inbox's bot and status filters", () => {
  const minutes = (count: number) => INBOX_NOW - count * 60_000;
  const ada = {
    id: "ada", name: "Ada", threadId: "ada-main", tasks: [
      { threadId: "ada-run", title: "Ada running", createdAt: 0, updatedAt: minutes(1), busy: true },
      { threadId: "ada-ask", title: "Ada asking", createdAt: 0, updatedAt: minutes(2), activity: "waiting-on-you" },
      { threadId: "ada-done", title: "Ada finished", createdAt: 0, updatedAt: minutes(500) },
    ],
  } as unknown as Bot;
  const ben = {
    id: "ben", name: "Ben", threadId: "ben-main",
    tasks: Array.from({ length: 10 }, (_, index) => ({ threadId: `ben-${index}`, title: `Ben finished ${index}`, createdAt: 0, updatedAt: minutes(10 + index) })),
  } as unknown as Bot;
  const titles = (section: string) => [...document.querySelectorAll<HTMLElement>(`[${section}] button[title]:not([data-inbox-pin])`)].map((row) => row.querySelector("span.min-w-0 > span")?.textContent ?? row.textContent);
  const choose = (selector: string, value: string) => pickOption(document.querySelector(selector)!, value);
  const picked = (selector: string) => selectTrigger(document.querySelector(selector))?.textContent;

  it("finds pinned, active and older conversations in simple desktop search", async () => {
    shown(inboxView([]));
    openInbox();
    const pinned = { ...ben, tasks: ben.tasks!.map((task, index) => index === 0 ? { ...task, pinned: true, title: "Launch plan" } : task) };
    await mount(createElement(InboxPanel), [ada, pinned]);
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(search).not.toBeNull();
    for (const [term, section] of [["Launch", "pinned"], ["running", "active"], ["Ada finished", "finished"]]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, term);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(document.querySelector(`[data-inbox-${section}]`)?.textContent).toContain(term);
      expect(document.body.textContent).not.toContain("Nothing in the inbox matches.");
    }
  });

  it("lists every bot that has a conversation, and keeps the lists whole until the person picks", async () => {
    setAdvancedMode(true);
    openInbox();
    await mount(createElement(InboxPanel), [ada, ben]);
    await openSelect(document.querySelector("[data-inbox-filter-owner]")!);
    const owners = menuOptions().map((option) => option.textContent);
    await act(async () => { selectTrigger(document.querySelector("[data-inbox-filter-owner]"))!.click(); });
    expect(owners).toEqual(["All bots and rooms", "Ada", "Ben"]);
    expect(titles("data-inbox-active")).toEqual(["Ada asking", "Ada running"]);
    expect(titles("data-inbox-finished"), "the newest ten").toEqual(Array.from({ length: 10 }, (_, index) => `Ben finished ${index}`));
  });

  it("shows one bot's conversations, including a finished one older than the newest ten", async () => {
    setAdvancedMode(true);
    openInbox();
    await mount(createElement(InboxPanel), [ada, ben]);
    await choose("[data-inbox-filter-owner]", "bot:ada");
    expect(titles("data-inbox-active")).toEqual(["Ada asking", "Ada running"]);
    expect(titles("data-inbox-finished")).toEqual(["Ada finished"]);
    await choose("[data-inbox-filter-status]", "waiting");
    expect(titles("data-inbox-active")).toEqual(["Ada asking"]);
    expect(document.querySelector("[data-inbox-finished]"), "finished conversations are not waiting").toBeNull();
    await choose("[data-inbox-filter-status]", "finished");
    expect(document.querySelector("[data-inbox-active] button[title]")).toBeNull();
    expect(titles("data-inbox-finished")).toEqual(["Ada finished"]);
  });

  it("is one quiet line when nothing waits but conversations are listed, and its search finds those conversations", async () => {
    setAdvancedMode(true);
    shown(inboxView([]));
    openInbox();
    await mount(createElement(InboxPanel), [ada, ben]);
    expect(document.querySelector("[data-inbox-empty]")?.getAttribute("data-inbox-empty")).toBe("compact");
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "ada fin");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(titles("data-inbox-finished")).toEqual(["Ada finished"]);
    expect(document.querySelector("[data-inbox-active] button[title]")).toBeNull();
    expect(document.body.textContent).not.toContain("Nothing in the inbox matches.");
  });

  it("says when nothing matches, and clears both pickers from there", async () => {
    setAdvancedMode(true);
    openInbox();
    await mount(createElement(InboxPanel), [ada, ben]);
    await choose("[data-inbox-filter-owner]", "bot:ben");
    await choose("[data-inbox-filter-status]", "working");
    expect(document.querySelector("[data-inbox-filter-empty]")?.textContent).toContain("No conversations match these filters.");
    expect(picked("[data-inbox-filter-owner]"), "the picker shows the choice in force").toBe("Ben");
    await click("[data-inbox-filter-empty] button");
    expect(document.querySelector("[data-inbox-filter-empty]")).toBeNull();
    expect(picked("[data-inbox-filter-owner]")).toBe("All bots and rooms");
    expect(picked("[data-inbox-filter-status]")).toBe("Any status");
    expect(titles("data-inbox-active")).toEqual(["Ada asking", "Ada running"]);
  });
});
