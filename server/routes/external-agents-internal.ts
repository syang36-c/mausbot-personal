/** Internal /api/internal/external-agents route backing the Chief-only external_agents MCP tool. */
import type { ServerResponse } from "node:http";
import { z } from "zod";
import { chiefLevel } from "../chief-level.ts";
import type { json as sendJson } from "../harness/http.ts";
import type { ExternalAgentWatchManager } from "../host/external-agent-watches.ts";
import type { BotRecord } from "../store.ts";
import { PASS } from "./table.ts";
import type { ExternalAgentsRouteHost } from "./external-agents.ts";
import {
  cleanExternalAgentSpace,
  extractExternalAgentFolder,
  isLiveExternalAgent,
  type ExternalAgentAttention,
  type ExternalAgentRecord,
  type ExternalAgentSource,
} from "../../shared/external-agents.ts";

export const SUB_AGENT_WATCH_ARMED_NOTE =
  "Sub-agent watch armed: end your turn now; OpenMausBot will automatically wake and resume this conversation as soon as the sub-agent finishes or pauses for a decision.";

export interface ExternalAgentsInternalDeps {
  host: ExternalAgentsRouteHost;
  bot(id: string): BotRecord | null;
  watches?: Pick<ExternalAgentWatchManager, "armWatch"> & Partial<Pick<ExternalAgentWatchManager, "cancelWatch">>;
}

export interface ExternalAgentsInternalContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: typeof sendJson;
  botId: string;
  threadId?: string;
  readBody: () => Promise<unknown>;
  requireActive: () => void;
}

const PATH = "/api/internal/external-agents";

const requestSchema = z.object({
  action: z.enum(["list", "read", "send", "keys", "interrupt", "spawn", "close", "prune", "label"]),
  agent_id: z.string().min(1).max(256).optional(),
  machine: z.enum(["wsl", "win32"]).optional(),
  active_only: z.boolean().optional(),
  lines: z.number().int().min(10).max(200).optional(),
  text: z.string().max(100_000).optional(),
  submit: z.boolean().optional(),
  force: z.boolean().optional(),
  keys: z.array(z.string().min(1).max(64)).max(32).optional(),
  program: z.enum(["claude", "codex", "agy", "shell"]).optional(),
  cwd: z.string().max(1024).optional(),
  space: z.string().max(120).optional(),
  title: z.string().max(200).optional(),
  keep: z.boolean().optional(),
  watch: z.boolean().optional(),
  done_when: z.string().max(1000).optional(),
}).strict();

const SOURCE_ORDER: Record<ExternalAgentSource, number> = {
  herdr: 0,
  "agy-desktop": 1,
  "claude-standalone": 2,
  "codex-standalone": 3,
};

const ATTENTION_ORDER: Record<ExternalAgentAttention, number> = {
  blocked: 0,
  working: 1,
  done: 2,
  error: 3,
  idle: 4,
  finished: 5,
};

function trimOneLine(value: string | undefined, max = 140): string {
  const flat = String(value ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function formatAgentRow(agent: ExternalAgentRecord): string {
  const folder = extractExternalAgentFolder(agent.cwd, agent.workspace);
  const space = cleanExternalAgentSpace(agent.space);
  const parts = [
    `- [${agent.id}]`,
    trimOneLine(agent.title, 72) || agent.program,
    `| ${agent.machine}/${agent.program} (${agent.source})`,
    `| status=${agent.attention}${agent.blockedKind ? `:${agent.blockedKind}` : ""}`,
  ];
  if (agent.coordinator) parts.push("| coordinator of its space");
  if (folder) parts.push(`| project=${folder}`);
  else if (space) parts.push(`| group=${space}`);
  if (agent.cwd) parts.push(`| cwd=${agent.cwd}`);
  const status = trimOneLine(agent.statusMessage, 100);
  if (status) parts.push(`| "${status}"`);
  return parts.join(" ");
}

function statusOf(error: unknown, fallback = 400): number {
  const code = (error as { status?: unknown } | undefined)?.status;
  return typeof code === "number" && code >= 400 && code < 600 ? code : fallback;
}

function accepted<T extends { ok: boolean }>(receipt: T, input: string): T {
  if (!receipt.ok) throw Object.assign(new Error(`The external agent did not accept the ${input}.`), { status: 409 });
  return receipt;
}

export function createExternalAgentsInternalRoutes(deps: ExternalAgentsInternalDeps) {
  return async (ctx: ExternalAgentsInternalContext): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== PATH) return PASS;
    if (!chiefLevel(deps.bot(ctx.botId))) {
      return void ctx.json(ctx.res, 403, {
        error: "Only a Chief of Staff or MausBot can inspect or control external sub-agents.",
      });
    }
    const raw = (await ctx.readBody()) ?? {};
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return void ctx.json(ctx.res, 400, {
        error: parsed.error.issues[0]?.message ?? "Invalid external_agents arguments.",
      });
    }
    const req = parsed.data;

    try {
      if (req.action === "list") {
        const res = await deps.host.list();
        const machineFiltered = req.machine
          ? res.agents.filter((a) => a.machine === req.machine)
          : res.agents;
        const activeOnly = req.active_only !== false;
        const shown = (activeOnly ? machineFiltered.filter(isLiveExternalAgent) : machineFiltered)
          .slice()
          .sort((a, b) =>
            SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
            ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention] ||
            b.updatedAt.localeCompare(a.updatedAt),
          );
        const hiddenCount = machineFiltered.length - shown.length;
        const header = [
          `External sub-agents: ${shown.length} shown`,
          hiddenCount > 0 ? `(${hiddenCount} inactive historical hidden; pass active_only=false to include)` : "",
          `| bridges: herdr=${res.herdrConnected ? "connected" : "offline"}, agy=${res.agyConnected ? "connected" : "offline"}`,
        ].filter(Boolean).join(" ");
        const body = shown.length > 0 ? shown.map(formatAgentRow).join("\n") : "(no matching live sub-agents)";
        return void ctx.json(ctx.res, 200, { text: `${header}\n${body}` });
      }

      if (req.action === "read") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"read\"." });
        }
        const detail = await deps.host.readDetail(req.agent_id);
        if (!detail) {
          return void ctx.json(ctx.res, 404, { error: `External sub-agent not found: ${req.agent_id}` });
        }
        const maxLines = req.lines ?? 80;
        const rawLines = String(detail.screenText ?? "").replace(/\r\n/g, "\n").split("\n");
        while (rawLines.length > 0 && !rawLines[rawLines.length - 1]!.trim()) rawLines.pop();
        const screenSlice = rawLines.slice(-maxLines).join("\n").trim();
        const recentSteps = (detail.steps ?? [])
          .filter((s) => s.summary)
          .slice(-10)
          .map((s) => {
            const label = s.toolName ? `${s.role}:${s.toolName}` : s.role;
            const summary = trimOneLine(s.content || s.summary, 220);
            return `  [#${s.index} ${label}] ${summary}`;
          })
          .join("\n");
        const sections = [
          formatAgentRow(detail.agent),
          `Capabilities: send=${detail.agent.canSend}, keys=${detail.agent.canKeys}, interrupt=${detail.agent.canInterrupt}`,
        ];
        if (recentSteps) sections.push(`Recent steps (${detail.steps?.length ?? 0} total):\n${recentSteps}`);
        if (screenSlice) sections.push(`Terminal screen (last ${Math.min(maxLines, rawLines.length)} lines):\n\`\`\`\n${screenSlice}\n\`\`\``);
        if (!recentSteps && !screenSlice) sections.push("(no screen or step output available yet)");
        return void ctx.json(ctx.res, 200, { text: sections.join("\n\n") });
      }

      if (req.action === "send") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"send\"." });
        }
        if (!req.text || !req.text.trim()) {
          return void ctx.json(ctx.res, 400, { error: "Non-empty text is required for action=\"send\"." });
        }
        if (req.submit === false) {
          const detail = await deps.host.readDetail(req.agent_id);
          if (!detail?.agent.canKeys) {
            return void ctx.json(ctx.res, 409, { error: `${req.agent_id} cannot take typed text without Enter.` });
          }
          const kRes = accepted(await deps.host.sendKeys(req.agent_id, { keys: [req.text] }), "keystrokes");
          return void ctx.json(ctx.res, 200, {
            text: `Typed text into ${req.agent_id} without Enter (status=${kRes.status ?? "ok"}).`,
          });
        }
        const shouldWatch = req.watch !== false && Boolean(ctx.threadId) && Boolean(deps.watches);
        const before = shouldWatch ? await deps.host.readDetail(req.agent_id).catch(() => null) : null;
        const sRes = accepted(await deps.host.send(req.agent_id, { text: req.text, force: req.force }), "message");
        let watchSuffix = "";
        if (shouldWatch && ctx.threadId && deps.watches) {
          deps.watches.armWatch({
            agentId: req.agent_id,
            botId: ctx.botId,
            threadId: ctx.threadId,
            taskText: req.text,
            doneWhen: req.done_when,
            baselineTurn: before?.agent.turn ?? 0,
            baselineStepCount: before?.steps?.length ?? 0,
            baselineScreen: before?.screenText,
            initialAgent: before?.agent,
          });
          watchSuffix = `\n${SUB_AGENT_WATCH_ARMED_NOTE}`;
        }
        return void ctx.json(ctx.res, 200, {
          text: `Sent message to ${req.agent_id} (turn=${sRes.turn ?? "?"}, status=${sRes.status ?? "submitted"}).${watchSuffix}`,
        });
      }

      if (req.action === "keys") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"keys\"." });
        }
        if (!req.keys || req.keys.length === 0) {
          return void ctx.json(ctx.res, 400, { error: "keys array is required for action=\"keys\"." });
        }
        const kRes = accepted(await deps.host.sendKeys(req.agent_id, { keys: req.keys }), "keystrokes");
        return void ctx.json(ctx.res, 200, {
          text: `Sent keys [${req.keys.join(", ")}] to ${req.agent_id} (status=${kRes.status ?? "ok"}).`,
        });
      }

      if (req.action === "interrupt") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"interrupt\"." });
        }
        const iRes = accepted(await deps.host.interrupt(req.agent_id), "stop request");
        return void ctx.json(ctx.res, 200, {
          text: `Interrupted ${req.agent_id} (outcome=${iRes.outcome ?? "sent"}).`,
        });
      }

      if (req.action === "close") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"close\"." });
        }
        if (!deps.host.closeAgent) {
          return void ctx.json(ctx.res, 501, { error: "Terminal close is unavailable." });
        }
        deps.watches?.cancelWatch?.(req.agent_id);
        await deps.host.closeAgent(req.agent_id);
        return void ctx.json(ctx.res, 200, {
          text: `Closed and removed sub-agent terminal ${req.agent_id}.`,
        });
      }

      if (req.action === "prune") {
        if (!deps.host.pruneFinished) {
          return void ctx.json(ctx.res, 501, { error: "Terminal prune is unavailable." });
        }
        const pRes = await deps.host.pruneFinished();
        return void ctx.json(ctx.res, 200, {
          text: `Pruned ${pRes.removed.length} finished terminal(s).`,
        });
      }

      if (req.action === "label") {
        if (!req.agent_id) {
          return void ctx.json(ctx.res, 400, { error: "agent_id is required for action=\"label\"." });
        }
        if (!deps.host.labelAgent) {
          return void ctx.json(ctx.res, 501, { error: "Terminal labeling is unavailable." });
        }
        await deps.host.labelAgent(req.agent_id, {
          ...(req.title !== undefined ? { title: req.title } : {}),
          ...(req.space !== undefined ? { space: req.space } : {}),
          ...(req.keep !== undefined ? { keep: req.keep } : {}),
        });
        return void ctx.json(ctx.res, 200, {
          text: `Updated metadata on ${req.agent_id}.`,
        });
      }

      if (!req.program) {
        return void ctx.json(ctx.res, 400, { error: "program is required for action=\"spawn\"." });
      }
      const machine = req.machine ?? "wsl";
      const spRes = await deps.host.spawn({
        machine,
        program: req.program,
        ...(req.cwd ? { cwd: req.cwd } : {}),
        ...(req.space ? { space: req.space } : {}),
        ...(req.title ? { name: req.title } : {}),
        ...(req.keep !== undefined ? { keep: req.keep } : {}),
        ...(req.text ? { task: req.text } : {}),
      });
      const watchTargetId =
        spRes.agent?.id ??
        (spRes.terminalId ? `herdr:${spRes.terminalId.replace("/", ":")}` : undefined);
      let watchSuffix = "";
      if (
        Boolean(req.text?.trim()) &&
        req.watch !== false &&
        Boolean(ctx.threadId) &&
        deps.watches &&
        watchTargetId
      ) {
        deps.watches.armWatch({
          agentId: watchTargetId,
          botId: ctx.botId,
          threadId: ctx.threadId!,
          taskText: req.text!,
          doneWhen: req.done_when,
          baselineTurn: 0,
          baselineStepCount: 0,
          initialAgent: spRes.agent,
        });
        watchSuffix = `\n${SUB_AGENT_WATCH_ARMED_NOTE}`;
      }
      const spawnedId = spRes.agent?.id ?? spRes.terminalId ?? spRes.sessionId ?? "unknown";
      return void ctx.json(ctx.res, 200, {
        text: `Spawned ${machine}/${req.program} sub-agent [${spawnedId}]${spRes.firstMessageSent ? " and sent initial task" : ""}.${watchSuffix}`,
      });
    } catch (error) {
      return void ctx.json(ctx.res, statusOf(error, 500), {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
