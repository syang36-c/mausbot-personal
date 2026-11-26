import { describe, expect, it } from "vitest";

import { CALL_TOOL, DESCRIBE_TOOL, SEARCH_TOOL, type CatalogTool, type DirectoryResult } from "./mcp-directory.ts";
import { parseToolBytes, shareToolBytes, toolListBytes, toolsWithinBytes } from "./tool-byte-budget.ts";

const tools = (count: number): CatalogTool[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `tool_${String(index).padStart(2, "0")}`,
    description: "x".repeat(1000),
    inputSchema: { type: "object" },
  }));
const context = { server: "notes" };
const text = (result: DirectoryResult) => result.content[0].text;

describe("when a tool list has a byte budget", () => {
  it("lists a prefix and the three directory tools when the list is over the budget", () => {
    const all = tools(40);
    const { listed, directory } = toolsWithinBytes(all, 20_000, context);
    expect(listed.slice(-3).map((tool) => tool.name)).toEqual([SEARCH_TOOL, DESCRIBE_TOOL, CALL_TOOL]);
    const prefix = listed.slice(0, -3);
    expect(prefix.length).toBeGreaterThan(10);
    expect(prefix).toEqual(all.slice(0, prefix.length));
    expect(toolListBytes(listed)).toBeLessThanOrEqual(20_000);
    expect(directory).toBeDefined();
  });

  it("only truncates when the tool count leaves no room for the directory tools", () => {
    const all = tools(40);
    const names = (most: number) => toolsWithinBytes(all, 20_000, context, most).listed.map((tool) => tool.name);
    expect(names(2)).toEqual(["tool_00", "tool_01"]);
    expect(toolsWithinBytes(all, 20_000, context, 2).directory).toBeUndefined();
    expect(names(3)).toEqual([SEARCH_TOOL, DESCRIBE_TOOL, CALL_TOOL]);
    expect(toolsWithinBytes(all, 20_000, context, 3).directory).toBeDefined();
    expect(names(5)).toEqual(["tool_00", "tool_01", SEARCH_TOOL, DESCRIBE_TOOL, CALL_TOOL]);
    expect(names(0)).toEqual([]);
    expect(toolsWithinBytes(all, 20_000, context, 0).directory).toBeUndefined();
  });

  it("returns the list unchanged without a budget or under it", () => {
    const all = tools(40);
    for (const bytes of [undefined, 100_000]) {
      const result = toolsWithinBytes(all, bytes, context);
      expect(result.listed).toEqual(all);
      expect(result.directory).toBeUndefined();
    }
  });

  it("lists only the directory tools when nothing else fits", () => {
    expect(toolsWithinBytes(tools(40), 10, context).listed.map((tool) => tool.name)).toEqual([SEARCH_TOOL, DESCRIBE_TOOL, CALL_TOOL]);
  });

  it("routes the directory tools to the whole list", async () => {
    const { directory } = toolsWithinBytes(tools(40), 20_000, context);
    expect(await directory!.route("call_tool", { name: "tool_39", arguments: { a: 1 } })).toEqual({ name: "tool_39", arguments: { a: 1 } });
    const unknown = await directory!.route("call_tool", { name: "made_up" });
    expect(unknown && "answer" in unknown ? text(unknown.answer) : "").toContain('No tool named "made_up"');
    expect(await directory!.route("tool_00", {})).toBeUndefined();
  });

  it("lists a send tool first and has call_tool refuse to run it", async () => {
    const all = [...tools(40), { name: "send_email", description: "x".repeat(1000), inputSchema: { type: "object" } }];
    const { listed, directory } = toolsWithinBytes(all, 20_000, context);
    expect(listed[0].name).toBe("send_email");
    expect(listed.slice(-3).map((tool) => tool.name)).toEqual([SEARCH_TOOL, DESCRIBE_TOOL, CALL_TOOL]);
    const prefix = listed.slice(1, -3);
    expect(prefix.length).toBeGreaterThan(10);
    expect(prefix).toEqual(all.slice(0, prefix.length));
    expect(toolListBytes(listed)).toBeLessThanOrEqual(20_000);
    const sent = await directory!.route("call_tool", { name: "send_email", arguments: {} });
    expect(sent && "answer" in sent ? text(sent.answer) : "").toContain('Call "send_email" directly');
    expect(await directory!.route("call_tool", { name: "tool_39", arguments: {} })).toEqual({ name: "tool_39", arguments: {} });
  });

  it("reads a byte budget only from one to seven digits", () => {
    expect(parseToolBytes("44000")).toBe(44_000);
    for (const value of ["-1", "12345678", 44_000]) expect(parseToolBytes(value)).toBeUndefined();
  });
});

describe("when servers share a tool byte budget", () => {
  const wanted = (name: string) => (name === "browser" || name === "computer" ? 12_000 : 4_000);
  const own = { own: true as const };
  const share = (servers: Array<{ name: string; bytes?: number; own?: boolean }>, budget: number) =>
    Object.fromEntries(shareToolBytes(servers, budget, wanted));

  it("keeps the own servers' shares when a user server is added", () => {
    const servers = [{ name: "agents", bytes: 9_000 }, { name: "browser", ...own }, { name: "notes" }];
    expect(share(servers, 44_000)).toEqual({ agents: 9_000, browser: 12_000, notes: 4_000 });
    expect(share([...servers, { name: "docs" }], 44_000)).toEqual({ agents: 9_000, browser: 12_000, notes: 4_000, docs: 4_000 });
  });

  it("scales the user servers down without moving the own servers", () => {
    const servers = [{ name: "agents", bytes: 9_000 }, { name: "browser", ...own }, { name: "computer", ...own }];
    const crowded = share([...servers, { name: "notes" }, { name: "docs" }], 35_000);
    expect(crowded).toEqual({ agents: 9_000, browser: 12_000, computer: 12_000, notes: 1_000, docs: 1_000 });
    expect(share(servers, 35_000)).toEqual({ agents: 9_000, browser: 12_000, computer: 12_000 });
  });

  it("scales the own servers down together and gives the rest nothing", () => {
    expect(share([{ name: "agents", bytes: 20_000 }, { name: "browser", ...own }, { name: "computer", ...own }, { name: "notes" }], 32_000))
      .toEqual({ agents: 20_000, browser: 6_000, computer: 6_000, notes: 0 });
    expect(share([{ name: "agents", bytes: 50_000 }, { name: "browser", ...own }], 44_000)).toEqual({ agents: 44_000, browser: 0 });
  });
});
