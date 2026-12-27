import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { createLostWorkers } from "./coordinator-lost-workers.ts";

const agent = (id: string, more: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "working", space: "wsl/sp1",
  updatedAt: "2026-12-27T03:00:00.000Z", canSend: true, canKeys: true, canInterrupt: true, ...more,
});
const lead = agent("lead", { coordinator: true });
const worker = (id: string, title: string) => agent(id, { parent: "lead", title, named: true });

function world() {
  const dataDir = mkdtempSync(join(tmpdir(), "lost-workers-"));
  const state = { agents: [lead, worker("t1", "迁移镜像"), worker("t2", "换图")], connected: true, now: 1_000 };
  const open = () => createLostWorkers({ dataDir, herdr: { getAgents: () => state.agents, isConnected: () => state.connected }, now: () => state.now });
  return { state, open };
}

it("tells of a named worker that is no longer open, from when it was first missed, through a restart", () => {
  const { state, open } = world(), lost = open();
  lost.changed();
  expect(lost.in("wsl/sp1")).toEqual([]);
  state.agents = [lead, worker("t2", "换图"), agent("t3", { parent: "lead", program: "shell" }), agent("t4", { parent: "lead" })];
  state.now = 2_000;
  lost.changed();
  state.agents = [lead];
  state.now = 3_000;
  lost.changed();
  expect(lost.in("wsl/sp1"), "one that had no name is not missed").toEqual([{ name: "迁移镜像", at: 2_000 }, { name: "换图", at: 3_000 }]);
  expect(open().in("wsl/sp1")).toEqual([{ name: "迁移镜像", at: 2_000 }, { name: "换图", at: 3_000 }]);
  expect(lost.in("wsl/sp2")).toEqual([]);
});

it("takes nobody for gone while the terminals cannot be heard from, or while the space has no coordinator", () => {
  const { state, open } = world(), lost = open();
  lost.changed();
  state.connected = false;
  state.agents = [];
  lost.changed();
  state.connected = true;
  lost.changed();
  expect(lost.in("wsl/sp1"), "nothing is known of a space without its coordinator").toEqual([]);
  state.agents = [lead, worker("t1", "迁移镜像")];
  lost.changed();
  expect(lost.in("wsl/sp1")).toEqual([{ name: "换图", at: 1_000 }]);
});

it("lets go of those missed before the list was last written, and of one whose terminal is open again", () => {
  const { state, open } = world(), lost = open();
  lost.changed();
  state.agents = [lead];
  state.now = 2_000;
  lost.changed();
  state.agents = [lead, worker("t2", "换图")];
  lost.changed();
  expect(lost.in("wsl/sp1")).toEqual([{ name: "迁移镜像", at: 2_000 }]);
  expect(lost.in("wsl/sp1", 2_500)).toEqual([]);
  expect(open().in("wsl/sp1"), "for good").toEqual([]);
});

it("does not take a terminal that is still open for gone: a worker that became the coordinator is no lost worker", () => {
  const { state, open } = world(), lost = open();
  lost.changed();
  state.agents = [agent("t1", { coordinator: true, title: "迁移镜像", named: true }), { ...worker("t2", "换图"), parent: "t1" }];
  state.now = 2_000;
  lost.changed();
  expect(lost.in("wsl/sp1")).toEqual([]);
});
