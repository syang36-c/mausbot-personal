import { describe, expect, it } from "vitest";
import type { AgySwarmMember, AgySwarmSnapshot } from "../../../shared/external-agents";
import { summarizeSwarm } from "./AgySwarmPanel";

const member = (name: string, over: Partial<AgySwarmMember> = {}): AgySwarmMember =>
  ({ name, role: "worker", phase: "killed", done: false, ...over });

describe("summarizeSwarm", () => {
  it("counts workers per thread, puts the rest under Other and leaves out the coordinator and monitor", () => {
    const swarm: AgySwarmSnapshot = {
      title: "S",
      members: [
        member("coordinator", { role: "coordinator", phase: "running" }),
        member("monitor", { role: "monitor", phase: "running" }),
        member("env", { done: true }),
        member("chem", { phase: "running" }),
        member("elec", { phase: "running", done: true }),
        member("evo", { phase: "running" }),
      ],
      threads: [
        { id: "t1", title: "Env", members: ["env"] },
        { id: "t2", title: "Chem", members: ["chem", "elec"] },
      ],
      board: [],
      boardTotal: 0,
    };
    const s = summarizeSwarm(swarm);
    expect(s.workers.map((m) => m.name)).toEqual(["env", "chem", "elec", "evo"]);
    expect(s.done).toBe(2);
    expect(s.running).toBe(4);
    expect(s.groups.map((g) => [g.title, g.done, g.members.length])).toEqual([["Env", 1, 1], ["Chem", 1, 2], ["其他", 0, 1]]);
  });
});
