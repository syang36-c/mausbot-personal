// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as mode from "@/lib/interface-mode";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import { UnifiedTranscriptView } from "./UnifiedTranscriptView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api: apiMock }));

const agent = (id: string, attention: ExternalAgentRecord["attention"] = "idle"): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "shell", title: id, attention,
  updatedAt: "2026-12-20T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  apiMock.mockReset();
  store.dispatch.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const store = { state: { ...initialState } as AppState, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };
const show = (id: string, onSendMessage: (text: string) => Promise<void> | void = vi.fn(), steps: ExternalAgentStep[] = [], attention?: ExternalAgentRecord["attention"]) =>
  act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, { agent: agent(id, attention), steps, onSendMessage }))));
const box = () => host.querySelector("textarea")!;
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

it.each([["true", "auto"], ["false", "smooth"]])("uses the chat column and respects reduced motion %s on jump to latest", (reduced, behavior) => {
  const advanced = vi.spyOn(mode, "useAdvancedMode").mockReturnValue(true);
  document.documentElement.dataset.reducedMotion = reduced;
  try {
    show("agent-text");
    expect(box().closest("[data-advanced-composer]")).not.toBeNull();
    const scroller = host.querySelector(".chat-column.w-full")!.parentElement!;
    Object.defineProperty(scroller, "scrollHeight", { value: 1200 });
    const scroll = vi.spyOn(scroller, "scrollTo");
    act(() => { scroller.dispatchEvent(new Event("scroll")); });
    act(() => host.querySelector<HTMLButtonElement>("button.-top-10")!.click());
    expect(scroll).toHaveBeenCalledWith({ top: 1200, behavior });
  } finally {
    delete document.documentElement.dataset.reducedMotion;
    advanced.mockRestore();
  }
});

it("keeps an unsent draft with its own agent when the pane shows another one", () => {
  show("a");
  type("for A");
  show("b");
  expect(box().value).toBe("");
  show("a");
  expect(box().value).toBe("for A");
});

it("clears the composer as soon as a message is sent, so text typed while it settles is kept and the old text is not sent twice", async () => {
  let settle = () => {};
  const send = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
  show("a", send);
  type("first");
  enter();
  expect(box().value).toBe("");
  enter();
  type("second");
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => { settle(); });
  expect(box().value).toBe("second");
});

it("puts a message back in the composer when its send fails", async () => {
  show("a", () => Promise.reject(new Error("offline")));
  type("first");
  enter();
  await act(async () => {});
  expect(box().value).toBe("first");
});

const said = (index: number, content: string, extra: Partial<ExternalAgentStep> = {}): ExternalAgentStep => ({ index, role: "user", summary: content, content, ...extra });
const bubbles = () => [...host.querySelectorAll('[data-look="user-bubble"]')].map((el) => el.querySelector(".chat-text")?.textContent ?? "");
const waiting = () => host.querySelectorAll("[data-unread]").length;
const send = async (text: string) => { type(text); enter(); await act(async () => {}); };

it("shows a sent message at once, marked unread until the conversation records it, and only once after that", async () => {
  const past = [said(0, "继续")];
  show("sent-1", vi.fn(), past, "working");
  type("继续");
  enter();
  expect(bubbles()).toEqual(["继续", "继续"]);
  expect(waiting()).toBe(1);
  await act(async () => {});
  show("sent-1", vi.fn(), past, "working");
  expect(waiting()).toBe(1);
  show("sent-1", vi.fn(), [...past, { index: 1, role: "assistant", summary: "ok", content: "ok" }, said(2, "继续")], "working");
  expect(bubbles()).toEqual(["继续", "继续"]);
  expect(waiting()).toBe(0);
});

it("shows the same words sent twice as two messages while neither, one and both are recorded", async () => {
  show("sent-2", vi.fn(), [], "working");
  await send("好");
  await send("好");
  expect([bubbles(), waiting()]).toEqual([["好", "好"], 2]);
  expect(host.querySelector('[data-look="user-bubble"] .grid')).toBeNull();
  show("sent-2", vi.fn(), [said(0, "好")], "working");
  expect([bubbles(), waiting()]).toEqual([["好", "好"], 1]);
  show("sent-2", vi.fn(), [said(0, "好")], "working");
  expect([bubbles(), waiting()]).toEqual([["好", "好"], 1]);
  show("sent-2", vi.fn(), [said(0, "好"), said(1, "好")], "working");
  expect([bubbles(), waiting()]).toEqual([["好", "好"], 0]);
});

it("keeps an unread message with its terminal when the pane shows another one and comes back", async () => {
  show("sent-3", vi.fn(), [], "working");
  await send("等一下");
  show("sent-other");
  expect(bubbles()).toEqual([]);
  show("sent-3", vi.fn(), [], "working");
  expect([bubbles(), waiting()]).toEqual([["等一下"], 1]);
});

it("matches a long message the program recorded inside its paste wrapper", async () => {
  show("sent-4", vi.fn(), [], "working");
  await send("第一行\n第二行");
  show("sent-4", vi.fn(), [said(0, '<pasted_content id="553c">\n第一行\n第二行\n</pasted_content id="553c">')], "working");
  expect([bubbles(), waiting()]).toEqual([["第一行\n第二行"], 0]);
});

it("follows the conversation when it starts over", async () => {
  show("sent-5", vi.fn(), [said(40, "旧的")], "working");
  await send("/clear");
  show("sent-5", vi.fn(), [said(0, "/clear")]);
  expect([bubbles(), waiting()]).toEqual([["/clear"], 0]);
});

it("drops the bubble of an answer to a prompt and of a command run at rest, which no conversation records", async () => {
  show("sent-6", vi.fn(), [], "blocked");
  await send("1");
  expect(bubbles()).toEqual([]);
  show("sent-6");
  await send("/status");
  expect(bubbles()).toEqual([]);
});

it("takes the bubble back when the send fails, and keeps what was typed since", async () => {
  let fail = () => {};
  show("sent-7", () => new Promise<void>((_, reject) => { fail = () => reject(new Error("offline")); }));
  type("first");
  enter();
  expect(bubbles()).toEqual(["first"]);
  type("second");
  show("sent-other");
  await act(async () => { fail(); });
  show("sent-7");
  expect(bubbles()).toEqual([]);
  expect(box().value).toBe("first\nsecond");
});

const picture = (name = "shot.png") => new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
const give = (kind: "paste" | "drop", files: File[]) => act(async () => {
  const event = new Event(kind, { bubbles: true, cancelable: true });
  const data = { types: ["Files"], files, items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })), getData: () => "" };
  Object.defineProperty(event, kind === "paste" ? "clipboardData" : "dataTransfer", { value: data });
  box().dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});
const thumbs = () => host.querySelectorAll('form img').length;
const submit = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const STAGED = "/tmp/openmausbot-clipboard/paste-1798185691561-b7eab1a0.png";
const rawUrl = (path: string) => `/api/external-agents/fs/raw?cwd=&path=${encodeURIComponent(path)}&machine=wsl`;
const bubbleImages = () => [...host.querySelectorAll<HTMLImageElement>('[data-look="user-bubble"] img')].map((img) => img.getAttribute("src")!.replace(/^https?:\/\/[^/]+/, ""));

it.each(["paste", "drop"] as const)("takes a picture by %s, waits for its upload, and sends its path with the words", async (kind) => {
  let staged: (result: object) => void = () => {};
  apiMock.mockReturnValue(new Promise((resolve) => { staged = resolve; }));
  const sent = vi.fn();
  const id = `image-${kind}`;
  show(id, sent, [], "working");
  const scroller = host.querySelector<HTMLElement>(".overflow-y-auto")!;
  Object.defineProperty(scroller, "scrollHeight", { value: 900 });
  await give(kind, [picture()]);
  expect([thumbs(), scroller.scrollTop]).toEqual([1, 900]);
  expect(apiMock).toHaveBeenCalledWith(`/api/external-agents/${id}/paste-image`, expect.objectContaining({
    method: "POST", body: JSON.stringify({ mimeType: "image/png", dataBase64: "iVBORw==", fileName: "shot.png" }),
  }));
  type("看这个");
  expect(submit().disabled).toBe(true);
  enter();
  expect(sent).not.toHaveBeenCalled();
  show("image-other");
  expect(thumbs()).toBe(0);
  await act(async () => { staged({ ok: true, path: STAGED, shellText: `${STAGED} ` }); });
  show(id, sent, [], "working");
  expect([thumbs(), box().value, submit().disabled]).toEqual([1, "看这个", false]);
  await act(async () => { submit().click(); });
  expect(sent).toHaveBeenCalledWith(`看这个\n${STAGED}`, { force: true });
  expect([thumbs(), bubbles(), bubbleImages()]).toEqual([0, ["看这个"], [rawUrl(STAGED)]]);
  expect(host.textContent).not.toContain("openmausbot-clipboard");
  show(id, sent, [said(0, "[Image #2] 看这个", { images: ["9-0"] })], "working");
  expect([bubbles(), waiting(), bubbleImages()]).toEqual([["看这个"], 0, [`/api/external-agents/${id}/image?ref=9-0`]]);
});

it("sends a picture without words, and shows a recorded path as the picture", async () => {
  apiMock.mockResolvedValue({ ok: true, path: STAGED, shellText: `${STAGED} ` });
  const sent = vi.fn();
  show("image-only", sent, [], "working");
  await give("paste", [picture()]);
  await act(async () => { submit().click(); });
  expect(sent).toHaveBeenCalledWith(STAGED, { force: true });
  expect([waiting(), bubbleImages()]).toEqual([1, [rawUrl(STAGED)]]);
  show("image-only", sent, [said(0, STAGED)], "working");
  expect([waiting(), bubbleImages()]).toEqual([0, [rawUrl(STAGED)]]);
  expect(host.textContent).not.toContain("openmausbot-clipboard");
});

it("removes a picture, says when an upload fails, and gives pictures back when the send fails", async () => {
  apiMock.mockResolvedValue({ ok: true, path: STAGED, shellText: `${STAGED} ` });
  show("image-fail", () => Promise.reject(new Error("offline")));
  await give("paste", [picture()]);
  await act(async () => { host.querySelector<HTMLButtonElement>('form [data-look="attachment-remove"]')!.click(); });
  expect([thumbs(), submit().disabled]).toEqual([0, true]);
  await give("paste", [picture()]);
  await act(async () => { submit().click(); });
  expect([thumbs(), bubbles(), submit().disabled]).toEqual([1, [], false]);
  store.dispatch.mockReset();
  apiMock.mockRejectedValue(new Error("offline"));
  await give("paste", [picture("two.png")]);
  expect(thumbs()).toBe(1);
  expect(store.dispatch).toHaveBeenCalledWith({ type: "error", message: expect.stringContaining("image-fail") });
});

const heard = (index: number, content: string): ExternalAgentStep => ({ index, role: "assistant", summary: content, content });
const ASKED = [said(0, "到哪了？"), heard(1, "两个在做。")];
const WORKED = [said(2, `<hc from="t2 fix">改好了</hc>`), heard(3, "**收下**，已合并。"), said(4, `<hc from="t3 look">看完了</hc>`), heard(5, "两件都做完了，等你说装不装。")];
const run = () => host.querySelector<HTMLButtonElement>("[data-auto-run] > button")!;

it("keeps automatic turns on one line that carries the last reply, and opens them in full", () => {
  show("auto-run", undefined, [...ASKED, ...WORKED]);
  expect(run().getAttribute("aria-expanded")).toBe("false");
  expect(run().textContent).toContain("Messages handled: 2");
  expect(run().textContent).toContain("两件都做完了，等你说装不装。");
  expect(host.textContent).toContain("两个在做。");
  expect(host.textContent).not.toContain("改好了");
  act(() => run().click());
  for (const text of ["改好了", "收下", "看完了", "两件都做完了"]) expect(host.textContent).toContain(text);
  show("auto-run", undefined, [...ASKED, ...WORKED, said(6, "<hc>t4 build exited (exit 1).</hc>"), heard(7, "构建失败了。")]);
  expect(run().getAttribute("aria-expanded")).toBe("true");
  expect(host.textContent).toContain("t4 build exited (exit 1).");
});

it("says an automatic turn is still going, and stands out when it waits for the person", () => {
  show("auto-live", undefined, [...ASKED, ...WORKED], "working");
  expect(run().textContent).toContain("Handling message 2");
  expect(run().parentElement!.dataset.autoRun).toBe("live");
  show("auto-live", undefined, [...ASKED, ...WORKED], "blocked");
  expect(run().parentElement!.dataset.autoRun).toBe("waiting");
  show("auto-live", undefined, [...ASKED, ...WORKED, said(6, "装吧")], "working");
  expect(run().parentElement!.dataset.autoRun).toBe("done");
});

it("shows a conversation the person never spoke in, until they do", () => {
  show("auto-only", undefined, WORKED);
  expect(run().getAttribute("aria-expanded")).toBe("true");
  show("auto-only", undefined, [...WORKED, said(6, "停一下")]);
  expect(run().getAttribute("aria-expanded")).toBe("false");
});

it("leaves the view where the person is reading when something new arrives", async () => {
  const long = `<hc from="t2 fix">改好了</hc>`;
  show("auto-read", undefined, ASKED);
  const scroller = host.querySelector<HTMLElement>(".overflow-y-auto")!;
  const size = { scrollHeight: 1000, clientHeight: 500 };
  for (const key of ["scrollHeight", "clientHeight"] as const) Object.defineProperty(scroller, key, { get: () => size[key] });
  const readAt = (top: number) => act(() => { scroller.scrollTop = top; scroller.dispatchEvent(new Event("scroll")); });
  readAt(500);
  show("auto-read", undefined, [...ASKED, said(2, long)]);
  expect(scroller.scrollTop).toBe(1000);
  readAt(440);
  show("auto-read", undefined, [...ASKED, said(2, long), heard(3, "收下。"), said(4, "好")]);
  expect(scroller.scrollTop).toBe(440);
  readAt(500);
  await act(async () => { run().click(); size.scrollHeight = 1600; await new Promise((resolve) => requestAnimationFrame(resolve)); });
  show("auto-read", undefined, [...ASKED, said(2, long), heard(3, "收下。"), said(4, "好"), heard(5, "嗯。")]);
  expect(scroller.scrollTop).toBe(500);
});
