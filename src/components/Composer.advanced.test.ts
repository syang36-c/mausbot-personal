// @vitest-environment happy-dom
// Advanced mode's composer on a wider screen: the field on its own line, then one quiet footer row with a + that holds
// every tool, the model, chips only for what this conversation changes, and on the right Context, the mic and one round
// button that calls, or sends while there is something to send.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, InstanceInfo } from "@/state/store";
import { addCitationToDraft, changeDraftAttachmentPending, recoverPendingSends, rememberFailedComposerSend, rememberPendingSend, restoreComposerDraft } from "@/lib/drafts";
import { editMentionPicks } from "@/lib/mention-picks";
import { setCallMode } from "@/lib/call-mode";
import { BOT_BUTTON, botButtonTone } from "@/lib/bot-button";

const fixture = vi.hoisted(() => ({
  agentsMcp: true,
  dispatch: vi.fn(),
  call: null as Record<string, unknown> | null,
  groupCall: null as Record<string, unknown> | null,
  model: null as Record<string, unknown> | null,
  config: undefined as unknown,
  instances: null as InstanceInfo[] | null,
  queued: null as Record<string, Array<{ queueId: string; text: string }>> | null,
}));
const ENGINE = "claude-3f0c2b1e-9d1a-4c55-8a51-0a3a6f1e2b7c";
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: fixture.config ?? original.initialState.config, bots: [bot, peer], instances: fixture.instances ?? [{
      instanceId: ENGINE, driverKind: "claudeAgent", displayName: "Claude", capabilities: { agentsMcp: fixture.agentsMcp },
    }], pendingQueued: fixture.queued ?? original.initialState.pendingQueued },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/cloud-guest")>(), useReactor: () => "user" }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./CallView", () => ({ CallButton: (props: Record<string, unknown>) => {
  fixture.call = props;
  return null;
} }));
vi.mock("./GroupCallView", () => ({ GroupCallButton: (props: Record<string, unknown>) => {
  fixture.groupCall = props;
  return null;
} }));
vi.mock("./ModelPicker", () => ({ ModelPicker: (props: Record<string, unknown>) => {
  fixture.model = props;
  return createElement("span", { "data-test-model": true });
} }));

import { Composer } from "./Composer";
import { ComposerDiscardProvider } from "./ComposerFailedSends";
import { pasteAttachment } from "@/lib/composer-attachments";
import { forgetStops, noteRuntimeTurn, sendStop } from "@/lib/stop-turn";
import * as approvals from "./PendingApproval";

const bot: Bot = {
  id: "atlas", threadId: "atlas-thread", name: "Atlas", title: "", description: "",
  color: "purple", notifications: false, unread: false, busy: false, messages: [], approvalMode: "ask",
  modelSelection: { instanceId: ENGINE, model: "fake" },
};
const peer: Bot = { ...bot, id: "juniper", threadId: "juniper-thread", name: "Juniper", color: "teal" };
const room: Group = {
  id: "room", threadId: "room-thread", name: "Launch planning", memberIds: [bot.id, peer.id],
  defaultResponder: { kind: "member", botId: bot.id }, bulletin: "", unread: false,
  createdAt: 1, setupCompletedAt: 1, messages: [],
};
const task = { threadId: bot.threadId, title: "New thread", createdAt: 1 };

let root: Root;
let container: HTMLDivElement;
const render = (props: Parameters<typeof Composer>[0]) => flushSync(() => root.render(createElement(Composer, props)));
const plus = () => container.querySelector<HTMLElement>("[data-composer-plus]")?.closest("button") ?? null;
const popover = () => document.body.querySelector<HTMLElement>('[data-sidebar-popover-menu="anchored"]');
const item = (key: string) => document.body.querySelector<HTMLButtonElement>(`[data-menu-key="${key}"]`);
const keys = () => [...popover()!.querySelectorAll("[data-menu-key]")].map((row) => row.getAttribute("data-menu-key"));
const classes = (selector: string) => container.querySelector(selector)!.className.split(" ");
const click = (element: Element | null) => {
  if (!element) throw new Error("nothing to click");
  flushSync(() => (element as HTMLElement).click());
};
const type = (value: string) => {
  const field = container.querySelector("textarea")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const sendButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
/** This Mac app's own Show and tell bridge, as the Settings switch uses it. */
function pointBridge(start: { available: boolean; enabled: boolean }) {
  let now = { ...start, accessibility: true };
  const bridge = { state: vi.fn(async () => now), set: vi.fn(async (enabled: boolean) => (now = { ...now, enabled })) };
  vi.stubGlobal("ogb", { pointAndAsk: bridge });
  return bridge;
}
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

function openPlus() {
  click(plus());
  expect(popover()).not.toBeNull();
}

beforeEach(() => {
  fixture.agentsMcp = true;
  fixture.config = undefined;
  fixture.instances = null;
  fixture.queued = null;
  fixture.call = null;
  fixture.groupCall = null;
  fixture.model = null;
  setCallMode("turns");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  for (const id of [`bot:${bot.id}:${bot.threadId}`, `group:${room.id}:${room.threadId}`]) restoreComposerDraft(id, { text: "", attachments: [] });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the Advanced composer in a bot chat", () => {
  it("returns failed send actions and upload cancellation to the fork composer", async () => {
    const fork = { ...bot, threadId: "fork-focus" };
    const id = `bot:${bot.id}:${fork.threadId}`;
    rememberFailedComposerSend(id, { threadId: fork.threadId, text: "Failed", requestText: "Failed", sendId: "fork-send" });
    flushSync(() => root.render(createElement(ComposerDiscardProvider, null, createElement(Composer, { bot }), createElement(Composer, { bot: fork }))));
    const [main, field] = container.querySelectorAll("textarea");
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    const check = async (label: string) => {
      main!.focus();
      click([...document.querySelectorAll("button")].find((button) => button.textContent === label)!);
      await frame();
      expect(document.activeElement).toBe(field);
    };
    flushSync(() => changeDraftAttachmentPending(id, true));
    flushSync(() => addCitationToDraft(id, pasteAttachment("source"), true));
    await check("Cancel");
    flushSync(() => changeDraftAttachmentPending(id, false));
    await check("Discard");
    await check("Undo");
    await check("Retry");
    flushSync(() => fixture.dispatch.mock.calls.at(-1)![0].onSettled());
  });

  it("finishes its initial focus after a slow snapshot without taking it from an editor", async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const loading = { ...bot, awaitingThreadSnapshot: true };
    render({ bot: loading });
    const input = container.querySelector("textarea")!;
    await frame();
    expect(input.disabled).toBe(true);
    render({ bot });
    await frame();
    expect(document.activeElement).toBe(input);
    input.blur();
    render({ bot: loading });
    render({ bot });
    await frame();
    expect(document.activeElement).not.toBe(input);
    flushSync(() => root.render(null));
    render({ bot: loading });
    await frame();
    const editor = document.createElement("input");
    document.body.append(editor);
    editor.focus();
    render({ bot });
    await frame();
    expect(document.activeElement).toBe(editor);
  });

  it("locks the composer stop during approval submission and unlocks it on failure", () => {
    render({ bot: { ...bot, busy: true, messages: [{
      id: "approve", at: 1, role: "bot", kind: "options",
      card: { requestId: "approve-stop", tool: "Bash", title: "Review", subtitle: "git push", options: ["Allow", "Deny"], allowSession: true },
    }] } });
    const stop = container.querySelector<HTMLButtonElement>('[data-composer-end="stop"]')!;
    expect(stop.disabled).toBe(false);
    click([...container.querySelectorAll("button")].find((button) => button.textContent === "Approve")!);
    expect(stop.disabled).toBe(true);
    click(stop);
    expect(fixture.dispatch.mock.calls.map(([a]) => a.type)).toEqual(["decideRequest"]);
    flushSync(() => fixture.dispatch.mock.calls[0]![0].onDecisionFailure("offline", false));
    expect(stop.disabled).toBe(false);
    click(stop);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "interrupt", botId: bot.id, threadId: bot.threadId });
  });

  it.each(["success", "failure", "partial"])("waits for document uploads before citation delivery on %s", async (result) => {
    const upload = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn((url: string) => url.includes("second.pdf") ? Promise.resolve(Response.json({ error: "rejected" }, { status: 400 })) : upload.promise));
    render({ bot });
    type("See this");
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const names = result === "partial" ? ["first.pdf", "second.pdf"] : ["first.pdf"];
    Object.defineProperty(picker, "files", { value: names.map((name) => new File(["PDF"], name, { type: "application/pdf" })) });
    flushSync(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
    flushSync(() => addCitationToDraft(`bot:${bot.id}:${bot.threadId}`, pasteAttachment("quote"), true));
    expect(container.textContent).toContain("Sending when the upload finishes");
    expect(fixture.dispatch).not.toHaveBeenCalled();
    upload.resolve(result === "failure" ? Response.json({ error: "rejected" }, { status: 400 }) : Response.json({ path: "/tmp/first.pdf", name: "first.pdf", bytes: 3 }));
    await vi.waitFor(() => expect(container.textContent).not.toContain("Adding attachments…"));
    if (result === "success") {
      expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "send", text: expect.stringContaining("first.pdf") }));
      expect(fixture.dispatch.mock.calls[0]![0].text).toContain("quote");
      fixture.dispatch.mock.calls[0]![0].onSettled();
    } else {
      expect(fixture.dispatch).not.toHaveBeenCalled();
      expect(container.querySelector("textarea")!.value).toBe("See this");
      expect(container.textContent).toContain("quote");
      expect(container.textContent).toContain("rejected");
      if (result === "partial") expect(container.textContent).toContain("first.pdf");
    }
  });

  it.each(["chat", "goal"] as const)("validates a retried room image against its original mention in %s", (mode) => {
    const threadId = "retry-image-" + mode, id = `group:${room.id}:${threadId}`, text = "@Atlas look";
    const other = { ...peer, name: bot.name, modelSelection: { instanceId: "text-only", model: "fake" } };
    fixture.instances = [ENGINE, "text-only"].map((instanceId) => ({
      instanceId, driverKind: "claudeAgent", displayName: instanceId, capabilities: { images: instanceId === ENGINE },
      snapshot: { state: "available" }, models: { default: "fake", options: [] },
    }));
    restoreComposerDraft(id, { text, attachments: [] });
    editMentionPicks(id, text, text.length, { id: other.id, name: other.name, start: 0 });
    const requestText = text + '\n\n<attached-image path="/tmp/a.png" name="a.png" />';
    rememberFailedComposerSend(id, { sendId: threadId, threadId, text, requestText, mentions: [bot.id], channelMode: mode });
    render({ group: { ...room, threadId }, members: [bot, other] });
    click([...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "sendGroup", threadId, mode, mentions: [bot.id], text: requestText }));
    fixture.dispatch.mock.calls.at(-1)![0].onSettled();
  });

  it.each(["bot", "group"])("keeps a pending %s reply target outside the loaded history", (kind) => {
    const threadId = "old-reply-" + kind, sendId = "pending-" + kind;
    const draftId = `${kind}:${kind === "bot" ? bot.id : room.id}:${threadId}`;
    rememberPendingSend({ draftId, threadId, sendId, revision: 0, attachments: [], text: "Answer", requestText: "Answer", replyToId: "older" });
    recoverPendingSends();
    render(kind === "bot" ? { bot: { ...bot, threadId } } : { group: { ...room, threadId }, members: [bot, peer] });
    click(container.querySelector("[data-composer-send]"));
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ threadId, sendId, replyToId: "older" }));
    expect(JSON.parse(sessionStorage.getItem("omb-pending-sends")!)[sendId].replyToId).toBe("older");
    fixture.dispatch.mock.calls.at(-1)![0].onSettled();
  });

  it("puts the field on its own line above one footer row, on the floating surface", () => {
    render({ bot });
    expect(classes('[data-tour="composer"]')).toEqual(expect.arrayContaining(["rounded-[18px]", "bg-composer", "ring-[0.5px]", "composer-shell", "shadow-(--shadow-composer)"]));
    expect(classes('[data-tour="composer"]')).not.toContain("shadow-(--shadow-float)");
    expect(classes(".mention-editor")).toContain("basis-full");
    expect(container.querySelector("[data-composer-row] > .mention-editor + [data-composer-tools]")).not.toBeNull();
    expect(classes("[data-composer-row]")).toContain("flex-wrap");
    expect(container.querySelector("[data-advanced-composer]")).not.toBeNull();
    expect(classes("[data-composer-actions]")).toContain("ms-auto");
    expect(classes("[data-composer-backdrop]")).toContain("top-1/2");
    type("a short one");
    expect(classes(".mention-editor")).toContain("basis-full");
  });

  it("keeps the footer calm: a quiet +, the model, Context, and one call button with no chevron of its own", () => {
    render({ bot });
    const tools = container.querySelector("[data-composer-tools]")!;
    expect(tools.querySelector("[data-composer-plus]")).not.toBeNull();
    expect(plus()?.getAttribute("aria-label")).toBe("Add");
    expect(classes("[data-composer-plus]")).toEqual(expect.arrayContaining(["size-8", "text-ink-secondary"]));
    for (const gone of ["Attach a file", "Work until done"]) expect(container.querySelector(`button[aria-label="${gone}"]`)).toBeNull();
    expect(container.querySelector('[aria-label$="for Claude"]')).toBeNull();
    expect(container.querySelector('[data-testid="place-chip"]')).toBeNull();
    expect(container.querySelector("[data-goal-chip]")).toBeNull();
    expect(container.querySelector("[data-approval-chip]")).toBeNull();
    expect(tools.querySelector("[data-test-model]")).not.toBeNull();
    expect(fixture.model).toMatchObject({ bot: { id: "atlas" }, threadId: "atlas-thread", quiet: true });
    expect(container.querySelector("[data-composer-context]")).not.toBeNull();
    expect(fixture.call).toMatchObject({ bot: { id: "atlas" }, placement: "composer", modeMenu: false });
    expect(fixture.call?.fill).toBeUndefined();
  });

  it("holds attach, Work until done, where it works, the approval level and the call mode in the +", () => {
    render({ bot });
    openPlus();
    expect(keys()).toEqual(["attach", "goal", "place", "approval", "call:turns", "call:live"]);
    expect(item("approval")!.textContent).toContain("Before Atlas acts");
    expect(item("place")!.textContent).toContain("Works on");
  });

  it("holds Show and tell after Work until done on this Mac's own app, shown as on while it is, and choosing it then turns it off", async () => {
    const bridge = pointBridge({ available: true, enabled: true });
    render({ bot });
    await settle();
    openPlus();
    expect(keys()).toEqual(["attach", "goal", "show-and-tell", "place", "approval", "call:turns", "call:live"]);
    expect(item("show-and-tell")!.className).toContain("bg-menu-active");
    click(item("show-and-tell"));
    await settle();
    expect(bridge.set).toHaveBeenCalledWith(false);
    expect(container.querySelector("[data-show-and-tell-hint]")).toBeNull();
  });

  it("attaches through the file picker", () => {
    const picker = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    render({ bot });
    openPlus();
    click(item("attach"));
    expect(picker).toHaveBeenCalledOnce();
  });

  it("uploads an image through the image route when the session cannot read the engine list", async () => {
    fixture.instances = [];
    const uploads = vi.fn(async (_url: string) => new Response(JSON.stringify({ path: "/api/attachments/abc.png", mime: "image/png", bytes: 3 }),
      { status: 201, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", uploads);
    render({ bot });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1, 2, 3])], "check.png", { type: "image/png" })] });
    flushSync(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    const called = (fragment: string) => uploads.mock.calls.some(([url]) => String(url).includes(fragment));
    await vi.waitFor(() => expect(called("/api/attachments?uploadId=")).toBe(true));
    expect(called("/api/files?")).toBe(false);
  });

  it("shows Work until done as a chip only while it is on", () => {
    render({ bot });
    openPlus();
    click(item("goal"));
    const chip = container.querySelector<HTMLButtonElement>("[data-goal-chip]")!;
    expect(chip.getAttribute("aria-label")).toBe("Turn off Work until done");
    click(chip);
    expect(container.querySelector("[data-goal-chip]")).toBeNull();
  });

  it("changes the conversation's approval level from the +, then shows it as a chip while it differs from the bot's", () => {
    render({ bot });
    openPlus();
    click(item("approval"));
    click(item("approval:full"));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "updateTask", botId: "atlas", threadId: "atlas-thread", patch: { approvalMode: "full" } });
    render({ bot: { ...bot, tasks: [{ ...task, approvalMode: "full" }] } });
    const chip = container.querySelector("[data-approval-chip]")!;
    expect(chip.getAttribute("data-approval-chip")).toBe("full");
    expect(chip.textContent).toBe("Full access");
  });

  it("shows the place chip only while this conversation is pinned to a place", () => {
    render({ bot: { ...bot, tasks: [{ ...task, surface: "browser", surfaceAuto: true }] } });
    expect(container.querySelector('[data-testid="place-chip"]')).toBeNull();
    render({ bot: { ...bot, tasks: [{ ...task, surface: "browser" }] } });
    expect(container.querySelector('[data-testid="place-chip"]')?.getAttribute("aria-label")).toContain("Browser");
  });

  it("swaps the call button for Send while there is something to send, in the bot's colour, and drops the call modes", () => {
    render({ bot });
    expect(sendButton()).toBeNull();
    fixture.call = null;
    type("hello");
    expect(fixture.call).toBeNull();
    const send = sendButton()!;
    expect(send.className.split(" ")).toContain("size-8");
    const tone = botButtonTone("purple");
    expect(send.style.getPropertyValue("--bot-button")).toBe(tone.fill);
    openPlus();
    expect(keys().some((key) => key?.startsWith("call:"))).toBe(false);
  });

  it("keeps Stop and the call button while the bot works, with a queued message waiting to send", () => {
    restoreComposerDraft(`bot:${bot.id}:${bot.threadId}`, { text: "and also this", attachments: [] });
    render({ bot: { ...bot, busy: true } });
    expect(container.querySelector('button[aria-label="Stop this turn"]')).not.toBeNull();
    expect(fixture.call).toMatchObject({ placement: "composer", modeMenu: false });
  });

  it("offers Stop while the bot waits on a teammate, as the simple composer does", () => {
    render({ bot: { ...bot, waitingForTeammates: true } });
    expect(container.querySelector('button[aria-label="Stop this turn"]')).not.toBeNull();
  });

  const queuedImage = { queueId: "q-image", text: 'Check this\n\n<attached-image path="/tmp/shot.png" name="shot.png" />' };
  const working = { ...bot, busy: true };
  function workingWithoutImageSteering() {
    fixture.instances = [{
      instanceId: ENGINE, driverKind: "codex", displayName: "Codex",
      capabilities: { queueing: true, steerImages: false }, snapshot: { state: "available" }, models: { default: "fake", options: [] },
    }];
  }

  it("edits queued text separately and resends the attachment only after removal", () => {
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    type("other draft");
    const field = container.querySelector("textarea")!;
    click(container.querySelector('[aria-label="Edit queued message 1 of 1"]'));
    const editor = [...container.querySelectorAll("textarea")].find((input) => input !== field);
    expect(editor?.value).toBe("Check this");
    expect(field.value).toBe("other draft");
    expect(container.textContent).not.toContain("/tmp/shot.png");
    expect(container.textContent).toContain("shot.png");
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "cancelQueued" }));
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "Updated");
      editor!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    flushSync(() => editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const cancel = fixture.dispatch.mock.calls.find(([action]) => action.type === "cancelQueued")![0];
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "send" }));
    flushSync(() => cancel.onCancelled());
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", text: queuedImage.text.replace("Check this", "Updated"), followUp: "queue" }));
    expect(field.value).toBe("other draft");
  });

  const editQueuedImage = () => {
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    type("other draft");
    const field = container.querySelector("textarea")!;
    click(container.querySelector('[aria-label="Edit queued message 1 of 1"]'));
    const editor = [...container.querySelectorAll("textarea")].find((input) => input !== field)!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "Updated");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return { field, editor };
  };
  const drain = () => {
    fixture.queued = { [bot.threadId]: [] };
    render({ bot: working });
  };

  it("puts an open edit back in the composer when its queued message sends first", async () => {
    const { field } = editQueuedImage();
    drain();
    await settle();
    expect(field.value).toBe("Updated\n\nother draft");
    expect(container.textContent).toContain("shot.png");
  });

  it("puts a submitted edit back in the composer when the queued message cannot be removed", async () => {
    const { field, editor } = editQueuedImage();
    flushSync(() => editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const cancel = fixture.dispatch.mock.calls.find(([action]) => action.type === "cancelQueued")![0];
    flushSync(() => cancel.onError());
    expect([...container.querySelectorAll("textarea")]).toEqual([field]);
    drain();
    await settle();
    expect(field.value).toBe("Updated\n\nother draft");
    expect(container.textContent).toContain("shot.png");
    expect(fixture.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "send" }));
  });

  it("leaves the composer alone when an edit is cancelled or its message sends unchanged", async () => {
    const { field } = editQueuedImage();
    click([...container.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!);
    drain();
    await settle();
    expect(field.value).toBe("other draft");
  });

  it("leaves a newly queued image alone on empty Enter", () => {
    workingWithoutImageSteering();
    render({ bot: working });
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    flushSync(() => container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(container.querySelector("textarea")!.placeholder).toBe("Atlas is working. Press Enter to steer now");
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(fixture.dispatch.mock.calls.map(([action]) => action.type)).not.toContain("interrupt");
    expect(fixture.dispatch.mock.calls.map(([action]) => action.type)).not.toContain("steerQueued");
  });

  it("offers only the composer stop and explains that the queue continues", () => {
    workingWithoutImageSteering();
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    expect(container.textContent).not.toContain("Stop and send");
    const stop = container.querySelector('button[aria-label="Stop this turn and continue the queue"]');
    click(stop);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "interrupt", botId: bot.id, threadId: bot.threadId });
  });

  it("checks the entire batch before offering Steer all", () => {
    workingWithoutImageSteering();
    fixture.queued = { [bot.threadId]: [{ queueId: "first", text: "First" }, queuedImage] };
    render({ bot: working });
    expect(container.textContent).not.toContain("Steer all");
  });

  it("queues a draft image without offering unsupported steering", () => {
    workingWithoutImageSteering();
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    restoreComposerDraft(`bot:${bot.id}:${bot.threadId}`, { text: "look", attachments: [
      { id: "i", kind: "image", path: "/tmp/i.png", name: "i.png", mime: "image/png", size: 1 },
    ] });
    render({ bot: working });
    click(container.querySelector('[title="Choose how to send this message"]'));
    expect(keys()).toEqual(["queue", "restart"]);
  });

  it("keeps Steer for a queued image when the engine takes images mid-turn", () => {
    fixture.instances = [{
      instanceId: ENGINE, driverKind: "claudeAgent", displayName: "Claude",
      capabilities: { queueing: true, steerImages: true }, snapshot: { state: "available" }, models: { default: "fake", options: [] },
    }];
    fixture.queued = { [bot.threadId]: [{ queueId: "q-image", text: 'Check this\n\n<attached-image path="/tmp/shot.png" name="shot.png" />' }] };
    render({ bot: { ...bot, busy: true } });
    const steer = [...container.querySelectorAll("button")].find((button) => button.textContent === "Steer");
    expect(steer).not.toBeNull();
    click(steer!);
    expect(fixture.dispatch.mock.calls.map(([action]) => action)).toContainEqual(expect.objectContaining({
      type: "steerQueued", botId: bot.id, threadId: bot.threadId, queueId: "q-image",
    }));
  });

  it("reuses approvals while typing and switches to a single bounded approval panel for a new request", () => {
    const check = vi.spyOn(approvals, "pendingApprovals");
    render({ bot });
    const initial = check.mock.calls.length;
    for (const value of ["n", "ni", "你", "你好"]) type(value);
    expect(check).toHaveBeenCalledTimes(initial);
    render({ bot: { ...bot, messages: [{
      id: "ask", at: 1, role: "bot", kind: "options",
      card: { requestId: "r", tool: "Bash", title: "Review", subtitle: "git push\n".repeat(100), options: ["Allow", "Deny"], allowSession: true },
    }] } });
    expect(check).toHaveBeenCalledTimes(initial + 1);
    expect(container.querySelector("textarea")!.disabled).toBe(true);
    const panel = container.querySelector<HTMLElement>('[data-ask-card="approval"]')!;
    expect(panel.classList.contains("max-h-[45dvh]")).toBe(true);
    expect(panel.querySelector(".overflow-y-auto.overscroll-contain")).not.toBeNull();
    click(panel.querySelector("button[aria-expanded]"));
    const action = (label: string) => [...panel.querySelectorAll("button")].find((button) => button.textContent === label)!;
    const cancel = action("Cancel turn");
    expect(cancel.disabled).toBe(false);
    click(action("Approve"));
    expect(cancel.disabled).toBe(true);
    click(cancel);
    expect(fixture.dispatch.mock.calls.map(([a]) => a.type)).toEqual(["decideRequest"]);
  });

  it("keeps prefetch drafts editable without sending on click, Enter, citation or confirmation", () => {
    render({ bot, opening: true });
    const field = container.querySelector("textarea")!;
    expect(field.disabled).toBe(false);
    expect(field.getAttribute("aria-busy")).toBe("true");
    expect(field.placeholder).toBe("Switching conversations…");
    expect(fixture.model?.readOnly).toBe(true);
    type("等我确认");
    expect(sendButton()?.disabled).toBe(true);
    click(sendButton());
    flushSync(() => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    flushSync(() => addCitationToDraft(`bot:${bot.id}:${bot.threadId}`, pasteAttachment("quote"), true));
    render({ bot });
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(field.value).toBe("等我确认");
    expect(sendButton()?.disabled).toBe(false);
    click(sendButton());
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "send", text: expect.stringContaining("quote") }));
  });

  it("allows cancelling citation delivery while uploading without losing the draft", () => {
    const id = `bot:${bot.id}:${bot.threadId}`;
    render({ bot });
    type("keep this");
    flushSync(() => changeDraftAttachmentPending(id, true));
    flushSync(() => addCitationToDraft(id, pasteAttachment("quote"), true));
    const waiting = [...container.querySelectorAll('[role="status"]')].find((node) => node.textContent?.includes("Sending when the upload finishes"));
    click(waiting!.querySelector("button"));
    flushSync(() => changeDraftAttachmentPending(id, false));
    expect(container.querySelector("textarea")!.value).toBe("keep this");
    expect(container.textContent).toContain("quote");
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  it("locks the outgoing thread and its model while switching", () => {
    render({ bot: { ...bot, switchingTo: "other" } });
    const field = container.querySelector("textarea")!;
    expect(field.disabled).toBe(true);
    expect(field.placeholder).toBe("Switching conversations…");
    expect(field.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector('[data-tour="composer"]')?.getAttribute("aria-busy")).toBe("true");
    expect(fixture.model?.readOnly).toBe(true);
  });

  it.each([false, true])("keeps focus and announces an upload while sending is disabled, queue=%s", (busy) => {
    const id = `bot:${bot.id}:${bot.threadId}`;
    render({ bot: { ...bot, busy } });
    const field = container.querySelector("textarea")!;
    field.focus();
    type("正文");
    flushSync(() => changeDraftAttachmentPending(id, true));
    const button = container.querySelector<HTMLButtonElement>("[data-composer-send]")!;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("You can send once attachments are ready");
    expect(button.classList.contains("disabled:opacity-40")).toBe(true);
    expect(container.querySelector('[role="status"] svg[width="14"]')?.parentElement?.textContent).toBe("Adding attachments…");
    expect(document.activeElement).toBe(field);
    flushSync(() => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(fixture.dispatch).not.toHaveBeenCalled();
    flushSync(() => changeDraftAttachmentPending(id, false));
    expect(button.disabled).toBe(false);
    expect(container.textContent).not.toContain("Adding attachments…");
  });

  it.each(["application/pdf", "image/png"])("blocks a remote %s drop before any upload and explains where to send files", (mime) => {
    const fetch = vi.fn(async (_url: string) => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    render({ bot: { ...bot, id: "cloud:atlas", threadId: "cloud:thread" } });
    const file = new File(["data"], mime === "image/png" ? "x.png" : "x.pdf", { type: mime });
    const drop = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
      clientX: 10, clientY: 10, dataTransfer: { types: ["Files"], files: [file] },
    });
    flushSync(() => document.body.dispatchEvent(drop));
    expect(drop.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("To send files to a My Cloud bot");
    expect(fetch.mock.calls.filter(([url]) => /\/api\/(files|attachments)/.test(String(url)))).toEqual([]);
  });

  it("leaves long inline pastes native and keeps end pastes and the queue in one scroll area", () => {
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    const input = container.querySelector("textarea")!;
    const words = "请翻译【原文】并保留格式";
    type(words);
    const paste = (start: number, end: number, text: string) => {
      input.setSelectionRange(start, end);
      const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
        clipboardData: { files: [], items: [], types: ["text/plain"], getData: () => text },
      });
      flushSync(() => input.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const long = "文".repeat(900);
    expect(paste(3, 7, long)).toBe(false);
    expect(paste(3, 3, "行\n".repeat(11))).toBe(false);
    expect(paste(7, words.length, long)).toBe(false);
    expect(input.value).toBe(words);
    expect(paste(words.length, words.length, long)).toBe(true);
    const append = container.querySelector('button[aria-label="Append to message"]')!;
    const scroll = append.closest(".overscroll-contain")!;
    expect(scroll.classList.contains("max-h-[35dvh]")).toBe(true);
    expect(scroll.querySelectorAll(".overflow-y-auto")).toHaveLength(0);
    expect(scroll.querySelector('[aria-label="Queued messages"]')).not.toBeNull();
    expect(append.closest(".flex-wrap")?.classList.contains("p-2")).toBe(true);
    expect(scroll.contains(input)).toBe(false);
    expect(scroll.contains(container.querySelector("[data-composer-send]"))).toBe(false);
    click(append);
    expect(input.value).toBe(`${words}\n\n${long}`);
  });

  it("shows stop progress only for that turn and restores the queue button on failure", async () => {
    forgetStops();
    fixture.queued = { [bot.threadId]: [queuedImage] };
    render({ bot: working });
    const api = Promise.withResolvers<unknown>();
    const error = vi.fn();
    const stop = () => container.querySelector<HTMLButtonElement>('[data-composer-end="stop"]')!;
    click(stop());
    const action = fixture.dispatch.mock.calls.at(-1)![0];
    flushSync(() => sendStop(() => api.promise, action, error));
    expect(stop().disabled).toBe(true);
    expect(stop().querySelector('svg[width="14"].animate-spin')).not.toBeNull();
    expect(stop().getAttribute("aria-label")).toBe("Stop this turn and continue the queue");
    expect(container.textContent).toContain("Stopping this turn…");
    render({ bot: { ...peer, busy: true } });
    expect(stop().disabled).toBe(false);
    render({ bot: working });
    expect(stop().disabled).toBe(true);
    api.reject(new Error("offline"));
    await vi.waitFor(() => expect(stop().disabled).toBe(false));
    expect(error).toHaveBeenCalledOnce();
    expect(container.textContent).not.toContain("Stopping this turn…");
    forgetStops();
  });

  it("isolates an in-flight room stop from the next turn even when the first response arrives late", async () => {
    forgetStops();
    const { threadId } = room;
    const first = Promise.withResolvers<unknown>(), second = Promise.withResolvers<unknown>();
    const api = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const action = { type: "interruptGroup", groupId: room.id, threadId } as const;
    const stop = () => container.querySelector<HTMLButtonElement>('[data-composer-end="stop"]')!;
    render({ group: { ...room, busyBotId: bot.id }, members: [bot, peer] });
    flushSync(() => noteRuntimeTurn({ threadId, turnId: "one", type: "turn.started" }));
    flushSync(() => sendStop(api, action, vi.fn()));
    expect(stop().disabled).toBe(true);
    sendStop(api, action, vi.fn());
    expect(api).toHaveBeenCalledOnce();
    expect(api).toHaveBeenCalledWith("/api/groups/room/interrupt", { method: "POST", body: JSON.stringify({ threadId, turnId: "one" }) });
    flushSync(() => noteRuntimeTurn({ threadId, turnId: "two", type: "turn.started" }));
    expect(stop().disabled).toBe(false);
    flushSync(() => sendStop(api, action, vi.fn()));
    first.resolve({});
    await settle();
    expect(stop().disabled).toBe(true);
    flushSync(() => noteRuntimeTurn({ threadId, turnId: "two", type: "turn.completed" }));
    expect(stop().disabled).toBe(false);
    second.resolve({});
    forgetStops();
  });

  it("keeps the model in the footer while the conversation loads, with the tools put away", () => {
    render({ bot: { ...bot, awaitingThreadSnapshot: true } });
    expect(plus()).toBeNull();
    expect(container.querySelector("[data-test-model]")).not.toBeNull();
  });
});

describe("the Advanced composer in a room", () => {
  it("offers Finish together in the +, shows no model, and keeps the room's accent Send", () => {
    render({ group: room, members: [bot, peer] });
    expect(container.querySelector("[data-test-model]")).toBeNull();
    expect(fixture.groupCall).toBeNull();
    openPlus();
    expect(keys()).toEqual(["attach", "goal"]);
    expect(item("goal")!.textContent).toBe("Finish together");
    restoreComposerDraft(`group:${room.id}:${room.threadId}`, { text: "hello room", attachments: [] });
    render({ group: room, members: [bot, peer] });
    expect(sendButton()!.className.split(" ")).not.toContain(BOT_BUTTON);
    expect(sendButton()!.style.backgroundColor).toBe("var(--color-accent)");
  });
});
