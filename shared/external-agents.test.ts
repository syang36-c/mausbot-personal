import { describe, expect, it } from "vitest";
import { spaceCoordinatorState, type ExternalAgentRecord } from "./external-agents.ts";

function agent(overrides: Partial<ExternalAgentRecord>): ExternalAgentRecord {
  return {
    id: "herdr:wsl:t1",
    source: "herdr",
    machine: "wsl",
    program: "claude",
    title: "Claude",
    attention: "idle",
    space: "wsl/sp1",
    terminalId: "wsl/t1",
    updatedAt: "2026-12-29T00:00:00.000Z",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    ...overrides,
  };
}

describe("spaceCoordinatorState", () => {
  it("derives none, active, down, handover, and handover_failed with unified precedence", () => {
    expect(spaceCoordinatorState([])).toEqual({ kind: "none" });
    expect(spaceCoordinatorState([agent({})])).toEqual({ kind: "none" });

    const activeLead = agent({ id: "herdr:wsl:t1", coordinator: true });
    expect(spaceCoordinatorState([activeLead])).toEqual({ kind: "active", lead: activeLead });

    const downLead = agent({ id: "herdr:wsl:t1", coordinator: true, attention: "finished" });
    expect(spaceCoordinatorState([downLead])).toEqual({ kind: "down", lead: downLead });

    const shellLead = agent({ id: "herdr:wsl:t1", coordinator: true, program: "shell" });
    expect(spaceCoordinatorState([shellLead])).toEqual({ kind: "down", lead: shellLead });

    const failedLead = agent({ id: "herdr:wsl:t1", coordinator: true, handoverFailed: "boom" });
    expect(spaceCoordinatorState([failedLead])).toEqual({ kind: "handover_failed", lead: failedLead, reason: "boom" });

    const next = agent({ id: "herdr:wsl:t9", successorOf: "herdr:wsl:t1" });
    expect(spaceCoordinatorState([activeLead, next])).toEqual({ kind: "handover", lead: activeLead, next });
    expect(spaceCoordinatorState([next])).toEqual({ kind: "handover", next });

    const deadNext = agent({ id: "herdr:wsl:t9", successorOf: "herdr:wsl:t1", attention: "finished" });
    expect(spaceCoordinatorState([activeLead, deadNext])).toEqual({ kind: "active", lead: activeLead });
  });
});
