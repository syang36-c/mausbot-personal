// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as mode from "@/lib/interface-mode";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { ExternalAgentRecord, ExternalAgentSendResult, ExternalAgentStep } from "../../../shared/external-agents";
import { moveTerminalDraft, unreadMessages, type SentMessage } from "@/lib/terminal-composer";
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
  apiMock.mockReset().mockResolvedValue({ commands: [] });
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

it("says in plain words that nothing was said yet, or that the terminal is at work", () => {
  show("quiet");
  expect(host.textContent).toContain("No conversation yet.");
  show("quiet", undefined, [], "working");
  expect(host.textContent).toContain("It's working. There is nothing to read yet.");
  expect(host.textContent).not.toContain("No conversation yet.");
});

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

it("says a command sent to a working terminal waits its turn, and that the conversation is being compacted once the terminal is at that", async () => {
  const view = (id: string, compacting?: "manual" | "auto") => act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, {
    agent: { ...agent(id, "working"), program: "claude", compacting }, steps: [said(0, "go on")], onSendMessage: vi.fn(),
  }))));
  const doing = () => host.querySelector("[data-doing]")?.textContent;
  view("compacts");
  await send("carry on");
  await send("/simplify now");
  await send("/compact");
  expect([...host.querySelectorAll("[data-unread]")].map((el) => el.firstChild!.textContent)).toEqual(["Not read yet", "Queued", "Queued"]);
  expect(doing()).toBeUndefined();
  view("compacts", "auto");
  expect([...host.querySelectorAll("[data-unread]")].map((el) => el.firstChild!.textContent)).toEqual(["Not read yet", "Queued", "Queued"]);
  expect(doing()).toBe("Compacting the conversation…");
  view("compacts", "manual");
  expect([...host.querySelectorAll("[data-unread]")].map((el) => el.firstChild!.textContent)).toEqual(["Not read yet", "Queued", "Compacting the conversation…"]);
  expect(doing()).toBe("Compacting the conversation…");
  view("compacts-by-itself", "auto");
  expect(waiting()).toBe(0);
  expect(doing()).toBe("Compacting the conversation…");
});

it("says a command is opening its panel, then that it waits for the terminal, and offers the terminal when no panel was seen", async () => {
  vi.useFakeTimers();
  try {
    let done: (value: ExternalAgentSendResult) => void = () => {};
    const seeTerminal = vi.fn();
    const view = (screenText?: string) => act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, {
      agent: { ...agent("opens"), program: "claude" }, steps: [], screenText, onSwitchToTerminal: seeTerminal, onSendMessage: () => new Promise<ExternalAgentSendResult>((resolve) => { done = resolve; }),
    }))));
    const link = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Open the terminal");
    view();
    await send("/usage");
    expect(host.querySelector("[data-unread]")!.textContent).toBe("Opening…");
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(host.querySelector("[data-unread]")!.textContent).toBe("Still waiting for the terminalOpen the terminal");
    await act(async () => done({ ok: true, opened: false }));
    expect(bubbles()).toEqual([]);
    expect(host.textContent).toContain("Couldn't see /usage open.");
    link()!.click();
    expect(seeTerminal).toHaveBeenCalledTimes(1);
    view(`${"▔".repeat(60)}\n  Settings  Usage\n\n  Session\n  Esc to cancel`);
    expect(host.textContent).not.toContain("Couldn't see");
    await send("/usage");
    await act(async () => done({ ok: true, opened: true }));
    expect(host.textContent).not.toContain("Couldn't see");
  } finally { vi.useRealTimers(); }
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
  expect(sent).toHaveBeenCalledWith(`看这个\n${STAGED}`, { force: false });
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
  expect(sent).toHaveBeenCalledWith(STAGED, { force: false });
  expect([waiting(), bubbleImages()]).toEqual([1, [rawUrl(STAGED)]]);
  show("image-only", sent, [said(0, STAGED)], "working");
  expect([waiting(), bubbleImages()]).toEqual([0, [rawUrl(STAGED)]]);
  expect(host.textContent).not.toContain("openmausbot-clipboard");
});

it("removes a picture, keeps one that was not uploaded to be tried again, and gives pictures back when the send fails", async () => {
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
  expect([thumbs(), submit().disabled]).toEqual([2, true]);
  const retry = host.querySelector("form [role=alert] button") as HTMLButtonElement;
  expect(retry.parentElement!.textContent).toBe("Not uploaded · Retry");
  apiMock.mockResolvedValue({ ok: true, path: STAGED, shellText: "" });
  await act(async () => retry.click());
  expect([thumbs(), submit().disabled, host.querySelector("form [role=alert]")]).toEqual([2, false, null]);
});

it("finishes a picture's upload in the box its draft was moved to meanwhile", async () => {
  let staged: (answer: unknown) => void = () => {};
  apiMock.mockImplementation((path: string) => path.endsWith("/paste-image") ? new Promise((resolve) => { staged = resolve; }) : Promise.resolve({ commands: [] }));
  show("moved-from");
  await give("paste", [picture()]);
  act(() => moveTerminalDraft("moved-from", "moved-to"));
  show("moved-to");
  expect([thumbs(), submit().disabled]).toEqual([1, true]);
  await act(async () => staged({ ok: true, path: STAGED, shellText: "" }));
  expect([thumbs(), submit().disabled]).toEqual([1, false]);
});

const heard = (index: number, content: string, extra: Partial<ExternalAgentStep> = {}): ExternalAgentStep => ({ index, role: "assistant", summary: content, content, ...extra });
const letter = (index: number, content: string) => said(index, `<hc from="t2 fix">${content}</hc>`);
const ASKED = [said(0, "到哪了？"), heard(1, "两个在做。")];
const QUIET = [letter(2, "改好了"), heard(3, "先核对。", { interim: true }), heard(4, "已处理。"), letter(5, "看完了"), heard(6, "已处理。")];
const run = () => host.querySelector<HTMLButtonElement>("[data-auto-run] > button")!;

it("keeps automatic turns on one line, shows what they end with for the person, and opens them in full", () => {
  show("auto-run", undefined, [...ASKED, ...QUIET]);
  expect(run().getAttribute("aria-expanded")).toBe("false");
  expect(run().textContent).toContain("Messages handled: 2");
  for (const text of ["改好了", "先核对", "已处理"]) expect(host.textContent).not.toContain(text);
  show("auto-run", undefined, [...ASKED, ...QUIET, letter(7, "装好了"), heard(8, "都做完了，现在装吗？")]);
  expect(run().textContent).toContain("Messages handled: 3");
  expect(host.textContent).toContain("都做完了，现在装吗？");
  act(() => run().click());
  for (const text of ["改好了", "先核对", "看完了", "装好了"]) expect(host.textContent).toContain(text);
  show("auto-run", undefined, [...ASKED, ...QUIET, letter(7, "装好了"), heard(8, "都做完了，现在装吗？"), letter(9, "又一封")]);
  expect(run().getAttribute("aria-expanded")).toBe("true");
});

it("says how many earlier replies a line holds", () => {
  const talked = Array.from({ length: 5 }, (_, at) => [letter(2 + at * 2, `信${at}`), heard(3 + at * 2, `答${at}`)]).flat();
  show("auto-earlier", undefined, [...ASKED, ...talked]);
  expect(run().textContent).toContain("Earlier replies inside: 2");
  expect(host.textContent).not.toContain("答1");
  for (const text of ["答2", "答3", "答4"]) expect(host.textContent).toContain(text);
});

it("says an automatic turn is still going and what it is at, and stands out when it waits for the person", () => {
  const going = [...ASKED, letter(2, "改好了"), heard(3, "先核对。", { interim: true })];
  show("auto-live", undefined, going, "working");
  expect(run().textContent).toContain("Handling message 1");
  expect(run().textContent).toContain("先核对。");
  expect(run().parentElement!.dataset.autoRun).toBe("live");
  show("auto-live", undefined, going, "blocked");
  expect(run().parentElement!.dataset.autoRun).toBe("waiting");
  show("auto-live", undefined, [...going, said(4, "装吧")], "working");
  expect(run().parentElement!.dataset.autoRun).toBe("done");
  show("auto-live", undefined, [...ASKED, ...QUIET, letter(7, "又一封")], "blocked");
  expect(run().textContent).not.toContain("已处理");
});

it("shows a conversation the person never spoke in, until they do", () => {
  show("auto-only", undefined, QUIET);
  expect(run().getAttribute("aria-expanded")).toBe("true");
  show("auto-only", undefined, [...QUIET, said(7, "停一下")]);
  expect(run().getAttribute("aria-expanded")).toBe("false");
});

/** A scroller 500 high whose rows happy-dom cannot lay out: `size` gives its height, `tops` where a reply starts in it. */
const laidOut = (tops: Record<number, number> = {}) => {
  const size = { scrollHeight: 1000 };
  const isScroller = (el: Element) => el.classList.contains("overflow-y-auto") && el.tagName === "DIV";
  const top = () => host.querySelector<HTMLElement>("div.overflow-y-auto")!.scrollTop;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return isScroller(this) ? size.scrollHeight : 0; });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return isScroller(this) ? 500 : 0; });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (isScroller(this)) return new DOMRect(0, 0, 400, 500);
    const at = tops[Number((this as HTMLElement).dataset.step)];
    return at === undefined ? new DOMRect() : new DOMRect(0, at - top(), 400, 100);
  });
  const readAt = (y: number) => act(() => { const el = host.querySelector("div.overflow-y-auto")!; el.scrollTop = y; el.dispatchEvent(new Event("scroll")); });
  return { size, top, readAt };
};
const jump = () => host.querySelector<HTMLButtonElement>("button.-top-10");

describe("where the view stays", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("follows an answer to the person, and leaves it in place once automatic turns follow", () => {
    const { size, top, readAt } = laidOut({ 3: 1150 });
    show("place", undefined, [said(0, "到哪了？")], "working");
    readAt(500);
    size.scrollHeight = 1100;
    show("place", undefined, ASKED, "working");
    expect(top()).toBe(1100);
    readAt(600);
    size.scrollHeight = 1140;
    show("place", undefined, [...ASKED, letter(2, "改好了")], "working");
    expect(top()).toBe(600);
    expect(jump()?.textContent).toBe("");
    size.scrollHeight = 1300;
    show("place", undefined, [...ASKED, letter(2, "改好了"), heard(3, "装吗？")]);
    expect(top()).toBe(600);
    expect(jump()!.textContent).toBe("New reply");
    act(() => jump()!.click());
    readAt(800);
    expect(jump()).toBeNull();
  });

  it("goes to the end when the person sends a message during automatic turns", async () => {
    const { size, top, readAt } = laidOut();
    show("place-send", undefined, [...ASKED, ...QUIET], "working");
    readAt(100);
    size.scrollHeight = 1400;
    await send("装吧");
    expect(top()).toBe(1400);
  });

  it("does not move a reader who scrolled away from an answer", () => {
    const { size, top, readAt } = laidOut();
    show("place-read", undefined, ASKED, "working");
    readAt(440);
    size.scrollHeight = 1600;
    show("place-read", undefined, [...ASKED, heard(2, "还有一件。")], "working");
    expect(top()).toBe(440);
  });

  it("keeps an earlier reply where it is read: in full on the page, or inside the line that was opened", () => {
    const turns = (count: number) => [...ASKED, ...Array.from({ length: count }, (_, at) => [letter(2 + at * 2, `信${at}`), heard(3 + at * 2, `答${at}`)]).flat()];
    const outside = (text: string) => [...host.querySelectorAll("[data-step]")].some((row) => row.textContent!.includes(text) && !row.closest("[data-auto-run]"));
    laidOut({ 3: 300 });
    show("place-old", undefined, turns(3));
    show("place-old", undefined, turns(4));
    expect(outside("答0")).toBe(true);
    show("place-in-line", undefined, turns(5));
    act(() => run().click());
    show("place-in-line", undefined, turns(6));
    expect(host.textContent).toContain("答0");
    expect(outside("答0")).toBe(false);
  });

  it("keeps a line open while it is read, though the reply before it has scrolled away", () => {
    const turns = (count: number) => [...ASKED, ...Array.from({ length: count }, (_, at) => [letter(2 + at * 2, `信${at}`), heard(3 + at * 2, `答${at}`)]).flat()];
    const { size, readAt } = laidOut({ 3: 300, 5: 1500, 7: 1700 });
    size.scrollHeight = 3000;
    show("place-open-line", undefined, turns(3));
    readAt(700);
    act(() => host.querySelectorAll<HTMLButtonElement>("[data-auto-run] > button")[1]!.click());
    expect(host.textContent).toContain("信1");
    show("place-open-line", undefined, turns(4));
    expect(host.textContent).toContain("信1");
  });

  it("opens at the last thing said to the person, from what it last showed and again from what is on file", () => {
    const { size, top, readAt } = laidOut({ 1: 300, 8: 900 });
    size.scrollHeight = 2000;
    show("place-open");
    readAt(5);
    show("place-open", undefined, [...ASKED, ...QUIET], "working");
    expect(top()).toBe(284);
    const all = [...ASKED, ...QUIET, letter(7, "装好了"), heard(8, "现在装吗？"), letter(9, "又一封")];
    show("place-open", undefined, all, "working");
    expect(top()).toBe(884);
    size.scrollHeight = 2500;
    show("place-open", undefined, [...all, heard(10, "已处理。")]);
    expect(top()).toBe(884);
  });

  it("opens at the end while the person's own message waits for its answer, and when the last reply is in view there", () => {
    const { top } = laidOut({ 1: 900 });
    show("place-end", undefined, ASKED);
    expect(top()).toBe(1000);
    show("place-asked", undefined, [...ASKED, said(2, "装吧")], "working");
    expect(top()).toBe(1000);
  });
});

it("shows a command that waits for the turn to end as unread, and one that runs at once not", async () => {
  show("cmd-1", vi.fn(), [], "working");
  type("/tdd now");
  await act(async () => enter());
  expect(host.querySelector('[data-look="user-bubble"]')?.textContent).toContain("/tdd now");
  show("cmd-2", vi.fn(), [], "working");
  type("/usage");
  await act(async () => enter());
  expect(host.querySelector('[data-look="user-bubble"]')).toBeNull();
});

it("takes the next message while one is still being sent, and sends them in the order they were written", async () => {
  const settle: Array<() => void> = [];
  const post = vi.fn((_text: string) => new Promise<void>((resolve) => { settle.push(resolve); }));
  show("queue", post);
  type("/status");
  enter();
  type("hello");
  enter();
  expect(box().value).toBe("");
  expect(post.mock.calls.map(([text]) => text)).toEqual(["/status"]);
  await act(async () => settle[0]!());
  expect(post.mock.calls.map(([text]) => text)).toEqual(["/status", "hello"]);
  await act(async () => settle[1]!());
});

const ctrlEnter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); });
const showProgram = (program: string, id: string, post: (text: string, options?: object) => Promise<void> | void, attention: ExternalAgentRecord["attention"] = "working") =>
  act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, { agent: { ...agent(id, attention), program }, steps: [], onSendMessage: post }))));
const buttonSaying = (text: string) => [...host.querySelectorAll("button")].find((button) => button.textContent === text);

it("Ctrl+Enter has a working AI read the message at once, and says so by the box, and that it interrupts Codex", async () => {
  for (const [program, says] of [["claude", "Ctrl+Enter: Read now"], ["codex", "Ctrl+Enter: Interrupt and read now"]] as const) {
    const post = vi.fn();
    showProgram(program, `now-${program}`, post);
    expect(host.textContent).not.toContain("Ctrl+Enter");
    type("stop that");
    expect(host.textContent).toContain(says);
    await ctrlEnter();
    expect(post).toHaveBeenCalledExactlyOnceWith("stop that", { force: false, now: "new" });
  }
});

it("a message to an AI at rest is an ordinary one with Ctrl+Enter too", async () => {
  const post = vi.fn();
  showProgram("claude", "now-idle", post, "idle");
  type("hello");
  expect(host.textContent).not.toContain("Ctrl+Enter");
  await ctrlEnter();
  expect(post).toHaveBeenCalledExactlyOnceWith("hello", { force: false });
});

it("a message still unread can be read at once from its side, once", async () => {
  const post = vi.fn();
  showProgram("codex", "urge", post);
  await send("look here");
  await act(async () => buttonSaying("Interrupt and read now")!.click());
  expect(post.mock.calls).toEqual([["look here", { force: false }], ["look here", { force: false, now: "waiting" }]]);
  expect(buttonSaying("Interrupt and read now")).toBeUndefined();
  expect(waiting()).toBe(1);
});

it("stops waiting for a command the program does not know, or records by its short name", async () => {
  show("unknown", vi.fn(), [], "working");
  await send("/tdd one");
  await send("/nosuch two");
  expect(waiting()).toBe(2);
  show("unknown", vi.fn(), [said(1, "/pony:tdd one")], "working");
  expect(waiting()).toBe(1);
  show("unknown", vi.fn(), [said(1, "/pony:tdd one"), { index: 2, role: "assistant", summary: "", content: "Unknown command: /nosuch. Did you mean /x?" }], "working");
  expect(waiting()).toBe(0);
});

it("drops the hurry of a message the AI has read, or that was not sent, meanwhile", async () => {
  const outcome = Promise.withResolvers<void>();
  const post = vi.fn(() => outcome.promise);
  showProgram("codex", "late-hurry", post);
  type("look here");
  enter();
  await act(async () => buttonSaying("Interrupt and read now")!.click());
  await act(async () => outcome.reject(new Error("refused")));
  expect(post).toHaveBeenCalledTimes(1);
  expect(box().value).toBe("look here");
});

it("settles when an unknown command from before stands in the conversation", async () => {
  const steps: ExternalAgentStep[] = [{ index: 1, role: "assistant", summary: "", content: "Unknown command: /nosuch" }];
  const sent: SentMessage[] = [{ id: 1, text: "hello", at: "", after: 0 }];
  expect(unreadMessages(sent, steps)).toBe(sent);
});

it("takes messages the program put together as one for read", () => {
  const sent = ["one", "two", "three"].map((text, id): SentMessage => ({ id, text, at: "", after: 0 }));
  const joined = (content: string): ExternalAgentStep[] => [{ index: 1, role: "user", summary: "", content }];
  expect(unreadMessages(sent, joined("one\n\ntwo")).map(({ text }) => text)).toEqual(["three"]);
  expect(unreadMessages(sent, joined("one\nsent from the phone")).map(({ text }) => text)).toEqual(["two", "three"]);
  expect(unreadMessages(sent, joined("one more\ntwo more"))).toHaveLength(3);
  const letter = '<hc from="t7 work">\ntwo\n</hc>';
  expect(unreadMessages(sent, joined(letter)), "another terminal's words").toHaveLength(3);
  expect(unreadMessages(sent, joined(`${letter}\none\n${letter}`)).map(({ text }) => text)).toEqual(["two", "three"]);
});

it("clears a long multiline pending message even when the recorded compact transcript step is middle-truncated", async () => {
  const longText = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 行：这是一段用于测试长消息落盘对账的多行文本内容。`).join("\n");
  const truncated = `${longText.slice(0, 260)}\n<truncated 1200 bytes>\n${longText.slice(-260)}`;
  const sent: SentMessage[] = [{ id: 1, text: longText, at: "2026-12-29T02:15:00Z", after: 0 }];
  expect(unreadMessages(sent, [said(1, truncated)])).toEqual([]);
  expect(unreadMessages(sent, [said(1, `${longText.slice(0, 260)}\n<truncated 1200 bytes>\ncompletely different ending`)])).toHaveLength(1);

  const post = vi.fn();
  showProgram("antigravity", "dup-long", post, "working");
  await send(longText);
  expect(host.querySelectorAll('[data-look="user-bubble"]')).toHaveLength(1);
  expect(waiting()).toBe(1);
  act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, {
    agent: { ...agent("dup-long", "working"), program: "antigravity" }, steps: [said(1, truncated)], onSendMessage: post,
  }))));
  expect(host.querySelectorAll('[data-look="user-bubble"]')).toHaveLength(1);
  expect(waiting()).toBe(0);
});

it("sends what is typed right after an option is picked, as a message and not as another answer", async () => {
  const post = vi.fn(async () => {});
  const press = vi.fn();
  const showPrompt = (busy: boolean) => act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, createElement(UnifiedTranscriptView, {
    agent: { ...agent("picked", "blocked"), program: "claude" }, steps: [], busy, screenText: "Allow bash command?\n❯ 1. Yes\n  2. No", onSendMessage: post, onSendKeys: press,
  }))));
  showPrompt(false);
  type("because it is safe");
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Yes")!.click());
  showPrompt(true);
  await act(async () => enter());
  expect(press).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledExactlyOnceWith("because it is safe", { force: false });
  expect(box().value).toBe("");
});
