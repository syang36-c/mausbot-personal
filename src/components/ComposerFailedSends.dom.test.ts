// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { endCloudWork, setCloudWork } from "@/lib/cloud-work";
import {
  addCitationToDraft, beginFailedComposerRetry, changeDraftAttachmentPending, failedComposerSends,
  getDraft, getDraftAttachments, markDraftEdited, rememberFailedComposerSend, setDraft, useDraftAttachmentPending,
  useFailedComposerSends, useSendOnRequest,
} from "@/lib/drafts";
import { setLocale } from "@/lib/i18n";
import { ADVANCED_MODE_KEY } from "@/lib/interface-mode";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { ComposerDiscardProvider, ComposerFailedSends } from "./ComposerFailedSends";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root, id: string;
const dismiss = vi.fn(), send = vi.fn();
const message = { sendId: "one", text: "Hello", requestText: "Hello", threadId: "t" };
const button = (label: string) => [...document.querySelectorAll("button")].find((button) => button.textContent === label)!;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

function Composer({ draftId = id }: { draftId?: string }) {
  return createElement(ComposerDiscardProvider, null, createElement(Rows, { key: draftId, id: draftId }));
}

function Rows({ id }: { id: string }) {
  const pending = useDraftAttachmentPending(id);
  const requested = useSendOnRequest(id, send, !pending);
  return createElement(ComposerFailedSends, {
    draftId: id, failedSends: useFailedComposerSends(id), desktopAdvanced: true, waitingForUpload: pending && requested,
    onRetry: (row) => beginFailedComposerRetry(id, row), onDismiss: dismiss,
  });
}

beforeEach(({ task }) => {
  id = task.id;
  setLocale("en");
  localStorage.setItem(ADVANCED_MODE_KEY, "1");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  endCloudWork();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each(["edit", "cancel", "finish"])("handles a citation waiting for an upload on %s", (operation) => {
  const citation = { kind: "citation", version: 1, id: "c", quote: "the quote", size: 9,
    source: { ownerType: "bot", ownerId: "bot", threadId: "t", messageId: "m", start: 0, end: 9, prefix: "", suffix: "" } } as const;
  changeDraftAttachmentPending(id, true);
  act(() => root.render(createElement(Composer)));
  act(() => addCitationToDraft(id, citation, true));
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Sending when the upload finishes");
  expect(send).not.toHaveBeenCalled();
  if (operation === "edit") act(() => markDraftEdited(id));
  if (operation === "cancel") act(() => button("Cancel").click());
  if (operation !== "finish") expect(button("Cancel")).toBeUndefined();
  expect(getDraftAttachments(localStorage, id)).toEqual([citation]);
  act(() => changeDraftAttachmentPending(id, false));
  expect(send).toHaveBeenCalledTimes(operation === "finish" ? 1 : 0);
  expect(button("Cancel")).toBeUndefined();
});

it("copies the complete message without upload metadata and disables all actions during retry", async () => {
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  rememberFailedComposerSend(id, { ...message, status: "unconfirmed", requestText: 'Hello\n\n<pasted-text index="1">\nrest\n</pasted-text>\n\n<attached-file path="/tmp/file" name="file" />' });
  act(() => root.render(createElement(Composer)));
  expect(host.textContent).toContain("Delivery unconfirmed");
  await act(async () => button("Copy full text").click());
  expect(copy).toHaveBeenCalledWith("Hello\n\nrest");
  expect(button("Copied")).toBeTruthy();
  act(() => button("Retry").click());
  expect(button("Retrying…")).toBeTruthy();
  expect([...host.querySelectorAll("button")].map((node) => node.disabled)).toEqual([true, true, true]);
});

it("closes a restored notice without a discard action and leaves its draft intact", () => {
  setDraft(localStorage, id, message.text);
  rememberFailedComposerSend(id, { ...message, inBox: true, status: "unconfirmed" });
  act(() => root.render(createElement(Composer)));
  expect([...host.querySelectorAll("button")].map((node) => node.textContent)).toEqual(["Close notice"]);
  act(() => button("Close notice").click());
  expect(host.textContent).toBe("");
  expect(getDraft(localStorage, id)).toBe(message.text);
  expect(button("Undo")).toBeUndefined();
});

it("keeps discard deadlines and undo separate across composer remounts", () => {
  vi.useFakeTimers();
  const other = id + "-other";
  const first = rememberFailedComposerSend(id, { ...message, commentIds: ["file-comment"] });
  const second = rememberFailedComposerSend(other, { ...message, text: "Next", sendId: "two", threadId: "other" });
  const open = (draftId: string) => act(() => root.render(createElement(Composer, { draftId })));
  open(id);
  act(() => button("Discard").click());
  advance(1000);
  open(other);
  expect(button("Undo")).toBeTruthy();
  act(() => button("Discard").click());
  const undos = [...document.querySelectorAll("button")].filter((node) => node.textContent === "Undo");
  expect(undos).toHaveLength(2);
  act(() => undos[1]!.click());
  expect(host.textContent).toContain("Next");
  open(id);
  expect(host.textContent).not.toContain("Hello");
  open(other);
  advance(4999);
  expect(dismiss).not.toHaveBeenCalled();
  advance(1);
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(first);
  expect(failedComposerSends(other)).toEqual([second]);
  open(id);
  expect(failedComposerSends(id)).toEqual([]);
  expect(button("Undo")).toBeUndefined();
});

it("restores discarded messages in place and commits only after six visible seconds", () => {
  vi.useFakeTimers();
  const first = rememberFailedComposerSend(id, message);
  const second = rememberFailedComposerSend(id, { ...message, text: "Next", sendId: "two" });
  act(() => root.render(createElement(Composer)));
  act(() => button("Discard").click());
  expect(host.textContent).not.toContain("Hello");
  act(() => button("Discard").click());
  expect(host.textContent).not.toContain("Next");
  expect(document.body.textContent).toContain("Messages discarded (2)");
  advance(5999);
  act(() => button("Undo").click());
  expect(host.textContent).toMatch(/Hello.*Next/);
  expect(failedComposerSends(id)).toEqual([first, second]);
  expect(dismiss).not.toHaveBeenCalled();
  act(() => button("Discard").click());
  advance(6000);
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(first);
  expect(failedComposerSends(id)).toEqual([second]);
  expect(button("Undo")).toBeUndefined();
});

it("pauses undo for overlapping hover, keyboard focus and a hidden window, then uses the remaining time", () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  rememberFailedComposerSend(id, message);
  act(() => root.render(createElement(Composer)));
  act(() => button("Discard").click());
  advance(2100);
  const undo = button("Undo");
  const toast = undo.parentElement!;
  toast.dispatchEvent(new MouseEvent("mouseenter"));
  advance(6000);
  expect(undo.isConnected).toBe(true);
  undo.focus();
  toast.dispatchEvent(new MouseEvent("mouseleave"));
  advance(6000);
  expect(undo.isConnected).toBe(true);
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  undo.blur();
  advance(6000);
  expect(undo.isConnected).toBe(true);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  advance(3899);
  expect(undo.isConnected).toBe(true);
  advance(1);
  expect(undo.isConnected).toBe(false);
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it("shows cloud maintenance only on network send failures and keeps unrelated errors and unresolved rows afterwards", () => {
  const failure = { ...message, reason: "Failed to fetch" };
  rememberFailedComposerSend(id, failure);
  rememberFailedComposerSend(id, { ...failure, inBox: true, sendId: "two" });
  rememberFailedComposerSend(id, { ...message, reason: "Permission denied", sendId: "three" });
  act(() => root.render(createElement("div", null, createElement(Composer), createElement(ChatErrorBanner, { message: "Failed to fetch", onDismiss: dismiss }))));
  act(() => setCloudWork({ kind: "update", name: "Acme", since: Date.now(), until: Date.now() + 60_000 }));
  const calm = host.querySelectorAll("[data-chat-cloud-work]");
  expect(calm).toHaveLength(2);
  expect(calm[0]!.textContent).toContain("Updating Acme to the latest version");
  expect(calm[0]!.textContent).toContain("Retry when the Cloud is back");
  expect(calm[1]!.textContent).toContain("back in the message box");
  expect(calm[0]!.className).toContain("bg-panel text-ink-secondary");
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(2);
  expect(host.querySelector("details")?.textContent).toContain("Failed to fetch");
  act(() => endCloudWork());
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(4);
  expect(button("Retry")).toBeTruthy();
  expect(dismiss).not.toHaveBeenCalled();
});
