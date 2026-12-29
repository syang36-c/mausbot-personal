import { describe, expect, it } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents";
import type { HerdrSpace } from "../../shared/herdr-workspace-types";
import { canMoveAgentToSpace, spaceTerminals } from "./external-agents-store";
import { spaceCoordinatorState } from "./space-coordinator-state";

const makeAgent = (id: string, more: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id,
  source: "herdr",
  machine: "wsl",
  program: "claude",
  title: id,
  attention: "idle",
  terminalId: `wsl/${id}`,
  space: "wsl/sp1",
  updatedAt: "2026-12-29T00:00:00Z",
  canSend: true,
  canKeys: true,
  canInterrupt: true,
  ...more,
});

const makeSpace = (id: string, machine = "wsl"): HerdrSpace => ({
  id,
  name: id,
  rawName: id,
  machine,
  cwd: "/repo",
  color: "blue",
  tabs: [],
  version: 1,
});

describe("spaceCoordinatorState", () => {
  it("resolves none, active, down, handover (with and without lead), and handover_failed by priority", () => {
    expect(spaceCoordinatorState([])).toEqual({ kind: "none" });

    const lead = makeAgent("lead", { coordinator: true });
    expect(spaceCoordinatorState([lead])).toEqual({ kind: "active", lead });

    const downLead = makeAgent("lead", { coordinator: true, program: "shell" });
    expect(spaceCoordinatorState([downLead])).toEqual({ kind: "down", lead: downLead });

    const failedLead = makeAgent("lead", { coordinator: true, handoverFailed: "timed out" });
    expect(spaceCoordinatorState([failedLead])).toEqual({ kind: "handover_failed", lead: failedLead, reason: "timed out" });

    const next = makeAgent("next", { successorOf: "lead", attention: "working" });
    expect(spaceCoordinatorState([lead, next])).toEqual({ kind: "handover", lead, next });
    expect(spaceCoordinatorState([next])).toEqual({ kind: "handover", next });

    const finishedNext = makeAgent("next", { successorOf: "lead", attention: "finished" });
    expect(spaceCoordinatorState([lead, finishedNext])).toEqual({ kind: "active", lead });
  });
});

describe("handover and dispatched layout guards", () => {
  it("canMoveAgentToSpace rejects dispatched workers", () => {
    const s1 = makeSpace("wsl/sp1");
    const s2 = makeSpace("wsl/sp2");
    const worker = makeAgent("w1", { space: s1.id, dispatched: true });
    const normal = makeAgent("n1", { space: s1.id });
    expect(canMoveAgentToSpace(worker, s2, [s1, s2])).toBe(false);
    expect(canMoveAgentToSpace(normal, s2, [s1, s2])).toBe(true);
  });

  it("spaceTerminals does not mark successorOf agents as minimized", () => {
    const s1 = makeSpace("wsl/sp1");
    const next = makeAgent("next", { space: s1.id, successorOf: "lead" });
    const regular = makeAgent("reg", { space: s1.id });
    const rows = spaceTerminals(s1, [next, regular], [next, regular]);
    expect(rows.find((r) => r.agent.id === "next")?.minimized).toBe(false);
    expect(rows.find((r) => r.agent.id === "reg")?.minimized).toBe(true);
  });
});
