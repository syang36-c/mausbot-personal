import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAgySwarm, postMentions } from "./agy-swarm.ts";

/** A real Antigravity 2.37 swarm (libTV), post bodies replaced by their mentions and `[done]` tags. */
const libtv = JSON.parse(readFileSync(new URL("./__fixtures__/agy-swarm-libtv.json", import.meta.url), "utf8")) as {
  members: unknown; plan: unknown; board: object[];
};
const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r));

describe("parseAgySwarm", () => {
  it("reads a real swarm: roster, plan, every post as an event and the newest as messages", () => {
    const working = new Set(["b554fe41-2e80-47e8-b78b-46861d39f160", "585e8c86-4d3f-434a-a1b0-811458fccd57"]);
    const swarm = parseAgySwarm({ members: libtv.members, plan: libtv.plan, boardLines: lines(libtv.board), working });
    expect(swarm.title).toBe("libTV Jev infra upgrade & blind audit");
    expect(swarm.goal?.title).toBe("jev-skill fixes & single-track legacy cleanup");
    expect(swarm.events).toHaveLength(85);
    expect(swarm.messages.at(-1)).toMatchObject({ seq: 85, agent: "coordinator", to: [] });
    expect(swarm.messages.find((m) => m.seq === 83)).toMatchObject({ agent: "qa-live", to: ["coordinator"] });
    expect(swarm.members.filter((m) => m.killed)).toHaveLength(17);
    expect(swarm.members.find((m) => m.name === "monitor")?.role).toBe("monitor");
    // Killed after the run, so its conversation running does not make it working.
    expect(swarm.members.find((m) => m.name === "clean-evals")).toMatchObject({ working: false, killed: true });
    expect(swarm.members.find((m) => m.name === "coordinator")).toMatchObject({ role: "coordinator", working: true, last: { seq: 85 }, posts: 44 });
    expect(swarm.members.find((m) => m.name === "qa-live")?.brief).toMatch(/^@qa-live/);
    expect(swarm.threads.map((t) => [t.id, t.tasks.length])).toEqual([["t-single-track", 4], ["t-verify", 2]]);
    expect(swarm.events.find((e) => e.seq === 83)?.done).toBe(true);
    expect(swarm.events.find((e) => e.seq === 82)?.done).toBeUndefined();
  });

  it("does not count a killed member as working, nor a brief's [done] as done", () => {
    const swarm = parseAgySwarm({
      members: { members: { coordinator: { role: "coordinator", conversation_id: "c0" }, w: { role: "worker", conversation_id: "c1", phase: "KILLED" } } },
      plan: null,
      boardLines: lines([
        { seq: 1, agent: "coordinator", kind: "brief", text: "@w [done] when finished" },
        { seq: 2, agent: "w", text: "@coordinator [done] ok" },
      ]),
      working: new Set(["c0", "c1"]),
    });
    expect(swarm.members.map((m) => [m.name, m.working, m.killed])).toEqual([["coordinator", true, false], ["w", false, true]]);
    expect(swarm.events.map((e) => Boolean(e.done))).toEqual([false, true]);
  });

  it("survives a missing plan and malformed members", () => {
    expect(parseAgySwarm({ members: { members: [] }, plan: null, boardLines: ["not json", ""] }))
      .toEqual({ title: "Swarm", tasks: {}, members: [], threads: [], messages: [], events: [] });
  });
});

describe("postMentions", () => {
  const roster = new Map([["coordinator", "coordinator"], ["qa-live", "qa-live"]]);
  it("takes roster names anywhere at a word start, case aside, and @all apart", () => {
    expect(postMentions("@QA-live read #77, then tell @coordinator. cc @all", roster)).toEqual({ to: ["qa-live", "coordinator"], all: true });
  });
  it("ignores names off the roster and mid-word @", () => {
    expect(postMentions("mail a@coordinator or @stranger", roster)).toEqual({ to: [], all: false });
  });
});
