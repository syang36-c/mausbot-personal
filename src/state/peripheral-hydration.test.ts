// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadSnapshotBoundary, StoreProvider, useStore, type AppState, type Bot } from "./store";
import { setAdvancedMode } from "@/lib/interface-mode";
import { act } from "react";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class FixtureSource {
  static current: FixtureSource;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() { FixtureSource.current = this; }
  close() {}
  send(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
}

const bot: Bot = {
  id: "hydration-bot", threadId: "hydration-thread", name: "Hydration", title: "", description: "",
  notifications: false, color: "green", unread: false,
  modelSelection: { instanceId: "fake", model: "fake" }, messages: [], activeLeafId: null,
};
const json = (value: unknown) => new Response(JSON.stringify(value));
let state!: AppState;
let root: Root | undefined;
const holds = new Map<string, ReturnType<typeof deferred<Response>>>();
const queuedResponses = new Map<string, Promise<Response>[]>();
const requests: string[] = [];
let dispatch: ReturnType<typeof useStore>["dispatch"];
function Probe() { ({ state, dispatch } = useStore()); return null; }

beforeEach(() => {
  holds.clear(); queuedResponses.clear(); requests.length = 0;
  localStorage.clear();
  vi.stubGlobal("EventSource", FixtureSource);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("fetch", async (input: string) => {
    const path = String(input); requests.push(path);
    const queued = queuedResponses.get(path)?.shift();
    if (queued) return queued;
    const held = holds.get(path) ?? (path.startsWith("/api/routines?") ? holds.get("/api/routines") : undefined);
    if (held) return held.promise;
    if (path.startsWith("/api/bots?")) return json({ bots: [bot], groups: [], sections: [] });
    if (path === "/api/instances") return json({ instances: [] });
    if (path.startsWith("/api/routines?")) return json({ routines: [], runs: [] });
    if (path === "/api/webhooks") return json({ webhooks: [], attempts: [] });
    if (path === "/api/notifications") return json({ notifications: [] });
    return json({});
  });
});
afterEach(() => {
  if (root) { flushSync(() => root!.unmount()); root = undefined; }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

async function mount() {
  root = createRoot(document.createElement("div"));
  flushSync(() => root!.render(createElement(StoreProvider, null, createElement(Probe))));
  FixtureSource.current.send({ kind: "hello", resumed: false, cursor: "fixture:0" });
  await vi.waitFor(() => expect(state.bots).toHaveLength(1));
}

describe("chat hydration and slow peripheral requests", () => {
  it("applies live messages while the initial instances request never resolves", async () => {
    holds.set("/api/instances", deferred<Response>());
    await mount();
    FixtureSource.current.send({ kind: "message", threadId: bot.threadId,
      message: { id: "live-one", parentId: null, at: 2, role: "user", kind: "text", text: "Still connected" } });
    await vi.waitFor(() => expect(state.bots[0]?.messages.map(message => message.id)).toContain("live-one"));
    expect(requests.filter(path => path.startsWith("/api/bots?"))).toHaveLength(1);
  });

  it.each([true, false])("reconciles early model variants when the instance supports variants: %s", async (modelVariants) => {
    const instances = deferred<Response>();
    holds.set("/api/instances", instances);
    await mount();
    const event = { provider: "opencodeGo", providerInstanceId: "fake", threadId: bot.threadId,
      turnId: "early-turn", createdAt: "2026-09-15T12:00:00Z" };
    const variants = { options: [{ id: "low", label: "Low" }], currentValue: "low" };
    FixtureSource.current.send({ kind: "runtime", event: { ...event, eventId: "started", type: "turn.started" } });
    FixtureSource.current.send({ kind: "runtime", event: { ...event, eventId: "variants", type: "session.model-variants", model: "fake", variants } });
    FixtureSource.current.send({ kind: "runtime", event: { ...event, eventId: "completed", type: "turn.completed" } });
    FixtureSource.current.send({ kind: "message", threadId: bot.threadId,
      message: { id: "live-before-instances", parentId: null, at: 2, role: "user", kind: "text", text: "Visible" } });
    await vi.waitFor(() => expect(state.bots[0]?.messages.map(message => message.id)).toContain("live-before-instances"));
    expect(state.instances).toEqual([]);
    instances.resolve(json({ instances: [{ instanceId: "fake", capabilities: { modelVariants } }] }));
    await vi.waitFor(() => expect(state.instances).toHaveLength(1));
    if (modelVariants) {
      expect(state.modelVariantSessions[bot.threadId]).toMatchObject({ turnId: "early-turn", variants, acceptingUpdates: false });
    } else {
      expect(state.modelVariantSessions[bot.threadId]).toBeUndefined();
    }
  });

  it("does not replace a live config frame with the initial late snapshot in the same paint", async () => {
    const config = deferred<Response>(); holds.set("/api/config", config);
    await mount();
    FixtureSource.current.send({ kind: "config", profile: { name: "Live profile", email: "" } });
    config.resolve(json({ profile: { name: "Stale profile", email: "" } }));
    await vi.waitFor(() => expect(state.config?.profile?.name).toBe("Live profile"));
    expect(requests.filter(path => path === "/api/instances").length).toBeGreaterThanOrEqual(2);
  });

  it("retries a peripheral that fails after chat has become usable", async () => {
    const instances = deferred<Response>(); holds.set("/api/instances", instances);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await mount();
    FixtureSource.current.send({ kind: "message", threadId: bot.threadId,
      message: { id: "before-failure", parentId: null, at: 3, role: "user", kind: "text", text: "Visible" } });
    await vi.waitFor(() => expect(state.bots[0]?.messages.some(message => message.id === "before-failure")).toBe(true));
    holds.delete("/api/instances"); instances.reject(new Error("offline fixture"));
    await vi.waitFor(() => expect(requests.filter(path => path === "/api/instances")).toHaveLength(2), { timeout: 2_000 });
    expect(requests.filter(path => path.startsWith("/api/bots?"))).toHaveLength(1);
  });

  it("rechecks generation after a queued config frame starts a newer instances request", async () => {
    const old = deferred<Response>(), newer = deferred<Response>();
    queuedResponses.set("/api/instances", [old.promise, newer.promise]);
    await mount();
    FixtureSource.current.send({ kind: "config", profile: { name: "New generation", email: "" } });
    old.resolve(json({ instances: [{ instanceId: "stale-instance", displayName: "Stale" }] }));
    await vi.waitFor(() => expect(requests.filter(path => path === "/api/instances")).toHaveLength(2));
    expect(state.instances).toEqual([]);
    newer.resolve(json({ instances: [{ instanceId: "current-instance", displayName: "Current" }] }));
    await vi.waitFor(() => expect(state.instances.map(instance => instance.instanceId)).toEqual(["current-instance"]));
  });

  it("keeps a queued routine update when its initial snapshot resolves in the same paint", async () => {
    const routines = deferred<Response>();
    const path = "/api/routines";
    holds.set(path, routines);
    await mount();
    const routine = { id: "live-routine", botId: bot.id, name: "Live routine", updatedAt: 10 };
    FixtureSource.current.send({ kind: "routine", routine });
    routines.resolve(json({ routines: [], runs: [] }));
    await vi.waitFor(() => expect(state.routines.map(item => item.id)).toContain("live-routine"));
  });

  it("hydrates routines while live edits and deletions arrive during the request", async () => {
    const snapshot = deferred<Response>();
    holds.set("/api/routines", snapshot);
    await mount();
    const stale = { id: "updated", botId: bot.id, name: "Old name", updatedAt: 5 };
    FixtureSource.current.send({ kind: "routine", routine: { ...stale, name: "Live name", updatedAt: 10 } });
    FixtureSource.current.send({ kind: "routine.deleted", routineId: "removed" });
    snapshot.resolve(json({ routines: [stale, { ...stale, id: "removed" }, { ...stale, id: "snapshot-only" }], runs: [] }));
    await vi.waitFor(() => expect(state.routinesLoadState).toBe("ready"));
    expect(state.routines.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: "updated", name: "Live name" }, { id: "snapshot-only", name: "Old name" },
    ]);
    expect(requests.filter(path => path.startsWith("/api/routines?"))).toHaveLength(1);
  });

  it("hydrates webhooks while live changes arrive during the request", async () => {
    const snapshot = deferred<Response>();
    holds.set("/api/webhooks", snapshot);
    await mount();
    FixtureSource.current.send({ kind: "webhook", webhook: { id: "live", name: "Live hook" } });
    FixtureSource.current.send({ kind: "webhook.deleted", webhookId: "removed" });
    snapshot.resolve(json({ webhooks: [{ id: "removed" }, { id: "snapshot-only" }], attempts: [] }));
    await vi.waitFor(() => expect(state.webhooks.map(hook => hook.id)).toEqual(["live", "snapshot-only"]));
    expect(requests.filter(path => path === "/api/webhooks")).toHaveLength(1);
  });

  it("applies a live read to a notification first seen in the pending snapshot", async () => {
    const snapshot = deferred<Response>();
    holds.set("/api/notifications", snapshot);
    await mount();
    FixtureSource.current.send({ kind: "notifications.read", ids: ["pending-notification"] });
    snapshot.resolve(json({ notifications: [{ id: "pending-notification", at: 1, read: false }] }));
    await vi.waitFor(() => expect(state.notifications.map(entry => [entry.id, entry.read])).toEqual([["pending-notification", true]]));
    expect(requests.filter(path => path === "/api/notifications")).toHaveLength(1);
  });

  it("keeps live state and retries when the pending routine update buffer fills", async () => {
    const first = deferred<Response>(), retry = deferred<Response>();
    holds.set("/api/routines", first);
    await mount();
    for (let version = 1; version <= 257; version++) {
      FixtureSource.current.send({ kind: "routine", routine: {
        id: "busy", botId: bot.id, name: String(version), updatedAt: version,
      } });
    }
    holds.set("/api/routines", retry);
    first.resolve(json({ routines: [{ id: "obsolete" }], runs: [] }));
    await vi.waitFor(() => expect(requests.filter(path => path.startsWith("/api/routines?"))).toHaveLength(2), { timeout: 2_500 });
    expect(state.routines.map(({ id, name }) => ({ id, name }))).toEqual([{ id: "busy", name: "257" }]);
    expect(state.routinesLoadState).toBe("loading");
    retry.resolve(json({ routines: [{ id: "busy", name: "257", updatedAt: 257 }], runs: [] }));
    await vi.waitFor(() => expect(state.routinesLoadState).toBe("ready"));
  });

  it("does not schedule a retry when a held peripheral fails after unmount", async () => {
    const instances = deferred<Response>(); holds.set("/api/instances", instances);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    await mount();
    flushSync(() => root!.unmount()); root = undefined;
    instances.reject(new Error("late fixture failure"));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(warning).not.toHaveBeenCalled();
    expect(requests.filter(path => path === "/api/instances")).toHaveLength(1);
  });
});

describe("snapshot load boundary", () => {
  it.each([true, false])("settles chat success=%s without waiting for an unresolved peripheral", async success => {
    const peripheral = deferred<void>();
    const result = loadSnapshotBoundary(() => success ? Promise.resolve() : Promise.reject(new Error("chat unavailable")),
      [{ key: "instances", load: () => peripheral.promise }], () => {});
    let settled: boolean | undefined;
    void result.then(value => { settled = value; });
    await vi.waitFor(() => expect(settled).toBe(success));
    peripheral.resolve();
  });

  it("starts every lane even if chat and one peripheral throw synchronously", async () => {
    const errors: string[] = [];
    const next = vi.fn(() => Promise.resolve());
    const ready = await loadSnapshotBoundary(() => { throw new Error("chat threw"); }, [
      { key: "config", load: () => { throw "config threw"; } },
      { key: "instances", load: next },
    ], (part, error) => errors.push(`${part.key}: ${error.message}`));
    await Promise.resolve();
    expect(ready).toBe(false);
    expect(next).toHaveBeenCalledOnce();
    expect(errors).toEqual(["config: config threw"]);
  });
});

it("retries a failed notification snapshot at once and preserves concurrent reads", async () => {
  const held = deferred<Response>();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  queuedResponses.set("/api/notifications", [Promise.resolve(Response.json({ error: "offline" }, { status: 503 })), held.promise]);
  await mount();
  await vi.waitFor(() => expect(state.notificationsLoadFailed).toBe(true));
  expect(state.notificationsLoaded).toBe(false);
  flushSync(() => dispatch({ type: "retryNotifications" }));
  flushSync(() => dispatch({ type: "retryNotifications" }));
  expect(requests.filter(path => path === "/api/notifications")).toHaveLength(2);
  FixtureSource.current.send({ kind: "notifications.read", ids: ["old"] });
  held.resolve(json({ notifications: [{ id: "old", at: 1, read: false }] }));
  await vi.waitFor(() => expect(state.notificationsLoadFailed).toBe(false));
  expect(state.notificationsLoaded).toBe(true);
  expect(state.notifications[0]?.read).toBe(true);
});

it("keeps stale progress after four seconds until the replacement snapshot is applied", async () => {
  setAdvancedMode(true);
  try {
    await mount();
    await vi.waitFor(() => expect(state.connected).toBe(true));
    const held = deferred<Response>();
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => FixtureSource.current.onerror?.());
    act(() => vi.advanceTimersByTime(3999));
    expect(state.liveStage).toBe("opening");
    expect(state.progressStale).toBeFalsy();
    act(() => vi.advanceTimersByTime(1));
    expect(state.progressStale).toBe(true);
    const path = requests.find(p => p.startsWith("/api/bots?"))!;
    holds.set(path, held);
    holds.set(path + "&open=" + bot.id, held);
    act(() => FixtureSource.current.onopen?.());
    expect(state.connected).toBe(false);
    act(() => FixtureSource.current.send({ kind: "hello", resumed: false, cursor: "fixture:1" }));
    expect(state.liveStage).toBe("syncing");
    expect(state.progressStale).toBe(true);
    await act(async () => { held.resolve(json({ bots: [bot], groups: [] })); await vi.advanceTimersByTimeAsync(1); });
    expect(state.connected).toBe(true);
    expect(state.progressStale).toBe(false);
    expect(state.liveStage).toBeUndefined();
  } finally {
    vi.useRealTimers();
    setAdvancedMode(false);
  }
});

it("retains loaded notifications on a background failure until a successful retry", async () => {
  const path = "/api/notifications";
  vi.spyOn(console, "warn").mockImplementation(() => {});
  queuedResponses.set(path, [Promise.resolve(json({ notifications: [{ id: "kept", at: 1 }] })), Promise.resolve(Response.json({ error: "away" }, { status: 503 }))]);
  await mount();
  await vi.waitFor(() => expect(state.notificationsLoaded).toBe(true));
  FixtureSource.current.send({ kind: "hello", resumed: false, cursor: "fixture:2" });
  await vi.waitFor(() => expect(state.notificationsLoadFailed).toBe(true));
  expect(state.notifications.map(entry => entry.id)).toEqual(["kept"]);
  flushSync(() => dispatch({ type: "retryNotifications" }));
  await vi.waitFor(() => expect(state.notificationsLoadFailed).toBe(false));
  expect(requests.filter(p => p === path)).toHaveLength(3);
});
