/** HTTP, SSE, and WebSocket routes for external agents, live PTY streaming, Herdr Spaces/Tabs/Splits, Files, and Git Changes. */
import type { ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { parseAudioRange } from "../attachments.ts";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { attachHerdrPtyWebSocket } from "../host/herdr-pty-bridge.ts";
import { MODEL_PROGRAMS } from "../host/terminal-models.ts";
import { fromPairedDevice, isLoopbackHost, isProxied, isSameOrigin, ownerOrAdmin } from "../request-auth.ts";
import { deliverSseFrame, openSseHeartbeat, type SseFanoutClient } from "../sse-fanout.ts";
import { PASS, type RouteHandler } from "./table.ts";
import type { ArchivedOverview, CoordinatorOverview, OverviewAction, OverviewActionResult } from "../../shared/coordinator-overview.ts";
import type { Upgrades } from "./upgrades.ts";
import {
  DEFAULT_EXTERNAL_DESKTOP_PROVIDERS,
  type ExternalAgentAdoptRequest,
  type ExternalAgentAdoptResult,
  type ExternalAgentCloseResult,
  type ExternalAgentCommandsResponse,
  type ExternalAgentDetail,
  type ExternalAgentInterruptResult,
  type ExternalAgentKeysRequest,
  type ExternalAgentKeysResult,
  type ExternalAgentLabelRequest,
  type ExternalAgentMachineInfo,
  type ExternalAgentMachineManageRequest,
  type ExternalAgentMachineManageResult,
  type ExternalAgentPasteImageRequest,
  type ExternalAgentPasteImageResult,
  type ExternalAgentPruneResult,
  type ExternalAgentRecord,
  type ExternalAgentResizeRequest,
  type ExternalAgentResizeResult,
  type ExternalAgentSeenRequest,
  type ExternalAgentSendRequest,
  type ExternalAgentSendResult,
  type ExternalAgentsListResponse,
  type TerminalModels,
  type CoordinatorHandoverRequest,
  type TerminalModelChoice,
  type TerminalModelResult,
  type AgySwarmSnapshot,
  type ExternalAgentSpawnRequest,
  type ExternalAgentSpawnResult,
  type ExternalAgentStep,
  type ExternalAgentTemplateInfo,
  type ExternalAgentUpdatedEvent,
  type ExternalDesktopProvidersConfig,
  stepSpeaker,
} from "../../shared/external-agents.ts";
import { COORDINATOR_ENGINES } from "../../shared/herdr-workspace-types.ts";
import type {
  HerdrCreateSpaceRequest,
  HerdrCreateWorktreeRequest,
  HerdrCreateWorktreeResult,
  HerdrDirectoryResponse,
  HerdrFileContentResponse,
  HerdrGitChangeGroup,
  HerdrGitDiffResponse,
  HerdrGitStatusResponse,
  HerdrSpace,
  HerdrUpdateSpaceRequest,
  HerdrProjectContextResponse,
  HerdrRawFileResponse,
  HerdrResolveFileRequest,
  HerdrResolveFileResponse,
  HerdrRevealResponse,
  HerdrWorkspaceSnapshot,
} from "../../shared/herdr-workspace-types.ts";

export interface ExternalAgentsRouteHost {
  ptyAddress?(id: string): Promise<string>;
  /** A person typed `data` in the app's view of the terminal. */
  typed?(id: string, data: string): void;
  list(): Promise<ExternalAgentsListResponse>;
  /** With `subagentId`, the steps are that subagent's own; null when there is no such agent or subagent.
   * `quick`: what is at hand at once, without the screen and, in a long conversation, without its older steps. */
  readDetail(id: string, subagentId?: string, quick?: boolean): Promise<ExternalAgentDetail | null>;
  /** Null when `id` is no coordinator. */
  readOverview?(id: string): Promise<CoordinatorOverview | null>;
  readArchivedOverview?(id: string): Promise<ArchivedOverview | null>;
  actOnOverview?(id: string, request: OverviewAction): Promise<OverviewActionResult | null>;
  readImage?(id: string, ref: string, subagentId?: string): Promise<{ bytes: Buffer; mimeType: string } | undefined>;
  /** A picture that a job of the space `id` coordinates names, at `path` on its machine. */
  readShot?(id: string, path: string): Promise<{ bytes: Buffer; mimeType: string } | undefined>;
  readSwarm?(id: string): Promise<AgySwarmSnapshot | null>;
  /** What the program in a terminal takes from its command list; null when `id` is no terminal that takes keys. */
  /** `now`: what is known already, with `asking` while there may be more. */
  readCommands?(id: string, now?: boolean): Promise<ExternalAgentCommandsResponse | null>;
  send(id: string, req: ExternalAgentSendRequest): Promise<ExternalAgentSendResult>;
  sendKeys(id: string, req: ExternalAgentKeysRequest): Promise<ExternalAgentKeysResult>;
  interrupt(id: string): Promise<ExternalAgentInterruptResult>;
  switchModel?(id: string, choice: TerminalModelChoice & { force?: boolean }): Promise<TerminalModelResult>;
  handOver?(leadId: string, request: CoordinatorHandoverRequest): Promise<void>;
  endHandover?(leadId: string): Promise<void>;
  markSeen(id: string, req?: number | ExternalAgentSeenRequest): Promise<{ ok: boolean }>;
  adopt(id: string, req: ExternalAgentAdoptRequest): Promise<ExternalAgentAdoptResult>;
  spawn(req: ExternalAgentSpawnRequest): Promise<ExternalAgentSpawnResult>;
  getProviders?(): Promise<{ providers: ExternalDesktopProvidersConfig }>;
  updateProviders?(patch: Partial<ExternalDesktopProvidersConfig>): Promise<{ ok: boolean; providers: ExternalDesktopProvidersConfig }>;
  pasteImage?(id: string, req: ExternalAgentPasteImageRequest): Promise<ExternalAgentPasteImageResult>;
  closeAgent?(id: string): Promise<ExternalAgentCloseResult>;
  pruneFinished?(): Promise<ExternalAgentPruneResult>;
  resizeAgent?(id: string, req: ExternalAgentResizeRequest): Promise<ExternalAgentResizeResult>;
  labelAgent?(id: string, req: ExternalAgentLabelRequest): Promise<{ ok: boolean; agent?: ExternalAgentRecord | null }>;
  listTemplates?(): Promise<{ templates: ExternalAgentTemplateInfo[] }>;
  listMachines?(): Promise<{ machines: ExternalAgentMachineInfo[] }>;
  manageMachine?(req: ExternalAgentMachineManageRequest): Promise<ExternalAgentMachineManageResult>;
  listSpaces?(): Promise<HerdrWorkspaceSnapshot>;
  createSpace?(req: HerdrCreateSpaceRequest): Promise<HerdrSpace>;
  updateSpace?(spaceId: string, req: HerdrUpdateSpaceRequest): Promise<HerdrSpace>;
  deleteSpace?(spaceId: string, opts?: { closeTerminals?: boolean }): Promise<{ ok: boolean; removed?: string }>;
  createWorktreeSpace?(req: HerdrCreateWorktreeRequest): Promise<HerdrCreateWorktreeResult>;
  listDirectory?(opts: { machine?: string; cwd: string; path?: string; includeHidden?: boolean; signal?: AbortSignal }): Promise<HerdrDirectoryResponse>;
  resolveFile?(req: HerdrResolveFileRequest): Promise<HerdrResolveFileResponse>;
  readFileContent?(opts: { machine?: string; cwd?: string; path: string; maxBytes?: number; signal?: AbortSignal }): Promise<HerdrFileContentResponse>;
  readRawFile?(opts: { machine?: string; cwd?: string; path: string }): Promise<HerdrRawFileResponse>;
  writeFileContent?(opts: { machine?: string; cwd?: string; path: string; content: string; base: string }): Promise<{ ok: true; size: number }>;
  writeCoordinatorRules?(opts: { machine: string; content: string; base: string }): Promise<{ ok: true; size: number }>;
  listModels?(at: { machine?: string; program: string }): Promise<TerminalModels>;
  revealInExplorer?(opts: { machine?: string; cwd: string; path?: string; open?: boolean }): Promise<HerdrRevealResponse>;
  inspectProjectContext?(opts: { machine?: string; cwd: string }): Promise<HerdrProjectContextResponse>;
  getGitChanges?(opts: { machine?: string; cwd: string; signal?: AbortSignal }): Promise<HerdrGitStatusResponse>;
  getGitDiff?(opts: { machine?: string; cwd?: string; path: string; group?: HerdrGitChangeGroup; signal?: AbortSignal }): Promise<HerdrGitDiffResponse>;
  subscribe(listener: (event: ExternalAgentUpdatedEvent) => void): () => void;
}

const SCREEN_STEPS = 200;
const MIN_CONVERSATION_STEPS = 12;

function isConversationStep(step: ExternalAgentStep): boolean {
  if (step.role === "user") {
    return Boolean((step.content ?? step.summary ?? "").trim() || step.images?.length);
  }
  if (step.role === "assistant") {
    const text = (step.content ?? "").trim();
    return text.length > 0 && !/^Tool(?:\s+call)?:\s*[A-Za-z0-9_.,\s:-]+$/i.test(text);
  }
  return false;
}

/**
 * The newest `asked` steps, topped up to 12 of the conversation's own. Without `asked`, the newest 200, and of the older
 * ones all that was said since the person last spoke, and since the message that opened the turn the 200 start in.
 */
export function selectScreenSteps(
  steps: readonly ExternalAgentStep[],
  after: string | null,
  asked?: number,
  before: string | null = null,
): ExternalAgentStep[] {
  const limit = asked ?? SCREEN_STEPS;
  if (before !== null) {
    const end = steps.findIndex((step) => step.index >= Number(before));
    return steps.slice(0, end < 0 ? undefined : end).slice(-limit);
  }
  if (after !== null) {
    const anchor = steps.findIndex((step) => step.index === Number(after));
    if (anchor >= 0) {
      return steps.slice(anchor).slice(-limit);
    }
  }
  if (steps.length <= limit) return [...steps];
  const splitAt = steps.length - limit;
  const tail = steps.slice(splitAt);
  const needed = MIN_CONVERSATION_STEPS - tail.filter(isConversationStep).length;
  const opened = steps.findLastIndex((step, i) => i <= splitAt && step.role === "user");
  const spoke = steps.findLastIndex((step) => step.role === "user" && stepSpeaker(step).by === "person");
  const whole = asked ? splitAt : Math.min(...[opened, spoke].filter((i) => i >= 0), splitAt);
  const preserved: ExternalAgentStep[] = [];
  for (let i = splitAt - 1; i >= 0 && (i >= whole || preserved.length < needed); i--) {
    const step = steps[i]!;
    if (isConversationStep(step)) preserved.push(step);
  }
  preserved.reverse();
  return [...preserved, ...tail];
}

const PTY_STREAM_RE = /^\/api\/external-agents\/([^/]+)\/pty-stream$/;

const sendSchema = z.object({
  text: z.string().min(1).max(100_000),
  force: z.boolean().optional(),
  wait: z.boolean().optional(),
  now: z.enum(["new", "waiting"]).optional(),
  about: z.union([z.object({ question: z.string().min(1).max(2_000), writtenAt: z.iso.datetime().optional() }).strict(), z.object({ leftover: z.literal(true) }).strict()]).optional(),
}).strict();

const goneSchema = z.array(z.string().min(1).max(512)).min(1).max(500);
const overviewActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("resume"), gone: goneSchema }).strict(),
  z.object({ action: z.literal("putAway"), gone: goneSchema.optional() }).strict(),
  z.object({ action: z.literal("putBack") }).strict(),
  z.object({ action: z.literal("seen"), keys: z.array(z.string().max(2_000)).max(2_000) }).strict(),
]);

const keysSchema = z.object({
  keys: z.array(z.string().min(1).max(16_384)).min(1).max(64),
  panel: z.boolean().optional(),
}).strict();

const seenSchema = z.object({
  seenTurn: z.number().int().nonnegative().optional(),
}).strict();

const adoptSchema = z.object({
  botId: z.string().min(1).max(128).optional(),
  title: z.string().min(1).max(200).optional(),
}).strict();

/** Typed into a terminal and handed to a template's shell, so nothing that ends a line or a word. */
const modelChoice = { model: z.string().max(160).regex(/^[\w./:[\]@-]+$/).optional(), effort: z.string().max(20).regex(/^[\w-]+$/).optional() };
const modelChoiceSchema = z.object({ ...modelChoice, force: z.boolean().optional() }).strict().refine(({ model, effort }) => model ?? effort, "Pick a model or a thinking level.");

const handoverSchema = z.union([
  z.object({ now: z.boolean().optional(), coordinator: z.enum(COORDINATOR_ENGINES), ...modelChoice }).strict(),
  z.object({ now: z.boolean().optional(), agentId: z.string().min(1).max(200) }).strict(),
]);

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
  projectId: z.string().min(1).max(160).optional(),
  ...modelChoice,
  keep: z.boolean().optional(),
}).strict();

const resizeSchema = z.object({
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(8).max(300),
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

const worktreeSchema = z.object({
  machine: z.string().max(120).optional(),
  cwd: z.string().min(1).max(1024),
  branch: z.string().min(1).max(200),
  name: z.string().max(160).optional(),
  program: z.string().max(64).optional(),
  task: z.string().max(100_000).optional(),
}).strict();

const providersPatchSchema = z.object({
  agyDesktop: z.boolean().optional(),
  codexDesktop: z.boolean().optional(),
  claudeDesktop: z.boolean().optional(),
}).strict();

const pasteImageSchema = z.object({
  mimeType: z.string().min(1).max(120),
  dataBase64: z.string().min(1).max(35_000_000),
  fileName: z.string().max(240).optional(),
}).strict();

const resolveFileSchema = z.object({
  rawRef: z.string().min(1).max(2_048),
  cwd: z.string().max(1_024).optional(),
  machine: z.string().max(120).optional(),
  threadId: z.string().min(1).max(200).optional(),
}).strict();

const writeFileSchema = z.object({
  path: z.string().min(1).max(2_048),
  cwd: z.string().max(1_024).optional(),
  machine: z.string().max(120).optional(),
  content: z.string().max(400_000),
  base: z.string().max(400_000),
}).strict();

const coordinatorRulesSchema = writeFileSchema.pick({ content: true, base: true }).extend({ machine: z.string().min(1).max(120) }).strict();

/** Aborts when the page that asked is gone before it has its answer. */
function untilGone(res: ServerResponse): AbortSignal {
  const gone = new AbortController();
  res.once("close", () => { if (!res.writableFinished) gone.abort(); });
  return gone.signal;
}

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

export function createExternalAgentsRoutes(
  host: ExternalAgentsRouteHost,
  upgrades?: Upgrades,
  options: { threadMachine?: (threadId: string) => Promise<{ machine: string; cwd?: string } | null> } = {},
): RouteHandler {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_048_576 });
  upgrades?.route((path) => PTY_STREAM_RE.test(path));

  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path !== "/api/external-agents" && !path.startsWith("/api/external-agents/")) return PASS;
    if (!ownerOrAdmin(auth)) {
      return json(res, 403, { error: "Only the owner or an administrator can access external agents." });
    }

    try {
      const ptyMatch = PTY_STREAM_RE.exec(path);
      if (ptyMatch) {
        const pending = upgrades?.pending(req);
        if (method !== "GET") return json(res, 405, { error: "Method not allowed." });
        if (!pending) return json(res, 426, { error: "WebSocket upgrade required." });
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin WebSocket upgrade." });
        }
        const agentId = decodeAgentId(ptyMatch[1]!);
        if (!agentId) return json(res, 400, { error: "Invalid external agent id." });
        const cols = Number(url.searchParams.get("cols")) || 120;
        const rows = Number(url.searchParams.get("rows")) || 36;
        const display = Object.fromEntries((["bg", "fg", "cursor"] as const).flatMap((key) => {
          const color = url.searchParams.get(key);
          return color && /^#[0-9a-f]{6}$/i.test(color) ? [[key, color]] : [];
        }));
        if (!host.ptyAddress) return json(res, 501, { error: "Terminal streaming unavailable." });
        const terminal = await host.ptyAddress(agentId);
        pending.release();
        wss.handleUpgrade(req, pending.socket, pending.head, (ws) => {
          void attachHerdrPtyWebSocket(ws, {
            terminalOrAgentId: terminal,
            cols,
            rows,
            history: 1500,
            display,
            onInput: (data) => host.typed?.(agentId, data),
          }).catch(() => {
            try { ws.close(); } catch { /* ignore */ }
          });
        });
        return;
      }

      if (path === "/api/external-agents" && method === "GET") {
        return json(res, 200, await host.list());
      }

      if (path === "/api/external-agents/providers" && method === "GET") {
        return json(
          res,
          200,
          host.getProviders ? await host.getProviders() : { providers: { ...DEFAULT_EXTERNAL_DESKTOP_PROVIDERS } },
        );
      }
      if (path === "/api/external-agents/providers" && method === "POST") {
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin request." });
        }
        if (!host.updateProviders) return json(res, 501, { error: "Desktop provider configuration is unavailable." });
        const parsed = providersPatchSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid providers request." });
        return json(res, 200, await host.updateProviders(parsed.data));
      }

      if (path === "/api/external-agents/events" && method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        let unsub = () => {};
        const client: SseFanoutClient = { res, backpressured: false, close: () => stop(), abort: () => stop.abort() };
        const stop = openSseHeartbeat(res, { everyMs: 15_000, live: () => !req.destroyed, onClose: () => unsub() });
        req.on("close", stop);
        res.write(`data: ${JSON.stringify({ kind: "hello", cursor: "0", resumed: true })}\n\n`);
        unsub = host.subscribe((event) => {
          deliverSseFrame(client, "external_agent.updated", `data: ${JSON.stringify({ kind: "external_agent.updated", event })}\n\n`);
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

      // Herdr Spaces / Tabs / Splits endpoints
      if (path === "/api/external-agents/spaces" && method === "GET") {
        return json(res, 200, host.listSpaces ? await host.listSpaces() : { spaces: [], versions: {} });
      }
      if (path === "/api/external-agents/spaces" && method === "POST") {
        if (!host.createSpace) return json(res, 501, { error: "Spaces unavailable." });
        const body = ((await readBody(req)) ?? {}) as HerdrCreateSpaceRequest;
        if (body.coordinator !== undefined && !COORDINATOR_ENGINES.includes(body.coordinator)) return json(res, 400, { error: "Unknown coordinator AI." });
        if (!z.object(modelChoice).safeParse(body).success) return json(res, 400, { error: "Invalid model." });
        return json(res, 200, { space: await host.createSpace(body) });
      }
      const spaceItemMatch = /^\/api\/external-agents\/spaces\/(.+)$/.exec(path);
      if (spaceItemMatch) {
        const spaceId = decodeAgentId(spaceItemMatch[1]!);
        if (!spaceId) return json(res, 400, { error: "Invalid space id." });
        if (method === "PUT" || method === "PATCH") {
          if (!host.updateSpace) return json(res, 501, { error: "Spaces unavailable." });
          const body = ((await readBody(req)) ?? {}) as HerdrUpdateSpaceRequest;
          return json(res, 200, { space: await host.updateSpace(spaceId, body) });
        }
        if (method === "DELETE") {
          if (!host.deleteSpace) return json(res, 501, { error: "Spaces unavailable." });
          const closeTerminals = url.searchParams.get("closeTerminals") !== "false";
          return json(res, 200, await host.deleteSpace(spaceId, { closeTerminals }));
        }
      }

      // Files Explorer & Git Changes Inspector endpoints
      if (path === "/api/external-agents/fs/resolve" && method === "POST") {
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin request." });
        }
        if (!host.resolveFile) return json(res, 501, { error: "File resolver unavailable." });
        const parsed = resolveFileSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid fs/resolve request." });
        const { threadId, ...request } = parsed.data;
        const engine = threadId ? await options.threadMachine?.(threadId) : null;
        const onEngine = engine && (request.machine ?? engine.machine) === engine.machine;
        return json(res, 200, await host.resolveFile(onEngine ? { ...request, machine: engine.machine, ...(request.cwd === undefined && engine.cwd !== undefined ? { cwd: engine.cwd } : {}) } : request));
      }
      if (path === "/api/external-agents/fs/tree" && method === "GET") {
        if (!host.listDirectory) return json(res, 501, { error: "File explorer unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || url.searchParams.get("root") || "";
        const relPath = url.searchParams.get("path") || url.searchParams.get("dir") || undefined;
        const hiddenFlag = url.searchParams.get("includeHidden") ?? url.searchParams.get("hidden") ?? url.searchParams.get("showHidden");
        const includeHidden = hiddenFlag === "1" || hiddenFlag === "true";
        if (!cwd) return json(res, 400, { error: "cwd query parameter is required." });
        return json(res, 200, await host.listDirectory({ machine, cwd, path: relPath, includeHidden, signal: untilGone(res) }));
      }
      if (path === "/api/external-agents/fs/file" && method === "PUT") {
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin request." });
        }
        if (!host.writeFileContent) return json(res, 501, { error: "File writer unavailable." });
        const parsed = writeFileSchema.safeParse((await readBody(req, 2_000_000)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid fs/file request." });
        return json(res, 200, await host.writeFileContent(parsed.data));
      }
      if (path === "/api/external-agents/models" && method === "GET") {
        const program = url.searchParams.get("program") ?? "";
        if (!host.listModels) return json(res, 501, { error: "Models unavailable." });
        if (!MODEL_PROGRAMS.includes(program)) return json(res, 400, { error: "Unknown AI." });
        return json(res, 200, await host.listModels({ program, machine: url.searchParams.get("machine") || undefined }));
      }
      if (path === "/api/external-agents/coordinator-rules" && method === "PUT") {
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin request." });
        }
        if (!host.writeCoordinatorRules) return json(res, 501, { error: "File writer unavailable." });
        const parsed = coordinatorRulesSchema.safeParse((await readBody(req, 2_000_000)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid coordinator rules." });
        return json(res, 200, await host.writeCoordinatorRules(parsed.data));
      }
      if (path === "/api/external-agents/fs/file" && method === "GET") {
        if (!host.readFileContent) return json(res, 501, { error: "File reader unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || url.searchParams.get("root") || undefined;
        const filePath = url.searchParams.get("path") || url.searchParams.get("file") || "";
        if (!filePath) return json(res, 400, { error: "path query parameter is required." });
        return json(res, 200, await host.readFileContent({ machine, cwd, path: filePath, signal: untilGone(res) }));
      }
      if (path === "/api/external-agents/fs/raw" && method === "GET") {
        if (!host.readRawFile) return json(res, 501, { error: "Raw file reader unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || url.searchParams.get("root") || undefined;
        const filePath = url.searchParams.get("path") || url.searchParams.get("file") || "";
        if (!filePath) return json(res, 400, { error: "path query parameter is required." });
        const raw = await host.readRawFile({ machine, cwd, path: filePath });
        const range = parseAudioRange(req.headers.range, raw.size);
        if (range.kind === "unsatisfiable") {
          res.writeHead(416, { "content-range": `bytes */${raw.size}` });
          return void res.end();
        }
        const [start, end] = range.kind === "range" ? [range.start, range.end] : [0, raw.size - 1];
        res.writeHead(range.kind === "range" ? 206 : 200, {
          "content-type": raw.mimeType,
          "content-length": String(end - start + 1),
          "accept-ranges": "bytes",
          ...(range.kind === "range" ? { "content-range": `bytes ${start}-${end}/${raw.size}` } : {}),
          "cache-control": "no-store",
        });
        if (!raw.size) return void res.end();
        try { await pipeline(raw.stream(start, end), res); } catch { res.destroy(); }
        return;
      }
      if (path === "/api/external-agents/fs/reveal" && method === "POST") {
        if (req.headers.origin && !isSameOrigin(req)) {
          return json(res, 403, { error: "Forbidden cross-origin request." });
        }
        const rawHost = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
        const canRevealOnLocalHost =
          !fromPairedDevice(req, auth)
          && ((auth.kind === "loopback" && auth.trust !== "service")
            || (ownerOrAdmin(auth) && !isProxied(req) && isLoopbackHost(String(rawHost ?? ""))));
        if (!canRevealOnLocalHost) {
          return json(res, 403, { error: "Opening a host file manager is only available on the local desktop." });
        }
        if (!host.revealInExplorer) return json(res, 501, { error: "Explorer reveal unavailable." });
        const body = ((await readBody(req)) ?? {}) as { machine?: string; cwd?: string; path?: string; open?: unknown };
        if (!body.cwd || typeof body.cwd !== "string") return json(res, 400, { error: "cwd is required." });
        return json(res, 200, await host.revealInExplorer({
          machine: typeof body.machine === "string" ? body.machine : undefined,
          cwd: body.cwd,
          path: typeof body.path === "string" ? body.path : undefined,
          ...(body.open === true ? { open: true } : {}),
        }));
      }
      if (path === "/api/external-agents/project-context" && method === "GET") {
        if (!host.inspectProjectContext) return json(res, 501, { error: "Project context inspector unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || "";
        if (!cwd) return json(res, 400, { error: "cwd query parameter is required." });
        return json(res, 200, await host.inspectProjectContext({ machine, cwd }));
      }
      if (path === "/api/external-agents/git/changes" && method === "GET") {
        if (!host.getGitChanges) return json(res, 501, { error: "Git inspector unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || url.searchParams.get("root") || url.searchParams.get("path") || "";
        if (!cwd) return json(res, 400, { error: "cwd query parameter is required." });
        return json(res, 200, await host.getGitChanges({ machine, cwd, signal: untilGone(res) }));
      }
      if (path === "/api/external-agents/git/diff" && method === "GET") {
        if (!host.getGitDiff) return json(res, 501, { error: "Git diff unavailable." });
        const machine = url.searchParams.get("machine") || undefined;
        const cwd = url.searchParams.get("cwd") || url.searchParams.get("root") || undefined;
        const filePath = url.searchParams.get("path") || url.searchParams.get("file") || "";
        if (!filePath) return json(res, 400, { error: "path query parameter is required." });
        const groupParam = url.searchParams.get("group");
        const group = groupParam === "index" || groupParam === "workingTree" || groupParam === "merge" ? groupParam : undefined;
        return json(res, 200, await host.getGitDiff({ machine, cwd, path: filePath, ...(group ? { group } : {}), signal: untilGone(res) }));
      }
      if (path === "/api/external-agents/git/worktree" && method === "POST") {
        if (!host.createWorktreeSpace) return json(res, 501, { error: "Worktree creation unavailable." });
        const parsed = worktreeSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid worktree request." });
        return json(res, 200, await host.createWorktreeSpace(parsed.data));
      }

      if (path === "/api/external-agents/spawn" && method === "POST") {
        const parsed = spawnSchema.safeParse((await readBody(req)) ?? {});
        if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid spawn request." });
        return json(res, 200, await host.spawn(parsed.data));
      }

      const actionMatch = path.match(/^\/api\/external-agents\/([^/]+)\/(screen|overview|image|swarm|commands|send|keys|interrupt|seen|adopt|close|model|handover|resize|label|paste-image)$/);
      if (actionMatch) {
        const agentId = decodeAgentId(actionMatch[1]!);
        const action = actionMatch[2]!;
        if (!agentId) return json(res, 400, { error: "Invalid external agent id." });

        if (action === "paste-image" && method === "POST") {
          if (req.headers.origin && !isSameOrigin(req)) {
            return json(res, 403, { error: "Forbidden cross-origin request." });
          }
          if (!host.pasteImage) return json(res, 501, { error: "Clipboard image staging is unavailable." });
          const parsed = pasteImageSchema.safeParse((await readBody(req, 36 * 1024 * 1024)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid paste-image request." });
          return json(res, 200, await host.pasteImage(agentId, parsed.data));
        }

        if (action === "model" && method === "POST") {
          if (!host.switchModel) return json(res, 501, { error: "Changing the model is unavailable." });
          const parsed = modelChoiceSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid model." });
          return json(res, 200, await host.switchModel(agentId, parsed.data));
        }

        if (action === "handover" && (method === "POST" || method === "DELETE")) {
          if (!host.handOver || !host.endHandover) return json(res, 501, { error: "Handing a space over is unavailable." });
          if (method === "DELETE") await host.endHandover(agentId);
          else {
            const parsed = handoverSchema.safeParse(await readBody(req));
            if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid handover." });
            await host.handOver(agentId, parsed.data);
          }
          return json(res, 200, { ok: true });
        }

        if (action === "swarm" && method === "GET") {
          if (!host.readSwarm) return json(res, 501, { error: "Swarm view is unavailable." });
          const swarm = await host.readSwarm(agentId);
          if (!swarm) return json(res, 404, { error: "This conversation has no swarm." });
          return json(res, 200, swarm);
        }
        if (action === "commands" && method === "GET") {
          const commands = await host.readCommands?.(agentId, url.searchParams.get("now") === "1");
          return commands ? json(res, 200, commands) : json(res, 404, { error: "This terminal takes no commands." });
        }
        if (action === "screen" && method === "GET") {
          const detail = await host.readDetail(agentId, url.searchParams.get("subagent") ?? undefined, url.searchParams.get("quick") === "1");
          if (!detail) return json(res, 404, { error: "External agent not found." });
          if (!detail.steps) return json(res, 200, detail);
          const after = url.searchParams.get("after");
          const asked = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
          const limit = asked > 0 ? Math.min(asked, SCREEN_STEPS) : undefined;
          return json(res, 200, { ...detail, steps: selectScreenSteps(detail.steps, after, limit, url.searchParams.get("before")) });
        }
        if (action === "overview" && method === "GET") {
          const overview = await (url.searchParams.get("archived") === "1" ? host.readArchivedOverview?.(agentId) : host.readOverview?.(agentId));
          return overview ? json(res, 200, overview) : json(res, 404, { error: "This terminal is not a coordinator." });
        }
        if (action === "overview" && method === "POST") {
          const parsed = overviewActionSchema.safeParse(await readBody(req));
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid overview action." });
          const result = await host.actOnOverview?.(agentId, parsed.data);
          return result ? json(res, 200, result) : json(res, 404, { error: "This terminal is not a coordinator." });
        }
        if (action === "image" && method === "GET") {
          const shot = url.searchParams.get("shot");
          const image = shot !== null ? await host.readShot?.(agentId, shot) : await host.readImage?.(agentId, url.searchParams.get("ref") ?? "", url.searchParams.get("subagent") ?? undefined);
          if (!image) return json(res, 404, { error: "Image not found." });
          res.writeHead(200, {
            "content-type": image.mimeType, "content-length": String(image.bytes.length),
            "cache-control": "private, no-store", "x-content-type-options": "nosniff",
          });
          return void res.end(image.bytes);
        }
        const replyWithReceipt = (receipt: { ok: boolean }, input: string) =>
          receipt.ok === true
            ? json(res, 200, receipt)
            : json(res, 409, { error: `The external agent did not accept the ${input}.` });
        if (action === "send" && method === "POST") {
          const parsed = sendSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid send request." });
          return replyWithReceipt(await host.send(agentId, parsed.data), "message");
        }
        if (action === "keys" && method === "POST") {
          const parsed = keysSchema.safeParse((await readBody(req)) ?? {});
          if (!parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid keys request." });
          return replyWithReceipt(await host.sendKeys(agentId, parsed.data), "keystrokes");
        }
        if (action === "interrupt" && method === "POST") return replyWithReceipt(await host.interrupt(agentId), "stop request");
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
