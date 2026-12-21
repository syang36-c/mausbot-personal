// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const api = vi.fn();
vi.mock("@/state/api", () => ({ api: (...args: unknown[]) => api(...args) }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true }));
const { ToolActivity } = await import("./ToolActivity");

const source = { threadId: "th1", messageId: "m1" };
const preview = "a".repeat(1_000);
const whole = `${preview}${"b".repeat(5_000)}`;
let root: Root; let host: HTMLDivElement;

beforeEach(() => { api.mockReset(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (tool: Record<string, unknown>) => act(() => root.render(createElement(ToolActivity, { tool: { name: "Bash", ok: true, ...tool }, source })));
const toggle = async (open: boolean) => {
  const details = host.querySelector("details")!;
  await act(async () => { details.open = open; details.dispatchEvent(new Event("toggle")); });
};
const shown = () => [...host.querySelectorAll("pre")].at(-1)?.textContent;

describe("ToolActivity: a clipped step", () => {
  it("loads its whole output once, when first opened", async () => {
    api.mockResolvedValue({ output: whole });
    render({ output: preview, clipped: true });
    expect(api).not.toHaveBeenCalled();
    await toggle(true);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0]![0]).toBe("/api/threads/th1/messages/m1/tool");
    expect(shown()).toBe(whole);
    expect(host.textContent).not.toContain("Loading the full result");
    await toggle(false);
    await toggle(true);
    expect(api).toHaveBeenCalledTimes(1);
    expect(shown()).toBe(whole);
  });

  it("shows the start with a note while loading, and if loading fails", async () => {
    let fail!: (error: Error) => void;
    api.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    render({ output: preview, clipped: true });
    await toggle(true);
    expect(shown()).toBe(preview);
    expect(host.textContent).toContain("Loading the full result");
    await act(async () => fail(new Error("offline")));
    expect(shown()).toBe(preview);
    expect(host.textContent).toContain("Showing the start of the result only");
  });

  it("cancels the request when closed mid-load, and asks again on reopen", async () => {
    api.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({ output: whole });
    render({ output: preview, clipped: true });
    await toggle(true);
    const first = (api.mock.calls[0]![1] as RequestInit).signal!;
    expect(first.aborted).toBe(false);
    await toggle(false);
    expect(first.aborted).toBe(true);
    await toggle(true);
    expect(api).toHaveBeenCalledTimes(2);
    expect(shown()).toBe(whole);
  });

  it("never fetches a step that came whole", async () => {
    render({ output: "all of it" });
    await toggle(true);
    expect(api).not.toHaveBeenCalled();
    expect(shown()).toBe("all of it");
  });
});

const { StepDetailsContext } = await import("@/lib/transcript-follow");
const { ActivityRun } = await import("./ActivityRun");
const { TurnNarrationRun } = await import("./TurnNarrationRun");
const { JumpToLatestButton } = await import("./JumpToLatestButton");
const { loadLocale, setLocale } = await import("@/lib/i18n");

describe("desktop transcript controls", () => {
  const details = () => ({ openGroups: new Set<string>(), openTools: new Map<string, number>() });
  const click = async (selector: string) => act(async () => { host.querySelector<HTMLElement>(selector)!.click(); });
  afterEach(() => { vi.restoreAllMocks(); setLocale("en"); });

  it("retries in place and copies the input, preview and complete result with feedback", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    api.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ output: whole });
    act(() => root.render(createElement(StepDetailsContext, { value: details() },
      createElement(ToolActivity, { source, tool: { name: "Bash", ok: true, input: "pwd", output: preview, clipped: true } }))));
    await click("summary");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Showing the start of the result only");
    await click('[aria-label="Copy input"]');
    expect(write).toHaveBeenLastCalledWith("pwd");
    expect(host.querySelector('[aria-label="Copied"]')).not.toBeNull();
    await click('[aria-label="Copy preview"]');
    expect(write).toHaveBeenLastCalledWith(preview);
    await click('[role="status"] button');
    expect(api).toHaveBeenCalledTimes(2);
    expect(host.querySelector("details")!.open).toBe(true);
    expect(document.activeElement).toBe(host.querySelectorAll("pre")[1]);
    expect(shown()).toBe(whole);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).not.toContain("Shortened");
    expect(host.textContent).toContain("Check for sensitive information before sharing");
    await click('[aria-label="Copy result"]');
    expect(write).toHaveBeenLastCalledWith(whole);
  });

  it("shows no truncation or result copy action when the tool has no output", async () => {
    act(() => root.render(createElement(StepDetailsContext, { value: details() },
      createElement(ToolActivity, { source, tool: { name: "Read", ok: true } }))));
    await click("summary");
    expect(host.textContent).toContain("No output was recorded");
    expect(host.textContent).not.toContain("Shortened");
    expect(host.querySelectorAll("button")).toHaveLength(1);
    expect(host.querySelector('[aria-label="Copy input"]')).not.toBeNull();
  });

  it("restores a manually opened tool and output offset through run and turn regrouping", async () => {
    await loadLocale("zh");
    const value = details();
    const messages = [source.messageId, "m2"].map((id) => ({ id, at: 1, role: "bot" as const, kind: "activity" as const, tool: { name: "Read", ok: true, output: whole } }));
    const step = (message: typeof messages[number]) => createElement(ToolActivity, { key: message.id, source: { ...source, messageId: message.id }, tool: message.tool });
    const draw = (child: React.ReactNode) => act(() => root.render(createElement(StepDetailsContext, { value }, child)));
    draw(step(messages[0]!));
    await click("summary");
    const output = () => host.querySelectorAll("pre")[1]!;
    output().scrollTop = 312;
    act(() => { output().dispatchEvent(new Event("scroll")); });
    draw(createElement(ActivityRun, { messages, children: messages.map(step) }));
    const toggle = host.querySelector("button")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("details")!.open).toBe(true);
    expect(output().scrollTop).toBe(312);
    toggle.focus();
    act(() => toggle.click());
    expect(host.querySelector("button")).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(toggle.title).toBe("收起步骤");
    expect(output().scrollTop).toBe(312);
    draw(createElement(TurnNarrationRun, { steps: messages, step: (message) => step(messages.find((row) => row.id === message.id)!), label: "old", elapsed: 29_000, title: "显示每一步" }));
    const turn = host.querySelector("button")!;
    expect(turn.title).toBe("收起步骤");
    expect(turn.textContent).toBe("已用时 29 秒 · 2 步");
    expect(host.querySelector("details")!.open).toBe(true);
    expect(output().scrollTop).toBe(312);
    act(() => turn.click());
    expect(host.querySelector("button")).toBe(turn);
    expect(turn.title).toBe("显示每一步");
  });

  it("widens the jump button and names the new reply only when one arrived", async () => {
    await loadLocale("zh");
    const jump = (hasNewReply: boolean) => act(() => root.render(createElement(JumpToLatestButton, { onClick: vi.fn(), hasNewReply })));
    jump(false);
    const button = host.querySelector("button")!;
    expect(button.classList.contains("size-9")).toBe(true);
    expect(button.textContent).toBe("");
    jump(true);
    expect(button.textContent).toBe("有新回复");
    expect(button.getAttribute("aria-label")).toBe("有新回复");
    expect(button.classList.contains("size-9")).toBe(false);
    jump(false);
    expect(button.getAttribute("aria-label")).toBe("跳到最新消息");
  });
});
