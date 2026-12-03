import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAgySwarm } from "../../server/host/adapters/agy-swarm";
import { buildSwarmModel, memberGroups, memberLine, shortModel, stripLeadingMentions, threadLabel } from "./agy-swarm-model";

const libtv = JSON.parse(readFileSync(new URL("../../server/host/adapters/__fixtures__/agy-swarm-libtv.json", import.meta.url), "utf8")) as {
  members: { title: string; members: Record<string, Record<string, unknown>> }; plan: unknown; board: Array<{ seq: number }>;
};

/** The swarm as the user's screenshots caught it: 83 posts, five workers still live, none of them mid-turn. */
function atScreenshot() {
  const live = new Set(["clean-evals", "clean-pipe", "clean-script-2", "clean-shared-2", "qa-live", "coordinator", "monitor"]);
  const members = { ...libtv.members, members: Object.fromEntries(Object.entries(libtv.members.members).map(([n, m]) =>
    [n, live.has(n) ? { ...m, phase: "RUNNING", killed: false } : m])) };
  return parseAgySwarm({ members, plan: libtv.plan, boardLines: libtv.board.filter((r) => r.seq <= 83).map((r) => JSON.stringify(r)) });
}

describe("buildSwarmModel", () => {
  it("counts what Antigravity's Overview and Members tabs showed for the libTV swarm", () => {
    const model = buildSwarmModel(atScreenshot());
    // 17 / 17 tasks done: one task per worker, the monitor left out, killed workers counted done.
    expect(model.workstreams).toHaveLength(17);
    expect(model.totals.done).toBe(17);
    expect(model.threads.map((t) => [t.title, `${t.n.done}/${t.ws.length}`, threadLabel(t)])).toEqual([
      ["Single-Track Cleanup & jev-skill Fixes", "4/4", "已完成"],
      ["Live 186-Case Verification & Blind Audit", "1/1", "已完成"],
      ["其他", "12/12", "已完成"],
    ]);
    const groups = memberGroups(model);
    expect(groups.active).toEqual([]);
    expect(groups.standby.map((x) => x.key)).toEqual(["qa-live", "clean-script-2", "clean-pipe", "clean-shared-2", "clean-evals"]);
    expect(groups.retired).toHaveLength(12);
    expect(model.members.coordinator).toMatchObject({ title: "协调器", last: { seq: 82 } });
    expect(model.members["qa-live"]?.title).toBe("Refresh 2 skill_cards cassette entries, verify 542 tests & run 186-case live eval");
    expect(shortModel(model.members["qa-live"]!.model)).toBe("gemini-4-neon");
    expect(memberLine(model.members.coordinator!)).toBe("post 82");
  });

  it("puts a parked worker that asked someone who has not answered in waiting, and its thread too", () => {
    const model = buildSwarmModel(parseAgySwarm({
      members: { members: { coordinator: { role: "coordinator", conversation_id: "c0" }, a: { role: "worker", conversation_id: "c1" }, b: { role: "worker", conversation_id: "c2" } } },
      plan: { tasks: { a: "Build A" }, threads: [{ id: "t1", title: "T", tasks: ["a"] }] },
      boardLines: [
        { seq: 1, agent: "coordinator", text: "@a @b go" },
        { seq: 2, agent: "a", text: "@coordinator could you confirm the API?" },
        { seq: 3, agent: "b", text: "@coordinator [done] shipped" },
      ].map((r) => JSON.stringify(r)),
      working: new Set(),
    }));
    expect(model.members.a).toMatchObject({ status: "waiting_on", waitingOn: "coordinator", now: "could you confirm the API?" });
    expect(model.threads.map((t) => [t.title, t.state, threadLabel(t)])).toEqual([["T", "waiting", "等待 @coordinator"], ["其他", "done", "已完成"]]);
    expect(model.finished).toBe(false);
  });

  it("closes the swarm when the coordinator posts [done] and no one is at work", () => {
    const model = buildSwarmModel(parseAgySwarm({
      members: { members: { coordinator: { role: "coordinator", conversation_id: "c0" }, a: { role: "worker", conversation_id: "c1" } } },
      plan: null,
      boardLines: [{ seq: 1, agent: "a", text: "@coordinator interim" }, { seq: 2, agent: "coordinator", text: "[done] all shipped" }].map((r) => JSON.stringify(r)),
      working: new Set(),
    }));
    expect(model.finished).toBe(true);
    expect(model.workstreams[0]?.state).toBe("done");
    expect(model.threads[0]?.title).toBe("任务");
  });
});

describe("stripLeadingMentions", () => {
  it("drops the names a post opens with and keeps a post that is only names", () => {
    expect(stripLeadingMentions("@a, @b: [done] ok")).toBe("[done] ok");
    expect(stripLeadingMentions("@a")).toBe("@a");
  });
});
