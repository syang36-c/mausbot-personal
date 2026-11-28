/** HTTP routes for the local Peer-to-Peer Agent Mesh MCP endpoint and mesh health status. */
import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { ownerOrAdmin } from "../request-auth.ts";
import type { AgentMeshHost } from "../host/agent-mesh.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const AGENT_MESH_PATH_PREFIX = "/api/agent-mesh";
export const AGENT_MESH_MCP_PATH = "/api/agent-mesh/mcp";
export const AGENT_MESH_STATUS_PATH = "/api/agent-mesh/status";

const MAX_MESH_BODY_BYTES = 1_048_576;

export function extractMeshTokenFromHeaders(headers: IncomingHttpHeaders): string | null {
  const headerToken = headers["x-mausbot-mesh-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = headers.authorization;
  if (typeof authHeader === "string") {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1]) return match[1];
  }
  return null;
}

export function verifyMeshTokenHeader(headers: IncomingHttpHeaders, expectedToken: string): boolean {
  if (!expectedToken) return false;
  const candidate = extractMeshTokenFromHeaders(headers);
  if (!candidate) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createAgentMeshRoutes(host: AgentMeshHost): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== AGENT_MESH_PATH_PREFIX && !path.startsWith(`${AGENT_MESH_PATH_PREFIX}/`)) {
      return PASS;
    }

    if (path === AGENT_MESH_STATUS_PATH) {
      if (method !== "GET") {
        res.writeHead(405, { allow: "GET" });
        res.end();
        return;
      }
      if (!verifyMeshTokenHeader(req.headers, host.token) && !ownerOrAdmin(auth)) {
        return json(res, 401, { error: "Unauthorized mesh status request." });
      }
      return json(res, 200, await host.status());
    }

    if (path === AGENT_MESH_MCP_PATH) {
      if (!verifyMeshTokenHeader(req.headers, host.token)) {
        return json(res, 401, { error: "Unauthorized mesh token." });
      }
      if (method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }
      const body = await readBody(req, MAX_MESH_BODY_BYTES);
      const outcome = await host.handleMcpPayload(body);
      if (outcome.status === 202) {
        res.writeHead(202);
        res.end();
        return;
      }
      return json(res, 200, outcome.body);
    }

    return json(res, 404, { error: "Unknown agent-mesh endpoint." });
  };
}
