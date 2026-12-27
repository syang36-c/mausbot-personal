// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import { HerdrWorkspaceHeader, type HerdrWorkspaceHeaderProps } from "./HerdrWorkspaceHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const space: HerdrSpace = {
  id: "wsl/sp1", machine: "wsl", name: "StoraGent", cwd: "/home/u/StoraGent", color: "ansi2", activeTabId: "tab-a",
  tabs: [
    { id: "tab-a", title: "", root: { kind: "leaf", id: "p1", terminalId: "wsl/t1", agentId: "herdr:wsl:t1" } },
    { id: "tab-b", title: "Done task", named: true, root: { kind: "leaf", id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" } },
  ],
};
const render = (props: Partial<HerdrWorkspaceHeaderProps>) => act(() => root.render(createElement(HerdrWorkspaceHeader, {
  activeSpace: space, led: [], terminalsListed: false, syntheticTab: space.tabs[0]!, agentsById: new Map(), agentsByTerminal: new Map(),
  visibleDocs: [], activeDocId: null, splitDocBeside: false, spawningPane: false, effectiveCwd: space.cwd,
  inspectorMode: null, hasActiveAgent: true, adopting: false, adoptedFlash: false,
  onSelectTerminalTab: vi.fn(), onCloseTerminalTab: vi.fn(), onSelectDoc: vi.fn(), onCloseDoc: vi.fn(),
  onToggleInspector: vi.fn(), onAdopt: vi.fn(), onAddTab: vi.fn(), ...props,
})));

it("draws no terminal tab while the sidebar lists the terminals, and keeps the documents, the + and the four actions", () => {
  const onAddTab = vi.fn();
  render({ terminalsListed: true, onAddTab });
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  render({ terminalsListed: true, onAddTab, visibleDocs: [{ id: "d", kind: "file", path: "计划.md", title: "计划.md", cwd: space.cwd }] });
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["计划.md"]);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="New terminal"]')!.click());
  expect(onAddTab).toHaveBeenCalledOnce();
  for (const label of ["Files", "Changes", "Pin to chat"]) expect(host.querySelector(`[title="${label}"]`)).not.toBeNull();
  expect(host.querySelector('[data-testid="workspace-open-atelier-button"]')).not.toBeNull();
  expect(host.querySelector('[title="StoraGent · wsl · /home/u/StoraGent"]')).not.toBeNull();
});

it("selects a tab whose panes have all ended by the agent its pane held", () => {
  const onSelectTerminalTab = vi.fn();
  render({ onSelectTerminalTab });
  const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.includes("Done task"))!;
  act(() => tab.click());
  expect(onSelectTerminalTab).toHaveBeenCalledWith("herdr:wsl:t2");
});
