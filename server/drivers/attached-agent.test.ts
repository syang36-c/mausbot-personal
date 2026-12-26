import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "../contracts.ts";
import type {
  ExternalAgentDetail,
  ExternalAgentRecord,
  ExternalAgentUpdatedEvent,
} from "../../shared/external-agents.ts";
import {
  ATTACHED_AGENT_DRIVER_KIND,
  AttachedAgentDriver,
  parseTargetBinding,
  type AttachedAgentBridge,
} from "./attached-agent.ts";

function makeHarness(initial: ExternalAgentDetail) {
  let current: ExternalAgentDetail = structuredClone(initial);
  const listeners = new Set<(event: ExternalAgentUpdatedEvent) => void>();
  const sent: Array<{ id: string; text: string; force?: boolean }> = [];
  const keysSent: Array<{ id: string; keys: string[] }> = [];
  const interrupted: string[] = [];
  const seenMarks: Array<{ id: string; turn?: number }> = [];

  const bridge: AttachedAgentBridge = {
    resolveAgent: async (binding) => {
      if (binding.agentId === current.agent.id || binding.terminalId === current.agent.terminalId) {
        return structuredClone(current.agent);
      }
      return null;
    },
    readDetail: async (agentId) => (agentId === current.agent.id ? structuredClone(current) : null),
    send: async (id, req) => {
      sent.push({ id, text: req.text, force: req.force });
      return { ok: true, started: true, turn: current.agent.turn ?? 0 };
    },
    sendKeys: async (id, req) => {
      keysSent.push({ id, keys: req.keys });
      return { ok: true };
    },
    interrupt: async (id) => {
      interrupted.push(id);
      return { ok: true };
    },
    markSeen: async (id, turn) => {
      seenMarks.push({ id, turn: typeof turn === "number" ? turn : turn?.seenTurn });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  const pushUpdate = (patch: Partial<ExternalAgentRecord>, detailPatch?: Partial<Omit<ExternalAgentDetail, "agent">>) => {
    current = {
      ...current,
      ...detailPatch,
      agent: { ...current.agent, ...patch, updatedAt: new Date().toISOString() },
    };
    const event: ExternalAgentUpdatedEvent = {
      type: "external_agent.updated",
      agent: structuredClone(current.agent),
      at: current.agent.updatedAt,
    };
    for (const listener of Array.from(listeners)) listener(event);
  };

  return { bridge, sent, keysSent, interrupted, seenMarks, pushUpdate };
}

describe("AttachedAgentDriver", () => {
  it("validates target bindings safely", () => {
    expect(parseTargetBinding(null)).toBeNull();
    expect(parseTargetBinding({ targetKind: "herdr", machine: "wsl" })).toBeNull();
    expect(
      parseTargetBinding({ targetKind: "herdr", machine: "wsl", terminalId: "wsl/t3", program: "claude" }),
    ).toEqual({
      targetKind: "herdr",
      machine: "wsl",
      terminalId: "wsl/t3",
      program: "claude",
    });
  });

  it("streams structured steps, bridges blocked permission asks, and settles on turn completion", async () => {
    const harness = makeHarness({
      agent: {
        id: "herdr:wsl/t4",
        source: "herdr",
        machine: "wsl",
        program: "claude",
        title: "OpenMontage Worker",
        attention: "idle",
        terminalId: "wsl/t4",
        turn: 2,
        costUsd: 0.1,
        tokensUsed: 1200,
        updatedAt: "2026-11-27T06:00:00.000Z",
        canSend: true,
        canKeys: true,
        canInterrupt: true,
      },
      screenText: "$ claude\nReady",
      steps: [{ index: 0, role: "assistant", summary: "Ready" }],
    });

    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent",
      displayName: "Attached Agent",
      environment: {},
      enabled: true,
      config: { bridge: harness.bridge, pollMs: 60_000 },
    });

    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));

    const started = await instance.adapter.sendTurn({
      threadId: "thread-1",
      text: "Run unit tests and report",
      resumeCursor: { targetKind: "herdr", machine: "wsl", terminalId: "wsl/t4" },
    });

    expect(started.turnId).toBeTruthy();
    expect(harness.sent).toEqual([{ id: "herdr:wsl/t4", text: "Run unit tests and report", force: false }]);
    expect(events.some((e) => e.type === "session.started")).toBe(true);
    expect(events.some((e) => e.type === "turn.started")).toBe(true);

    harness.pushUpdate(
      { attention: "blocked", blockedKind: "permission", statusMessage: "Allow Bash(pnpm test)?" },
      { screenText: "$ claude\nAllow Bash(pnpm test)? [Y/n]" },
    );
    await vi.waitFor(() => expect(events.some((e) => e.type === "request.opened")).toBe(true));

    const opened = events.find((e) => e.type === "request.opened")!;
    expect(opened.provider).toBe(ATTACHED_AGENT_DRIVER_KIND);
    const outcome = await instance.adapter.respondToRequest("thread-1", opened.requestId!, {
      behavior: "allow",
    });
    expect(outcome).toBe("allowed-once");
    expect(harness.keysSent).toEqual([{ id: "herdr:wsl/t4", keys: ["Enter"] }]);
    expect(events.some((e) => e.type === "request.resolved" && e.behavior === "allow")).toBe(true);

    harness.pushUpdate(
      { attention: "done", turn: 3, costUsd: 0.14, tokensUsed: 2400 },
      {
        steps: [
          { index: 0, role: "assistant", summary: "Ready" },
          { index: 1, role: "assistant", toolName: "Bash", summary: "Tool call: Bash" },
          { index: 1, role: "tool", summary: "" },
          { index: 2, role: "assistant", summary: "All 14 tests passed.", content: "All 14 tests passed." },
        ],
      },
    );

    await vi.waitFor(() => expect(events.some((e) => e.type === "turn.completed")).toBe(true));
    expect(events.flatMap((e) => (e.type === "item.started" ? [e.title] : []))).toEqual(["Bash"]);
    expect(events.some((e) => e.type === "content.delta" && e.delta.includes("Tool call"))).toBe(false);
    expect(
      events.some((e) => e.type === "content.delta" && e.delta.includes("All 14 tests passed.")),
    ).toBe(true);
    expect(
      events.some((e) => e.type === "item.completed" && e.itemType === "assistant_text" && e.text === "All 14 tests passed."),
    ).toBe(true);
    const completed = events.find((e) => e.type === "turn.completed") as Extract<
      RuntimeEvent,
      { type: "turn.completed" }
    >;
    expect(completed.ok).toBe(true);
    expect(completed.cost).toBeCloseTo(0.04, 5);
    expect(harness.seenMarks).toEqual([{ id: "herdr:wsl/t4", turn: 3 }]);

    await instance.dispose();
  });

  it("keeps a blocked card actionable when Deny or Stop cannot reach the terminal", async () => {
    const harness = makeHarness({
      agent: {
        id: "herdr:wsl/t4", source: "herdr", machine: "wsl", program: "claude", title: "Worker", attention: "idle",
        terminalId: "wsl/t4", turn: 2, updatedAt: "2026-11-27T06:00:00.000Z", canSend: true, canKeys: true, canInterrupt: true,
      },
      screenText: "$ claude\nReady",
    });
    let reachable = false;
    const bridge: AttachedAgentBridge = {
      ...harness.bridge,
      sendKeys: async (id, req) => (reachable ? harness.bridge.sendKeys(id, req) : { ok: false }),
      interrupt: async (id) => (reachable ? harness.bridge.interrupt(id) : { ok: false }),
    };
    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent", displayName: "Attached Agent", environment: {}, enabled: true,
      config: { bridge, pollMs: 60_000 },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));
    await instance.adapter.sendTurn({ threadId: "thread-1", text: "go", resumeCursor: { targetKind: "herdr", machine: "wsl", terminalId: "wsl/t4" } });
    harness.pushUpdate({ attention: "blocked", blockedKind: "permission", statusMessage: "Allow Bash(rm)?" });
    await vi.waitFor(() => expect(events.some((e) => e.type === "request.opened")).toBe(true));
    const requestId = events.find((e) => e.type === "request.opened")!.requestId!;

    expect(await instance.adapter.respondToRequest("thread-1", requestId, { behavior: "deny" })).toBe("unavailable");
    expect(events.some((e) => e.type === "request.resolved")).toBe(false);
    await instance.adapter.interruptTurn("thread-1");
    expect(events.some((e) => e.type === "turn.completed")).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: "runtime.error" }));

    reachable = true;
    expect(await instance.adapter.respondToRequest("thread-1", requestId, { behavior: "deny" })).toBe("rejected");
    expect(events).toContainEqual(expect.objectContaining({ type: "request.resolved", requestId, behavior: "deny" }));
    await instance.dispose();
  });

  it("supports steering and interrupting an active attached turn", async () => {
    const harness = makeHarness({
      agent: {
        id: "agy:conv-9",
        source: "agy-desktop",
        machine: "win32",
        program: "antigravity",
        title: "Desktop AGY",
        attention: "working",
        sessionId: "conv-9",
        updatedAt: "2026-11-27T06:00:00.000Z",
        canSend: true,
        canKeys: false,
        canInterrupt: true,
      },
    });

    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent",
      displayName: "Attached Agent",
      environment: {},
      enabled: true,
      config: { bridge: harness.bridge, pollMs: 60_000 },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));

    await instance.adapter.sendTurn({
      threadId: "thread-agy",
      text: "Refactor module",
      resumeCursor: { targetKind: "agy-desktop", machine: "win32", sessionId: "conv-9", agentId: "agy:conv-9" },
    });

    expect(await instance.adapter.steer!("thread-agy", "Focus on tests too")).toBe("steered");
    expect(harness.sent[1]).toEqual({ id: "agy:conv-9", text: "Focus on tests too", force: true });

    await instance.adapter.interruptTurn("thread-agy");
    expect(harness.interrupted).toEqual(["agy:conv-9"]);
    expect(
      events.some((e) => e.type === "turn.completed" && e.ok === false && e.stopReason === "interrupted"),
    ).toBe(true);
    await instance.dispose();
  });

  it("keeps the adopted target intact: session.started carries no session id to overwrite it", async () => {
    const harness = makeHarness({
      agent: {
        id: "agy:conv-9", source: "agy-desktop", machine: "win32", program: "antigravity", title: "Desktop AGY",
        attention: "working", sessionId: "conv-9", updatedAt: "2026-11-27T06:00:00.000Z",
        canSend: true, canKeys: false, canInterrupt: true,
      },
    });
    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent", displayName: "Attached Agent", environment: {}, enabled: true,
      config: { bridge: harness.bridge, pollMs: 60_000 },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));
    await instance.adapter.sendTurn({
      threadId: "thread-agy", text: "go",
      resumeCursor: { targetKind: "agy-desktop", machine: "win32", sessionId: "conv-9", agentId: "agy:conv-9" },
    });
    const started = events.find((e) => e.type === "session.started");
    expect(started).toMatchObject({ type: "session.started", sessionId: null });
    await instance.dispose();
  });

  it("a Stop while the target is still being read keeps the instruction from reaching the terminal", async () => {
    const harness = makeHarness({
      agent: {
        id: "agy:conv-9", source: "agy-desktop", machine: "win32", program: "antigravity", title: "Desktop AGY",
        attention: "idle", sessionId: "conv-9", updatedAt: "2026-11-27T06:00:00.000Z",
        canSend: true, canKeys: false, canInterrupt: true,
      },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const bridge: AttachedAgentBridge = { ...harness.bridge, readDetail: async (id) => { await gate; return harness.bridge.readDetail(id); } };
    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent", displayName: "Attached Agent", environment: {}, enabled: true,
      config: { bridge, pollMs: 60_000 },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));
    const starting = instance.adapter.sendTurn({
      threadId: "thread-agy", text: "delete everything",
      resumeCursor: { targetKind: "agy-desktop", machine: "win32", sessionId: "conv-9", agentId: "agy:conv-9" },
    });
    await instance.adapter.interruptTurn("thread-agy");
    release();
    const { turnId } = await starting;
    expect(harness.sent).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ type: "turn.completed", turnId, ok: false, stopReason: "interrupted" }));
    await instance.dispose();
  });

  it("resolves bindingForThread when resumeCursor is undefined, strips harness wrappers via rawUserText, and settles shell output", async () => {
    const harness = makeHarness({
      agent: {
        id: "herdr:wsl:t99",
        source: "herdr",
        machine: "wsl",
        program: "shell",
        title: "Ephemeral Shell",
        attention: "idle",
        terminalId: "wsl/t99",
        updatedAt: "2026-11-27T08:45:00.000Z",
        canSend: true,
        canKeys: true,
        canInterrupt: true,
      },
      screenText: "yangshuo@wsl:~$ ",
    });

    const bridge: AttachedAgentBridge = {
      ...harness.bridge,
      bindingForThread: (threadId) =>
        threadId === "adopted-shell-thread"
          ? { targetKind: "herdr", machine: "wsl", agentId: "herdr:wsl:t99", terminalId: "wsl/t99", program: "shell" }
          : null,
      rawUserText: (threadId) => (threadId === "adopted-shell-thread" ? "echo HELLO_CLEAN" : undefined),
    };

    const instance = await AttachedAgentDriver.create({
      instanceId: "attached-agent",
      displayName: "Attached Agent",
      environment: {},
      enabled: true,
      config: { bridge, pollMs: 50 },
    });

    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));

    const started = await instance.adapter.sendTurn({
      threadId: "adopted-shell-thread",
      text: "[Current time: Friday] echo HELLO_CLEAN\n<system_note>nudge</system_note>",
      resumeCursor: undefined,
    });

    expect(started.turnId).toBeTruthy();
    expect(harness.sent).toEqual([{ id: "herdr:wsl:t99", text: "echo HELLO_CLEAN", force: false }]);

    harness.pushUpdate(
      { attention: "idle" },
      { screenText: "yangshuo@wsl:~$ echo HELLO_CLEAN\nHELLO_CLEAN\nyangshuo@wsl:~$ " },
    );

    await vi.waitFor(() => expect(events.some((e) => e.type === "turn.completed")).toBe(true), { timeout: 2000 });
    expect(events.some((e) => e.type === "content.delta" && e.delta.includes("HELLO_CLEAN"))).toBe(true);
    expect(
      events.some((e) => e.type === "item.completed" && e.itemType === "assistant_text" && e.text.includes("HELLO_CLEAN")),
    ).toBe(true);
    await instance.dispose();
  });
});
