// An ACP conversation's process started ahead of its next message (prestart): taken by that message when its launch is
// the same, replaced when it is not, and dropped when never used.
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs, NATIVE_DIR } from "../../config.ts";
import type { ProviderInstance, SendTurnInput } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { createAcpDriver } from "./core.ts";
import type { AcpSupport } from "./support.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

const SUPPORT: AcpSupport = {
  driverKind: "prestartTest",
  displayName: "Prestart Test",
  models: { default: "m-one", options: [{ id: "m-one", label: "One" }] },
  defaultCli: "fake-prestart",
  nativeSource: "prestart-test.acp",
  loginNote: "Prestart Test is not signed in",
  spawnArgs: () => [],
  pickAuthMethod: () => null,
  authFailure: "continue",
  isAuthenticated: () => true,
};
let signedIn = true;
const Driver = createAcpDriver(SUPPORT);
/** Rebuilds the session when its MCP servers change, as Antigravity does. */
const RestartDriver = createAcpDriver({ ...SUPPORT, driverKind: "prestartRestartTest", restartOnMcpChange: true });
const GatedDriver = createAcpDriver({ ...SUPPORT, driverKind: "prestartGatedTest", requireAuthenticationBeforeSpawn: true, isAuthenticated: () => signedIn });

describe("ACP prestart (fake CLI)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;
  let dir: string;
  let calls: string;
  const rpc = () => readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { pid: number; method: string });
  const methods = (method: string) => rpc().filter((call) => call.method === method);
  const native = (threadId: string) => readFileSync(join(NATIVE_DIR, `${threadId}.ndjson`), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line).msg);

  const create = async (driver = Driver) => {
    instance = await driver.create({ instanceId: "acp-prestart-test", displayName: "ACP Prestart", environment: {}, enabled: true, config: { cli: FAKE_CLI, fullAuto: false } });
    recorder = recordEvents(instance.adapter);
  };
  const turn = async (input: SendTurnInput) => {
    const { turnId } = await instance.adapter.sendTurn(input);
    return recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
  };

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    dir = mkdtempSync(join(tmpdir(), "omb-acp-prestart-"));
    calls = join(dir, "rpc.jsonl");
    process.env.FAKE_ACP_RPC_APPEND_FILE = calls;
    signedIn = true;
  });
  afterEach(async () => {
    recorder.stop();
    await instance.dispose();
    delete process.env.FAKE_ACP_RPC_APPEND_FILE;
    await removeTempDir(dir);
  });

  it("starts the process and its session ahead of the message, says nothing, and the message takes both", async () => {
    await create();
    const threadId = "prestart-take-" + randomUUID();
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir }, 30_000)).toBe(true);
    expect(instance.adapter.prestart!.ready(threadId)).toBe(true);
    expect(instance.adapter.prestart!.held(threadId)).toBe(true);
    expect(instance.adapter.prestart!.running(threadId)).toBe(true);
    expect(recorder.events).toEqual([]);
    expect(methods("session/new")).toHaveLength(1);
    expect(methods("session/prompt")).toHaveLength(0);

    expect(await turn({ threadId, text: "first", cwd: dir })).toMatchObject({ ok: true });
    expect(new Set(rpc().map((call) => call.pid)).size).toBe(1);
    expect(methods("initialize")).toHaveLength(1);
    expect(methods("session/new")).toHaveLength(1);
    expect(methods("session/prompt")).toHaveLength(1);
    expect(native(threadId)).toContainEqual({ took: "prestarted" });
    expect(instance.adapter.prestart!.ready(threadId)).toBe(false);
  });

  it("resumes an opened conversation's session ahead, and leaves a session it could not resume for the turn to resume", async () => {
    await create();
    const threadId = "prestart-resume-" + randomUUID();
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir, resumeCursor: "fake-acp-session" }, 30_000)).toBe(true);
    expect(await turn({ threadId, text: "next", cwd: dir, resumeCursor: "fake-acp-session" })).toMatchObject({ ok: true });
    expect(methods("session/load")).toHaveLength(1);
    expect(methods("session/new")).toHaveLength(0);

    const failed = "prestart-resume-failed-" + randomUUID();
    process.env.FAKE_ACP_LOAD_ERROR = JSON.stringify({ code: -32603, message: "Internal error" });
    try {
      expect(await instance.adapter.prestart!.start({ threadId: failed, text: "", cwd: dir, resumeCursor: "fake-acp-session" }, 30_000)).toBe(false);
    } finally {
      delete process.env.FAKE_ACP_LOAD_ERROR;
    }
    expect(native(failed)).toContainEqual({ close: "prestart-failed" });
    expect(await turn({ threadId: failed, text: "next", cwd: dir, resumeCursor: "fake-acp-session" })).toMatchObject({ ok: true });
    expect(methods("session/load")).toHaveLength(3);
    expect(methods("session/new")).toHaveLength(0);
  });

  it("replaces a process started ahead when the message launches differently, naming what changed", async () => {
    await create();
    const threadId = "prestart-miss-" + randomUUID();
    const other = mkdtempSync(join(dir, "other-"));
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir }, 30_000)).toBe(true);
    expect(await turn({ threadId, text: "first", cwd: other })).toMatchObject({ ok: true });
    expect(new Set(rpc().map((call) => call.pid)).size).toBe(2);
    expect(native(threadId)).toContainEqual({ close: "contract", changed: expect.arrayContaining(["cwd"]) });
  });

  it("drops a process no message took", async () => {
    await create();
    const threadId = "prestart-drop-" + randomUUID();
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir }, 30_000)).toBe(true);
    instance.adapter.prestart!.drop(threadId);
    expect(instance.adapter.prestart!.held(threadId)).toBe(false);
    expect(instance.adapter.prestart!.running(threadId)).toBe(false);
    expect(native(threadId)).toContainEqual({ close: "never used" });
  });

  it.each([["kept", Driver], ["rebuilt on an MCP change", RestartDriver]] as const)("opens no session ahead for a launch whose tool servers the harness lists only during a turn; the message opens it on that process (session %s)", async (_name, driver) => {
    await create(driver);
    const threadId = "prestart-browser-" + randomUUID();
    const integrations = { browser: { command: "node", args: ["browser.js"], env: {} } };
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir, integrations }, 30_000)).toBe(true);
    expect(methods("initialize")).toHaveLength(1);
    expect(methods("session/new")).toHaveLength(0);
    expect(await turn({ threadId, text: "first", cwd: dir, integrations })).toMatchObject({ ok: true });
    expect(new Set(rpc().map((call) => call.pid)).size).toBe(1);
    expect(methods("session/new")).toHaveLength(1);
  });

  it("starts nothing ahead for a signed-out engine, and its turn fails as a sign-in at once", async () => {
    await create(GatedDriver);
    signedIn = false;
    const threadId = "prestart-signed-out-" + randomUUID();
    expect(await instance.adapter.prestart!.start({ threadId, text: "", cwd: dir }, 30_000)).toBe(false);
    expect(recorder.events).toEqual([]);
    expect(await turn({ threadId, text: "first", cwd: dir })).toMatchObject({ ok: false, stopReason: "auth_required" });
    expect(recorder.events.find((event) => event.type === "runtime.error")).toMatchObject({
      message: "Prestart Test is not signed in", setup: true, text: { key: "chat.notice.engineSignedOut", params: { name: "Prestart Test" } },
    });
  });
});
