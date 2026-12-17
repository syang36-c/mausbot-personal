import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { CliUpdateRow } from "../../shared/cli-update";
import type { Bot, InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => ({ instances: [] as InstanceInfo[], bots: [] as Bot[], config: undefined, row: null as CliUpdateRow | null }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  useStore: () => ({ state: fixture, refreshInstances: async () => {}, refreshModels: async () => {} }),
}));
vi.mock("./CliUpdates", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CliUpdates")>(),
  useCliUpdate: (instance: InstanceInfo) => fixture.row?.instanceIds.includes(instance.instanceId) ? { row: fixture.row, start: () => {} } : null,
}));
const { EnginesSettings } = await import("./EnginesSettings");
afterEach(() => vi.unstubAllGlobals());

it("offers Claude's update once: Advanced drops its own Update Claude while the card offers the update", () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { userAgent: "Linux" });
  fixture.instances = [{ instanceId: "claude", displayName: "Claude", driverKind: "claudeAgent", cliDefault: "claude",
    snapshot: { state: "available", authenticated: true }, models: { default: "sonnet", options: [] } }];
  fixture.row = null;
  expect(renderToStaticMarkup(createElement(EnginesSettings))).toContain("Update Claude");
  fixture.row = { key: "claudeAgent-abc", driverKind: "claudeAgent", name: "Claude Code", instanceIds: ["claude"], current: "2.1.290", latest: "2.1.300", state: "available", command: "claude update" };
  expect(renderToStaticMarkup(createElement(EnginesSettings))).not.toContain("Update Claude");
});
