// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const open = async () => {
  vi.resetModules();
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const store = await import("./coordinator-topics");
  const now: Record<string, readonly string[]> = {};
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(() => { for (const space of ["wsl/a", "wsl/b"]) now[space] = store.useOpenTopics(space); return null; })));
  return { ...store, act, now };
};

it("remembers through a restart which big things of a space are unfolded, apart from any other space", async () => {
  const before = await open();
  expect(before.now).toEqual({ "wsl/a": [], "wsl/b": [] });
  before.act(() => before.openCoordinatorTopics("wsl/a", ["Site", ""]));
  const after = await open();
  expect(after.now).toEqual({ "wsl/a": ["Site", ""], "wsl/b": [] });
  after.act(() => { after.openCoordinatorTopics("wsl/b", ["Shop"]); after.openCoordinatorTopics("wsl/a", []); });
  expect((await open()).now).toEqual({ "wsl/a": [], "wsl/b": ["Shop"] });
});
