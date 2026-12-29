// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import { setLocale } from "@/lib/i18n";
import { HerdrMinimizedDock } from "./HerdrMinimizedDock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const terminal = (n: number, title: string, attention: ExternalAgentRecord["attention"] = "idle"): ExternalAgentRecord => ({
  id: `herdr:wsl:t${n}`, source: "herdr", machine: "wsl", program: "claude", title, terminalId: `wsl/t${n}`,
  cwd: "/home/u/project/StoraGent", attention, updatedAt: "2026-12-14T10:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  setLocale("zh");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("HerdrMinimizedDock", () => {
  it("shows one labelled button per minimized session and restores the one clicked", () => {
    const onRestore = vi.fn();
    const origin = terminal(1, "Origin 与 SaaS 集成方式", "done");
    act(() => root.render(createElement(HerdrMinimizedDock, { agents: [origin, { ...terminal(2, "shell (wsl/t2)"), program: "shell" }], spaceName: "StoraGent", onRestore })));
    const dock = host.querySelector('[aria-label="已最小化"]')!;
    expect(dock.textContent).toContain("已最小化");
    const buttons = [...dock.querySelectorAll("button")];
    expect(buttons.map((b) => b.title)).toEqual(["恢复终端：Origin 与 SaaS 集成方式", "恢复终端：终端"]);
    act(() => buttons[0]!.click());
    expect(onRestore).toHaveBeenCalledWith(origin);
  });

  it("renders nothing when no session is minimized", () => {
    act(() => root.render(createElement(HerdrMinimizedDock, { agents: [], spaceName: "", onRestore: vi.fn() })));
    expect(host.innerHTML).toBe("");
  });

  it("shows a StatusMark for minimized sessions needing attention", () => {
    const blocked = terminal(3, "Blocked Agent", "blocked");
    act(() => root.render(createElement(HerdrMinimizedDock, { agents: [blocked], spaceName: "StoraGent", onRestore: vi.fn() })));
    const dock = host.querySelector('[aria-label="已最小化"]')!;
    expect(dock.querySelector('[role="img"]')).not.toBeNull();
  });
});
