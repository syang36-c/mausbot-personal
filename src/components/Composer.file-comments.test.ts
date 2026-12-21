// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group } from "@/state/store";
import { failedComposerSends, markDraftEdited, restoreComposerDraft } from "@/lib/drafts";
import { addFileComment, addPointedChip, forgetPointedChips, usePointedChips } from "@/lib/pointed-chips";
import type { FileComment } from "../../shared/file-comment";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), context: { cardId: "original-result", draftSql: "select 1" } }));
vi.mock("@/lib/composer-attachments", async (original) => ({
  ...await original<typeof import("@/lib/composer-attachments")>(),
  dataContextFor: () => fixture.context,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, bots: [bot] }, dispatch: fixture.dispatch }) };
});
vi.mock("@/lib/analytics", () => ({ track: () => {} }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./CallView", () => ({ CallButton: () => null }));

import { closePage, openPage } from "@/lib/open-page";
import { Composer } from "./Composer";

const bot: Bot = {
  id: "comment-bot", threadId: "comment-thread", name: "Atlas", title: "", description: "",
  color: "blue", notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "claude", model: "fake" },
};
const draftId = `bot:${bot.id}:${bot.threadId}`;
const comment: FileComment = {
  kind: "file", threadId: bot.threadId, path: "/w/lake-survey.pdf", quote: "Tuesday was the busiest", before: "", after: "",
  anchor: { kind: "page", page: 1 }, note: "Say which hour was busiest.",
};

describe("a message with comments on files and no typed words", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    forgetPointedChips();
    closePage(bot.threadId, "new-page");
    closePage(bot.threadId, "original-page");
    markDraftEdited(draftId);
    restoreComposerDraft(draftId, { text: "", attachments: [] });
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const render = () => flushSync(() => root.render(createElement(Composer, { bot })));
  const enter = () => flushSync(() => container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  const sentComments = () => fixture.dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === "send")
    .map((action) => ({ text: action.text, pointed: action.pointed }));

  it("sends on Enter, carrying each comment with the person's note", () => {
    addFileComment(bot.threadId, comment);
    render();
    enter();
    expect(sentComments()).toEqual([{ text: "", pointed: [{ ...comment }] }]);
    expect(container.querySelector("[data-file-comment-chip]")).toBeNull();
  });

  it("sends from the send button", () => {
    addFileComment(bot.threadId, comment);
    render();
    const button = container.querySelector<HTMLButtonElement>("[data-composer-send]");
    expect(button).not.toBeNull();
    flushSync(() => button!.click());
    expect(sentComments()).toEqual([{ text: "", pointed: [{ ...comment }] }]);
  });

  it("retries a failed send of comments alone with its comments, after the person started a new draft", () => {
    addFileComment(bot.threadId, comment);
    render();
    enter();
    const [[first]] = fixture.dispatch.mock.calls;
    flushSync(() => markDraftEdited(draftId));
    flushSync(() => first.onError());
    expect(container.querySelector("[data-file-comment-chip]")).toBeNull();
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
    flushSync(() => retry!.click());
    expect(sentComments()).toEqual([{ text: "", pointed: [{ ...comment }] }, { text: "", pointed: [{ ...comment }] }]);
    const retried = fixture.dispatch.mock.calls[1]![0];
    expect(retried.sendId).toBe(first.sendId);
    expect(failedComposerSends(draftId)).toMatchObject([{ status: "retrying", sendId: first.sendId }]);
    flushSync(() => retried.onSettled());
    expect(failedComposerSends(draftId)).toEqual([]);
  });

  it("sends a restored draft under a new identity when its comments changed, since the server answers a reused one with the first receipt", () => {
    addFileComment(bot.threadId, comment);
    render();
    enter();
    const [[first]] = fixture.dispatch.mock.calls;
    flushSync(() => first.onError());
    expect(container.querySelector("[data-file-comment-chip]")).not.toBeNull();
    enter();
    expect(fixture.dispatch.mock.calls[1]![0].sendId).toBe(first.sendId);
    flushSync(() => fixture.dispatch.mock.calls[1]![0].onError());
    flushSync(() => addFileComment(bot.threadId, { ...comment, quote: "Monday was quiet", note: "And Monday?" }));
    enter();
    expect(fixture.dispatch.mock.calls[2]![0].pointed).toHaveLength(2);
    expect(fixture.dispatch.mock.calls[2]![0].sendId).not.toBe(first.sendId);
  });

  it("commentOnlyAfterRetryUsesFreshBody", () => {
    restoreComposerDraft(draftId, { text: "old instruction", attachments: [] });
    render();
    enter();
    const first = fixture.dispatch.mock.calls[0]![0];
    flushSync(() => first.onError());
    enter();
    expect(fixture.dispatch.mock.calls[1]![0].sendId).toBe(first.sendId);
    flushSync(() => addFileComment(bot.threadId, comment));
    enter();
    expect(fixture.dispatch.mock.calls[2]![0].text).toBe("");
    expect(fixture.dispatch.mock.calls[2]![0].sendId).not.toBe(first.sendId);
  });

  it("changedCommentsInvalidateRetry", () => {
    restoreComposerDraft(draftId, { text: "old instruction", attachments: [] });
    render();
    enter();
    flushSync(() => fixture.dispatch.mock.calls[0]![0].onError());
    flushSync(() => {
      restoreComposerDraft(draftId, { text: "", attachments: [] });
      addFileComment(bot.threadId, comment);
    });
    enter();
    expect(fixture.dispatch.mock.calls[1]![0].text).toBe("");
    expect(fixture.dispatch.mock.calls[1]![0].sendId).not.toBe(fixture.dispatch.mock.calls[0]![0].sendId);
  });

  it("retryRetainsOriginalContext", () => {
    fixture.context = { cardId: "original-result", draftSql: "select 1" };
    openPage(bot.threadId, { appId: "original-page", rev: 1 });
    restoreComposerDraft(draftId, { text: "fix query", attachments: [] });
    render();
    enter();
    const first = fixture.dispatch.mock.calls[0]![0];
    flushSync(() => markDraftEdited(draftId));
    flushSync(() => first.onError());
    fixture.context = { cardId: "new-result", draftSql: "select 2" };
    openPage(bot.threadId, { appId: "new-page", rev: 2 });
    const retry = () => flushSync(() => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click());
    retry();
    const second = fixture.dispatch.mock.calls[1]![0];
    expect(second.dataContext).toEqual({ cardId: "original-result", draftSql: "select 1" });
    expect(second.openPage).toEqual({ appId: "original-page", rev: 1 });
    flushSync(() => second.onError());
    retry();
    expect(fixture.dispatch.mock.calls[2]![0].dataContext).toEqual(first.dataContext);
    expect(fixture.dispatch.mock.calls[2]![0].openPage).toEqual(first.openPage);
    flushSync(() => fixture.dispatch.mock.calls[2]![0].onSettled());
  });

  const group: Group = { id: "room", threadId: "room-thread", name: "Room", memberIds: [], defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: 0, messages: [] };
  const chip = { appId: "page", rev: 0, tag: "button", role: "button", text: "Old", selector: "button", html: "<button>Old</button>", title: "Page" };
  function Selection() { return createElement("output", null, usePointedChips(group.threadId).map((item) => item.text).join(",")); }
  const renderGroup = () => flushSync(() => root.render(createElement("div", null, createElement(Composer, { group }), createElement(Selection))));

  it.each([true, false])("groupRetryOwnsSelection edited=%s", (edited) => {
    const id = `group:${group.id}:${group.threadId}`;
    restoreComposerDraft(id, { text: "old request", attachments: [] });
    addPointedChip(group.threadId, chip);
    renderGroup();
    enter();
    const first = fixture.dispatch.mock.calls[0]![0];
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!)[first.sendId].pointed).toEqual(first.pointed);
    flushSync(() => { if (edited) markDraftEdited(id); addPointedChip(group.threadId, { ...chip, text: "New", selector: "input" }); });
    flushSync(() => first.onError());
    expect(container.querySelector("output")!.textContent).toBe("New");
    flushSync(() => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click());
    expect(first.pointed).toMatchObject([{ text: "Old" }]);
    expect(fixture.dispatch.mock.calls[1]![0].pointed).toEqual(first.pointed);
    flushSync(() => fixture.dispatch.mock.calls[1]![0].onSettled());
    expect(container.querySelector("output")!.textContent).toBe("New");
  });

  it("groupRestoreReturnsSelection", () => {
    restoreComposerDraft(`group:${group.id}:${group.threadId}`, { text: "old request", attachments: [] });
    addPointedChip(group.threadId, chip);
    renderGroup();
    enter();
    flushSync(() => fixture.dispatch.mock.calls[0]![0].onError());
    expect(container.querySelector("output")!.textContent).toBe("Old");
    enter();
    expect(fixture.dispatch.mock.calls[1]![0].pointed).toEqual(fixture.dispatch.mock.calls[0]![0].pointed);
  });

  it("still needs words to go with parts of a page", () => {
    addPointedChip(bot.threadId, { appId: "m-page", rev: 0, tag: "button", role: "button", text: "Choose Pro", selector: "main > button", html: "<button>Choose Pro</button>", title: "Pricing" });
    render();
    expect(container.querySelector("[data-composer-send]")).toBeNull();
    enter();
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });
});
