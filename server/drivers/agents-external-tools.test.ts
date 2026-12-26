import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { availableTools, catalogProfileFromEnv, fullInputSchema } from "./agents-catalog.ts";
import { callExternalAgentsTool, EXTERNAL_AGENTS_TOOL, EXTERNAL_AGENTS_TOOL_DEFINITION } from "./agents-external-tools.ts";
import { createExternalAgentsInternalRoutes, SUB_AGENT_WATCH_ARMED_NOTE } from "../routes/external-agents-internal.ts";
import type { ExternalAgentsRouteHost } from "../routes/external-agents.ts";
import type { ExternalAgentDetail, ExternalAgentsListResponse } from "../../shared/external-agents.ts";
import type { BotRecord } from "../store.ts";

describe("external_agents Chief MCP tool & internal route", () => {
  it("lists external_agents only for Chief / MausBot profiles with a flat closed schema", () => {
    const chiefNames = availableTools(catalogProfileFromEnv({ OMB_BOT_ID: "maus", OMB_CHIEF_OF_STAFF: "1" })).map((t) => t.name);
    const workerNames = availableTools(catalogProfileFromEnv({ OMB_BOT_ID: "worker", OMB_CHIEF_OF_STAFF: "0" })).map((t) => t.name);
    expect(chiefNames).toContain(EXTERNAL_AGENTS_TOOL);
    expect(workerNames).not.toContain(EXTERNAL_AGENTS_TOOL);
    for (const env of [{ OMB_CLOUD_HOME: "1" }, { OMB_TEAM_PEOPLE: "1" }]) {
      expect(availableTools(catalogProfileFromEnv({ OMB_BOT_ID: "maus", OMB_CHIEF_OF_STAFF: "1", ...env })).map((t) => t.name), "a Cloud runs no external agents").not.toContain(EXTERNAL_AGENTS_TOOL);
    }

    expect(JSON.stringify(EXTERNAL_AGENTS_TOOL_DEFINITION)).not.toMatch(/"(oneOf|anyOf|allOf|const|format)"/);
    const schema = fullInputSchema(EXTERNAL_AGENTS_TOOL) as Record<string, unknown>;
    expect(schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["action"],
    });
  });

  it("enforces Chief level on /api/internal/external-agents and executes list/read/send/keys/interrupt/spawn", async () => {
    const host: ExternalAgentsRouteHost = {
      list: vi.fn(async (): Promise<ExternalAgentsListResponse> => ({
        herdrConnected: true,
        agyConnected: true,
        agents: [
          {
            id: "herdr:wsl:t2n",
            source: "herdr",
            machine: "wsl",
            program: "claude",
            title: "Optimize pipeline",
            attention: "working",
            cwd: "/home/yangshuo/project/OpenMontage",
            space: "wsl/sp62a26465acceaf5f122ba692590571c1",
            updatedAt: "2026-11-27T10:00:00Z",
            canSend: true,
            canKeys: true,
            canInterrupt: true,
          },
          {
            id: "codex-standalone:wsl:old1",
            source: "codex-standalone",
            machine: "wsl",
            program: "codex",
            title: "Old session",
            attention: "idle",
            updatedAt: "2026-11-20T10:00:00Z",
            canSend: false,
            canKeys: false,
            canInterrupt: false,
          },
          {
            id: "herdr:wsl:t5",
            source: "herdr",
            machine: "wsl",
            program: "claude",
            title: "Waiting coordinator",
            attention: "blocked",
            coordinator: true,
            updatedAt: "2026-11-26T10:00:00Z",
            canSend: true,
            canKeys: true,
            canInterrupt: true,
          },
        ],
      })),
      readDetail: vi.fn(async (id: string): Promise<ExternalAgentDetail | null> =>
        id === "herdr:wsl:t2n"
          ? {
              agent: {
                id: "herdr:wsl:t2n",
                source: "herdr",
                machine: "wsl",
                program: "claude",
                title: "Optimize pipeline",
                attention: "working",
                cwd: "/home/yangshuo/project/OpenMontage",
                updatedAt: "2026-11-27T10:00:00Z",
                canSend: true,
                canKeys: true,
                canInterrupt: true,
              },
              screenText: Array.from({ length: 25 }, (_, i) => `line-${i + 1}`).join("\n"),
              steps: [{ index: 1, role: "assistant", summary: "Ran tests" }],
            }
          : null,
      ),
      send: vi.fn(async () => ({ ok: true, turn: 3, status: "working" })),
      sendKeys: vi.fn(async () => ({ ok: true, turn: 3, status: "idle" })),
      interrupt: vi.fn(async () => ({ ok: true, outcome: "stopped" })),
      markSeen: vi.fn(async () => ({ ok: true })),
      adopt: vi.fn(async () => ({ ok: true, botId: "maus", threadId: "t-adopted" })),
      spawn: vi.fn(async () => ({ ok: true, terminalId: "wsl/t99", firstMessageSent: true })),
      closeAgent: vi.fn(async () => ({ ok: true, removed: "wsl/t2n" })),
      pruneFinished: vi.fn(async () => ({ ok: true, removed: ["wsl/t1", "wsl/t2"] })),
      labelAgent: vi.fn(async () => ({ ok: true, agent: null })),
      subscribe: () => () => {},
    };

    const bots = new Map<string, BotRecord>([
      ["chief", { id: "chief", chiefOfStaff: true } as BotRecord],
      ["maus", { id: "maus", defaultBot: {} } as unknown as BotRecord],
      ["worker", { id: "worker" } as BotRecord],
    ]);

    const armWatch = vi.fn((input) => ({ id: "w1", ...input, baselineTurn: input.baselineTurn ?? 0, baselineStepCount: input.baselineStepCount ?? 0, sawActivity: false, createdAt: 1 }));
    const route = createExternalAgentsInternalRoutes({
      host,
      watches: { armWatch },
      bot: (id) => bots.get(id) ?? null,
    });

    const invoke = async (botId: string, body: unknown, threadId = "th-chief") => {
      let status = 0;
      let payload: Record<string, unknown> = {};
      await route({
        method: "POST",
        path: "/api/internal/external-agents",
        res: {} as ServerResponse,
        json: (_res, code, data) => {
          status = code;
          payload = data as Record<string, unknown>;
        },
        botId,
        threadId,
        readBody: async () => body,
        requireActive: () => {},
      });
      return { status, payload };
    };

    const denied = await invoke("worker", { action: "list" });
    expect(denied.status).toBe(403);

    const activeList = await invoke("maus", { action: "list" });
    expect(activeList.status).toBe(200);
    expect(String(activeList.payload.text)).toContain("2 shown (1 inactive historical hidden");
    expect(String(activeList.payload.text)).toContain("[herdr:wsl:t2n]");
    expect(String(activeList.payload.text)).toContain("project=OpenMontage");
    expect(String(activeList.payload.text)).toMatch(/\[herdr:wsl:t5\][^\n]*coordinator of its space[^]*\[herdr:wsl:t2n\]/);
    expect(String(activeList.payload.text)).not.toContain("sp62a26465acceaf5f122ba692590571c1");

    const fullList = await invoke("chief", { action: "list", active_only: false });
    expect(String(fullList.payload.text)).toContain("[codex-standalone:wsl:old1]");

    const readRes = await invoke("maus", { action: "read", agent_id: "herdr:wsl:t2n", lines: 10 });
    expect(readRes.status).toBe(200);
    expect(String(readRes.payload.text)).toContain("line-25");
    expect(String(readRes.payload.text)).not.toContain("line-1\n");
    expect(String(readRes.payload.text)).toContain("[#1 assistant] Ran tests");

    const sendRes = await invoke("maus", { action: "send", agent_id: "herdr:wsl:t2n", text: "check status" });
    expect(sendRes.status).toBe(200);
    expect(host.send).toHaveBeenCalledWith("herdr:wsl:t2n", { text: "check status", force: undefined });
    expect(String(sendRes.payload.text)).toContain(SUB_AGENT_WATCH_ARMED_NOTE);
    expect(armWatch).toHaveBeenCalledWith(expect.objectContaining({ agentId: "herdr:wsl:t2n", botId: "maus", threadId: "th-chief", taskText: "check status" }));

    const unwatchSend = await invoke("maus", { action: "send", agent_id: "herdr:wsl:t2n", text: "quick nudge", watch: false });
    expect(String(unwatchSend.payload.text)).not.toContain(SUB_AGENT_WATCH_ARMED_NOTE);

    const noSubmitRes = await invoke("maus", { action: "send", agent_id: "herdr:wsl:t2n", text: "draft", submit: false });
    expect(noSubmitRes.status).toBe(200);
    expect(host.sendKeys).toHaveBeenCalledWith("herdr:wsl:t2n", { keys: ["draft"] });

    const keysRes = await invoke("maus", { action: "keys", agent_id: "herdr:wsl:t2n", keys: ["Enter"] });
    expect(keysRes.status).toBe(200);

    const intRes = await invoke("maus", { action: "interrupt", agent_id: "herdr:wsl:t2n" });
    expect(intRes.status).toBe(200);

    const labelRes = await invoke("maus", { action: "label", agent_id: "herdr:wsl:t2n", title: "My Agent", space: "Core", keep: true });
    expect(labelRes.status).toBe(200);

    const pruneRes = await invoke("maus", { action: "prune" });
    expect(pruneRes.status).toBe(200);
    expect(String(pruneRes.payload.text)).toContain("Pruned 2");

    const closeRes = await invoke("maus", { action: "close", agent_id: "herdr:wsl:t2n" });
    expect(closeRes.status).toBe(200);

    const spawnRes = await invoke("maus", {
      action: "spawn",
      machine: "wsl",
      program: "claude",
      cwd: "/tmp",
      space: "Research",
      text: "hello",
      done_when: "Tests pass",
    });
    expect(spawnRes.status).toBe(200);
    expect(String(spawnRes.payload.text)).toContain("[wsl/t99]");
    expect(String(spawnRes.payload.text)).toContain(SUB_AGENT_WATCH_ARMED_NOTE);
    expect(armWatch).toHaveBeenCalledWith(expect.objectContaining({ agentId: "herdr:wsl:t99", doneWhen: "Tests pass" }));

    const proxyRes = await callExternalAgentsTool(
      { action: "list" },
      {
        botId: "maus",
        threadId: "t1",
        externalRuntime: false,
        sharedComputers: false,
        client: {
          api: vi.fn(),
          apiResponse: async (_p, init) => {
            const out = await invoke("maus", JSON.parse(String(init?.body ?? "{}")));
            return { ok: out.status === 200, status: out.status, body: out.payload };
          },
        },
      },
    );
    expect(proxyRes.isError).toBeUndefined();
    expect(proxyRes.text).toContain("[herdr:wsl:t2n]");
  });
  describe("negative receipts and unsupported draft entry", () => {
    const standalone = {
      id: "codex-standalone:wsl:s1", source: "codex-standalone", machine: "wsl", program: "codex", title: "Codex s1",
      attention: "idle", updatedAt: "2026-11-27T10:00:00Z", canSend: true, canKeys: false, canInterrupt: false,
    } as const;
    const setup = (over: Partial<ExternalAgentsRouteHost>) => {
      const host = {
        readDetail: vi.fn(async () => ({ agent: standalone })),
        send: vi.fn(async () => ({ ok: true, status: "queued" })),
        sendKeys: vi.fn(async () => ({ ok: false, status: "unsupported" })),
        interrupt: vi.fn(async () => ({ ok: true })),
        ...over,
      } as unknown as ExternalAgentsRouteHost;
      const armWatch = vi.fn();
      const route = createExternalAgentsInternalRoutes({ host, watches: { armWatch }, bot: () => ({ id: "chief", chiefOfStaff: true } as BotRecord) });
      const invoke = async (body: unknown) => {
        let status = 0;
        let payload: Record<string, unknown> = {};
        await route({
          method: "POST", path: "/api/internal/external-agents", res: {} as ServerResponse,
          json: (_res, code, data) => { status = code; payload = data as Record<string, unknown>; },
          botId: "chief", threadId: "th", readBody: async () => body, requireActive: () => {},
        });
        return { status, payload };
      };
      return { host, armWatch, invoke };
    };

    it("does not send when a draft is requested for a target that cannot type", async () => {
      const { host, armWatch, invoke } = setup({});
      const out = await invoke({ action: "send", agent_id: standalone.id, text: "draft", submit: false });
      expect(out.status).toBe(409);
      expect(host.send).not.toHaveBeenCalled();
      expect(armWatch).not.toHaveBeenCalled();
    });

    it("reports a refused send without arming a watch", async () => {
      const { armWatch, invoke } = setup({ send: vi.fn(async () => ({ ok: false, status: "codex_send_failed" })) });
      const out = await invoke({ action: "send", agent_id: standalone.id, text: "go" });
      expect(out.status).toBe(409);
      expect(armWatch).not.toHaveBeenCalled();
    });

    it("reports refused keys and interrupt as errors", async () => {
      const { invoke } = setup({ interrupt: vi.fn(async () => ({ ok: false, outcome: "unsupported_for_codex_standalone" })) });
      expect((await invoke({ action: "keys", agent_id: standalone.id, keys: ["Enter"] })).status).toBe(409);
      expect((await invoke({ action: "interrupt", agent_id: standalone.id })).status).toBe(409);
    });
  });
});
