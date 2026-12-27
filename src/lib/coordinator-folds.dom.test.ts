// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const open = async () => {
  vi.resetModules();
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const store = await import("./coordinator-folds");
  const now: Record<string, ReturnType<typeof store.useCoordinatorFolds>> = {};
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(() => { for (const space of ["wsl/a", "wsl/b"]) now[space] = store.useCoordinatorFolds(space); return null; })));
  return { ...store, act, read: (space: string) => now[space]! };
};

it("remembers through a restart which groups a space's list has folded and whose words it shows, apart from any other space", async () => {
  const before = await open();
  expect(before.read("wsl/a")).toEqual({ folded: {}, said: [] });
  before.act(() => { before.foldCoordinatorGroup("wsl/a", "doing", true); before.foldCoordinatorGroup("wsl/a", "done", false); before.showCoordinatorSaid("wsl/a", ["Build"]); });
  expect(before.read("wsl/a")).toEqual({ folded: { doing: true, done: false }, said: ["Build"] });
  const after = await open();
  expect(after.read("wsl/a")).toEqual({ folded: { doing: true, done: false }, said: ["Build"] });
  expect(after.read("wsl/b")).toEqual({ folded: {}, said: [] });
  after.act(() => { after.foldCoordinatorGroup("wsl/b", "doing", true); after.foldCoordinatorGroup("wsl/a", "doing", false); after.showCoordinatorSaid("wsl/a", []); });
  expect((await open()).read("wsl/a")).toEqual({ folded: { doing: false, done: false }, said: [] });
  expect((await open()).read("wsl/b")).toEqual({ folded: { doing: true }, said: [] });
});
