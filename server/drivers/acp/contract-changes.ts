// Why a kept ACP process could not serve the next turn, by name only: the native log's `close: "contract"` line says which
// launch fields, environment variables and MCP servers changed. Security: never a value; the environment holds
// credentials and the MCP servers' headers and environment hold the conversation's bearers.

type Env = Readonly<Record<string, string | undefined>>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The launch fields of two contract keys (JSON objects) that differ; a changed `env` names the variables that changed. */
export function contractChanges(before: string, after: string, envBefore?: Env, envAfter?: Env): string[] {
  const was = JSON.parse(before) as Record<string, unknown>, now = JSON.parse(after) as Record<string, unknown>;
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].flatMap((field) => {
    if (same(was[field], now[field])) return [];
    if (field !== "env" || !envBefore || !envAfter) return [field];
    const names = [...new Set([...Object.keys(envBefore), ...Object.keys(envAfter)])].filter((name) => envBefore[name] !== envAfter[name]).sort();
    // The same variables with another engine-local config file (localConfigs) behind them.
    return names.length ? names.map((name) => `env:${name}`) : ["env:localConfig"];
  });
}

/** A live session key (session-system.ts liveSessionKey over `[mcpServers, toolScope, scopeFingerprint]`) in parts. */
function sessionParts(key: string): { servers: Map<string, string>; toolScope: unknown; scope: unknown; system: unknown } {
  const outer = JSON.parse(key) as unknown[];
  const wrapped = typeof outer[0] === "string";
  const [servers, toolScope, scope] = (wrapped ? JSON.parse(outer[0] as string) : outer) as [Array<{ name?: unknown }>, unknown, unknown];
  return { servers: new Map(servers.map((server) => [String(server.name), JSON.stringify(server)])), toolScope, scope, system: wrapped ? outer[1] : null };
}

/** What differs between the session a kept process opened and the one this turn needs: `mcp:<server>`, `toolScope`,
 * `scopeFingerprint`, `system`. */
export function sessionKeyChanges(before: string, after: string): string[] {
  const was = sessionParts(before), now = sessionParts(after);
  const servers = [...new Set([...was.servers.keys(), ...now.servers.keys()])].filter((name) => was.servers.get(name) !== now.servers.get(name)).sort();
  return [
    ...servers.map((name) => `mcp:${name}`),
    ...(same(was.toolScope, now.toolScope) ? [] : ["toolScope"]),
    ...(same(was.scope, now.scope) ? [] : ["scopeFingerprint"]),
    ...(same(was.system, now.system) ? [] : ["system"]),
  ];
}
