// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, Message } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bots = vi.hoisted(() => [] as Bot[]);
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: {
        ...original.initialState,
        bots,
        focusMessage: { threadId: "room-thread", messageId: "agent", nonce: 1, consumed: false },
      },
      dispatch: vi.fn(),
    }),
  };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { ToolCallsRow } = await import("./AppSettingsRows");
const { GroupView } = await import("./GroupView");

const member = (id: string, name: string) =>
  ({ id, name, color: "blue", busy: false, messages: [], notifications: true, unread: false, title: "", description: "", modelSelection: { instanceId: "test", model: "default" } }) as unknown as Bot;
bots.push(member("ada", "Ada"));

const at = Date.UTC(2026, 10, 11, 12);
const from = { botId: "ada", name: "Ada", color: "blue" } as const;
const step = (id: string, name: string, itemId: string): Message =>
  ({ id, role: "bot", kind: "activity", at, turnId: "turn-1", from, tool: { name, ok: true, itemId } });
const child: Message = {
  id: "child", role: "bot", kind: "subagent", at, turnId: "turn-1",
  subagent: {
    agentId: "task-1", parentItemId: "task-1", description: "Inspect the code", status: "done",
    startedAt: at, completedAt: at + 1_000, entries: [], output: "report",
  },
};
const room: Group = {
  id: "room", threadId: "room-thread", name: "Planning", memberIds: ["ada"],
  defaultResponder: { kind: "member", botId: "ada" },
  bulletin: "", unread: false, createdAt: 1, setupCompletedAt: 1, turnStartedAt: at,
  messages: [
    { id: "u", role: "user", kind: "text", at, text: "Inspect" },
    step("agent", "Agent", "task-1"),
    step("bash", "Bash", "bash-1"),
    child,
  ],
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem("omb-advanced-chat-tools");
  vi.unstubAllGlobals();
});

describe("a room run's subagent rows", () => {
  it("keeps the child activity under its Agent step when the run is expanded", async () => {
    await act(async () => root.render(createElement("div", null, createElement(ToolCallsRow), createElement(GroupView, { group: room }))));
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Show tool calls in chat"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector('[data-testid="subagent-mark"]')).toBeNull();
    await act(async () => toggle.click());
    expect(localStorage.getItem("omb-advanced-chat-tools")).toBe("show");
    expect(host.textContent).toContain("Agent");
    expect(host.querySelector('[data-testid="subagent-mark"]')).not.toBeNull();
    expect(host.textContent).toContain("Inspect the code");
  });
});
