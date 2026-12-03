import { describe, expect, it } from "vitest";
import { parseAgySwarm } from "../../server/host/adapters/agy-swarm";
import { buildSwarmModel } from "./agy-swarm-model";
import { hiveCells, hiveStates } from "./agy-swarm-replay";

const model = buildSwarmModel(parseAgySwarm({
  members: { members: { coordinator: { role: "coordinator", conversation_id: "c0" }, a: { role: "worker", conversation_id: "c1" }, b: { role: "worker", conversation_id: "c2", phase: "KILLED" } } },
  plan: { tasks: { a: "Build A" }, threads: [{ id: "t1", title: "T", tasks: ["a"] }] },
  boardLines: [
    { seq: 1, agent: "coordinator", time: "2026-12-02 10:00:00", text: "@a build it" },
    { seq: 2, agent: "a", time: "2026-12-02 10:05:00", text: "@coordinator could you check the API?" },
    { seq: 3, agent: "coordinator", time: "2026-12-02 10:06:00", text: "@a yes, go" },
    { seq: 4, agent: "a", time: "2026-12-02 10:20:00", text: "@coordinator [done] built" },
  ].map((r) => JSON.stringify(r)),
  working: new Set(),
}));

describe("hiveStates", () => {
  it("walks a bee from unborn through working and waiting to done", () => {
    expect(hiveStates(model, 0).st.a?.st).toBe("unborn");
    expect(hiveStates(model, 1).st.a).toEqual({ st: "working", who: "coordinator" });
    expect(hiveStates(model, 2).st.a).toEqual({ st: "wait", who: "coordinator" });
    expect(hiveStates(model, 4).st.a?.st).toBe("done");
    expect(hiveStates(model, 2).beam?.s).toBe(2);
    // b was never named on the board, so it never turns up in the replay.
    expect(hiveStates(model, 4).st.b?.st).toBe("unborn");
  });

  it("puts the live swarm's killed worker in 其他 as retired, and counts the thread done once its owner is", () => {
    const live = hiveStates(model, null, Date.parse("2026-12-03T00:00:00"));
    expect(live.st.b?.st).toBe("retired");
    expect(live.beam).toBeNull();
    const cells = (upto: number | null) => hiveCells(model, ["t1", "t-other"], hiveStates(model, upto), upto === null).map((c) => [c.title, c.bees, `${c.done}/${c.total}`]);
    expect(cells(null)).toEqual([["T", ["a"], "1/1"], ["其他", ["b"], "1/1"]]);
    // In the replay b never turns up, so its task is not done yet.
    expect(cells(4)).toEqual([["T", ["a"], "1/1"], ["其他", ["b"], "0/1"]]);
  });
});
