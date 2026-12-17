// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import { HerdrWorkspaceHeader } from "./HerdrWorkspaceHeader";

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

it("selects a tab whose panes have all ended by the agent its pane held", () => {
  const space: HerdrSpace = {
    id: "wsl/sp1", machine: "wsl", name: "StoraGent", cwd: "/home/u/StoraGent", color: "ansi2", activeTabId: "tab-a",
    tabs: [
      { id: "tab-a", title: "", root: { kind: "leaf", id: "p1", terminalId: "wsl/t1", agentId: "herdr:wsl:t1" } },
      { id: "tab-b", title: "Done task", root: { kind: "leaf", id: "p2", terminalId: "wsl/t2", agentId: "herdr:wsl:t2" } },
    ],
  };
  const onSelectTerminalTab = vi.fn();
  act(() => root.render(createElement(HerdrWorkspaceHeader, {
    activeSpace: space, syntheticTab: space.tabs[0]!, agentsById: new Map(), agentsByTerminal: new Map(),
    visibleDocs: [], activeDocId: null, splitDocBeside: false, spawningPane: false, effectiveCwd: space.cwd,
    inspectorMode: null, hasActiveAgent: false, adopting: false, adoptedFlash: false,
    onSelectTerminalTab, onCloseTerminalTab: vi.fn(), onSelectDoc: vi.fn(), onCloseDoc: vi.fn(),
    onToggleInspector: vi.fn(), onAdopt: vi.fn(),
  })));
  const tab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.includes("Done task"))!;
  act(() => tab.click());
  expect(onSelectTerminalTab).toHaveBeenCalledWith("herdr:wsl:t2");
});
