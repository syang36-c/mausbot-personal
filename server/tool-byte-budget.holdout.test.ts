// Target path: server/tool-byte-budget.holdout.test.ts
import { describe, expect, it } from "vitest";

import { shareToolBytes, toolListBytes, toolsWithinBytes } from "./tool-byte-budget.ts";

const tool = (index: number, chars: number) => ({
  name: `tool_${String(index).padStart(2, "0")}`,
  description: "d".repeat(chars),
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
});
const DIRECTORY = ["search_tools", "describe_tool", "call_tool"];
const context = { server: "notes" };

describe("a tool list under a byte quota", () => {
  it("is the longest prefix that fits with the directory tools, at every quota", () => {
    const tools = Array.from({ length: 25 }, (_, index) => tool(index, 200 + index * 37));
    const whole = toolListBytes(tools);
    for (let bytes = 0; bytes <= whole + 500; bytes += 257) {
      const { listed, directory } = toolsWithinBytes(tools, bytes, context);
      const names = listed.map((entry) => entry.name);
      if (bytes >= whole) {
        expect(names).toEqual(tools.map((entry) => entry.name));
        expect(directory).toBeUndefined();
        continue;
      }
      expect(directory).toBeDefined();
      expect(names.slice(-3)).toEqual(DIRECTORY);
      const kept = names.length - 3;
      expect(names.slice(0, kept)).toEqual(tools.slice(0, kept).map((entry) => entry.name));
      const directoryTools = listed.slice(-3);
      if (kept > 0) expect(toolListBytes(listed)).toBeLessThanOrEqual(bytes);
      if (toolListBytes(directoryTools) <= bytes) expect(toolListBytes(listed)).toBeLessThanOrEqual(bytes);
      if (kept < tools.length) expect(toolListBytes([...tools.slice(0, kept + 1), ...directoryTools])).toBeGreaterThan(bytes);
    }
  });

  it("stops at the first tool that does not fit, even when a later one would", () => {
    const tools = [tool(0, 100), tool(1, 20_000), tool(2, 100)];
    const { listed } = toolsWithinBytes(tools, 6_000, context);
    expect(listed.map((entry) => entry.name)).toEqual(["tool_00", ...DIRECTORY]);
  });

  it("counts bytes, not characters", () => {
    const tools = [{ name: "wide", description: "é".repeat(1_000) }];
    expect(toolListBytes(tools)).toBeGreaterThan(2_000);
  });
});

describe("byte quotas shared among a turn's servers", () => {
  const wanted = (name: string) => (name === "browser" || name === "computer" ? 12_000 : 4_000);
  const names = ["agents", "browser", "computer", "data", "email", "device", "notes", "docs", "crm", "wiki"];

  it("never gives out more than the budget, whatever the servers", () => {
    for (let count = 1; count <= names.length; count += 1) {
      for (const budget of [0, 1, 999, 20_000, 44_000, 200_000]) {
        const servers = names.slice(0, count).map((name, index) => (name === "agents" ? { name, bytes: 9_000 } : index < 6 ? { name, own: true } : { name }));
        const shares = shareToolBytes(servers, budget, wanted);
        expect([...shares.keys()]).toEqual(servers.map((server) => server.name));
        const total = [...shares.values()].reduce((sum, share) => sum + share, 0);
        expect(total).toBeLessThanOrEqual(budget);
        for (const share of shares.values()) expect(Number.isInteger(share) && share >= 0).toBe(true);
      }
    }
  });

  const own = [{ name: "agents", bytes: 9_000 }, { name: "browser", own: true }, { name: "computer", own: true }, { name: "data", own: true }];

  it("keeps OpenMausBot's own shares as they were however many of the person's servers join", () => {
    for (const budget of [20_000, 37_000, 44_000, 100_000]) {
      const before = shareToolBytes(own, budget, wanted);
      for (let extra = 1; extra <= 12; extra += 1) {
        const after = shareToolBytes([...own, ...Array.from({ length: extra }, (_, index) => ({ name: `mine_${index}` }))], budget, wanted);
        for (const [name, share] of before) expect(after.get(name)).toBe(share);
      }
    }
  });

  it("scales its own servers down in proportion once they pass what the known list leaves", () => {
    expect(Object.fromEntries(shareToolBytes(own, 25_000, wanted))).toEqual({ agents: 9_000, browser: 6_857, computer: 6_857, data: 2_285 });
  });

  it("scales the person's servers down in proportion once they pass what is left", () => {
    const shares = shareToolBytes([{ name: "agents", bytes: 4_000 }, { name: "browser", own: true }, { name: "notes" }, { name: "docs" }], 20_000, wanted);
    expect(Object.fromEntries(shares)).toEqual({ agents: 4_000, browser: 12_000, notes: 2_000, docs: 2_000 });
  });
});
