// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn<(path: string, init: { signal: AbortSignal }) => Promise<unknown>>() }));
vi.mock("@/state/api", async (load) => ({ ...await load<typeof import("@/state/api")>(), api: apiMock }));
vi.mock("@/lib/live-events", () => ({ listenExternalAgentEvents: () => () => {} }));
const { useTerminalDetails } = await import("./use-terminal-details");

const agentsById = new Map(["a", "b"].map((id) => [id, { id, source: "herdr", attention: "idle" } as ExternalAgentRecord]));
const failed = vi.fn(), read = vi.fn(), set = vi.fn();
function Page({ ids }: { ids: readonly string[] }) {
  useTerminalDetails({ ids, agentsById, setDetailsById: set, setFailedReads: failed, onRead: read });
  return null;
}
afterEach(() => { vi.clearAllMocks(); });

it("ends the read of a page that was left, tells nothing of it, and reads it anew on the way back", async () => {
  apiMock.mockImplementation((_path, { signal }) => new Promise((_resolve, reject) => { signal.addEventListener("abort", () => reject(signal.reason as Error)); }));
  const root = createRoot(document.createElement("div"));
  const show = (ids: readonly string[]) => act(async () => root.render(createElement(Page, { ids })));
  const asked = () => apiMock.mock.calls.map(([path, { signal }]) => [path.split("/").at(-2), signal.aborted]);
  await show(["a"]);
  await show(["b"]);
  expect(asked()).toEqual([["a", true], ["b", false]]);
  await show(["a"]);
  expect(asked()).toEqual([["a", true], ["b", true], ["a", false]]);
  await act(async () => root.unmount());
  expect(asked().every(([, ended]) => ended)).toBe(true);
  expect([failed, read, set].map((each) => each.mock.calls.length)).toEqual([0, 0, 0]);
});
