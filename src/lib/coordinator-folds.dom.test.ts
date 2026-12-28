// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const open = async () => {
  vi.resetModules();
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const store = await import("./coordinator-folds");
  const now: Record<string, boolean> = {};
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(() => { for (const space of ["wsl/a", "wsl/b"]) now[space] = store.useCoordinatorFolds(space).doingFolded; return null; })));
  return { ...store, act, now };
};

it("remembers through a restart that a space's work in progress is folded, apart from any other space", async () => {
  const before = await open();
  expect(before.now).toEqual({ "wsl/a": false, "wsl/b": false });
  before.act(() => before.foldCoordinatorDoing("wsl/a", true));
  const after = await open();
  expect(after.now).toEqual({ "wsl/a": true, "wsl/b": false });
  after.act(() => { after.foldCoordinatorDoing("wsl/b", true); after.foldCoordinatorDoing("wsl/a", false); });
  expect((await open()).now).toEqual({ "wsl/a": false, "wsl/b": true });
});
