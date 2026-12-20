// A follow-up sent into a running codex turn is journaled as dispatching before the engine receives it, so a desktop
// that dies while the engine holds the words leaves a durable record for a retry of the same sendId to find.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";
import { removeTempDir } from "./testing/cleanup.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

const HELD_COMMAND = "omb-hold-ci --until-stopped";

it("journals a direct steer as dispatching while the engine holds it, and settles the journal once recorded", async () => {
  const folder = mkdtempSync(join(tmpdir(), "omb-direct-steer-receipt-"));
  const owner = randomBytes(32).toString("base64url");
  const realFetch = globalThis.fetch;
  let launched: VerificationServer | undefined;
  try {
    globalThis.fetch = (input, init = {}) => realFetch(input, { ...init,
      headers: { ...Object.fromEntries(new Headers(init.headers)), "x-openmausbot-desktop-owner": owner } });
    const fixture = (launched = await launchVerificationServer({ ...process.env, OMB_TEST_DESKTOP_OWNER_TOKEN: owner,
      FAKE_CODEX_COMMAND: HELD_COMMAND, FAKE_CODEX_COMMAND_GATE: join(folder, "hold.never"), FAKE_CODEX_STEER_HANG: "1" },
      undefined, undefined, undefined, undefined, undefined, ["codex"]));
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(fixture.info.url + path, { method, headers: { "content-type": "application/json", origin: fixture.info.url },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() as any };
    };
    const instances = (await api("GET", "/api/instances")).body.instances as Array<{ instanceId: string; models?: { default?: string } }>;
    const model = instances.find((entry) => entry.instanceId === "codex")?.models?.default ?? "gpt-fake-default";
    const bot = (await api("POST", "/api/bots", { name: "Receipts", modelSelection: { instanceId: "codex", model } })).body.bot as { id: string; threadId: string };
    const transcript = async (): Promise<any[]> => (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).body.messages;
    const journal = () => {
      const db = new DatabaseSync(join(fixture.info.dataDir, "messages.db"), { readOnly: true });
      try { return db.prepare("SELECT send_id, status FROM chat_followups WHERE kind = 'bot'").all() as Array<{ send_id: string; status: string }>; }
      finally { db.close(); }
    };

    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "Open the PR and watch CI", threadId: bot.threadId })).status).toBe(202);
    await expect.poll(async () => (await transcript()).some((message) => JSON.stringify(message.tool ?? {}).includes(HELD_COMMAND)), { timeout: hostTimeout(20_000) }).toBe(true);

    const sendId = "direct_steer_send_123456";
    const sending = api("POST", `/api/bots/${bot.id}/messages`, { text: "Also check the logs", threadId: bot.threadId, sendId });
    await expect.poll(journal, { timeout: hostTimeout(10_000) }).toContainEqual({ send_id: sendId, status: "dispatching" });
    const sent = await sending;
    expect(sent.status).toBe(202);
    expect(sent.body.steered).toBe(true);
    expect(journal().filter((row) => row.send_id === sendId), "recorded in the transcript, so the journal row is retired").toEqual([]);
    expect((await transcript()).filter((message) => message.sendId === sendId)).toHaveLength(1);
  } finally {
    globalThis.fetch = realFetch;
    await launched?.close();
    await removeTempDir(folder);
  }
}, hostTimeout(90_000));
