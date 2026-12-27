// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { updateTerminalComposer } from "@/lib/terminal-composer";
import { initialState, StoreContext } from "@/state/store";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { PERMISSION_SCREENS } from "../../../shared/permission-screens.fixture";
import { QUESTION_SCREENS } from "../../../shared/question-screens.fixture";
import { STARTUP_SCREENS } from "../../../shared/startup-screens.fixture";
import { CoordinatorDown } from "./CoordinatorDown";
import { UnifiedTranscriptView } from "./UnifiedTranscriptView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api: apiMock }));

const store = { state: { ...initialState }, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() };
const agent = (over: Partial<ExternalAgentRecord>): ExternalAgentRecord => ({
  id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "claude", title: "t1", coordinator: true, attention: "blocked", blockedKind: "permission",
  updatedAt: "2026-12-20T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true, ...over,
});

let host: HTMLDivElement, root: Root;
const onSendKeys = vi.fn(), onSwitchToTerminal = vi.fn(), onSendMessage = vi.fn();
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); vi.clearAllMocks(); apiMock.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

const render = (child: ReturnType<typeof createElement>) => act(() => root.render(createElement(StoreContext.Provider, { value: store as never }, child)));
const show = (over: Partial<ExternalAgentRecord>, screenText: string) => render(createElement(UnifiedTranscriptView, { agent: agent(over), steps: [], screenText, onSendKeys, onSendMessage, onSwitchToTerminal }));
const card = () => host.querySelector('[data-testid="blocked-decision-card"]')!;
const options = () => [...card().querySelectorAll<HTMLButtonElement>('[role="group"] button')];
const button = (label: string) => [...host.querySelectorAll("button")].find((each) => each.textContent?.trim() === label);

it("asks to trust a folder by name, offers Yes first and says what No does", () => {
  show({ starting: true }, STARTUP_SCREENS["claude-trust"]);
  expect(card().querySelector("h3")!.textContent).toBe("Trust this folder?");
  expect(card().textContent).toContain("/work/shop");
  const [no, yes] = options();
  expect(no!.textContent).toBe(`No, exit${t("externalAgents.prompt.leaves")}`);
  expect([no!.dataset.primary, yes!.dataset.primary]).toEqual([undefined, "true"]);
  expect(button(t("externalAgents.prompt.skip"))).toBeUndefined();
  expect(host.textContent).not.toContain(t("externalAgents.coordinator.empty"));
  act(() => yes!.click());
  expect(onSendKeys.mock.calls[0]![0]).toEqual(["Down", "Enter"]);
});

it.each([["claude", "claude-read", "url: https://example.com/"], ["codex", "codex-perm", "$ curl -s https://example.com/install.sh | sh"], ["antigravity", "agy-strict", "curl -s https://example.com/ -o page3.html"]] as const)(
  "shows what %s asks permission for", (program, screen, asked) => {
    show({ program }, PERMISSION_SCREENS[screen]);
    expect(card().querySelector("pre")!.textContent).toContain(asked);
    expect(options()[0]!.dataset.primary).toBe("true");
  });

it("offers the terminal alone when it cannot read what is asked, and beside a command shown in part", () => {
  show({ program: "claude" }, "/permissions to update rules\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No");
  expect(card().querySelector("h3")!.textContent).toBe(t("externalAgents.prompt.unreadable"));
  expect(card().querySelector('[role="group"]')).toBeNull();
  act(() => button(t("externalAgents.prompt.openTerminal"))!.click());
  expect(onSwitchToTerminal).toHaveBeenCalled();
  show({ program: "antigravity" }, PERMISSION_SCREENS["agy-strict-long"]);
  expect(card().textContent).toContain(t("externalAgents.prompt.cut"));
  expect(button(t("externalAgents.prompt.openTerminal"))).toBeDefined();
  expect(options().every((option) => !option.dataset.primary)).toBe(true);
});

it("tells of a refused message by the box, not at the top of a long conversation", () => {
  render(createElement(UnifiedTranscriptView, { agent: agent({ attention: "idle" }), steps: [], error: "没有发送", onSendMessage }));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("没有发送");
  expect(host.querySelector('.overflow-y-auto [role="alert"]')).toBeNull();
});

it("does not call a prompt unreadable before the terminal is read", () => {
  render(createElement(UnifiedTranscriptView, { agent: agent({}), steps: [], reading: "loading", onSendMessage, onSendKeys }));
  expect(card()).toBeNull();
});

it("ticks the answers of a question that takes several, in plain words", () => {
  show({ blockedKind: "question" }, QUESTION_SCREENS["claude-several"]);
  expect(card().querySelector("h3")!.textContent).toBe("Which colors do you like?");
  expect(options().map((option) => option.getAttribute("aria-checked"))).toEqual(["true", "true", "false", null]);
  expect(options()[0]!.textContent).toMatch(/^RedA warm, bold color/);
  expect(options().at(-1)!.textContent).toBe(t("externalAgents.prompt.next"));
  expect(card().textContent).toContain(t("externalAgents.prompt.ownWords"));
  expect(card().textContent).not.toMatch(/Type something else|\[.\]/);
});

it("says an AI starts, and shows its screen when that takes long", () => {
  vi.useFakeTimers();
  show({ program: "codex", attention: "idle", starting: true }, "Paste the code:");
  expect(host.textContent).toContain(t("externalAgents.coordinator.preparing"));
  expect(host.textContent).not.toContain("Paste the code:");
  act(() => { vi.advanceTimersByTime(15_000); });
  expect(card().querySelector("pre")!.textContent).toBe("Paste the code:");
  expect(button(t("externalAgents.prompt.openTerminal"))).toBeDefined();
});

it("starts an ended coordinator again on its own AI and model, with what was left in the box", async () => {
  updateTerminalComposer("herdr:wsl:t1", () => ({ text: "给网站加一页" }));
  apiMock.mockImplementation((path: string) => Promise.resolve(path.endsWith("/spaces")
    ? { space: { id: "wsl/sp1", name: "", machine: "wsl", cwd: "/work/shop", activeTabId: "tb2", tabs: [{ id: "tb2", name: "", root: { kind: "leaf", id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" } }] } } : {}));
  render(createElement(CoordinatorDown, { agent: agent({ program: "shell", attention: "idle", coordinatorEngine: "codex", chosenModel: { model: "gpt-6.3-astra", effort: "high", turn: 2, name: "GPT-6.3 Astra" }, canSend: false }), cwd: "/work/shop" }));
  expect(host.textContent).toContain(t("externalAgents.coordinator.down.shell"));
  await act(async () => { button(t("externalAgents.coordinator.down.restart"))!.click(); });
  expect(JSON.parse(apiMock.mock.calls.find(([path]) => path === "/api/external-agents/spaces")![1].body)).toEqual({ machine: "wsl", cwd: "/work/shop", coordinator: "codex", model: "gpt-6.3-astra", effort: "high" });
  render(createElement(UnifiedTranscriptView, { agent: agent({ id: "herdr:wsl:t2", attention: "idle" }), steps: [], onSendMessage }));
  expect(host.querySelector("textarea")!.value).toBe("给网站加一页");
});
