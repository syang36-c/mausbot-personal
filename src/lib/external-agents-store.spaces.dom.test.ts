// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { useExternalAgentsStore } from "./external-agents-store";
import { publishExternalAgentEvent } from "./live-events";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api }));

const agent: ExternalAgentRecord = {
  id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "codex", title: "t1", terminalId: "wsl/t1",
  attention: "idle", cwd: "/a", space: "one", tab: "first", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
};

it("reads the spaces again when their layout changes, not when a terminal's status changes", async () => {
  vi.useFakeTimers();
  api.mockImplementation(async (path: string) => path === "/api/external-agents"
    ? { agents: [agent], herdrConnected: true }
    : path === "/api/external-agents/spaces" ? { spaces: [], versions: {} } : null);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(() => (useExternalAgentsStore(), null))));
  await act(async () => vi.advanceTimersByTimeAsync(1).then(() => {}));
  const spaceReads = () => api.mock.calls.filter(([path]) => path === "/api/external-agents/spaces").length;
  const before = spaceReads();

  await act(async () => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...agent, attention: "working" }, at: "" }));
  await act(async () => vi.advanceTimersByTimeAsync(1_000).then(() => {}));
  expect(spaceReads()).toBe(before);

  await act(async () => publishExternalAgentEvent({ type: "external_agent.updated", docsChanged: true, at: "" }));
  await act(async () => vi.advanceTimersByTimeAsync(1_000).then(() => {}));
  expect(spaceReads()).toBe(before + 1);

  let previous = agent;
  for (const change of [{ cwd: "/b" }, { space: "two" }, { tab: "second" }]) {
    const count = spaceReads();
    previous = { ...previous, ...change };
    await act(async () => {
      publishExternalAgentEvent({ type: "external_agent.updated", agent: previous, at: "" });
      publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...previous, attention: "working" }, at: "" });
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(spaceReads()).toBe(count + 1);
  }

  act(() => root.unmount());
  vi.useRealTimers();
});
