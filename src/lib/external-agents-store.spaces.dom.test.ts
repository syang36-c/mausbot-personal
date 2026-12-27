// @vitest-environment happy-dom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import { clearExternalAgentTombstonesForTests, clearWorkspaceSelection, getSelectedExternalAgentId, isExternalAgentTombstoned, removeExternalAgentOptimistically, removeWorkspaceSpace, saveWorkspaceSpaceTabs, selectWorkspaceSpace, upsertExternalAgentSnapshot, upsertWorkspaceSpace, useExternalAgentsStore } from "./external-agents-store";
import { publishExternalAgentEvent } from "./live-events";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("react", async (load) => ({ ...await load<typeof import("react")>() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api }));

const agent: ExternalAgentRecord = {
  id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "codex", title: "t1", terminalId: "wsl/t1",
  attention: "idle", cwd: "/a", space: "one", tab: "first", updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
};

async function mountStore() {
  vi.useFakeTimers();
  const list = {
    agents: [agent, { ...agent, id: "other", terminalId: "wsl/t2", statusMessage: "working" }],
    herdrConnected: true, agyProjects: [{ id: "project", name: "Project" }],
  };
  const spaces = [{ id: "one", machine: "wsl", name: "One", color: "ansi1", cwd: "/a", version: 1, tabs: [] }];
  const machines = [{ name: "wsl", state: "connected", target: "wsl" }];
  api.mockImplementation(async (path: string) => structuredClone(
    path === "/api/external-agents" ? list :
    path.endsWith("/spaces") ? { spaces } :
    path.endsWith("/machines") ? { machines } : null,
  ));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
    clearExternalAgentTombstonesForTests();
    vi.useRealTimers();
  });
  const renders: ReturnType<typeof useExternalAgentsStore>[] = [];
  await act(async () => root.render(createElement(() => { renders.push(useExternalAgentsStore()); return null; })));
  await act(async () => vi.advanceTimersByTimeAsync(1).then(() => {}));
  return { list, spaces, machines, renders, get current() { return renders.at(-1)!; } };
}

it("reads the spaces again when their layout changes, not when a terminal's status changes", async () => {
  await mountStore();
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
});

it("goes on from a coordinator's page to the one that took over from it, and from no other page", async () => {
  await mountStore();
  onTestFinished(() => { clearWorkspaceSelection(); });
  const heir = { ...agent, id: "next", terminalId: "wsl/t9", coordinator: true, formers: [{ id: agent.id, program: "codex" }] };
  selectWorkspaceSpace("one", "other");
  await act(async () => publishExternalAgentEvent({ type: "external_agent.updated", agent: heir, at: "" }));
  expect(getSelectedExternalAgentId()).toBe("other");
  selectWorkspaceSpace("one", agent.id);
  await act(async () => publishExternalAgentEvent({ type: "external_agent.updated", agent: { ...heir, turn: 1 }, at: "" }));
  expect(getSelectedExternalAgentId()).toBe("next");
});

it("ignores duplicate agent events and publishes only the changed record", async () => {
  const useState = React.useState;
  const setSnapshot = vi.fn();
  const hook = vi.spyOn(React, "useState").mockImplementationOnce((initial?: unknown) => {
    const [state, set] = useState(initial);
    return [state, setSnapshot.mockImplementation(set)];
  });
  onTestFinished(() => { hook.mockRestore(); });
  const view = await mountStore();
  setSnapshot.mockClear();
  const before = view.current;
  const other = before.agents[1]!;
  const send = (record: ExternalAgentRecord) => act(() => publishExternalAgentEvent({
    type: "external_agent.updated", agent: structuredClone(record), at: "",
  }));
  await send(other);
  expect(setSnapshot).not.toHaveBeenCalled();
  expect(view.current).toBe(before);
  await send({ ...other, statusMessage: "done" });
  expect(setSnapshot).toHaveBeenCalledOnce();
  expect(view.current.agents[1]!.statusMessage).toBe("done");
  expect(view.current.agents[0]).toBe(before.agents[0]);
  expect(view.current.spaces).toBe(before.spaces);
  const changed = view.current;
  await send(changed.agents[1]!);
  act(() => publishExternalAgentEvent({ type: "external_agent.updated", removedId: "missing", at: "" }));
  expect(setSnapshot).toHaveBeenCalledOnce();
  expect(view.current).toBe(changed);
  act(() => upsertExternalAgentSnapshot({ ...agent, title: "renamed" }));
  expect(view.current.agents[0]!.title).toBe("renamed");
});

it("shares unchanged records across full events, reordering and snapshot refreshes", async () => {
  const view = await mountStore();
  const before = view.current;
  const send = () => act(() => publishExternalAgentEvent({ type: "external_agent.updated", agents: structuredClone(view.list.agents), at: "" }));
  await send();
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  await act(() => view.current.refresh());
  expect(view.current).toBe(before);
  view.list.agents.reverse();
  await send();
  expect(view.current.agents[0]).toBe(before.agents[1]);
  expect(view.current.agents[1]).toBe(before.agents[0]);
  view.list.agents[0] = { ...view.list.agents[0]!, updatedAt: "2026-12-21T01:00:00Z" };
  await act(() => view.current.refresh());
  expect(view.current.agents[0]!.updatedAt).toBe(view.list.agents[0]!.updatedAt);
  expect(view.current.agents[1]).toBe(before.agents[0]);
  expect(view.current.spaces).toBe(before.spaces);
  expect(view.current.machines).toBe(before.machines);
  expect(view.current.agyProjects).toBe(before.agyProjects);
});

it("publishes connectivity, layout and load state independently of the agent list", async () => {
  const view = await mountStore();
  const before = view.current;
  view.list.herdrConnected = false;
  await act(() => view.current.refresh());
  expect(view.current.herdrConnected).toBe(false);
  expect(view.current.agents).toBe(before.agents);
  view.machines[0]!.state = "offline";
  await act(() => view.current.refreshSpaces());
  expect(view.current.machines[0]!.state).toBe("offline");
  expect(view.current.spaces).toBe(before.spaces);
  view.spaces[0]!.version++;
  await act(() => view.current.refreshSpaces());
  expect(view.current.spaces[0]!.version).toBe(2);
  api.mockRejectedValueOnce(new Error("offline"));
  await act(() => view.current.refresh());
  expect(view.current.loadFailed).toBe(true);
  const failed = view.current;
  api.mockResolvedValueOnce(null);
  await act(() => view.current.refresh());
  expect(view.current).toBe(failed);
  await act(() => view.current.refresh());
  expect(view.current.loadFailed).toBe(false);
});

it("accepts the saved version when an optimistic layout is unchanged", async () => {
  const view = await mountStore();
  const before = view.current;
  const space = before.spaces[0]!;
  act(() => {
    upsertWorkspaceSpace(structuredClone(space));
    removeWorkspaceSpace("missing");
  });
  expect(view.current).toBe(before);
  api.mockResolvedValueOnce({ space: { ...space, version: 2 } });
  const count = view.renders.length;
  await act(async () => { await saveWorkspaceSpaceTabs(space, []); });
  expect(view.current.spaces[0]!.version).toBe(2);
  expect(view.renders.length).toBe(count + 1);
});

it("keeps equal provider settings stable and restores them on a failed save", async () => {
  const view = await mountStore();
  const before = view.current;
  api.mockResolvedValueOnce({ providers: structuredClone(before.providers) });
  await act(async () => { await before.updateProviders(before.providers); });
  expect(view.current).toBe(before);
  api.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    await expect(before.updateProviders({ codexDesktop: !before.providers.codexDesktop })).rejects.toThrow("offline");
  });
  expect(view.current.providers).toBe(before.providers);
});

it("prunes expired missing IDs only on a successful snapshot and keeps recent closes hidden", async () => {
  const view = await mountStore();
  const before = view.current;
  const start = Date.now();
  act(() => removeExternalAgentOptimistically("gone"));
  expect(view.current).toBe(before);
  vi.setSystemTime(start + 15_000);
  act(() => removeExternalAgentOptimistically(agent.id));
  api.mockRejectedValueOnce(new Error("offline"));
  await act(() => view.current.refresh());
  expect(isExternalAgentTombstoned("gone", start)).toBe(true);
  await act(() => view.current.refresh());
  expect(isExternalAgentTombstoned("gone", start)).toBe(false);
  expect(isExternalAgentTombstoned(agent.id)).toBe(true);
  expect(view.current.agents.map(a => a.id)).toEqual(["other"]);
});
