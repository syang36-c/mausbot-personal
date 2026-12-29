// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const apiMock = vi.fn();
const refreshMock = vi.fn(async () => {});
const selectWorkspaceSpaceMock = vi.fn();
const upsertWorkspaceSpaceMock = vi.fn();

const space1: HerdrSpace = { id: "wsl/sp1", name: "Repo A", rawName: "Repo A", machine: "wsl", cwd: "/repo", color: "blue", tabs: [], version: 1 };
const space2: HerdrSpace = { id: "wsl/sp2", name: "Repo B", rawName: "Repo B", machine: "wsl", cwd: "/repo", color: "green", tabs: [], version: 1 };
const downLead: ExternalAgentRecord = {
  id: "herdr:wsl:t2",
  source: "herdr",
  machine: "wsl",
  program: "shell",
  title: "lead",
  terminalId: "wsl/t2",
  space: space2.id,
  coordinator: true,
  coordinatorEngine: "codex",
  attention: "idle",
  updatedAt: "2026-12-29T00:00:00Z",
  canSend: true,
  canKeys: true,
  canInterrupt: true,
};

vi.mock("@/state/api", () => ({ api: (...args: unknown[]) => apiMock(...args) }));
vi.mock("@/lib/external-agents-store", async (orig) => {
  const actual = await orig<typeof import("@/lib/external-agents-store")>();
  return {
    ...actual,
    useExternalAgentsStore: () => ({ agents: [downLead], spaces: [space1, space2], refresh: refreshMock }),
    selectWorkspaceSpace: (...args: unknown[]) => selectWorkspaceSpaceMock(...args),
    upsertWorkspaceSpace: (...args: unknown[]) => upsertWorkspaceSpaceMock(...args),
  };
});

import { CoordinatorDown } from "./CoordinatorDown";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  setLocale("en");
  apiMock.mockReset();
  refreshMock.mockClear();
  selectWorkspaceSpaceMock.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("CoordinatorDown", () => {
  it("passes the resolved spaceId when restarting a down coordinator in a shared-folder space", async () => {
    apiMock.mockResolvedValue({ space: space2 });
    act(() => root.render(createElement(CoordinatorDown, { agent: downLead, cwd: "/repo" })));
    const btn = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => { btn.click(); });
    expect(apiMock).toHaveBeenCalledWith("/api/external-agents/spaces", {
      method: "POST",
      body: JSON.stringify({ machine: "wsl", spaceId: space2.id, cwd: "/repo", coordinator: "codex" }),
    });
  });
});
