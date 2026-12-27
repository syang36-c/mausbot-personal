// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { OverviewRow } from "../../shared/coordinator-overview";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const open = async () => {
  vi.resetModules();
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const store = await import("./coordinator-answers");
  let now: ReturnType<typeof store.useCoordinatorAnswers> = {};
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(() => { now = store.useCoordinatorAnswers("wsl/a"); return null; })));
  return { ...store, act, read: () => now };
};

it("remembers what was answered through a restart, until the question is no longer asked or the list is written again", async () => {
  const which: OverviewRow = { key: "list:Which?", name: "Which?", state: "decide", asks: true, options: ["A", "B"] }, name: OverviewRow = { key: "list:Name?", name: "Name?", state: "decide", asks: true };
  const before = await open();
  before.act(() => { before.updateCoordinatorAnswer("wsl/a", which, { sent: "A", to: "t1", listAt: "03:14" }); before.updateCoordinatorAnswer("wsl/a", name, { draft: "Atl" }); });
  const after = await open();
  expect(after.read()).toMatchObject({ "Which?": { sent: "A" }, "Name?": { draft: "Atl" } });
  after.act(() => after.settleCoordinatorAnswers("wsl/a", { rows: [which], writtenAt: "03:14" }, "t1"));
  expect(Object.keys(after.read()), "a question that is gone keeps the words being written to it").toEqual(["Which?", "Name?"]);
  after.act(() => after.settleCoordinatorAnswers("wsl/a", { rows: [{ ...which, state: "answered" }, name], writtenAt: "03:14" }, "t1"));
  expect(Object.keys(after.read())).toEqual(["Which?", "Name?"]);
  after.act(() => after.settleCoordinatorAnswers("wsl/a", { rows: [which, name], writtenAt: "03:22" }, "t1"));
  expect(Object.keys(after.read()), "the list was written again with the question still on it").toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", which, { sent: "B", to: "t1", listAt: "03:22" }); after.settleCoordinatorAnswers("wsl/a", { rows: [name], writtenAt: "03:22" }, "t1"); });
  expect(Object.keys(after.read()), "the answer was heard: the question is gone").toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", name, { draft: "" }); after.settleCoordinatorAnswers("wsl/a", { rows: [], writtenAt: "03:22" }, "t1"); });
  expect(after.read()).toEqual({});
});

it("has an answer the former coordinator never put on the list ready to be sent to the one after it", async () => {
  const which: OverviewRow = { key: "list:Which?", name: "Which?", state: "decide", asks: true, options: ["A", "B"] };
  const store = await open();
  store.act(() => { store.updateCoordinatorAnswer("wsl/b", which, { sent: "A", to: "t1", listAt: "03:14" }); store.settleCoordinatorAnswers("wsl/b", { rows: [which], writtenAt: "03:14" }, "t9"); });
  const kept = JSON.parse(localStorage.getItem("omb-coordinator-answers")!)["wsl/b"]["Which?"];
  expect(kept).toMatchObject({ draft: "A" });
  expect(kept).not.toHaveProperty("sent");
});
