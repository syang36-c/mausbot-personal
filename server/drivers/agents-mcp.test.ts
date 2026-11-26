import { describe, expect, it } from "vitest";

import type { Json } from "./agents-client.ts";
import { agentsMcp } from "./agents-mcp.ts";

const EVERYTHING = {
  OMB_BOT_ID: "b1", OMB_CHIEF_OF_STAFF: "1", OMB_SKILL_AUTHORING_ENABLED: "1", OMB_SHARED_COMPUTERS_ENABLED: "1",
  OMB_VOICE_NOTES: "1", OMB_X_RESEARCH: "1", OMB_RESEARCH: "1", OMB_TEAM_PEOPLE: "1", OMB_MAUSBOT: "1",
};
type Reply = { result: { tools: Array<{ name: string }>; content: Array<{ text: string }> }; error?: unknown };
const ask = async (env: NodeJS.ProcessEnv, method: string, params?: Json) =>
  (await agentsMcp(env)({ jsonrpc: "2.0", id: 1, method, params } as Json)) as unknown as Reply;
const listed = async (env: NodeJS.ProcessEnv) => (await ask(env, "tools/list")).result.tools;

describe("the agents server under the turn's byte budget", () => {
  it("lists a prefix and the directory tools when it is not bridged, and answers a call to an unknown tool as a result", async () => {
    const whole = await listed(EVERYTHING);
    expect(whole.length).toBeGreaterThan(40);
    expect(whole.map((tool) => tool.name)).not.toContain("search_tools");
    const env = { ...EVERYTHING, OMB_TOOL_BYTES: "20000" };
    const tools = await listed(env);
    expect(tools.slice(-3).map((tool) => tool.name)).toEqual(["search_tools", "describe_tool", "call_tool"]);
    expect(Buffer.byteLength(JSON.stringify(tools))).toBeLessThanOrEqual(20_000);
    const called = await ask(env, "tools/call", { name: "call_tool", arguments: { name: "made_up" } });
    expect(called.error).toBeUndefined();
    expect(called.result.content[0]?.text).toContain('No tool named "made_up"');
  });

  it("does not shorten a bridged server's list", async () => {
    const bridged = { ...EVERYTHING, OMB_AGENTS_TOOL_BRIDGE: "1" };
    const whole = (await listed(bridged)).map((tool) => tool.name);
    expect(whole.slice(-2)).toEqual(["find_tool", "use_tool"]);
    expect((await listed({ ...bridged, OMB_TOOL_BYTES: "1000" })).map((tool) => tool.name)).toEqual(whole);
  });
});
