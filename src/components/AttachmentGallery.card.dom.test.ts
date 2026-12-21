// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { AttachedFilesCard } from "./AttachmentGallery";
import { TranscriptImageQueueProvider } from "./TranscriptImageQueue";

const beside = vi.hoisted(() => vi.fn(() => true));
vi.mock("./media-pane/open-media", () => ({ useMediaBesideChat: () => beside, useBesideFits: () => true }));

let host: HTMLElement, root: Root;
const picture = (index: number): Message => ({
  id: String(index), role: "bot", kind: "text", at: index, text: "",
  attachments: [{ kind: "image", path: "/store/123e4567-e89b-42d3-a456-42661417400" + index + ".png", mime: "image/png" }],
} as Message);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("opens each merged thumbnail with its own message and both neighboring pictures in the queue", async () => {
  const messages = [0, 1, 2, 3].map(picture);
  const threadId = "t";
  await act(async () => root.render(createElement(TranscriptImageQueueProvider, { threadId, messages },
    createElement(AttachedFilesCard, { threadId, messages: messages.slice(1, 3), eager: true }))));
  const thumbs = host.querySelectorAll("img");
  expect(thumbs).toHaveLength(2);
  for (const [index, thumb] of [...thumbs].entries()) {
    act(() => { thumb.dispatchEvent(new Event("load")); });
    const opener = thumb.closest<HTMLElement>("[role=button]")!;
    act(() => opener.click());
    expect(beside).toHaveBeenLastCalledWith(expect.objectContaining({
      message: { threadId, messageId: String(index + 1) }, initialIndex: index + 1,
      images: messages.map((m) => expect.objectContaining({ name: m.attachments![0]!.path.split("/").pop() })),
    }), opener, false);
  }
});

it("expands a grouped card only when focus reaches a hidden attachment and allows folding it again", () => {
  const messages = [1, 2, 3, 4, 5, 6, 7].map(picture);
  const draw = (messageId: string, nonce: number) => act(() => root.render(createElement(AttachedFilesCard, {
    threadId: "t", messages, focus: { messageId, nonce },
  })));
  draw("6", 1);
  expect(host.querySelectorAll("img")).toHaveLength(6);
  draw("7", 2);
  expect(host.querySelectorAll("img")).toHaveLength(7);
  act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded=true]")!.click());
  expect(host.querySelectorAll("img")).toHaveLength(6);
  draw("7", 3);
  expect(host.querySelectorAll("img")).toHaveLength(7);
});
