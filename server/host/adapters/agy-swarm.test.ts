import { describe, expect, it } from "vitest";
import { parseAgySwarm } from "./agy-swarm.ts";

const members = {
  title: "Full Remediation",
  members: {
    coordinator: { conversation_id: "c0", role: "coordinator", phase: "RUNNING" },
    "env-fixer": { conversation_id: "c1", role: "worker", phase: "KILLED", model: "m" },
    "chem-fixer": { conversation_id: "c2", role: "worker", phase: "RUNNING" },
    "elec-fixer": { conversation_id: "c3", role: "worker", phase: "RUNNING" },
    "evo-fixer": { conversation_id: "c4", role: "worker", phase: "RUNNING", added_by: "chem-fixer" },
    monitor: { conversation_id: "c5", role: "worker", phase: "RUNNING" },
  },
};
const plan = {
  goal: { title: "Fix all", line: "Remediate everything" },
  tasks: { "env-fixer": "Unify deps", "chem-fixer": "Fix pipeline" },
  threads: [
    { id: "t1", title: "Environment", tasks: ["env-fixer"] },
    { id: "t2", title: "Chemistry", tasks: ["chem-fixer", "elec-fixer", "monitor", "ghost"] },
  ],
};
const line = (o: object) => JSON.stringify(o);

describe("parseAgySwarm", () => {
  it("marks done from a member's own [done] post, ignores briefs, and keeps the monitor out of threads", () => {
    const swarm = parseAgySwarm({
      members,
      plan,
      boardLines: [
        line({ seq: 1, agent: "coordinator", text: "@env-fixer go" }),
        line({ seq: 2, agent: "env-fixer", text: "@coordinator [done] unified" }),
        line({ seq: 3, agent: "chem-fixer", kind: "brief", text: "@evo-fixer report [done] when finished" }),
        line({ seq: 4, agent: "elec-fixer", text: "@chem-fixer @coordinator [DONE] wired" }),
        line({ seq: 5, agent: "evo-fixer", text: "working, will post [done] later" }),
        "not json",
        "",
      ],
    });
    expect(swarm.title).toBe("Full Remediation");
    expect(swarm.goal).toEqual({ title: "Fix all", line: "Remediate everything" });
    expect(swarm.boardTotal).toBe(5);
    expect(Object.fromEntries(swarm.members.map((m) => [m.name, m.done]))).toEqual({
      coordinator: false, "env-fixer": true, "chem-fixer": false, "elec-fixer": true, "evo-fixer": false, monitor: false,
    });
    expect(swarm.members.find((m) => m.name === "monitor")?.role).toBe("monitor");
    expect(swarm.members.find((m) => m.name === "evo-fixer")).toMatchObject({ addedBy: "chem-fixer", phase: "running" });
    expect(swarm.members.find((m) => m.name === "env-fixer")).toMatchObject({ task: "Unify deps", phase: "killed" });
    expect(swarm.threads).toEqual([
      { id: "t1", title: "Environment", members: ["env-fixer"] },
      { id: "t2", title: "Chemistry", members: ["chem-fixer", "elec-fixer"] },
    ]);
  });

  it("survives missing plan and malformed members", () => {
    const swarm = parseAgySwarm({ members: { members: [] }, plan: null, boardLines: [] });
    expect(swarm).toEqual({ title: "Swarm", members: [], threads: [], board: [], boardTotal: 0 });
  });
});
