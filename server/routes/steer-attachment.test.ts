import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAttachmentContents } from "../attachment-contents.ts";
import { ATTACHMENTS_DIR } from "../attachments.ts";
import { cancelChannelMessage, queueChannelMessage, _queuedChannelCount } from "../channel-queue.ts";
import { DATA_DIR } from "../config.ts";
import type { ModelSelection, SteerOutcome } from "../contracts.ts";
import { json, readBody } from "../harness/http.ts";
import { prepared } from "../message-db.ts"; import { chatFollowups } from "../message-db-followups.ts";
import type { RequestAuth } from "../request-auth.ts";
import { cancelSteeredMessage, queueSteeredMessage, restoreSteeredMessages, _queuedCount } from "../steer-queue.ts";
import { Store } from "../store.ts";
import { createBotMessageRoutes, type BotMessageRouteDeps } from "./bot-messages.ts";
import { createChannelRoutes, type ChannelRouteDeps } from "./channels.ts";
import { dispatchRoutes } from "./table.ts";

const selection: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };
const IMAGE_NAME = "123e4567-e89b-42d3-a456-426614174010.png";
const VIDEO_NAME = "123e4567-e89b-42d3-a456-426614174011.mp4";
const servers: Server[] = [];

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

function mixedBatch(): { picture: string; clip: string } {
  mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  const imagePath = `${ATTACHMENTS_DIR}/${IMAGE_NAME}`;
  const videoPath = `${ATTACHMENTS_DIR}/${VIDEO_NAME}`;
  writeFileSync(imagePath, "png");
  writeFileSync(videoPath, "mp4-bytes");
  return {
    picture: `look\n\n<attached-image path="${imagePath}" name="shot.png" />`,
    clip: `and the clip\n\n<attached-file path="${videoPath}" name="clip.mp4" />`,
  };
}

async function listen(routes: Parameters<typeof dispatchRoutes>[0]): Promise<string> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const auth = { kind: "loopback", scopes: ["admin"] } as RequestAuth;
    try {
      const handled = await dispatchRoutes(routes, {
        req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody,
      });
      if (!handled) json(res, 404, { error: "no such route" });
    } catch (error) {
      json(res, (error as { status?: number }).status ?? 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function manualSteer() {
  const store = new Store(() => selection);
  const bot = store.createBot({ name: "Scout" });
  const { id, threadId } = bot;
  store.setTaskActivity(id, threadId, "working");
  const first = queueSteeredMessage(id, threadId, "first");
  queueSteeredMessage(id, threadId, "second");
  const steer = vi.fn<() => Promise<SteerOutcome>>();
  const drainQueuedSends = vi.fn();
  const base = await listen([createBotMessageRoutes({
    store, drainQueuedSends,
    routines: () => null,
    requestedTaskBot: () => bot,
    handoffs: { current: () => undefined, steered: vi.fn() },
    clearUnattended: vi.fn(),
    runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer } }),
    engineSteersImages: () => false,
    steerWithAttachments: (text: string) => text,
  } as unknown as BotMessageRouteDeps)]);
  const post = () => fetch(`${base}/api/bots/${id}/queue/${first.id}/steer`, {
    method: "POST", body: JSON.stringify({ threadId }),
  });
  const statuses = () => chatFollowups("bot").filter((row) => row.threadId === threadId).map((row) => row.status);
  return { store, id, threadId, steer, drainQueuedSends, post, statuses };
}

it("manual steer persists dispatch before adapter and restores on refusal", async () => {
  const { steer, post, statuses, threadId } = await manualSteer();
  let refuse!: () => void;
  steer.mockReturnValue(new Promise((resolve) => { refuse = () => resolve("refused"); }));
  const response = post();
  await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
  try {
    expect(statuses()).toEqual(["dispatching", "dispatching"]);
    restoreSteeredMessages();
    expect(_queuedCount(threadId)).toBe(0);
  } finally {
    refuse();
    await response;
  }
  expect(statuses()).toEqual(["pending", "pending"]);
  expect(_queuedCount(threadId)).toBe(2);
});

it("manual steer restores the queue if dispatch cannot be saved", async () => {
  const { steer, post, statuses, threadId } = await manualSteer();
  steer.mockResolvedValue("steered");
  prepared("CREATE TEMP TRIGGER fail_dispatch BEFORE UPDATE ON chat_followups WHEN NEW.status = 'dispatching' BEGIN SELECT RAISE(ABORT, 'write failed'); END").run();
  try {
    expect((await post()).status).toBe(500);
    expect(steer).not.toHaveBeenCalled();
    expect(statuses()).toEqual(["pending", "pending"]);
    expect(_queuedCount(threadId)).toBe(2);
  } finally {
    prepared("DROP TRIGGER fail_dispatch").run();
  }
});

it.each(["steered", "indeterminate"] as const)("late steer never requeues after idle (%s)", async (outcome) => {
  const { store, id, threadId, steer, drainQueuedSends, post, statuses } = await manualSteer();
  steer.mockImplementation(async (): Promise<SteerOutcome> => {
    store.setTaskActivity(id, threadId, "idle");
    return outcome;
  });
  expect(await (await post()).json()).toMatchObject({ steered: true });
  expect(store.messagesFor(threadId).filter((m) => m.steered).map((m) => m.text)).toEqual(["first", "second"]);
  expect(statuses()).toEqual([]);
  expect(_queuedCount(threadId)).toBe(0);
  expect(drainQueuedSends).not.toHaveBeenCalled();
});

it("late steer success never requeues after target deletion", async () => {
  const { store, id, threadId, steer, post, statuses } = await manualSteer();
  steer.mockImplementation(async (): Promise<SteerOutcome> => {
    store.deleteBot(id);
    return "steered";
  });
  expect((await post()).status).toBe(409);
  expect(statuses()).toEqual([]);
  expect(_queuedCount(threadId)).toBe(0);
});

describe("explicit steer of a picture queued with a video", () => {
  it("holds the bot queue and does not send the picture", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Scout" });
    store.setTaskActivity(bot.id, bot.threadId, "working");
    const { picture, clip } = mixedBatch();
    const image = queueSteeredMessage(bot.id, bot.threadId, picture);
    const video = queueSteeredMessage(bot.id, bot.threadId, clip);
    const sent: unknown[] = [];
    const steer = async (...args: unknown[]): Promise<SteerOutcome> => {
      sent.push(args);
      return "steered";
    };
    const base = await listen([createBotMessageRoutes({
      store,
      routines: () => null,
      requestedTaskBot: (botId: string, threadId: unknown) => store.projectBotForTask(botId, String(threadId))!,
      runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true, steerImages: true, nativeImageInput: true }, steer } }),
      engineSteersImages: () => true,
      steerWithAttachments: (text: string) => text,
    } as unknown as BotMessageRouteDeps)]);

    const response = await fetch(`${base}/api/bots/${bot.id}/queue/${image.id}/steer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: bot.threadId }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, queued: true, threadId: bot.threadId, blockedBy: "images" });
    expect(sent).toEqual([]);
    expect(_queuedCount(bot.threadId)).toBe(2);
    expect(store.messagesFor(bot.threadId).some((message) => message.steered)).toBe(false);
    cancelSteeredMessage(bot.id, image.id, bot.threadId);
    cancelSteeredMessage(bot.id, video.id, bot.threadId);
  });

  it("holds the room queue and does not send the picture", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Scout" });
    const room = store.createGroup("Clips", [bot.id], false, undefined, {
      bulletin: "",
      defaultResponder: { kind: "member", botId: bot.id },
    });
    store.patchGroup(room.id, { busyBotId: bot.id });
    const { picture, clip } = mixedBatch();
    const image = queueChannelMessage(room.id, room.threadId, picture);
    const video = queueChannelMessage(room.id, room.threadId, clip);
    const sent: unknown[] = [];
    const steer = async (...args: unknown[]): Promise<SteerOutcome> => {
      sent.push(args);
      return "steered";
    };
    const base = await listen([createChannelRoutes({
      store,
      routines: () => null,
      groupSpeakers: new Map(),
      runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true, steerImages: true, nativeImageInput: true }, steer } }),
      engineSteersImages: () => true,
      speakerOnHandedWork: () => false,
      steerWithAttachments: (text: string) => text,
    } as unknown as ChannelRouteDeps)]);

    const response = await fetch(`${base}/api/groups/${room.id}/queue/${image.id}/steer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: room.threadId }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, queued: true, threadId: room.threadId, blockedBy: "images" });
    expect(sent).toEqual([]);
    expect(_queuedChannelCount(room.threadId)).toBe(2);
    expect(store.messagesFor(room.threadId).some((message) => message.steered)).toBe(false);
    cancelChannelMessage(room.id, image.id);
    cancelChannelMessage(room.id, video.id);
  });
});

describe("explicit steer of a queued file into an engine that cannot open files", () => {
  const CSV_NAME = "123e4567-e89b-42d3-a456-426614174012.csv";
  const inlined = (text: string) => withAttachmentContents(text, true, ATTACHMENTS_DIR);
  const queuedCsv = () => {
    mkdirSync(ATTACHMENTS_DIR, { recursive: true });
    const path = `${ATTACHMENTS_DIR}/${CSV_NAME}`;
    writeFileSync(path, "region,total\nnorth,42\n");
    return `what is the north total?\n\n<attached-file path="${path}" name="sales.csv" />`;
  };

  it("sends the bot's queued file with its contents", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Scout" });
    store.setTaskActivity(bot.id, bot.threadId, "working");
    const queued = queueSteeredMessage(bot.id, bot.threadId, queuedCsv());
    const sent: unknown[][] = [];
    const base = await listen([createBotMessageRoutes({
      store,
      routines: () => null,
      requestedTaskBot: (botId: string, threadId: unknown) => store.projectBotForTask(botId, String(threadId))!,
      handoffs: { current: () => undefined, steered: vi.fn() },
      clearUnattended: vi.fn(),
      runningTurnInstance: () => ({ driverKind: "openai", adapter: { capabilities: { queueing: true }, steer: async (...args: unknown[]) => { sent.push(args); return "steered"; } } }),
      engineSteersImages: () => false,
      steerWithAttachments: inlined,
    } as unknown as BotMessageRouteDeps)]);
    const response = await fetch(`${base}/api/bots/${bot.id}/queue/${queued.id}/steer`, {
      method: "POST", body: JSON.stringify({ threadId: bot.threadId }),
    });
    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]).toContain("north,42");
  });

  it("sends the room's queued file with its contents", async () => {
    const store = new Store(() => selection);
    const bot = store.createBot({ name: "Scout" });
    const room = store.createGroup("Sales", [bot.id], false, undefined, { bulletin: "", defaultResponder: { kind: "member", botId: bot.id } });
    store.patchGroup(room.id, { busyBotId: bot.id });
    const queued = queueChannelMessage(room.id, room.threadId, queuedCsv());
    const sent: unknown[][] = [];
    const base = await listen([createChannelRoutes({
      store,
      routines: () => null,
      groupSpeakers: new Map(),
      userName: () => "Ada",
      groupThreadIsWorking: () => true,
      drainQueuedChannelSends: vi.fn(),
      resolveReplyTarget: () => undefined,
      runningTurnInstance: () => ({ driverKind: "openai", adapter: { capabilities: { queueing: true }, steer: async (...args: unknown[]) => { sent.push(args); return "steered"; } } }),
      engineSteersImages: () => false,
      speakerOnHandedWork: () => false,
      steerWithAttachments: inlined,
    } as unknown as ChannelRouteDeps)]);
    const response = await fetch(`${base}/api/groups/${room.id}/queue/${queued.id}/steer`, {
      method: "POST", body: JSON.stringify({ threadId: room.threadId }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]).toContain("north,42");
  });
});
