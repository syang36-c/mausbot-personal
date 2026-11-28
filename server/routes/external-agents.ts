/** HTTP and SSE routes for listing, inspecting, steering, spawning, resizing, labeling, closing, and adopting external agents. */
import { z } from "zod";
import { ownerOrAdmin } from "../request-auth.ts";
import { deliverSseFrame, openSseHeartbeat, type SseFanoutClient } from "../sse-fanout.ts";
import { PASS, type RouteHandler } from "./table.ts";
import type {
  ExternalAgentAdoptRequest,
  ExternalAgentAdoptResult,
  ExternalAgentCloseResult,
  ExternalAgentDetail,
  ExternalAgentInterruptResult,
  ExternalAgentKeysRequest,
  ExternalAgentKeysResult,
  ExternalAgentLabelRequest,
  ExternalAgentMachineInfo,
  ExternalAgentMachineManageRequest,
  ExternalAgentMachineManageResult,
  ExternalAgentPruneResult,
  ExternalAgentRecord,
  ExternalAgentResizeRequest,
  ExternalAgentResizeResult,
  ExternalAgentSeenRequest,
  ExternalAgentSendRequest,
  ExternalAgentSendResult,
  ExternalAgentsListResponse,
  ExternalAgentSpawnRequest,
  ExternalAgentSpawnResult,
  ExternalAgentTemplateInfo,
  ExternalAgentUpdatedEvent,
} from "../../shared/external-agents.ts";

export interface ExternalAgentsRouteHost {
  list(): Promise<ExternalAgentsListResponse>;
  readDetail(id: string): Promise<ExternalAgentDetail | null>;
  send(id: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult>;
  sendKeys(id: string, req: ExternalAgentKeysRequest): Promise<ExternalAgentKeysResult>;
  interrupt(id: string): Promise<ExternalAgentInterruptResult>;
  markSeen(id: string, req?: number | ExternalAgentSeenRequest): Promise<{ ok: boolean }>;
  adopt(id: string, req: ExternalAgentAdoptRequest): Promise<ExternalAgentAdoptResult>;
  spawn(req: ExternalAgentSpawnRequest): Promise<ExternalAgentSpawnResult>;
  closeAgent?(id: string): Promise<ExternalAgentCloseResult>;
  pruneFinished?(): Promise<ExternalAgentPruneResult>;
  resizeAgent?(id: string, req: ExternalAgentResizeRequest): Promise<ExternalAgentResizeResult>;
  labelAgent?(id: string, req: ExternalAgentLabelRequest): Promise<{ ok: boolean; agent?: ExternalAgentRecord | null }>;
  listTemplates?(): Promise<{ templates: ExternalAgentTemplateInfo[] }>;
  listMachines?(): Promise<{ machines: ExternalAgentMachineInfo[] }>;
  manageMachine?(req: ExternalAgentMachineManageRequest): Promise<ExternalAgentMachineManageResult>;
  subscribe(listener: (event: ExternalAgentUpdatedEvent) => void): () => void;
}

const sendSchema = z.object({
  text: z.string().min(1).max(100_000),
  force: z.boolean().optional(),
  wait: z.boolean().optional(),
}).strict();

const keysSchema = z.object({
  keys: z.array(z.string().min(1).max(64)).min(1).max(32),
}).strict();

const seenSchema = z.object({
  seenTurn: z.number().int().nonnegative().optional(),
}).strict();

const adoptSchema = z.object({
  botId: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(200).optional(),
}).strict();

const spawnSchema = z.object({
  source: z.enum(["herdr", "agy-desktop"]).optional(),
  machine: z.enum(["win32", "wsl"]).optional(),
  on: z.string().min(1).max(160).optional(),
  program: z.string().min(1).max(64),
  task: z.string().max(100_000).optional(),
  cwd: z.string().max(1_024).optional(),
  name: z.string().max(160).optional(),
  template: z.string().max(120).optional(),
  space: z.string().max(120).optional(),
  tab: z.string().max(120).optional(),
  model: z.string().max(160).optional(),
  keep: z.boolean().optional(),
}).strict();

const resizeSchema = z.object({
  cols: z.number().int().min(40).max(300),
  rows: z.number().int().min(10).max(150),
}).strict();

const labelSchema = z.object({
  title: z.string().max(200).optional(),
  space: z.string().max(120).optional(),
  tab: z.string().max(120).optional(),
  keep: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).optional(),
}).strict();

const machineManageSchema = z.object({
  action: z.enum(["add", "connect", "rm"]),
  name: z.string().min(1).max(120).optional(),
  target: z.string().max(512).optional(),
  via: z.string().max(512).optional(),
  temporary: z.boolean().optional(),
}).strict();

function decodeAgentId(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw).trim();
    if (!decoded || decoded.length > 256 || /[\r\n\0]/.test(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function statusOf(error: unknown, fallback = 500): number {
  const status = (error as { status?: unknown } | undefined)?.status;
  return typeof status === "number" && status >= 400 && status < 600 ? status : fallback;
}

export function createExternalAgentsRoutes(host: ExternalAgentsRouteHost): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/external-agents" && !path.startsWith("/api/external-agents/")) return PASS;
    if (!ownerOrAdmin(auth)) {
      return json(res, 403, { error: "Only the owner or an administrator can access external agents." });
    }

    try {
      if (path === "/api/external-agents" && method === "GET") {
        return json(res, 200, await host.list());
      }

      if (path === "/api/external-agents/events" && method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        let unsub = () => {};
        const client: SseFanoutClient = {
          res,
          backpressured: false,
          close: () => stop(),
        };
        const stop = openSseHeartbeat(res, {
          everyMs: 15_000,
          live: () => !req.destroyed,
          onClose: () => unsub(),
        });
        req.on("close", stop);
        res.write(`data: ${JSON.stringify({ kind: "hello", cursor: "0", resumed: true })}\n\n`);
        unsub = host.subscribe((event) => {
          const frame = `data: ${JSON.stringify({ kind: "external_agent.updated", event })}\n\n`;
          deliverSseFrame(client, "external_agent.updated", frame);
        });
        return;
      }

      if (path === "/api/external-agents/machines" && method === "GET") {
        return json(res, 200, host.listMachines ? await host.listMachines() : { machines: [] });
      }

      if (path === "/api/external-agents/machines" && method === "POST") {
        if (!host.manageMachine) return json(res, 501, { error: "Machine management is unavailable." });
        const parsed = machineManageSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid machine request." });
        return json(res, 200, await host.manageMachine(parsed.data));
      }

      if (path === "/api/external-agents/templates" && method === "GET") {
        return json(res, 200, host.listTemplates ? await host.listTemplates() : { templates: [] });
      }

      if (path === "/api/external-agents/prune" && method === "POST") {
        return json(res, 200, host.pruneFinished ? await host.pruneFinished() : { ok: true, removed: [] });
      }

      if (path === "/api/external-agents/spawn" && method === "POST") {
        const parsed = spawnSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid spawn request." });
        return json(res, 200, await host.spawn(parsed.data));
      }

      const actionMatch = path.match(/^\/api\/external-agents\/([^/]+)\/(screen|send|keys|interrupt|seen|adopt|close|resize|label)$/);
      if (actionMatch) {
        const agentId = decodeAgentId(actionMatch[1]!);
        const action = actionMatch[2]!;
        if (!agentId) return json(res, 400, { error: "Invalid external agent id." });

        if (action === "screen" && method === "GET") {
          const detail = await host.readDetail(agentId);
          if (!detail) return json(res, 404, { error: "External agent not found." });
          return json(res, 200, detail);
        }

        if (action === "send" && method === "POST") {
          const parsed = sendSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid send request." });
          return json(res, 200, await host.send(agentId, parsed.data));
        }

        if (action === "keys" && method === "POST") {
          const parsed = keysSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid keys request." });
          return json(res, 200, await host.sendKeys(agentId, parsed.data));
        }

        if (action === "interrupt" && method === "POST") {
          return json(res, 200, await host.interrupt(agentId));
        }

        if (action === "seen" && method === "POST") {
          const parsed = seenSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid seen request." });
          return json(res, 200, await host.markSeen(agentId, parsed.data));
        }

        if (action === "adopt" && method === "POST") {
          const parsed = adoptSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid adopt request." });
          return json(res, 200, await host.adopt(agentId, parsed.data));
        }

        if (action === "close" && method === "POST") {
          if (!host.closeAgent) return json(res, 501, { error: "Terminal close is unavailable." });
          return json(res, 200, await host.closeAgent(agentId));
        }

        if (action === "resize" && method === "POST") {
          if (!host.resizeAgent) return json(res, 501, { error: "Terminal resize is unavailable." });
          const parsed = resizeSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid resize request." });
          return json(res, 200, await host.resizeAgent(agentId, parsed.data));
        }

        if (action === "label" && method === "POST") {
          if (!host.labelAgent) return json(res, 501, { error: "Terminal labeling is unavailable." });
          const parsed = labelSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid label request." });
          return json(res, 200, await host.labelAgent(agentId, parsed.data));
        }

        return PASS;
      }

      const detailMatch = path.match(/^\/api\/external-agents\/([^/]+)$/);
      if (detailMatch && method === "GET") {
        const agentId = decodeAgentId(detailMatch[1]!);
        if (!agentId) return json(res, 400, { error: "Invalid external agent id." });
        const detail = await host.readDetail(agentId);
        if (!detail) return json(res, 404, { error: "External agent not found." });
        return json(res, 200, detail);
      }

      return PASS;
    } catch (error) {
      return json(res, statusOf(error), { error: error instanceof Error ? error.message : String(error) });
    }
  };
}
