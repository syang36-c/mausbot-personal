// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { TerminalScreenCard } from "./TerminalScreenCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const MODEL = ["▔".repeat(60), "  Select model", "", "    1.  Opus 5.6", "  ❯ 2.  Haiku 5.5 ✔", "", "  ↑/↓ to navigate · enter to save · esc to cancel"].join("\n");
const EFFORT = ["─".repeat(60), "Set Effort", "", "  ◂ ◉───○ ▸", "", "Keyboard: ←/→ Effort  enter Select  esc Go Back"].join("\n");

const show = (screenText: string, change: Partial<ExternalAgentRecord> = {}) => {
  const press = vi.fn();
  const agent: ExternalAgentRecord = { id: "a", source: "herdr", machine: "wsl", program: "claude", title: "a", attention: "idle", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true, ...change };
  act(() => root.render(createElement(TerminalScreenCard, { agent, screenText, busy: false, onSendKeys: press, onSendText: vi.fn() })));
  const buttons = [...host.querySelectorAll("button")];
  return { press, labels: buttons.map((button) => button.textContent), click: (label: string) => act(() => buttons.find((button) => button.textContent === label)!.click()) };
};

it("shows a menu the terminal has open, picks from it and closes it", () => {
  const { press, labels, click } = show(MODEL);
  expect(host.querySelector("pre")!.textContent).toContain("Select model");
  expect(labels).toEqual(["Close", "1. Opus 5.6", "2. Haiku 5.5 ✔"]);
  click("1. Opus 5.6");
  click("Close");
  expect(press.mock.calls).toEqual([[["Up", "Enter"], true], [["Escape"], true]]);
});

it("gives a slider its arrows and Enter, also while the AI works", () => {
  const { press, labels, click } = show(EFFORT, { program: "antigravity", attention: "working" });
  expect(labels).toEqual(["←", "→", "Enter", "Close"]);
  click("→");
  expect(press).toHaveBeenCalledWith(["Right"], true);
});

it("shows nothing for a shell, a terminal that has ended or a screen with no panel", () => {
  for (const [screen, change] of [[MODEL, { program: "shell" }], [MODEL, { canKeys: false }], ["❯ \n  ? for shortcuts", {}]] as const) {
    show(screen, change);
    expect(host.innerHTML).toBe("");
  }
});

it("does not take a prompt just answered for a panel left open", () => {
  const TRUST = ["─".repeat(60), " Trust this folder?", "", " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel"].join("\n");
  show(TRUST, { attention: "blocked", starting: true });
  expect(host.querySelector('[data-testid="blocked-decision-card"]')).not.toBeNull();
  show(TRUST);
  expect(host.innerHTML).toBe("");
  show(MODEL);
  expect(host.querySelector('[data-testid="open-panel-card"]')).not.toBeNull();
});
