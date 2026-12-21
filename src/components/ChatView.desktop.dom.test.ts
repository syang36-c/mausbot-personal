// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { citationAttachment } from "@/lib/citations";
import { composeMessage } from "@/lib/composer-attachments";
import { t } from "@/lib/i18n";
import { BotEditorStore, initialState, type AppState, type Bot, type InstanceInfo, type Message } from "@/state/store";
import { ChatView } from "./ChatView";
import { GroupView } from "./GroupView";
import { QueuedComposerMessages } from "./ComposerQueuedMessages";
import { takeComputerPanelTabFocus } from "@/lib/computer-panel-focus";

vi.mock("@/lib/interface-mode", async original => ({ ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => true }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user", useSpeakerViewer: () => "me" }));
vi.mock("./DesktopCapabilities", async original => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const dispatch = vi.fn();
const ask: Message = { id: "ask", at: 1, role: "user", kind: "text", text: "Original" };
const bot: Bot = {
  id: "scout", threadId: "t", name: "Scout", title: "", description: "", color: "green", notifications: true, unread: false,
  busy: false, messages: [ask], modelSelection: { instanceId: "test", model: "m" },
};
let root: Root;
let host: HTMLDivElement;
const render = (patch: Partial<Bot> = {}, fields: Partial<AppState> = {}, inForkPanel = false, opening?: "target") => {
  const shown = { ...bot, ...patch };
  const instances = [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo];
  const state = { ...initialState, connected: true, selectedId: bot.id, bots: [shown], instances, ...fields };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  flushSync(() => root.render(createElement(BotEditorStore, { value, children: createElement(ChatView, { bot: shown, inForkPanel, opening }) })));
};
const focus = (messageId: string, nonce: number, matchText?: string) => ({ focusMessage: { threadId: "t", messageId, nonce, consumed: false, matchText } });
const log = () => host.querySelector<HTMLElement>('[role="log"]')!;
const editor = () => log().querySelector("textarea");
const key = (area: HTMLTextAreaElement, key: string, isComposing = false) =>
  flushSync(() => area.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true })));
const arrow = () => key(host.querySelector<HTMLTextAreaElement>("[data-tour=composer] textarea")!, "ArrowUp");
const type = (text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), text);
  editor()!.dispatchEvent(new Event("input", { bubbles: true }));
});
beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  dispatch.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("restores a draft across window eviction, keeps IME Escape local and clears on cancel and thread change", () => {
  render();
  arrow();
  type("  改写中  ");
  key(editor()!, "Escape", true);
  expect(editor()?.value).toBe("  改写中  ");
  render({ messages: [] });
  expect(editor()).toBeNull();
  render();
  expect(editor()?.value).toBe("  改写中  ");
  key(editor()!, "Escape");
  expect(editor()).toBeNull();
  arrow();
  expect(editor()?.value).toBe("Original");
  type("Draft");
  render({ threadId: "other" });
  render();
  expect(editor()).toBeNull();
});

it("edits the body from ArrowUp while preserving a citation and file through resend and failure", () => {
  const citation = citationAttachment({ ownerType: "bot", ownerId: bot.id, threadId: "t", messageId: "source" },
    { text: "Quote", start: 0, end: 5, prefix: "", suffix: "" });
  const file = { kind: "file" as const, path: "/store/notes.md", name: "notes.md" };
  const text = (body: string) => composeMessage(body, [citation, file]);
  render({ messages: [{ ...ask, text: text("Body") }] });
  const more = log().querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  flushSync(() => more.click());
  expect(log().textContent).toContain(t("chat.editMessage"));
  flushSync(() => more.click());
  arrow();
  expect(document.activeElement).toBe(editor());
  expect(editor()?.value).toBe("Body");
  expect(log().textContent).toContain("Quote");
  expect(log().textContent).toContain("notes.md");
  expect(log().textContent).toContain(t("chat.editVersions"));
  type("Changed");
  flushSync(() => [...log().querySelectorAll("button")].find(button => button.textContent === t("chat.editResend"))!.click());
  expect(editor()).toBeNull();
  const action = dispatch.mock.calls.find(([action]) => action.type === "editMessage")![0];
  expect(action.text).toBe(text("Changed"));
  flushSync(() => action.onError());
  expect(editor()?.value).toBe("Changed");
  expect(log().textContent).toContain("notes.md");
});

it("jumps to the last editable request in a later window before focusing its editor", () => {
  const messages: Message[] = Array.from({ length: 260 }, (_, i) => ({ id: "m" + i, role: "bot", kind: "activity", at: i, tool: { name: "Read", ok: true } }));
  messages[0] = { ...ask, id: "old" };
  messages.push({ ...ask, at: 261 });
  render({ messages }, focus("old", 1));
  expect(log().querySelector('[data-mid="ask"]')).toBeNull();
  arrow();
  expect(dispatch).toHaveBeenCalledWith({ type: "focusMessage", threadId: "t", messageId: "ask" });
  render({ messages }, focus("ask", 2));
  expect(editor()?.value).toBe("Original");
  expect(document.activeElement).toBe(editor());
});

it.each([
  { sender: { id: "other", name: "Ada" } }, { id: "optimistic-send" }, { automated: true }, { text: '[Routine "Check" — do this now:]\nTask' },
])("never edits another speaker, a pending send or a system task via either entry (%j)", patch => {
  render({ messages: [{ ...ask, ...patch }] });
  arrow();
  expect(editor()).toBeNull();
  const more = log().querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  flushSync(() => more.click());
  expect(log().textContent).not.toContain(t("chat.editMessage"));
});

it("measures eight rendered lines, follows resize, and exposes the full search match", () => {
  let measure!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: HTMLElement) {
      if (target.classList.contains("chat-text")) measure = () => flushSync(() => this.callback([], this));
    }
    unobserve() {}
    disconnect() {}
  });
  const messages = [{ ...ask, text: "测试".repeat(200) }];
  render({ messages });
  const body = log().querySelector<HTMLElement>(".chat-text")!;
  let height = 176;
  Object.defineProperty(body, "scrollHeight", { get: () => height });
  body.style.lineHeight = "22px";
  const toggle = () => log().querySelector<HTMLButtonElement>("[data-transcript-toggle]");
  measure();
  expect(toggle()).toBeNull();
  height = 440;
  measure();
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(toggle()?.getAttribute("aria-controls")).toBe(body.id);
  expect(body.classList.contains("max-h-[8lh]")).toBe(true);
  expect(body.textContent).toBe(messages[0]!.text);
  render({ messages }, focus("ask", 1, "测试"));
  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  flushSync(() => toggle()!.click());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  height = 160;
  measure();
  expect(toggle()).toBeNull();
});

it("maps a search hit on a later file to the combined attachment card", () => {
  const messages: Message[] = Array.from({ length: 8 }, (_, i) => ({
    id: "f" + i, at: i, role: "bot", kind: "text", attachments: [{ kind: "file", path: "/store/" + i + ".md", mime: "text/markdown", name: i + ".md" }],
  }));
  render({ messages }, focus("f7", 1));
  expect(log().querySelectorAll("[data-files-card]")).toHaveLength(1);
  expect(log().querySelector('[data-mid="f7"] [data-files-card]')?.textContent).toContain("7.md");
});

it("preserves the history sentinel through loading, retry and completion", () => {
  vi.useFakeTimers();
  render({ hasMore: true });
  const sentinel = log().querySelector(".h-2.pointer-events-none");
  expect(sentinel).not.toBeNull();
  expect(log().parentElement?.tabIndex).toBe(0);
  expect(log().textContent).toContain(t("chat.loadEarlier"));
  render({ hasMore: true }, { loadingOlder: { t: true } });
  expect(log().textContent).not.toContain(t("chat.loadingEarlier"));
  flushSync(() => vi.advanceTimersByTime(150));
  expect(log().querySelector('[role="status"]')?.textContent).toContain(t("chat.loadingEarlier"));
  expect(log().contains(sentinel)).toBe(true);
  render({ hasMore: true }, { failedOlder: { t: true } });
  const retry = [...log().querySelectorAll("button")].find(button => button.textContent === t("chat.retryEarlier"))!;
  expect(retry.closest("[aria-hidden]")).toBeNull();
  flushSync(() => retry.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "loadOlderMessages", threadId: "t" });
  render();
  expect(log().contains(sentinel)).toBe(true);
  expect(log().textContent).not.toContain(t("chat.retryEarlier"));
});

it("routes fork screen clicks through switchTask and reflects only the main chat computer state", () => {
  const computer = () => host.querySelector<HTMLButtonElement>('[data-tour="computer"]')!;
  render({}, { computerOpen: true }, true);
  expect(computer().getAttribute("aria-pressed")).toBe("false");
  expect(computer().title).toBe(t("chat.openForkComputer"));
  flushSync(() => computer().click());
  expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "t", openPanel: "computer" });
  render({}, { computerOpen: true });
  expect(computer().getAttribute("aria-pressed")).toBe("true");
  flushSync(() => computer().click());
  expect(dispatch).toHaveBeenCalledWith({ type: "toggleComputer" });
  render({ switchingTo: "later", pinnedMessageId: ask.id });
  expect(computer().disabled).toBe(true);
  expect(host.querySelector("[data-pinned-menu]")).toBeNull();
});

it("localizes only the seeded unanswered greeting in the transcript", () => {
  const greeting = { ...ask, role: "bot" as const, text: "Saved hello", setupOffer: true as const, setupSeed: { name: bot.name, person: "", fixed: [] } };
  render({ messages: [greeting] });
  expect(log().textContent).toContain(t("chat.setupCard.greeting", { name: bot.name }));
  render({ messages: [greeting, { ...ask, id: "reply" }] });
  expect(log().textContent).toContain("Saved hello");
});

it("allows jumping to a view-only pin without exposing unpin", () => {
  render({ pinnedMessageId: ask.id, yourAccess: "view" });
  flushSync(() => host.querySelector<HTMLButtonElement>("[data-pinned-menu] button")!.click());
  const menu = host.querySelector<HTMLElement>("[data-pinned-menu] [role=menu]")!;
  expect(menu.textContent).toContain("Original");
  expect(menu.querySelector(`[aria-label="${t("chat.unpinMessage")}"]`)).toBeNull();
  flushSync(() => menu.querySelector<HTMLButtonElement>("[role=menuitem]")!.click());
  expect(dispatch).toHaveBeenCalledWith({ type: "focusMessage", threadId: "t", messageId: "ask" });
});

it.each([{ isComposing: true }, { keyCode: 229 }])("keeps queued edits on IME Escape %j", ime => {
  const unsent = vi.fn();
  flushSync(() => root.render(createElement(QueuedComposerMessages, {
    items: [{ queueId: "q", text: "Before" }], onCancel: vi.fn(), onEdit: vi.fn(), onEditUnsent: unsent,
  })));
  flushSync(() => host.querySelector<HTMLButtonElement>("li button")!.click());
  const area = host.querySelector("textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "新草稿");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  flushSync(() => area.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...ime })));
  expect(host.querySelector("textarea")?.value).toBe("新草稿");
  flushSync(() => root.render(null));
  expect(unsent).toHaveBeenCalledWith("新草稿");
});

it.each(["user", "bot"] as const)("omits pin in the read-only %s message menu", role => {
  const messages = [{ ...ask, role }];
  render({ messages, yourAccess: "view" });
  const toggle = () => flushSync(() => log().querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
  toggle();
  expect(log().querySelector("[role=menu]")!.textContent).not.toContain(t("chat.pinMessage"));
  toggle();
  render({ messages, yourAccess: "edit" });
  toggle();
  expect(log().querySelector("[role=menu]")!.textContent).toContain(t("chat.pinMessage"));
});

it.each([["browser", "mcp__browser__browser_snapshot"], ["computer", "mcp__computer__click"]])("switches before watching a fork's live %s and blocks unconfirmed watch clicks", (computerView, name) => {
  const live: Partial<Bot> = { busy: true, turnStartedAt: 1, computer: "cloud", messages: [ask, { id: "tool", at: 2, role: "bot", kind: "activity", tool: { name } }] };
  const watch = () => host.querySelector<HTMLButtonElement>('[data-testid="watch-screen"]')!;
  render(live, {}, false, "target");
  expect(watch().disabled).toBe(true);
  render(live, {}, true);
  flushSync(() => watch().click());
  expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "t", openPanel: "computer", computerView });
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "toggleComputer" }));
  expect(takeComputerPanelTabFocus(bot.id)).toBe(true);
});

it("focuses a pinned sign-in without leaving the latest messages", () => {
  const signin: Message = { id: "login", role: "bot", kind: "signin", at: 1,
    signIn: { url: "https://fixture.invalid/login", site: "fixture.invalid", place: "browser", reason: "Login" } };
  const messages = [signin, ...Array.from({ length: 240 }, (_, i) => ({ ...ask, id: "m" + i, at: 2 + i }))];
  render({ messages }, focus("login", 11));
  expect(host.querySelector('[data-pinned-sign-in-slot] [data-mid="login"] .ring-2')).not.toBeNull();
  expect(dispatch).toHaveBeenCalledWith({ type: "focusMessageConsumed", nonce: 11 });
  expect(log().querySelector('[data-mid="m239"]')).not.toBeNull();
  expect(log().querySelector('[data-mid="m0"]')).toBeNull();
});

it("waits for the search target beyond the prefetch timeout before highlighting the page", () => {
  vi.useFakeTimers();
  const target = focus("old", 12);
  render({}, target, false, "target");
  flushSync(() => vi.advanceTimersByTime(3000));
  expect(dispatch).not.toHaveBeenCalledWith({ type: "focusMessageConsumed", nonce: 12 });
  render({ messages: [{ ...ask, id: "old" }, ask] }, target);
  expect(log().querySelector('[data-mid="old"] .ring-2')).not.toBeNull();
  expect(dispatch).toHaveBeenCalledWith({ type: "focusMessageConsumed", nonce: 12 });
});

it("pauses group progress when disconnected and resumes it on recovery", () => {
  const group: AppState["groups"][number] = {
    id: "room", threadId: "room-thread", name: "Planning", memberIds: [bot.id], defaultResponder: { kind: "member", botId: bot.id },
    bulletin: "", unread: false, createdAt: 1, messages: [ask], busyBotId: bot.id, working: true, turnStartedAt: 1,
  };
  const show = (progressStale: boolean) => {
    const state = { ...initialState, bots: [bot], groups: [group], selectedId: group.id, progressStale };
    const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
    flushSync(() => root.render(createElement(BotEditorStore, { value, children: createElement(GroupView, { group }) })));
    return host.querySelector("[data-turn-status]")!.textContent;
  };
  expect(show(true)).toContain(t("liveConnection.staleProgress"));
  expect(show(false)).not.toContain(t("liveConnection.staleProgress"));
});

it("keeps earlier usage failures read-only in the desktop transcript", () => {
  render({ messages: [ask, { id: "past", at: 2, role: "bot", kind: "activity", tool: { ok: false, name: "error: subscription_sharing_usage_limit_exceeded" } },
    { ...ask, id: "next", at: 3 }] });
  const past = log().querySelector('[data-error-row="past"]')!;
  expect(past).not.toBeNull();
  expect(past.querySelector("button, a")).toBeNull();
});
