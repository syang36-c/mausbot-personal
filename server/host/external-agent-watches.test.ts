import { describe, expect, it, vi } from "vitest";
import type {
  ExternalAgentDetail,
  ExternalAgentRecord,
  ExternalAgentUpdatedEvent,
} from "../../shared/external-agents.ts";
import {
  createExternalAgentWatchManager,
  createExternalAgentWatchWakeup,
  formatWatchWakeupPrompt,
  type ExternalAgentWatchSettledEvent,
} from "./external-agent-watches.ts";

function makeAgent(overrides: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord {
  return {
    id: "herdr:wsl:t2n",
    source: "herdr",
    machine: "wsl",
    program: "claude",
    title: "Optimize pipeline",
    attention: "idle",
    turn: 2,
    cwd: "/home/yangshuo/project/OpenMontage",
    updatedAt: "2026-11-27T10:00:00Z",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
    ...overrides,
  };
}

describe("external-agent-watches", () => {
  it("waits through a transport error and settles on confirmed removal", async () => {
    vi.useFakeTimers();
    const readDetail = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(null);
    const onSettled = vi.fn();
    const manager = createExternalAgentWatchManager({
      host: { list: vi.fn(), readDetail, subscribe: () => () => {} },
      onSettled, pollMs: 100, graceMs: 0,
    });
    try {
      manager.armWatch({ agentId: "herdr:wsl:t1", botId: "b", threadId: "thread", taskText: "task" });
      await vi.advanceTimersByTimeAsync(100);
      expect(onSettled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      expect(onSettled).toHaveBeenCalledOnce();
    } finally {
      manager.close();
      vi.useRealTimers();
    }
  });

  it("keeps watching when an idle summary is corrected to working by the detail read", async () => {
    let clock = 1_000;
    const listeners = new Set<(ev: ExternalAgentUpdatedEvent) => void>();
    const compacting: ExternalAgentDetail = { agent: makeAgent({ attention: "working", statusMessage: "compacting" }), screenText: "", steps: [] };
    const readDetail = vi.fn().mockResolvedValue(compacting);
    const onSettled = vi.fn();
    const manager = createExternalAgentWatchManager({
      host: { list: vi.fn(), readDetail, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
      onSettled, pollMs: 60_000, graceMs: 100, now: () => clock,
    });
    try {
      manager.armWatch({ agentId: "herdr:wsl:t2n", botId: "b", threadId: "thread", taskText: "task" });
      clock += 5_000;
      for (const listener of listeners) listener({ type: "external_agent.updated", agent: makeAgent({ attention: "working" }), at: "" });
      await Promise.resolve();
      for (const listener of listeners) listener({ type: "external_agent.updated", agent: makeAgent({ attention: "idle" }), at: "" });
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(onSettled).not.toHaveBeenCalled();
      expect(manager.listWatches()).toHaveLength(1);
    } finally {
      manager.close();
    }
  });

  it("wakes the chat however long it stays busy, and again after a refused start", async () => {
    vi.useFakeTimers();
    try {
      let busy = true;
      const startTurn = vi.fn().mockRejectedValueOnce(new Error("not now")).mockResolvedValue(undefined);
      const wakeup = createExternalAgentWatchWakeup({ threadExists: () => true, threadBusy: () => busy, startTurn, retryMs: 1_500, maxRetries: 40 });
      wakeup.handleSettled({ watch: { id: "w", agentId: "a", botId: "b", threadId: "t", taskText: "x", baselineTurn: 0, baselineStepCount: 0, sawActivity: true, createdAt: 0 }, agent: makeAgent(), outcome: "blocked", terminalTail: "", recentSteps: [] });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(startTurn).not.toHaveBeenCalled();
      busy = false;
      await vi.advanceTimersByTimeAsync(1_500);
      expect(startTurn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(startTurn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(startTurn).toHaveBeenCalledTimes(2);
      wakeup.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets go of the host's updates once the last watch is cancelled, and takes them again on the next", () => {
    const listeners = new Set<(ev: ExternalAgentUpdatedEvent) => void>();
    const manager = createExternalAgentWatchManager({
      host: { list: vi.fn(), readDetail: vi.fn(), subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
      onSettled: vi.fn(),
    });
    try {
      manager.armWatch({ agentId: "herdr:wsl:t1", botId: "b", threadId: "thread", taskText: "task" });
      expect(listeners.size).toBe(1);
      manager.cancelWatch("herdr:wsl:t1");
      expect(listeners.size).toBe(0);
      manager.armWatch({ agentId: "herdr:wsl:t1", botId: "b", threadId: "thread", taskText: "task" });
      expect(listeners.size).toBe(1);
    } finally {
      manager.close();
    }
  });

  it("keeps zero poll timers when idle, respects grace debounce, and settles once working -> done", async () => {
    vi.useFakeTimers();
    try {
      let clock = 1_000;
      let detailState: ExternalAgentDetail = {
        agent: makeAgent({ attention: "idle", turn: 2 }),
        screenText: "ready\n",
        steps: [{ index: 1, role: "assistant", summary: "Prior reply", content: "Prior reply" }],
      };
      const listeners = new Set<(ev: ExternalAgentUpdatedEvent) => void>();
      const settled: ExternalAgentWatchSettledEvent[] = [];

      const manager = createExternalAgentWatchManager({
        host: {
          list: vi.fn(async () => ({ herdrConnected: true, agyConnected: true, agents: [detailState.agent] })),
          readDetail: vi.fn(async () => detailState),
          subscribe: (fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
          },
        },
        onSettled: (ev) => {
          settled.push(ev);
        },
        pollMs: 2_500,
        graceMs: 3_000,
        now: () => clock,
      });

      expect(vi.getTimerCount()).toBe(0);

      manager.armWatch({
        agentId: "herdr:wsl:t2n",
        botId: "maus",
        threadId: "th-1",
        taskText: "Run benchmark suite",
        doneWhen: "All 12 benchmarks green",
        baselineTurn: 2,
        baselineStepCount: 1,
        baselineScreen: "ready\n",
      });

      expect(vi.getTimerCount()).toBe(1);

      // Within first 500ms still idle -> must NOT settle prematurely
      clock += 500;
      for (const fn of listeners) fn({ type: "external_agent.updated", agent: detailState.agent, at: "t1" });
      await Promise.resolve();
      expect(settled).toHaveLength(0);

      // Transitions to working at +1000ms
      clock += 500;
      detailState = {
        ...detailState,
        agent: makeAgent({ attention: "working", turn: 3 }),
      };
      for (const fn of listeners) fn({ type: "external_agent.updated", agent: detailState.agent, at: "t2" });
      await Promise.resolve();
      expect(settled).toHaveLength(0);

      // Finishes after grace period (+3500ms) -> settles "done" and drops poll timer back to 0
      clock += 2_600;
      detailState = {
        agent: makeAgent({ attention: "done", turn: 3 }),
        screenText: "PASS 12/12 benchmarks\n",
        steps: [
          { index: 1, role: "assistant", summary: "Prior reply", content: "Prior reply" },
          { index: 2, role: "assistant", summary: "All 12 benchmarks passed.", content: "All 12 benchmarks passed." },
        ],
      };
      for (const fn of listeners) fn({ type: "external_agent.updated", agent: detailState.agent, at: "t3" });
      await vi.runAllTimersAsync();

      expect(settled).toHaveLength(1);
      expect(settled[0]!.outcome).toBe("done");
      expect(settled[0]!.terminalTail).toContain("PASS 12/12 benchmarks");
      expect(settled[0]!.recentSteps).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);

      const prompt = formatWatchWakeupPrompt(settled[0]!);
      expect(prompt).toContain('[External sub-agent DONE] "Optimize pipeline"');
      expect(prompt).toContain("All 12 benchmarks green");
      expect(prompt).toContain("PASS 12/12 benchmarks");
      manager.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles blocked/step-advanced watches via poll and retries wakeup while Chief thread is busy", async () => {
    vi.useFakeTimers();
    try {
      let clock = 10_000;
      let detailState: ExternalAgentDetail = {
        agent: makeAgent({ id: "agy-desktop:win32:c1", source: "agy-desktop", machine: "win32", attention: "idle", turn: 0 }),
        screenText: "❯ 1. Fast-forward main\n  2. Rebase",
        steps: [{ index: 1, role: "user", summary: "merge", content: "merge" }],
      };
      let busy = true;
      const startTurn = vi.fn(async (_botId: string, _threadId: string, _prompt: string) => {});
      const onNotify = vi.fn();

      const wakeup = createExternalAgentWatchWakeup({
        threadExists: () => true,
        threadBusy: () => busy,
        startTurn,
        onNotify,
        retryMs: 500,
      });

      const manager = createExternalAgentWatchManager({
        host: {
          list: vi.fn(async () => ({ herdrConnected: true, agyConnected: true, agents: [detailState.agent] })),
          readDetail: vi.fn(async () => detailState),
          subscribe: () => () => {},
        },
        onSettled: wakeup.handleSettled,
        pollMs: 1_000,
        graceMs: 2_000,
        now: () => clock,
      });

      manager.armWatch({
        agentId: "agy-desktop:win32:c1",
        botId: "maus",
        threadId: "th-chief",
        taskText: "Merge branch",
        baselineTurn: 0,
        baselineStepCount: 1,
      });

      clock += 2_500;
      detailState = {
        ...detailState,
        agent: makeAgent({ id: "agy-desktop:win32:c1", source: "agy-desktop", machine: "win32", attention: "blocked", turn: 0 }),
      };

      await vi.advanceTimersByTimeAsync(1_000);
      // Chief is currently busy -> startTurn not called yet, retry queued
      expect(startTurn).not.toHaveBeenCalled();

      busy = false;
      await vi.advanceTimersByTimeAsync(600);
      expect(onNotify).toHaveBeenCalledTimes(1);
      expect(startTurn).toHaveBeenCalledTimes(1);
      expect(startTurn.mock.calls[0]![0]).toBe("maus");
      expect(startTurn.mock.calls[0]![1]).toBe("th-chief");
      expect(String(startTurn.mock.calls[0]![2])).toContain("[External sub-agent BLOCKED]");

      wakeup.close();
      manager.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
