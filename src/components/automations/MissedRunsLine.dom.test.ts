// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoutineRun } from "@/lib/routines";

const facts = vi.hoisted(() => ({
  account: { status: "signed-out" } as Record<string, unknown> | null,
  local: true,
  branded: false,
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/components/onboarding/WelcomeGate", () => ({ localDesktopPage: () => facts.local }));
vi.mock("@/components/ProIntroduction", () => ({ useCloudPlan: () => ({ view: { kind: "signed-out" }, account: facts.account }) }));
vi.mock("@/lib/brand", async (original) => ({
  ...await original<typeof import("@/lib/brand")>(), brandStatus: () => (facts.branded ? { source: "file", brand: { name: "Acme" } } : { source: "default" }),
}));
const saved = vi.hoisted(() => ({ bodies: [] as unknown[] }));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn(async (_path: string, init: { body: string }) => { saved.bodies.push(JSON.parse(init.body)); return { features: {}, onboarding: JSON.parse(init.body).onboarding }; }),
}));

const { track } = await import("@/lib/analytics");
const { BotEditorStore, initialState } = await import("@/state/store");
const { MissedRunsLine } = await import("./MissedRunsLine");

const HOUR = 3_600_000;
const missed = (count: number, extra: Partial<RoutineRun> = {}): RoutineRun => {
  const finishedAt = Date.now() - HOUR, firstAt = finishedAt - 5 * HOUR;
  return { id: `m${count}`, routineId: "r1", routineName: "Brief", target: "bot", botId: "b1", runOn: "maus", scheduledFor: firstAt, status: "missed", manual: false,
    createdAt: finishedAt, finishedAt, errorParams: { count, why: "routines.server.part.computerOff" }, skipped: { count, firstAt, lastAt: finishedAt - HOUR }, ...extra };
};
const ROUTINES = [{ id: "r1", target: "bot" as const, runOn: "maus" as const }] as never[];
const BOTS = [{ id: "b1" }];

let host: HTMLDivElement, root: Root, dispatch: ReturnType<typeof vi.fn>;
const line = () => document.body.querySelector<HTMLElement>("[data-missed-runs-line]");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
async function render({ runs = [missed(3)], config = {} as Record<string, unknown>, sold = true }: { runs?: RoutineRun[]; config?: Record<string, unknown>; sold?: boolean } = {}) {
  (window as unknown as { ogb: unknown }).ogb = {
    remoteClient: { active: false }, cloudAccount: {},
    desktopNotices: { state: async () => ({ seen: [], cloud: sold }) },
  };
  const state = { ...initialState, connected: true, hydrated: true as const, config: { features: {}, onboarding: { hintsSeen: [] }, ...config } as never };
  await act(async () => root.render(createElement(BotEditorStore, {
    value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
    children: createElement(MissedRunsLine, { runs, routines: ROUTINES, bots: BOTS }),
  })));
  await flush();
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  dispatch = vi.fn();
  facts.account = { status: "signed-out" }; facts.local = true; facts.branded = false;
  saved.bodies = [];
  localStorage.clear();
  vi.mocked(track).mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); delete (window as unknown as { ogb?: unknown }).ogb; });

describe("the missed-runs line", () => {
  it("shows missed runs without pitching a Cloud", async () => {
    await render();
    expect(line()!.textContent).toContain("3 scheduled runs were missed");
    expect(line()!.textContent).not.toContain("Cloud");
    expect(line()!.querySelector("[data-missed-runs-add]")).toBeNull();
  });

  it("one run in the singular; signed in with no plan sees it too", async () => {
    facts.account = { status: "connected", account: { id: "a", email: "person@example.test" }, entitlement: { plan: "free", status: "inactive", expiresAt: null, version: 1 } };
    await render({ runs: [missed(1, { skipped: undefined, scheduledFor: Date.now() - 3 * HOUR })] });
    expect(line()!.textContent).toMatch(/^1 scheduled run was missed in the last 7 days because this computer was asleep or MausBot was not running\. Not now$/);
  });

  it("Not now hides it for good: saved in the workspace record, and not shown again once that record says so", async () => {
    await render();
    await act(async () => line()!.querySelector<HTMLElement>("[data-missed-runs-not-now]")!.click());
    await flush();
    expect(line()).toBeNull();
    expect(saved.bodies).toEqual([{ onboarding: { hintsSeen: ["missed-runs-cloud"] } }]);
    expect(dispatch).toHaveBeenCalledWith({ type: "configStatus", config: { features: {}, onboarding: { hintsSeen: ["missed-runs-cloud"] } } });
    // A later visit: a fresh page that reads only the record.
    localStorage.clear();
    act(() => root.unmount());
    root = createRoot(host);
    await render({ config: { onboarding: { hintsSeen: ["missed-runs-cloud"] } } });
    expect(line()).toBeNull();
  });

  it("does not blame this computer for runs on a server", async () => {
    facts.local = false;
    await render();
    expect(line()).toBeNull();
  });

  it("nothing at zero: no run missed, or only short sleeps", async () => {
    await render({ runs: [] });
    expect(line()).toBeNull();
    await render({ runs: [missed(4, { skipped: { count: 4, firstAt: Date.now() - 90 * 60_000, lastAt: Date.now() - 80 * 60_000 } })] });
    expect(line()).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });
});
