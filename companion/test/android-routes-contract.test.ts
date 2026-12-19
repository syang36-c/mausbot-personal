import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { denyReason } from "../src/routes.ts";

const CLIENT_KT_REL = "android/core/src/main/kotlin/com/openmausbot/companion/core/Client.kt";
const CLIENT_KT = fileURLToPath(new URL(`../../${CLIENT_KT_REL}`, import.meta.url));

export interface ClientRouteCall {
  method: string;
  path: string;
  raw: string;
}

const DIRECT_OR_CLOUD_ONLY_ROUTES = new Set<string>([
  // Server-only environment identity probe (direct connection preflight, outside companion proxy).
  "GET /.well-known/openmausbot/environment",
  // Direct server-mode pairing endpoint, outside companion proxy.
  "POST /api/auth/pair",
]);

// Pre-existing Client.kt calls not yet listed in companion/src/routes.ts ALLOWED.
// Do not add entries here; remove an entry once companion/src/routes.ts permits it.
const PRE_EXISTING_UNALLOWLISTED_RATCHET = new Set<string>([
  "GET /api/bots/id1/memory/mine",
  "GET /api/bots/id1/memory/team",
  "DELETE /api/bots/id1/memory/team/id1",
  "GET /api/threads/id1/events",
  "POST /api/bots/id1/tasks/id1/share",
  "POST /api/device/tool-result",
]);

function normalizeKotlinRouteTemplate(raw: string): string {
  return raw
    .replace(/\$\{safeRouteId\([^)]+\)\}/g, "id1")
    .replace(/\$\{segment\([^)]+\)\}/g, "id1")
    .replace(/\$\{[^}]+\}/g, "id1")
    .replace(/\$[A-Za-z_][A-Za-z0-9_]*/g, "id1");
}

function extractBalancedCalls(source: string, callee: string): Array<{ index: number; callText: string }> {
  const calls: Array<{ index: number; callText: string }> = [];
  const token = `${callee}(`;
  let pos = 0;
  while (true) {
    const start = source.indexOf(token, pos);
    if (start === -1) break;
    let i = start + token.length;
    let depth = 1;
    let inString = false;
    let escaped = false;
    while (i < source.length && depth > 0) {
      const ch = source[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
      }
      i += 1;
    }
    calls.push({ index: start, callText: source.slice(start, i) });
    pos = i;
  }
  return calls;
}

export function extractClientRoutes(kotlinSource: string): ClientRouteCall[] {
  const found: ClientRouteCall[] = [];
  const seen = new Set<string>();
  const add = (method: string, raw: string) => {
    const path = normalizeKotlinRouteTemplate(raw);
    const id = `${method} ${path}`;
    if (seen.has(id)) return;
    seen.add(id);
    found.push({ method, path, raw });
  };

  for (const { index, callText } of extractBalancedCalls(kotlinSource, "makeRequest")) {
    const direct =
      /^makeRequest\(\s*(?:method\s*=\s*)?"(GET|POST|PUT|PATCH|DELETE)"\s*,\s*(?:path\s*=\s*)?"([^"]+)"/.exec(callText);
    if (direct) {
      add(direct[1]!, direct[2]!);
      continue;
    }
    const localVar =
      /^makeRequest\(\s*(?:method\s*=\s*)?"(GET|POST|PUT|PATCH|DELETE)"\s*,\s*(?:path\s*=\s*)?([A-Za-z_][A-Za-z0-9_]*)\b/.exec(callText);
    if (localVar) {
      const method = localVar[1]!;
      const varName = localVar[2]!;
      const lookback = kotlinSource.slice(Math.max(0, index - 600), index);
      const declPattern = new RegExp(`val\\s+${varName}\\s*=([\\s\\S]*?)$`);
      const declMatch = declPattern.exec(lookback);
      if (declMatch) {
        for (const strMatch of declMatch[1]!.matchAll(/"(\/(?:api|\.well-known)\/[^"]+)"/g)) {
          add(method, strMatch[1]!);
        }
      }
    }
  }
  return found;
}

export function findUnallowlistedAndroidRoutes(
  kotlinSource: string,
  allowedDirect = DIRECT_OR_CLOUD_ONLY_ROUTES,
  ratchet = PRE_EXISTING_UNALLOWLISTED_RATCHET,
): { routes: ClientRouteCall[]; unexpected: string[]; staleRatchet: string[] } {
  const routes = extractClientRoutes(kotlinSource);
  const deniedSet = new Set<string>();
  const unexpected: string[] = [];

  for (const route of routes) {
    const id = `${route.method} ${route.path}`;
    const denial = denyReason({ method: route.method, path: route.path, authenticated: true });
    if (!denial) continue;
    deniedSet.add(id);
    if (!allowedDirect.has(id) && !ratchet.has(id)) {
      unexpected.push(
        `${id} (${denial.status} ${denial.error}) — add to companion/src/routes.ts ALLOWED when pairing/companion should permit ${CLIENT_KT_REL}`,
      );
    }
  }

  const staleRatchet = [...ratchet].filter((id) => !deniedSet.has(id));
  return { routes, unexpected, staleRatchet };
}

describe("Android Client.kt vs companion/src/routes.ts contract", () => {
  it("flags an un-allowlisted synthetic route with actionable guidance naming companion/src/routes.ts", () => {
    const synthetic = `
      class FakeClient {
        fun call() = makeRequest("POST", "/api/unlisted-phone-route")
      }
    `;
    const result = findUnallowlistedAndroidRoutes(synthetic);
    expect(result.unexpected).toHaveLength(1);
    expect(result.unexpected[0]).toContain("POST /api/unlisted-phone-route");
    expect(result.unexpected[0]).toContain("companion/src/routes.ts");
    expect(result.unexpected[0]).toContain("ALLOWED");
    expect(result.unexpected[0]).toContain(CLIENT_KT_REL);
  });

  it("ensures every new Android Client.kt route is allowlisted in companion/src/routes.ts", () => {
    const source = readFileSync(CLIENT_KT, "utf8");
    const result = findUnallowlistedAndroidRoutes(source);
    expect(result.routes.length).toBeGreaterThanOrEqual(80);
    expect(result.unexpected).toEqual([]);
    expect(result.staleRatchet).toEqual([]);
  });
});
