// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { CoordinatorTask } from "./coordinator-plan";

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

it("remembers what was answered through a restart, until the question leaves the list or is asked anew", async () => {
  const which: CoordinatorTask = { name: "Which?", state: "decide", options: ["A", "B"] }, name: CoordinatorTask = { name: "Name?", state: "decide" };
  const before = await open();
  before.act(() => { before.updateCoordinatorAnswer("wsl/a", which, { sent: "A", to: "t1" }); before.updateCoordinatorAnswer("wsl/a", name, { draft: "Atl" }); });
  const after = await open();
  expect(after.read()).toMatchObject({ "Which?": { sent: "A" }, "Name?": { draft: "Atl" } });
  after.act(() => after.settleCoordinatorAnswers("wsl/a", [which], "t1"));
  expect(Object.keys(after.read())).toEqual(["Which?", "Name?"]);
  after.act(() => after.settleCoordinatorAnswers("wsl/a", [{ ...which, options: ["B", "C"] }, name], "t1"));
  expect(Object.keys(after.read())).toEqual(["Name?"]);
  after.act(() => { after.updateCoordinatorAnswer("wsl/a", name, { draft: "" }); after.settleCoordinatorAnswers("wsl/a", [which], "t1"); });
  expect(after.read()).toEqual({});
});

it("has an answer the former coordinator never put on the list ready to be sent to the one after it", async () => {
  const which: CoordinatorTask = { name: "Which?", state: "decide", options: ["A", "B"] };
  const store = await open();
  store.act(() => { store.updateCoordinatorAnswer("wsl/b", which, { sent: "A", to: "t1" }); store.settleCoordinatorAnswers("wsl/b", [which], "t9"); });
  const kept = JSON.parse(localStorage.getItem("omb-coordinator-answers")!)["wsl/b"]["Which?"];
  expect(kept).toMatchObject({ draft: "A" });
  expect(kept).not.toHaveProperty("sent");
});
