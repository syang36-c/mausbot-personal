// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Message } from "@/state/store";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/state/store-select", async (original) => ({ ...await original<typeof import("@/state/store-select")>(), useStoreDispatch: () => fixture.dispatch }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/cloud-guest", () => ({ useCloudGuest: () => null }));

import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { settleApproval, useApprovalSending } from "@/state/approval-decisions";
import { AskReply } from "./AskCard";
import { ApprovalCard } from "./ApprovalCard";
import { pendingApprovals, PendingApprovalActions, PendingApprovalPanel } from "./PendingApproval";

const bot = { id: "bot-1", name: "Scout" } as Bot;
const message = (card: Partial<NonNullable<Message["card"]>> = {}): Message => ({
  id: "approval-1", at: 1, role: "bot", kind: "options",
  card: { title: "Approval needed", subtitle: "git push", options: ["Allow", "Deny"], tool: "Bash", requestId: "request-1", allowSession: true, ...card },
});

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.dispatch.mockReset();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const id of ["thread-1", "t"]) settleApproval(id, message({ answered: "allow" }));
  container.remove(); setLocale("en"); setAdvancedMode(false); vi.unstubAllGlobals();
});

async function waitingCard() {
  const pending = pendingApprovals([message()])[0]!;
  await act(async () => root.render(createElement(PendingApprovalPanel, {
    pending, botName: bot.name, count: 1, index: 0,
    actions: createElement(PendingApprovalActions, { part: "primary", pending, threadId: "thread-1", bot, onCancelTurn: () => {} }),
  })));
  const button = (label: string) => [...container.querySelectorAll("button")].find((one) => one.textContent === label)!;
  return { approve: button("Approve"), decline: button("Decline"), session: button("Allow for this session") };
}
const click = (button: HTMLButtonElement) => act(async () => button.click());

describe("a waiting approval", () => {
  it("offers a standing app permission separately from approving once", async () => {
    const tool = "GOOGLEDRIVE_DOWNLOAD_FILE";
    const allowKey = "app-tool:" + tool;
    const pending = pendingApprovals([message({ tool, allowKey, outboundRequest: { tool, app: "Google Drive", calls: [{ app: "Google Drive", label: "Download file" }] } })])[0]!;
    await act(async () => root.render(createElement(PendingApprovalActions, { pending, bot, threadId: "t", onCancelTurn: () => {} })));
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map(b => b.textContent)).toContain("Allow Google Drive · Download file in all conversations with Scout");
    await click(buttons.find(b => b.textContent === "Allow Google Drive · Download file in all conversations with Scout")!);
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ behavior: "allow", alwaysAllow: { botId: bot.id, key: allowKey } }));
  });

  it("shows the site and one-time computer access before both Chinese choices", async () => {
    setLocale("zh");
    const pending = pendingApprovals([message({ tool: "use_your_computer", allowSession: undefined, yourComputer: { app: "Chrome", site: "calendar.google.com" } })])[0]!;
    await act(async () => root.render(createElement(PendingApprovalPanel, {
      pending, botName: bot.name, count: 1, index: 0,
      actions: createElement(PendingApprovalActions, { part: "primary", pending, threadId: "t", bot, onCancelTurn: () => {} }),
    })));
    expect(container.querySelector("[data-approval-title]")).toBeNull();
    const visible = container.textContent!.split("拒绝")[0]!;
    expect(visible).toContain("Chrome");
    expect(visible).toContain("calendar.google.com");
    expect(visible).toContain("仅限本次请求");
    expect(visible).not.toContain("I need");
    expect([...container.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["拒绝", "仅允许本次"]);
  });

  it("says what it is, who asks and what would run, and sends nothing until answered", async () => {
    const { approve, decline } = await waitingCard();
    expect(container.querySelector("[data-approval-title]")?.textContent).toBe("Approval required");
    expect(container.textContent).toContain("Scout wants to run a command");
    expect(container.textContent).toContain("git push");
    expect(approve.disabled).toBe(false);
    expect(decline.disabled).toBe(false);
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  it("sends one answer however often it is clicked, with every answer off while it is on its way", async () => {
    const { approve, decline, session } = await waitingCard();
    await click(approve);
    await click(approve);
    await click(decline);
    await click(session);
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch.mock.calls[0]![0]).toMatchObject({ type: "decideRequest", requestId: "request-1", behavior: "allow" });
    expect([approve.disabled, decline.disabled, session.disabled]).toEqual([true, true, true]);
    expect(approve.getAttribute("aria-busy")).toBe("true");
  });

  it("declines with one answer too", async () => {
    const { decline } = await waitingCard();
    await click(decline);
    await click(decline);
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch.mock.calls[0]![0]).toMatchObject({ behavior: "deny" });
  });

  it("can be answered again when sending the answer failed", async () => {
    const { approve } = await waitingCard();
    await click(approve);
    await act(async () => (fixture.dispatch.mock.calls[0]![0] as { onError(message: string): void }).onError("offline"));
    expect(approve.disabled).toBe(false);
    await click(approve);
    expect(fixture.dispatch).toHaveBeenCalledTimes(2);
  });
});

describe("an answered approval, in the conversation", () => {
  const settled = async (card: Partial<NonNullable<Message["card"]>>) => {
    await act(async () => root.render(createElement(ApprovalCard, { bot, message: message(card), threadId: "thread-1" })));
    return container.querySelector("[data-approval-row]")!;
  };

  it("reads approved, declined or expired on one quiet line", async () => {
    expect((await settled({ answered: "allow" })).textContent).toContain("Approved");
    expect((await settled({ answered: "deny" })).textContent).toContain("Declined");
    const expired = await settled({ expired: true });
    expect(expired.textContent).toContain("No answer in time. It did not run");
    expect(expired.getAttribute("data-approval-row")).toBe("settled");
    expect(container.querySelector("button[data-approval-action], [data-ask-card]")).toBeNull();
  });
});

const choice = (label: string) => [...container.querySelectorAll("button")].find(one => one.textContent === label)!;
async function composerCard(card: Partial<NonNullable<Message["card"]>> = {}) {
  setLocale("zh");
  setAdvancedMode(true);
  const pending = pendingApprovals([message(card)])[0]!;
  const onCancelTurn = vi.fn();
  await act(async () => root.render(createElement(PendingApprovalPanel, {
    pending, threadId: "thread-1", count: 1, index: 0, botName: bot.name, composer: { bot, onCancelTurn },
  })));
  return { onCancelTurn, pending };
}

it("keeps a 100-line command scrollable between the composer heading and decisions at 720px", async () => {
  vi.stubGlobal("innerHeight", 720);
  const command = Array.from({ length: 100 }, (_, i) => "echo " + (i + 1)).join("\n");
  await composerCard({ subtitle: command });
  await click(choice("显示全部"));
  const panel = container.querySelector('[data-ask-card="approval"]')!;
  expect(panel.className).toContain("max-h-[45dvh]");
  const scroll = panel.querySelector(".overflow-y-auto")!;
  expect(scroll.className).toContain("overscroll-contain");
  const raw = scroll.querySelector<HTMLElement>('[tabindex="0"]')!;
  raw.focus();
  expect(document.activeElement).toBe(raw);
  expect(raw.textContent).toBe(command);
  expect(raw.className).not.toContain("line-clamp");
  expect(scroll.contains(choice("仅允许本次"))).toBe(false);
  expect(scroll.contains(panel.querySelector("[data-approval-title]"))).toBe(false);
  expect(choice("收起").className).toContain("sticky");
  await click(choice("收起"));
  expect(raw.className).toContain("line-clamp-3");
});

it("locks every composer decision including cancel and keeps details open on failure", async () => {
  const { onCancelTurn } = await composerCard();
  const details = container.querySelector<HTMLButtonElement>("button[aria-controls]")!;
  await click(details);
  const allow = choice("仅允许本次"), cancel = choice("取消本轮");
  await click(allow);
  expect(allow.textContent).toBe("提交中…");
  expect([...container.querySelectorAll("button")].filter(b => b !== details).every(b => b.disabled)).toBe(true);
  await click(cancel);
  expect(onCancelTurn).not.toHaveBeenCalled();
  await act(async () => fixture.dispatch.mock.calls[0]![0].onDecisionFailure("offline", false));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("offline");
  expect(details.getAttribute("aria-expanded")).toBe("true");
  expect(cancel.disabled).toBe(false);
  await click(choice("拒绝"));
  expect(choice("提交中…").getAttribute("aria-busy")).toBe("true");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("omits an empty disclosure for a computer request", async () => {
  await composerCard({ tool: "turn_on_your_computer", subtitle: "", computerAsk: { need: "screen", reason: "not-running", device: "PC", state: "asking", why: "Review" } });
  expect(container.querySelector("button[aria-controls]")).toBeNull();
});

it("shows permanent deletion consequences in both cards and focuses cancel", async () => {
  const { pending } = await composerCard({ tool: "team_setup", title: "Delete bot", subtitle: "Permanently removes", teamSetupRequest: {
    version: 1, requestId: "request-1", botId: "chief", threadId: "thread-1", requesterRevision: "v", reason: "项目结束", createdAt: 1, operations: [], newTeams: [],
    deletion: { botId: "old", name: "Dev", expectedRevision: "v" },
  } });
  const check = () => {
    expect(container.textContent).toContain("永久删除 @Dev？");
    expect(container.textContent).toContain("所有对话、记忆、指令、技能和独占电脑都会删除，无法撤销。项目文件和共享电脑会保留。");
    expect(container.textContent).toContain("项目结束");
    expect(container.textContent).not.toContain("Permanently removes");
  };
  check();
  expect(choice("永久删除").className).toContain("bg-danger");
  expect(document.activeElement).toBe(choice("取消"));
  await act(async () => root.render(createElement(ApprovalCard, { bot, message: pending.message })));
  check();
});

it("shares a submitted grant with a remounted composer and inbox even when the response fails while away", async () => {
  const { pending } = await composerCard({ allowKey: "peer:dev" });
  await click(choice("允许 Scout 的所有对话使用「peer:dev」"));
  const action = fixture.dispatch.mock.calls[0]![0];
  const inbox = (threadId: string) => createElement(PendingApprovalActions, { pending, threadId, part: "primary", tag: "inbox", bot, onCancelTurn: vi.fn() });
  await act(async () => root.render(inbox("thread-1")));
  expect(choice("拒绝").disabled).toBe(true);
  await act(async () => root.render(inbox("another")));
  expect(choice("拒绝").disabled).toBe(false);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ messages: [pending.message] })));
  await act(async () => action.onDecisionFailure("offline", true));
  await act(async () => root.render(inbox("thread-1")));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("已为 Scout 记住「peer:dev」");
  expect(choice("拒绝")).toBeUndefined();
  await composerCard({ allowKey: "peer:dev" });
  expect(choice("拒绝")).toBeUndefined();
  await click(choice("仅重试本次决定"));
  expect(fixture.dispatch.mock.calls.at(-1)![0]).toMatchObject({ behavior: "allow", alwaysAllow: undefined });
});

it("locks stop for only the submitting request and releases it on failure and settlement", async () => {
  const pending = pendingApprovals([message()])[0]!;
  function Stop() {
    return createElement("button", { disabled: useApprovalSending("thread-1", pending.requestId) }, "Stop");
  }
  await act(async () => root.render(createElement("div", null,
    createElement(PendingApprovalActions, { pending, bot, threadId: "thread-1", onCancelTurn: vi.fn() }), createElement(Stop))));
  await click(choice("Approve"));
  expect(choice("Stop").disabled).toBe(true);
  await act(async () => fixture.dispatch.mock.calls[0]![0].onError("offline"));
  expect(choice("Stop").disabled).toBe(false);
  await click(choice("Approve"));
  act(() => settleApproval("thread-1", message({ requestId: "other", expired: true })));
  expect(choice("Stop").disabled).toBe(true);
  act(() => settleApproval("thread-1", message({ answered: "allow" })));
  expect(choice("Stop").disabled).toBe(false);
});

it.each(["pending", "settled", "unknown", "not saved"])("handles a remembered permission with the request %s", async outcome => {
  const { pending } = await composerCard({ allowKey: "peer:dev" });
  const refresh = vi.fn(async () => outcome === "unknown" ? Response.json({}, { status: 500 }) :
    Response.json({ messages: [outcome === "settled" ? message({ answered: "allow" }) : pending.message] }));
  vi.stubGlobal("fetch", refresh);
  await click(choice("允许 Scout 的所有对话使用「peer:dev」"));
  const action = fixture.dispatch.mock.calls[0]![0];
  expect(action.alwaysAllow).toEqual({ key: "peer:dev", botId: bot.id });
  await act(async () => action.onDecisionFailure("offline", outcome !== "not saved"));
  if (outcome === "not saved") {
    expect(refresh).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("未能保存长期权限");
    expect(choice("仅允许本次").disabled).toBe(false);
    return;
  }
  expect(refresh).toHaveBeenCalledWith("/api/threads/thread-1/messages?around=approval-1&limit=1", expect.anything());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("已为 Scout 记住「peer:dev」");
  expect(choice("拒绝")).toBeUndefined();
  await click(choice("查看权限"));
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: true, section: "access", botId: bot.id });
  if (outcome === "settled") {
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "messagePatched", message: message({ answered: "allow" }) }));
    expect(choice("仅重试本次决定")).toBeUndefined();
    return;
  }
  if (outcome === "unknown") {
    expect(choice("仅重试本次决定")).toBeUndefined();
    refresh.mockResolvedValueOnce(Response.json({ messages: [pending.message] }));
    await click(choice("刷新请求状态"));
  }
  await click(choice("仅重试本次决定"));
  expect(fixture.dispatch.mock.calls.at(-1)![0]).toMatchObject({ requestId: pending.requestId, behavior: "allow", alwaysAllow: undefined, always: undefined, rememberCommand: undefined });
});

it("shows a desktop focus ring only for the reply textarea", async () => {
  setAdvancedMode(true);
  await act(async () => root.render(createElement(AskReply, { label: "Answer", placeholder: "", color: undefined, value: "ok", onSend: vi.fn(), onChange: vi.fn() })));
  const form = container.querySelector("form")!;
  expect(form.className).toContain("has-[textarea:focus-visible]:ring-2");
  expect(form.className).toContain("has-[textarea:focus-visible]:ring-focus");
  expect(form.className).not.toContain("focus-within:");
});
