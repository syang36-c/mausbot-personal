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

it("remembers what was answered through a restart, until the question is no longer asked, or still is once the server has the answer", async () => {
  const which: OverviewRow = { key: "list:Which?", name: "Which?", state: "decide", asks: true, options: ["A", "B"] }, name: OverviewRow = { key: "list:Name?", name: "Name?", state: "decide", asks: true };
  const before = await open();
  before.act(() => { before.updateCoordinatorAnswer("wsl/a", which, { sent: "A", to: "t1" }); before.updateCoordinatorAnswer("wsl/a", name, { draft: "Atl" }); });
  const after = await open();
  expect(after.read()).toMatchObject({ "Which?": { sent: "A" }, "Name?": { draft: "Atl" } });
  after.act(() => after.settleCoordinatorAnswers("wsl/a", { rows: [which] }, "t1", Date.now()));
  expect(Object.keys(after.read()), "it never arrived; a question that is gone keeps the words being written to it").toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", which, { sent: "A", to: "t1" }); after.settleCoordinatorAnswers("wsl/a", { rows: [which, name] }, "t1", Date.now()); });
  expect(Object.keys(after.read()), "still on its way").toEqual(["Name?", "Which?"]);
  after.act(() => { after.coordinatorAnswerArrived("wsl/a", "Which?"); after.settleCoordinatorAnswers("wsl/a", { rows: [which, name] }, "t1", Date.now() - 1_000); });
  expect(Object.keys(after.read()), "that overview was asked for before the answer arrived").toEqual(["Name?", "Which?"]);
  after.act(() => after.settleCoordinatorAnswers("wsl/a", { rows: [which, name] }, "t1", Date.now() + 1_000));
  expect(Object.keys(after.read()), "the server has it and asks all the same").toEqual(["Name?"]);
  after.act(() => { after.coordinatorAnswerArrived("wsl/a", "Which?"); after.updateCoordinatorAnswer("wsl/a", which, { sent: "B", to: "t1" }); after.settleCoordinatorAnswers("wsl/a", { rows: [name] }, "t1", Date.now()); });
  expect(Object.keys(after.read()), "the answer was heard: the question is gone").toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", which, { draft: "or C" }); after.settleCoordinatorAnswers("wsl/a", { rows: [name], answered: [{ question: "Which?", text: "On “Which?”: A" }] }, "t1", Date.now()); });
  expect(Object.keys(after.read()), "answered on another device while words were being written to it here").toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", name, { draft: "" }); after.settleCoordinatorAnswers("wsl/a", { rows: [] }, "t1", Date.now()); });
  expect(after.read()).toEqual({});
});

it("has an answer the former coordinator never put on the list ready to be sent to the one after it", async () => {
  const which: OverviewRow = { key: "list:Which?", name: "Which?", state: "decide", asks: true, options: ["A", "B"] };
  const store = await open();
  store.act(() => { store.updateCoordinatorAnswer("wsl/b", which, { sent: "A", to: "t1" }); store.settleCoordinatorAnswers("wsl/b", { rows: [which] }, "t9", Date.now()); });
  const kept = JSON.parse(localStorage.getItem("omb-coordinator-answers")!)["wsl/b"]["Which?"];
  expect(kept).toMatchObject({ draft: "A" });
  expect(kept).not.toHaveProperty("sent");
});
