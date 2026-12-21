import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type EffectCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Server rendering never runs effects; keep them so a test can mount and unmount a hook as a thread switch does.
const effects = vi.hoisted(() => [] as EffectCallback[]);
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: (effect: EffectCallback) => { effects.push(effect); },
}));

import {
  appendComposerDraft,
  appendDraftAttachments,
  beginFailedComposerRetry,
  changeDraftAttachmentPending,
  draftRevision,
  failedComposerSends,
  forgetFailedComposerSend,
  forgetPendingSend,
  getDraft,
  getDraftAttachments,
  getDraftChannelMode,
  isDraftAttachmentPending,
  markDraftEdited,
  noteNewChatLanding,
  prependComposerDraft,
  recoverFailedComposerSend,
  recoverPendingSends,
  rememberPendingSend,
  rememberReplyDraft,
  replyDraft,
  replaceDraftAttachment,
  restoredSendId,
  restoredRequestText,
  setDraft,
  setDraftAttachments,
  setDraftChannelMode,
  takeRestoredSend,
  useComposerChannelMode,
  useDraft,
  useReplyDraft,
} from "./drafts";
import { citationAttachment, createCitationTextSelector } from "./citations";
import { composeMessage } from "./composer-attachments";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

const page = vi.hoisted(() => {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  return page;
});
const leavePage = () => page.dispatchEvent(new Event("pagehide"));
afterAll(() => { vi.unstubAllGlobals(); });

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
  Reflect.deleteProperty(globalThis, "sessionStorage");
});

function copyStorage(store: Storage): Storage {
  const copy = memoryStorage();
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index)!;
    copy.setItem(key, store.getItem(key)!);
  }
  return copy;
}

function renderedChannelMode(id: string): string {
  function Mode() {
    const [mode] = useComposerChannelMode(id);
    return createElement("span", null, mode);
  }
  return renderToStaticMarkup(createElement(Mode));
}

describe("channel draft delivery mode", () => {
  it("keeps the exact request paired with a failed send until the person edits", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:data-retry:task";
    const requestText = 'Fix this\n<attached-file path="/tmp/orders.csv" name="orders.csv" />';
    const sent = { draftId, revision: draftRevision(draftId), sendId: "data-retry-send", threadId: "task", text: "Fix this", requestText, attachments: [] };
    expect(recoverFailedComposerSend(sent)).toBe("restored");
    expect(restoredSendId(draftId)).toBe(sent.sendId);
    expect(restoredRequestText(draftId)).toBe(requestText);
    const changedView = 'Fix this\n<attached-file path="/tmp/people.csv" name="people.csv" />';
    expect(restoredRequestText(draftId) ?? changedView).toBe(requestText);
    const persisted = JSON.parse(store.getItem("omb-draft-send-ids")!)[draftId];
    expect(persisted).toEqual({ sendId: sent.sendId, requestText });
    store.setItem("omb-draft-send-ids", JSON.stringify({ "bot:restarted:task": persisted, "bot:legacy:task": "legacy-id" }));
    expect(restoredRequestText("bot:restarted:task")).toBe(requestText);
    expect(restoredSendId("bot:legacy:task")).toBe("legacy-id");
    expect(restoredRequestText("bot:legacy:task")).toBeUndefined();
    markDraftEdited(draftId);
    expect(restoredSendId(draftId)).toBeUndefined();
    expect(restoredRequestText(draftId) ?? changedView).toBe(changedView);
  });

  it("says beside its draft why a send went back into the message box, until the person edits it", () => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
    const draftId = "bot:unsent-reason:task";
    const sent = { draftId, revision: draftRevision(draftId), sendId: "unsent-reason-send", threadId: "task", text: "Hello", requestText: "Hello", attachments: [] };
    expect(recoverFailedComposerSend(sent, false, "Failed to fetch")).toBe("restored");
    expect(failedComposerSends(draftId)).toMatchObject([{ text: "Hello", reason: "Failed to fetch", inBox: true }]);
    markDraftEdited(draftId);
    expect(failedComposerSends(draftId)).toEqual([]);
    expect(recoverFailedComposerSend({ ...sent, revision: -1 }, false, "Failed to fetch")).toBe("outbox");
    expect(failedComposerSends(draftId)).toMatchObject([{ text: "Hello", reason: "Failed to fetch" }]);
    expect(failedComposerSends(draftId)[0]?.inBox).toBeUndefined();
  });

  it("keeps a failed outbox send's original request when a newer draft exists", () => {
    const draftId = "bot:data-outbox:task";
    const revision = draftRevision(draftId);
    const requestText = 'Fix this\n<attached-file path="/tmp/orders.csv" name="orders.csv" />';
    markDraftEdited(draftId);
    expect(recoverFailedComposerSend({ draftId, revision, sendId: "data-outbox-send", threadId: "task", text: "Fix this", requestText, attachments: [] })).toBe("outbox");
    expect(failedComposerSends(draftId)[0]?.requestText).toBe(requestText);
  });

  it("keeps what a failed send pointed at with its Retry, and sends it beside an untouched draft when its picks no longer fit back", () => {
    const draftId = "bot:pointed-outbox:task";
    const pointed = [{ kind: "browser" as const, what: "area" as const, pageUrl: "https://example.com/", title: "", viewport: { width: 800, height: 600 }, rect: { x: 0, y: 0, width: 10, height: 10 }, picture: "example.com-area-0a1b2c3d.png" }];
    const sent = { draftId, revision: draftRevision(draftId), sendId: "pointed-send", threadId: "task", text: "Here", requestText: "Here", attachments: [], pointed };
    expect(recoverFailedComposerSend(sent, true)).toBe("outbox");
    expect(failedComposerSends(draftId)[0]?.pointed).toEqual(pointed);
  });

  it("keeps a failed outbox send's choice of how it meets the running turn", () => {
    const draftId = "bot:follow-up-outbox:task";
    const revision = draftRevision(draftId);
    markDraftEdited(draftId);
    expect(recoverFailedComposerSend({ draftId, revision, sendId: "follow-up-outbox-send", threadId: "task", text: "later", requestText: "later", attachments: [], followUp: "queue" })).toBe("outbox");
    expect(failedComposerSends(draftId)[0]?.followUp).toBe("queue");
  });

  it("restores goal intent on remount and from persisted storage after restart", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:goal:task-a";
    setDraft(store, draftId, "Finish the release");
    setDraftChannelMode(store, draftId, "goal");

    expect(renderedChannelMode(draftId)).toBe("<span>goal</span>");
    expect(renderedChannelMode("group:goal:task-b")).toBe("<span>chat</span>");
    expect(renderedChannelMode(draftId)).toBe("<span>goal</span>");

    leavePage();
    const restarted = copyStorage(store);
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: restarted });
    expect(renderedChannelMode(draftId)).toBe("<span>goal</span>");
    expect(getDraft(restarted, draftId)).toBe("Finish the release");
  });

  it("keeps legacy drafts intact and defaults missing or invalid modes to chat", () => {
    const store = memoryStorage();
    const draftId = "group:legacy:task";
    store.setItem("omb-drafts", JSON.stringify({ [draftId]: "/goal existing typed goal" }));
    store.setItem("omb-draft-channel-modes", JSON.stringify({ "group:invalid:task": "unexpected" }));
    expect(getDraftChannelMode(store, draftId)).toBe("chat");
    expect(getDraftChannelMode(store, "group:invalid:task")).toBe("chat");
    expect(getDraft(store, draftId)).toBe("/goal existing typed goal");
  });

  it("restores a failed goal send after its original composer unmounted", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:failed-goal:task";
    setDraft(store, draftId, "Finish the release");
    setDraftChannelMode(store, draftId, "goal");
    const sent = {
      draftId,
      revision: draftRevision(draftId),
      sendId: "failed-goal-send",
      threadId: "task",
      text: "Finish the release",
      requestText: "Finish the release",
      attachments: [],
      channelMode: "goal" as const,
    };
    setDraft(store, draftId, "");
    setDraftChannelMode(store, draftId, "chat");
    expect(renderedChannelMode(draftId)).toBe("<span>chat</span>");

    expect(recoverFailedComposerSend(sent)).toBe("restored");
    expect(renderedChannelMode(draftId)).toBe("<span>goal</span>");
    expect(getDraft(store, draftId)).toBe(sent.text);
    expect(restoredSendId(draftId)).toBe(sent.sendId);
  });

  it("keeps a newer chat draft when an older goal send fails", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:older-goal:task";
    const revision = draftRevision(draftId);
    markDraftEdited(draftId);
    setDraft(store, draftId, "Just discuss it first");
    setDraftChannelMode(store, draftId, "chat");

    expect(recoverFailedComposerSend({
      draftId,
      revision,
      sendId: "older-goal-send",
      threadId: "task",
      text: "Finish the release",
      requestText: "Finish the release",
      attachments: [],
      channelMode: "goal",
    })).toBe("outbox");
    expect(renderedChannelMode(draftId)).toBe("<span>chat</span>");
    expect(getDraft(store, draftId)).toBe("Just discuss it first");
    expect(failedComposerSends(draftId)).toEqual([
      expect.objectContaining({ channelMode: "goal", sendId: "older-goal-send" }),
    ]);
  });

  it("keeps mode in memory when storage rejects writes and clears it after send", () => {
    const store: Storage = {
      ...memoryStorage(),
      setItem: () => { throw new DOMException("quota exceeded", "QuotaExceededError"); },
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:quota-mode:task";
    setDraftChannelMode(store, draftId, "goal");
    expect(renderedChannelMode(draftId)).toBe("<span>goal</span>");
    setDraftChannelMode(store, draftId, "chat");
    expect(renderedChannelMode(draftId)).toBe("<span>chat</span>");
  });
});

describe("durable attachment completion", () => {
  it("isolates persisted citation drafts and keeps an older failed citation send out of a newer draft", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:citations:thread-a";
    const otherDraftId = "bot:citations:thread-b";
    const citation = citationAttachment(
      { ownerType: "bot", ownerId: "citations", threadId: "thread-a", messageId: "source-1" },
      createCitationTextSelector("before selected after", 7, 15)!,
      "old note",
    );
    setDraftAttachments(store, draftId, [citation]);
    expect(getDraftAttachments(store, draftId)).toEqual([citation]);
    expect(getDraftAttachments(store, otherDraftId)).toEqual([]);

    const revision = draftRevision(draftId);
    markDraftEdited(draftId);
    setDraft(store, draftId, "newer words");
    setDraftAttachments(store, draftId, []);
    expect(recoverFailedComposerSend({
      draftId,
      revision,
      sendId: "citation-send",
      threadId: "thread-a",
      text: "",
      requestText: composeMessage("", [citation]),
      attachments: [citation],
    })).toBe("outbox");
    expect(getDraft(store, draftId)).toBe("newer words");
    expect(getDraftAttachments(store, draftId)).toEqual([]);
    expect(failedComposerSends(draftId)).toEqual([expect.objectContaining({ sendId: "citation-send" })]);
  });

  it("keeps blob previews in memory but never writes them into durable storage", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:preview:thread-preview";
    setDraftAttachments(store, draftId, [
      {
        kind: "image",
        id: "uploading",
        path: "",
        name: "uploading.png",
        size: 3,
        mime: "image/png",
        previewUrl: "blob:uploading",
        uploading: true,
      },
      {
        kind: "image",
        id: "ready",
        path: "/private/attachments/ready.png",
        name: "ready.png",
        size: 4,
        mime: "image/png",
        previewUrl: "blob:ready",
      },
    ]);

    expect(getDraftAttachments(store, draftId)).toHaveLength(2);
    expect(JSON.parse(store.getItem("omb-draft-attachments") ?? "{}")[draftId]).toEqual([
      {
        kind: "image",
        id: "ready",
        path: "/private/attachments/ready.png",
        name: "ready.png",
        size: 4,
        mime: "image/png",
      },
    ]);
  });

  it("replaces a pending image after navigation without appending a duplicate", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:replace:thread-replace";
    setDraftAttachments(store, draftId, [{
      kind: "image",
      id: "same-image",
      path: "",
      name: "photo.png",
      size: 3,
      mime: "image/png",
      previewUrl: "blob:photo",
      uploading: true,
    }]);

    expect(replaceDraftAttachment(draftId, "same-image", {
      kind: "image",
      id: "same-image",
      path: "/private/attachments/photo.png",
      name: "photo.png",
      size: 3,
      mime: "image/png",
      previewUrl: "blob:photo",
    })).toBe(true);
    expect(getDraftAttachments(store, draftId)).toEqual([
      expect.objectContaining({ id: "same-image", path: "/private/attachments/photo.png" }),
    ]);
    expect(replaceDraftAttachment(draftId, "missing", null)).toBe(false);
  });

  it("appends to the keyed draft without a mounted React state updater", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    appendDraftAttachments("bot:a:thread-a", [{
      kind: "file",
      id: "file-1",
      path: "/private/attachments/file.pdf",
      name: "file.pdf",
      size: 42,
    }]);
    expect(getDraftAttachments(store, "bot:a:thread-a")).toHaveLength(1);
    expect(getDraftAttachments(store, "bot:b:thread-b")).toEqual([]);
  });

  it("merges with the live in-memory draft when storage rejects writes", () => {
    const readable = memoryStorage();
    const store: Storage = {
      ...readable,
      setItem: () => { throw new DOMException("quota exceeded", "QuotaExceededError"); },
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:quota:thread-quota";
    setDraft(store, draftId, "keep this text");
    setDraftAttachments(store, draftId, [{
      kind: "file",
      id: "existing",
      path: "/private/attachments/existing.pdf",
      name: "existing.pdf",
      size: 10,
    }]);

    appendDraftAttachments(draftId, [{
      kind: "file",
      id: "late",
      path: "/private/attachments/late.pdf",
      name: "late.pdf",
      size: 20,
    }]);

    expect(getDraft(store, draftId)).toBe("keep this text");
    expect(getDraftAttachments(store, draftId).map((attachment) => attachment.id))
      .toEqual(["existing", "late"]);
  });

  it("keeps concurrent pending uploads scoped to their originating draft", () => {
    changeDraftAttachmentPending("bot:pending:a", true);
    changeDraftAttachmentPending("bot:pending:a", true);
    changeDraftAttachmentPending("bot:pending:b", true);
    expect(isDraftAttachmentPending("bot:pending:a")).toBe(true);
    expect(isDraftAttachmentPending("bot:pending:b")).toBe(true);

    changeDraftAttachmentPending("bot:pending:a", false);
    changeDraftAttachmentPending("bot:pending:a", false);
    changeDraftAttachmentPending("bot:pending:a", false);
    changeDraftAttachmentPending("bot:pending:b", false);
    expect(isDraftAttachmentPending("bot:pending:a")).toBe(false);
    expect(isDraftAttachmentPending("bot:pending:b")).toBe(false);

    changeDraftAttachmentPending("bot:pending:a", true);
    expect(isDraftAttachmentPending("bot:pending:a")).toBe(true);
    changeDraftAttachmentPending("bot:pending:a", false);
    expect(isDraftAttachmentPending("bot:pending:a")).toBe(false);
  });
});

describe("appendComposerDraft", () => {
  const prompt = "Create a verification skill from the run below.\n\n✓ doctor — pnpm control:omb doctor\n\n";

  it("puts the text into an empty draft exactly as given", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:save:thread-empty";
    const revision = draftRevision(draftId);
    appendComposerDraft(draftId, prompt);
    expect(getDraft(store, draftId)).toBe(prompt);
    leavePage();
    expect(JSON.parse(store.getItem("omb-drafts") ?? "{}")[draftId]).toBe(prompt);
    expect(draftRevision(draftId)).toBe(revision + 1);
  });

  it("appends after a blank line and never replaces what the person typed", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:save:thread-typed";
    setDraft(store, draftId, "Keep the doctor step first.");
    appendComposerDraft(draftId, prompt);
    expect(getDraft(store, draftId)).toBe(`Keep the doctor step first.\n\n${prompt}`);
  });

  it("leaves attachments and the channel mode as they were", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:save:thread-attached";
    const attachment = { kind: "file" as const, id: "file-1", path: "/private/attachments/log.txt", name: "log.txt", size: 12 };
    setDraftAttachments(store, draftId, [attachment]);
    setDraftChannelMode(store, draftId, "goal");
    appendComposerDraft(draftId, prompt);
    expect(getDraft(store, draftId)).toBe(prompt);
    expect(getDraftAttachments(store, draftId)).toEqual([attachment]);
    expect(getDraftChannelMode(store, draftId)).toBe("goal");
  });
});

describe("prependComposerDraft", () => {
  it("puts a queued message into an empty draft and marks it edited", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:edit-queued:empty";
    const revision = draftRevision(draftId);
    prependComposerDraft(draftId, "actually stop at 10");
    expect(getDraft(store, draftId)).toBe("actually stop at 10");
    expect(draftRevision(draftId)).toBe(revision + 1);
  });

  it("leads with the queued words and keeps what the person already typed below", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:edit-queued:typed";
    setDraft(store, draftId, "and use the smaller model");
    prependComposerDraft(draftId, "actually stop at 10");
    expect(getDraft(store, draftId)).toBe("actually stop at 10\n\nand use the smaller model");
  });

  it("treats a whitespace-only draft as empty and leaves attachments alone", () => {
    const store = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "group:edit-queued:attached";
    const attachment = { kind: "file" as const, id: "file-1", path: "/private/attachments/log.txt", name: "log.txt", size: 12 };
    setDraft(store, draftId, "  \n");
    setDraftAttachments(store, draftId, [attachment]);
    prependComposerDraft(draftId, "check the log");
    expect(getDraft(store, draftId)).toBe("check the log");
    expect(getDraftAttachments(store, draftId)).toEqual([attachment]);
  });
});

describe("saving typed drafts", () => {
  function countedStorage() {
    const store = memoryStorage();
    const writes: string[] = [];
    const counted: Storage = {
      ...store,
      key: store.key,
      get length() { return store.length; },
      setItem: (key, value) => {
        if (key === "omb-drafts") writes.push(value);
        store.setItem(key, value);
      },
    };
    return { store: counted, writes };
  }

  function mountDraft(id: string) {
    effects.length = 0;
    let setText: (next: string) => void = () => {};
    function Draft() {
      [, setText] = useDraft(id);
      return null;
    }
    renderToStaticMarkup(createElement(Draft));
    const cleanups = effects.map((effect) => effect());
    return {
      type: (text: string) => setText(text),
      unmount: () => { for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup(); },
    };
  }

  beforeEach(() => {
    leavePage();
    vi.useFakeTimers();
  });
  afterEach(() => {
    leavePage();
    vi.useRealTimers();
  });

  it("writes storage once when typing pauses, not on every keystroke", () => {
    const { store, writes } = countedStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const draftId = "bot:typing:thread";
    const composer = mountDraft(draftId);
    let text = "";
    for (let key = 0; key < 20; key += 1) {
      text += "x";
      composer.type(text);
      vi.advanceTimersByTime(100);
    }
    expect(writes).toHaveLength(0);
    expect(getDraft(store, draftId)).toBe(text);

    vi.advanceTimersByTime(400);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0])[draftId]).toBe(text);
    expect(getDraft(copyStorage(store), draftId)).toBe(text);
    composer.unmount();
  });

  it("saves at once when the window loses focus or the page closes, and only what changed", () => {
    for (const event of ["blur", "pagehide"]) {
      const { store, writes } = countedStorage();
      const draftId = `bot:${event}:thread`;
      setDraft(store, draftId, "half a thought");
      page.dispatchEvent(new Event(event));
      expect(writes).toHaveLength(1);
      expect(JSON.parse(writes[0])[draftId]).toBe("half a thought");
      vi.advanceTimersByTime(1_000);
      page.dispatchEvent(new Event(event));
      expect(writes).toHaveLength(1);
    }
  });

  it("saves at once when the composer switches to another thread", () => {
    const { store, writes } = countedStorage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
    const composer = mountDraft("bot:switch:thread-a");
    composer.type("for thread a");
    expect(writes).toHaveLength(0);
    composer.unmount();
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0])["bot:switch:thread-a"]).toBe("for thread a");
  });

  it("keeps a draft unsaved after a failed write and saves it on the next try", () => {
    const { store, writes } = countedStorage();
    const accepting = store.setItem;
    let full = true;
    store.setItem = (key, value) => {
      if (full) throw new DOMException("quota exceeded", "QuotaExceededError");
      accepting(key, value);
    };
    setDraft(store, "bot:quota-retry:thread", "still on screen");
    leavePage();
    expect(writes).toHaveLength(0);
    full = false;
    page.dispatchEvent(new Event("blur"));
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0])["bot:quota-retry:thread"]).toBe("still on screen");
  });

  it("keeps drafts another window saved and drops an emptied one", () => {
    const { store, writes } = countedStorage();
    store.setItem("omb-drafts", JSON.stringify({ "bot:other-window:thread": "theirs", "bot:sent:thread": "old" }));
    writes.length = 0;
    setDraft(store, "bot:sent:thread", "");
    leavePage();
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0])).toEqual({ "bot:other-window:thread": "theirs" });
  });
});

describe("a send still unanswered when the page reloads", () => {
  const sent = (draftId: string, sendId: string) => ({ draftId, revision: draftRevision(draftId), sendId, threadId: "task", text: "Draft the plan", requestText: "Draft the plan", attachments: [] });

  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: memoryStorage() });
  });

  it("goes back into its message box with the same identity, so the person does not write it again", () => {
    const draftId = "bot:reloaded:task";
    rememberPendingSend(sent(draftId, "reloaded-send"));
    rememberPendingSend(sent("bot:answered:task", "answered-send"));
    forgetPendingSend("answered-send");
    setDraft(localStorage, draftId, "");
    recoverPendingSends();
    expect(getDraft(localStorage, draftId)).toBe("Draft the plan");
    expect(restoredSendId(draftId)).toBe("reloaded-send");
    expect(failedComposerSends(draftId)).toMatchObject([{ inBox: true, status: "unconfirmed" }]);
    expect(getDraft(localStorage, "bot:answered:task")).toBe("");
    setDraft(localStorage, "bot:reloaded:task", "");
    recoverPendingSends();
    expect(getDraft(localStorage, draftId)).toBe("");
  });

  const file = { kind: "file" as const, id: "f", path: "/tmp/B.txt", name: "B.txt", size: 1 };

  it("recovers the first send in its created conversation after a reload before the receipt", async () => {
    const blank = "bot:new:new-chat-new", made = "bot:new:made";
    rememberPendingSend({ ...sent(blank, "first-in-new"), threadId: "new-chat-new" });
    noteNewChatLanding("first-in-new", "made");
    vi.resetModules();
    const reloaded = await import("./drafts");
    expect(reloaded.restoredSendId(made)).toBe("first-in-new");
    expect(reloaded.getDraft(localStorage, made)).toBe("Draft the plan");
    expect(reloaded.getDraft(localStorage, blank)).toBe("");
    expect(reloaded.failedComposerSends(made)).toMatchObject([{ threadId: "made", inBox: true }]);
  });

  it("shows an unloaded reply from the pending snapshot and retains its target with the retry identity", () => {
    const id = "bot:reply:old-history", threadId = "old-history";
    const reply = { id: "old", at: 1, role: "bot" as const, kind: "text" as const, text: "Earlier question" };
    rememberPendingSend({ ...sent(id, "answer"), threadId, replyToId: reply.id, reply });
    recoverPendingSends();
    function Target() {
      return useReplyDraft<typeof reply>(threadId, id, []).replyTo?.text;
    }
    expect(renderToStaticMarkup(createElement(Target))).toBe("Earlier question");
    expect(takeRestoredSend(id, [])).toMatchObject({ sendId: "answer", replyToId: "old" });
  });

  it("moves a failed retry from a placeholder to its created thread without replacing newer text", () => {
    const id = "group:launch:feed-launch", made = "group:launch:real";
    const original = { ...sent(id, "retry-first"), threadId: "feed-launch" };
    recoverFailedComposerSend(original, true);
    const callbacks = beginFailedComposerRetry(id, failedComposerSends(id)[0]!)!;
    noteNewChatLanding(original.sendId, "real");
    setDraft(localStorage, made, "Newer");
    callbacks.onError("offline");
    callbacks.onSettled();
    expect(failedComposerSends(id)).toEqual([]);
    expect(failedComposerSends(made)).toMatchObject([{ sendId: original.sendId, threadId: "real", reason: "offline" }]);
    expect(getDraft(localStorage, made)).toBe("Newer");
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!)).toEqual({});
  });

  it.each(["text", "attachment", "reply", "goal"])("preserves a newer draft with only %s", (kind) => {
    const id = "bot:occupied:" + kind;
    const original = { ...sent(id, "old"), threadId: kind, replyToId: "old-reply", requestText: "exact body" };
    rememberPendingSend(original);
    if (kind === "text") setDraft(localStorage, id, "B");
    if (kind === "attachment") setDraftAttachments(localStorage, id, [file]);
    if (kind === "reply") rememberReplyDraft(kind, "new-reply");
    if (kind === "goal") setDraftChannelMode(localStorage, id, "goal");
    leavePage();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: copyStorage(localStorage) });
    recoverPendingSends();
    expect(getDraft(localStorage, id)).toBe(kind === "text" ? "B" : "");
    expect(getDraftAttachments(localStorage, id)).toEqual(kind === "attachment" ? [file] : []);
    expect(replyDraft(kind)).toBe(kind === "reply" ? "new-reply" : undefined);
    expect(getDraftChannelMode(localStorage, id)).toBe(kind === "goal" ? "goal" : "chat");
    expect(restoredSendId(id)).toBeUndefined();
    expect(failedComposerSends(id)).toMatchObject([{ status: "unconfirmed", sendId: "old", requestText: "exact body", replyToId: "old-reply" }]);
    expect(failedComposerSends(id)[0]!.inBox).toBeUndefined();
  });

  it("keeps multiple unanswered messages in order across reloads and restores a lone reply in another chat", async () => {
    const id = "bot:many:task", other = "bot:other:task-b";
    rememberPendingSend(sent(id, "first"));
    rememberPendingSend({ ...sent(other, "other"), threadId: "task-b", replyToId: "quoted" });
    rememberPendingSend({ ...sent(id, "second"), text: "Next", requestText: "Next body", attachments: [file] });
    recoverPendingSends();
    expect(getDraft(localStorage, id)).toBe("");
    expect(replyDraft("task-b")).toBe("quoted");
    expect(restoredSendId(other)).toBe("other");
    const rows = failedComposerSends(id);
    expect(rows).toMatchObject([{ sendId: "first", requestText: "Draft the plan" }, { sendId: "second", requestText: "Next body", attachments: [file] }]);
    expect(rows.every((row) => row.status === "unconfirmed" && !row.inBox)).toBe(true);
    recoverPendingSends();
    expect(failedComposerSends(id)).toEqual(rows);
    vi.resetModules();
    const reloaded = await import("./drafts");
    expect(reloaded.failedComposerSends(id).map((row) => row.sendId)).toEqual(["first", "second"]);
    forgetFailedComposerSend(id, rows[0]!.id);
    expect(Object.keys(JSON.parse(sessionStorage.getItem("omb-pending-sends")!))).toEqual(["second"]);
  });

  it("tracks a retry by identity until confirmation and updates failures in place", () => {
    const id = "bot:retry:task";
    const original = { ...sent(id, "retry"), attachments: [file], requestText: "original body", mentions: ["agent"], followUp: "queue" as const };
    recoverFailedComposerSend(original, true, "first refusal");
    recoverFailedComposerSend(sent(id, "later"), true);
    const [first, later] = failedComposerSends(id);
    const callbacks = beginFailedComposerRetry(id, first!)!;
    expect(beginFailedComposerRetry(id, first!)).toBeUndefined();
    expect(failedComposerSends(id)).toMatchObject([{ id: first!.id, status: "retrying" }, later!]);
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!).retry).toMatchObject(original);
    callbacks.onError("new refusal");
    callbacks.onSettled();
    expect(failedComposerSends(id)).toMatchObject([{ id: first!.id, reason: "new refusal" }, later!]);
    expect(failedComposerSends(id)[0]!.status).toBeUndefined();
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!)).toEqual({});
    const again = beginFailedComposerRetry(id, failedComposerSends(id)[0]!)!;
    again.onSettled();
    expect(failedComposerSends(id)).toEqual([later]);
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!)).toEqual({});
  });
});


describe("a reply chosen for a draft", () => {
  it("is still chosen after the page reloads, until the message is sent or the reply dropped", async () => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memoryStorage() });
    const { rememberReplyDraft } = await import("./drafts");
    rememberReplyDraft("task-a", "message-1");
    rememberReplyDraft("task-b", "message-2");
    vi.resetModules();
    const reloaded = await import("./drafts");
    expect(reloaded.replyDraft("task-a")).toBe("message-1");
    reloaded.clearReplyDraft("task-a");
    vi.resetModules();
    const again = await import("./drafts");
    expect(again.replyDraft("task-a")).toBeUndefined();
    expect(again.replyDraft("task-b")).toBe("message-2");
  });
});
