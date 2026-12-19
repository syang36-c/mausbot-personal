import { describe, expect, it } from "vitest";

import { contractChanges, sessionKeyChanges } from "./contract-changes.ts";
import { liveSessionKey } from "./session-system.ts";

describe("what kept a kept ACP process from the next turn, by name only", () => {
  const contract = (fields: Record<string, unknown>) => JSON.stringify({ command: "agy", env: "aaaa", cwd: "/w/one", toolScope: null, ...fields });

  it("names the launch fields that changed, and for the environment the variables, never a value", () => {
    expect(contractChanges(contract({}), contract({ cwd: "/w/two" }))).toEqual(["cwd"]);
    const changed = contractChanges(contract({}), contract({ env: "bbbb" }), { PATH: "/bin", OMB_X: "0", TOKEN: "old-secret" }, { PATH: "/bin", OMB_X: "1", TOKEN: "new-secret", NEW: "x" });
    expect(changed).toEqual(["env:NEW", "env:OMB_X", "env:TOKEN"]);
    expect(JSON.stringify(changed)).not.toMatch(/secret/);
    expect(contractChanges(contract({}), contract({ env: "bbbb" }), { PATH: "/bin" }, { PATH: "/bin" })).toEqual(["env:localConfig"]);
    expect(contractChanges(contract({}), contract({ env: "bbbb" }))).toEqual(["env"]);
  });

  it("names the MCP servers, tool selection and system prompt that changed in a session key, never a bearer", () => {
    const servers = (token: string) => [{ name: "agents", url: "http://127.0.0.1/a", headers: [{ name: "authorization", value: `Bearer ${token}` }] }, { name: "data", url: "http://127.0.0.1/d" }];
    const key = (token: string, scope: unknown = null) => JSON.stringify([servers(token), scope, null]);
    expect(sessionKeyChanges(key("one"), key("two"))).toEqual(["mcp:agents"]);
    expect(JSON.stringify(sessionKeyChanges(key("one"), key("two")))).not.toMatch(/one|two/);
    expect(sessionKeyChanges(key("one"), key("one", { allow: ["native:*"] }))).toEqual(["toolScope"]);
    expect(sessionKeyChanges(liveSessionKey(key("one"), "rules"), liveSessionKey(key("one"), "other rules"))).toEqual(["system"]);
    expect(sessionKeyChanges(liveSessionKey(key("one"), "rules"), liveSessionKey(key("one"), "rules"))).toEqual([]);
  });
});
