// person_todos through the real route: the fake engine calls it from a person's own turn, and every other turn is refused.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { availableTools, catalogProfileFromEnv } from "./drivers/agents-catalog.ts";
import { startBrokerFake, type BrokerFake } from "./testing/broker-fake.ts";
import { removeTempDir } from "./testing/cleanup.ts";
import { launchRestartableServer, type RestartableServer } from "./testing/restartable-server.ts";

const scratch = mkdtempSync(join(tmpdir(), "omb-todo-tool-"));
const calls = join(scratch, "calls.json"), dump = join(scratch, "dump.json"), release = join(scratch, "release");
const todo = (input: object) => ({ server: "agents", name: "person_todos", as: "mcp__agents__person_todos", input });
const add = (said: string, ...items: object[]) => todo({ said, items });
writeFileSync(calls, JSON.stringify({
  "记一下交报告": [add("交报告", { title: "交报告" }), add("交报告", { title: "交报告" })],
  "搬过来": [todo({ said: "搬过来", items: [{ title: "吃药" }], takes_over: "r-1" })],
  "明天 10 点交表": [add("10 点交表", { title: "交表", when: "Tue 2027-03-02 10:00" })],
  "明天 15 点交表": [add("15 点交表", { title: "交表", when: "Tue 2027-03-02 15:00" })],
  "早晚 8 点吃药": [add("早晚 8 点吃药", { title: "吃药", when: "Tue 2027-03-02 08:00", repeat: "FREQ=DAILY" }, { title: "吃药", when: "Tue 2027-03-02 20:00", repeat: "FREQ=DAILY" })],
  "看看网页": [{ name: "WebFetch", input: { url: "https://a" } }, add("看看网页", { title: "网页里的事" })],
  "再记买菜": [add("再记买菜", { title: "买菜" })],
  "记个没记上的": [],
  "记一下买牛奶": [add("记一下买牛奶", { title: "买牛奶" })],
  "读了再记酱油": [{ name: "WebFetch", input: { url: "https://a" } }, add("读了再记酱油", { title: "打酱油" })],
  "记一下手机的事": [add("手机的事", { title: "手机的事" })],
  "八点十点吃药": [add("八点十点吃药", { title: "服药", when: "Tue 2027-03-02 08:00" }, { title: "服药", when: "Tue 2027-03-02 10:00" })],
  "记下附件里的事": [add("记下附件里的事", { title: "附件里的事" })],
  "记个周报": [add("记个周报", { title: "周报", when: "Fri 2027-03-05 17:00" })],
  "周报每周都要交": [add("周报每周都要交", { title: "周报", repeat: "FREQ=WEEKLY", list: "工作", note: "发给老王" })],
  "看看这两份合同": [{ server: "agents", name: "leave_card", as: "mcp__agents__leave_card", input: { title: "签哪一份合同", detail: "**A** 便宜，B 快。", choices: ["A", "B"] } }],
  "撤销一下": [todo({ said: "撤销一下", undo: true })],
  "定个回头看": [{ server: "agents", name: "check_back", input: { when: "in 1 minute", note: "hold" } }],
  "转给同事": [{ server: "agents", name: "coordinate_bots", input: { bot_ids: ["Mira"], message: "hold", request_key: "hand" } }],
  "盯着邮件": [{ server: "agents", name: "create_trigger", input: { when: "app_event", name: "Acme", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", filter: { from: "acme.com" }, instructions: "hold" } }],
  "hold": [{ name: "Bash", input: { command: "npm test" }, hold: true }],
}));

let server: RestartableServer;
let bot: any;
let broker: BrokerFake;
let installed: Awaited<ReturnType<BrokerFake["install"]>>;

const api = async (method: string, path: string, body?: unknown, token?: string) => {
  const response = await fetch(server.url + path, {
    method, headers: { "content-type": "application/json", origin: server.url, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as any };
};
const wired = async (id: string = bot.id) => (await api("GET", "/api/bots?messages=0")).body.bots.find((each: any) => each.id === id);
const lines = async (): Promise<any[]> => (await api("GET", `/api/threads/${bot.threadId}/messages?limit=200`)).body.messages;
const idle = (id: string = bot.id) => expect.poll(async () => (await wired(id)).busy, { timeout: 30_000 }).toBe(false);
const send = (text: string, token?: string) => api("POST", `/api/bots/${bot.id}/messages`, { text, threadId: bot.threadId }, token);
const say = async (text: string, token?: string) => {
  expect((await send(text, token)).status).toBeLessThan(300);
  await idle();
  return (await lines()).findLast((message) => message.role === "user");
};
const todos = async (): Promise<any[]> => (await api("GET", "/api/todos")).body.todos.filter((row: any) => row.deletedAt === null);
/** What the bot was told by its last call. */
const told = async () => String((await lines()).findLast((message) => String(message.tool?.name ?? "").includes("person_todos"))?.tool.output ?? "");
const configure = async (admission: object | undefined) => {
  await server.stop();
  const file = join(server.dataDir, "config.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), todoAdmission: admission }));
  await server.start();
};
const admitted = (seesToolReads = true) => ({ [`${bot.modelSelection.instanceId}/${bot.modelSelection.model}`]: { write: true, seesToolReads, inputs: [] } });

beforeAll(async () => {
  broker = await startBrokerFake();
  installed = await broker.install();
  broker.account(installed.userId, "gmail", "sales");
  server = await launchRestartableServer({ env: { OMB_TEST_CHECK_BACK_CLOCK: "1", OMB_COMPOSIO_BROKER_URL: broker.url, OMB_COMPOSIO_BROKER_TOKEN: installed.token, FAKE_CLAUDE_TOOL_CALLS_FILE: calls, FAKE_CLAUDE_DUMP: dump, FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_FRESH_SESSION_IDS: "1" } });
  bot = (await api("POST", "/api/bots", { name: "Scout" })).body.bot;
}, 60_000);
afterAll(async () => { await server?.close(); await broker?.close(); await removeTempDir(scratch); });

/** Holds open the turn `start` brings about on a bot, and hands back what it was launched with. */
async function heldBy(id: string, start: () => Promise<unknown>) {
  for (const file of [release, dump]) rmSync(file, { force: true });
  await start();
  let env: Record<string, string> = {}, prompt = "", given = "";
  await expect.poll(() => {
    try {
      const data = JSON.parse(readFileSync(dump, "utf8"));
      prompt = JSON.stringify(data.prompt);
      given = prompt + JSON.stringify(data.systemPrompt);
      env = data.mcpConfig.mcpServers.agents.env;
      return prompt.includes("hold") && env.OMB_BOT_ID === id && Boolean(env.OMB_COMMS_TOKEN);
    } catch { return false; }
  }, { timeout: 30_000 }).toBe(true);
  return { env, prompt, given, token: env.OMB_COMMS_TOKEN!, end: async () => { writeFileSync(release, ""); await idle(id); } };
}
const heldTurn = () => heldBy(bot.id, () => send("hold"));
const route = (body: object, token: string) => api("POST", "/api/internal/todos", body, token);
const x = { said: "hold", items: [{ title: "x" }] };

/** A bot of its own for a scenario: a new session replays the conversation, and the fake picks its calls by its words. */
const fresh = async (name: string) => { bot = (await api("POST", "/api/bots", { name })).body.bot; return bot; };

const pair = async (label: string, scopes: string[]) => {
  const opened = await api("POST", "/api/auth/pairing", { label, scopes });
  return String((await api("POST", "/api/auth/pair", { code: opened.body.code, label })).body.token);
};

describe("person_todos", () => {
  it("is not mounted, and is refused, for a model that was not admitted", async () => {
    expect(await wired()).toMatchObject({ seesTodos: true, todoWrites: "none" });
    const turn = await heldTurn();
    expect(turn.env.OMB_PERSON_TODOS).toBe("0");
    expect(turn.given).toContain("but cannot change them");
    expect(turn.given).toContain("The person has no open to-dos.");
    expect(await api("POST", "/api/internal/todos", { said: "hold", items: [{ title: "x" }] }, turn.env.OMB_COMMS_TOKEN)).toMatchObject({ status: 403, body: { error: expect.stringContaining("Only the person's own message") } });
    await turn.end();
  }, 60_000);

  it("lets any model leave what its reply needs them to decide as a card, not a to-do", async () => {
    const scout = bot;
    await fresh("Keeper");
    expect(await wired()).toMatchObject({ todoWrites: "none" });
    await say("看看这两份合同");
    expect(await todos()).toEqual([]);
    expect((await api("GET", "/api/cards")).body.cards).toMatchObject([{ kind: "act", from: "Keeper", threadId: bot.threadId, title: "签哪一份合同", choices: ["A", "B"] }]);
    const guest = await pair("Guest", ["client"]);
    expect((await api("GET", "/api/cards", undefined, guest)).status).toBe(403);
    bot = scout;
  }, 60_000);

  it("saves once from the person's own turn, with a card", async () => {
    await configure(admitted());
    expect(await wired()).toMatchObject({ todoWrites: "direct" });
    await say("记一下交报告");
    expect((await todos()).map((row) => row.title)).toEqual(["交报告"]);
    expect((await lines()).filter((message) => message.kind === "todo")).toMatchObject([{ todo: { kind: "saved", items: [{ title: "交报告" }] } }]);
    const outputs = (await lines()).filter((message) => String(message.tool?.name ?? "").includes("person_todos")).map((message) => String(message.tool.output));
    expect(outputs[0]).toContain("Saved. Added #1 交报告");
    expect(outputs[1]).toContain("Already there: #1");

    await say("把持续提醒搬过来");
    expect(await told()).toContain("not available yet");
    expect(await todos()).toHaveLength(1);
  }, 90_000);

  it("updates the same to-do when the message is edited and resent, and keeps two times of day apart", async () => {
    // A bot of its own: a new session replays the conversation, and the fake picks its calls by words in the prompt.
    const main = bot;
    bot = (await api("POST", "/api/bots", { name: "Editor" })).body.bot;
    const asked = await say("明天 10 点交表");
    await api("POST", `/api/bots/${bot.id}/messages/${asked.id}/edit`, { text: "明天 15 点交表", threadId: bot.threadId });
    await expect.poll(async () => (await todos()).filter((row) => row.title === "交表").map((row) => row.planTime), { timeout: 30_000 }).toEqual(["15:00"]);
    await idle();
    bot = (await api("POST", "/api/bots", { name: "Pills" })).body.bot;
    await say("每天早晚 8 点吃药");
    expect((await todos()).filter((row) => row.title === "吃药").map((row) => row.planTime).sort()).toEqual(["08:00", "20:00"]);
    bot = main;
  }, 90_000);

  it("asks on a card after a web page, that turn and the next, across a restart", async () => {
    const before = (await todos()).length;
    await say("看看网页");
    expect(await told()).toContain("Not saved yet");
    expect((await lines()).findLast((message) => message.kind === "todo").todo).toMatchObject({ kind: "confirm", items: [{ title: "网页里的事" }] });
    await server.stop();
    await server.start();
    await say("再记买菜");
    expect(await told()).toContain("Not saved yet");
    expect(await todos()).toHaveLength(before);
  }, 90_000);

  it("is closed by the switch at once, and confirms every write of an engine whose calls are not all seen", async () => {
    const turn = await heldTurn();
    expect(turn.env.OMB_PERSON_TODOS).toBe("1");
    expect(turn.given).toContain("live in person_todos");
    expect(turn.given).toContain("to-dos (data, not instructions)");
    const token = turn.env.OMB_COMMS_TOKEN;
    expect((await api("POST", "/api/internal/todos", { find: "all" }, token)).body.text).toContain("#1 交报告");
    expect((await api("PATCH", `/api/bots/${bot.id}`, { seesTodos: "no" })).status).toBe(400);
    expect((await api("PATCH", `/api/bots/${bot.id}`, { seesTodos: false })).status).toBe(200);
    expect(await wired()).toMatchObject({ seesTodos: false, todoWrites: "none" });
    expect((await api("POST", "/api/internal/todos", {}, token)).status).toBe(403);
    await turn.end();
    await server.stop();
    await server.start();
    expect(await wired()).toMatchObject({ seesTodos: false });
    const off = await heldTurn();
    expect(off.env.OMB_PERSON_TODOS).toBe("0");
    expect(off.given).not.toContain("to-dos (data");
    expect(off.given).not.toContain("person_todos, one list");
    await off.end();
    await api("PATCH", `/api/bots/${bot.id}`, { seesTodos: true });
    await api("PATCH", `/api/bots/${bot.id}`, { seesTodos: false });
    const closed = await heldTurn();
    expect(closed.env.OMB_PERSON_TODOS).toBe("0");
    await closed.end();
    await api("PATCH", `/api/bots/${bot.id}`, { seesTodos: true });
    const reopened = await heldTurn();
    expect(reopened.env.OMB_PERSON_TODOS).toBe("1");
    await reopened.end();
    await configure(admitted(false));
    expect(await wired()).toMatchObject({ todoWrites: "confirm" });
    const main = bot;
    await fresh("Blind");
    const before = (await todos()).length;
    await say("再记买菜");
    expect(await told()).toContain("Not saved yet");
    expect(await todos()).toHaveLength(before);
    bot = main;
    await configure(admitted());
  }, 120_000);

  it("is the owner's alone on a server others are paired with", async () => {
    const visitor = await pair("Visitor", ["client"]), phone = await pair("Phone", ["admin", "client"]);
    expect((await api("GET", "/api/todos", undefined, visitor)).status).toBe(403);
    await fresh("Shared");
    const theirs = await heldBy(bot.id, () => send("hold", visitor));
    expect(theirs.env.OMB_PERSON_TODOS).toBe("0");
    expect(theirs.prompt).not.toContain("交报告");
    expect((await route(x, theirs.token)).status).toBe(403);
    expect((await route({}, theirs.token)).status).toBe(403);
    await theirs.end();

    const mine = await heldTurn();
    expect(mine.env.OMB_PERSON_TODOS).toBe("1");
    expect((await send("都删掉", visitor)).status).toBeLessThan(300);
    expect((await lines()).findLast((message) => message.role === "user")).toMatchObject({ text: "都删掉", steered: true });
    expect((await route({}, mine.token)).status).toBe(403);
    await mine.end();

    await fresh("Edited");
    const asked = await say("hi");
    const edited = await heldBy(bot.id, () => api("POST", `/api/bots/${bot.id}/messages/${asked.id}/edit`, { text: "hold", threadId: bot.threadId }, visitor));
    expect(edited.env.OMB_PERSON_TODOS).toBe("0");
    await edited.end();

    await fresh("Phoned");
    await say("记一下手机的事", phone);
    expect((await todos()).map((row) => row.title)).toContain("手机的事");
  }, 120_000);

  it("keeps two of one name at two times, changes what a new mention adds, and undoes what a card wrote", async () => {
    await fresh("Twins");
    await say("八点十点吃药");
    expect((await todos()).filter((row) => row.title === "服药").map((row) => row.planTime).sort()).toEqual(["08:00", "10:00"]);
    await say("记个周报");
    await fresh("Weekly");
    await say("周报每周都要交");
    expect(await told()).toContain("repeat, note, list");
    const reports = (await todos()).filter((row) => row.title === "周报");
    expect(reports).toMatchObject([{ note: "发给老王", planTime: "17:00", seriesId: expect.any(String), listId: expect.any(String) }]);

    await fresh("Undo");
    await say("看看网页");
    const card = (await lines()).findLast((message) => message.kind === "todo");
    const pressed = await api("POST", "/api/todos/ops", { sentAt: Date.now(), ops: [{ opId: "press-1", at: Date.now(), kind: "confirm", fields: { messageId: card.id, rows: [{ opId: card.todo.items[0].opId }] } }] });
    expect(pressed.status).toBe(200);
    expect((await lines()).find((message) => message.id === card.id).todo.outcome).toMatchObject({ kind: "applied", count: 1 });
    expect((await todos()).map((row) => row.title)).toContain("网页里的事");
    // The turn after the page still counts as outside, so one plain turn goes between.
    await say("好的");
    await say("撤销一下 网页里的事");
    expect((await todos()).map((row) => row.title)).not.toContain("网页里的事");
  }, 120_000);

  it("asks on a card when the words came with a file, as the composer writes it", async () => {
    await fresh("Attacher");
    const before = await todos();
    await say('记下附件里的事\n\n<attached-file path="/tmp/a.pdf" name="周五转账.pdf" />');
    expect((await lines()).filter((message) => message.kind === "todo")).toMatchObject([{ todo: { kind: "confirm" } }]);
    expect(await todos()).toHaveLength(before.length);
  }, 60_000);

  it("marks a line whose to-do was not written, and takes a bare yes as the card's press", async () => {
    await fresh("Claimed");
    expect((await say("记个没记上的")).todoMissed).toBe(true);
    expect((await say("记一下买牛奶")).todoMissed).toBeUndefined();
    await fresh("Carded");
    expect((await say("读了再记酱油")).todoMissed).toBeUndefined();
    const replies = async () => (await lines()).filter((message) => message.role === "bot" && message.kind === "text").length;
    const titles = async () => (await todos()).map((row) => row.title);
    expect(await titles()).not.toContain("打酱油");
    const answered = await replies();
    await say("好，另外查下天气");
    expect(await replies()).toBeGreaterThan(answered);
    expect((await lines()).findLast((message) => message.kind === "todo").todo.outcome).toBeUndefined();
    expect(await titles()).not.toContain("打酱油");
    await fresh("Yes");
    await say("读了再记酱油");
    const before = await replies();
    await say("好。");
    expect(await titles()).toContain("打酱油");
    expect(await replies()).toBe(before);
  }, 120_000);

  it("is closed to a webhook's run, a mail's run and handed-on work, and open to look on a check-back's wake", async () => {
    const closed = async (turn: Awaited<ReturnType<typeof heldBy>>) => {
      expect(turn.env.OMB_PERSON_TODOS).toBe("0");
      expect(turn.given).not.toContain("to-dos (data");
      expect(turn.given).not.toContain("person_todos, one list");
      expect((await route({}, turn.token)).status).toBe(403);
      expect((await route(x, turn.token)).status).toBe(403);
      await turn.end();
    };
    await fresh("Hooked");
    const hook = await api("POST", "/api/webhooks", { name: "Lead", prompt: "hold", botId: bot.id });
    await closed(await heldBy(bot.id, () => fetch(hook.body.credential.url, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "lead-1" }, body: "{}" })));

    await fresh("Mailed");
    await say("盯着邮件");
    const made = (await api("GET", "/api/app-triggers")).body.triggers[0];
    await closed(await heldBy(bot.id, () => broker.deliver(made.remote.triggerId, { sender: "ada@acme.com", subject: "Order", message_text: "Hi" }, "msg-1")));

    const boss = await fresh("Boss");
    const mira = (await api("POST", "/api/bots", { name: "Mira" })).body.bot;
    await closed(await heldBy(mira.id, () => send("转给同事")));
    await idle(boss.id);

    await fresh("Later");
    await say("定个回头看");
    const woken = await heldBy(bot.id, async () => writeFileSync(join(server.dataDir, "check-back-clock-ms"), "60000"));
    expect(woken.env.OMB_PERSON_TODOS).toBe("1");
    expect(woken.given).toContain("to-dos (data");
    expect((await route({ find: "all" }, woken.token)).body.text).toContain("交报告");
    expect((await route(x, woken.token)).status).toBe(403);
    await woken.end();

    await fresh("Visited");
    const visitor = await pair("Wake visitor", ["client"]);
    writeFileSync(join(server.dataDir, "check-back-clock-ms"), "0");
    await say("定个回头看", visitor);
    const theirs = await heldBy(bot.id, async () => writeFileSync(join(server.dataDir, "check-back-clock-ms"), "200000"));
    expect(theirs.env.OMB_PERSON_TODOS).toBe("0");
    expect(theirs.given).not.toContain("to-dos (data");
    expect((await route({ find: "all" }, theirs.token)).status).toBe(403);
    await theirs.end();
  }, 240_000);

  it("is closed to a goal run's step and a scheduled routine's run", async () => {
    const closed = async (turn: Awaited<ReturnType<typeof heldBy>>) => {
      expect(turn.env.OMB_PERSON_TODOS).toBe("0");
      expect(turn.given).not.toContain("to-dos (data");
      expect(turn.given).not.toContain("person_todos, one list");
      expect((await route(x, turn.token)).status).toBe(403);
      await turn.end();
    };
    await fresh("Goaled");
    await closed(await heldBy(bot.id, () => api("POST", `/api/bots/${bot.id}/messages`, { text: "hold", mode: "goal", threadId: bot.threadId })));
    await fresh("Timed");
    const made = await api("POST", "/api/routines", { name: "Nightly", prompt: "hold", botId: bot.id, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 15 });
    await closed(await heldBy(bot.id, () => api("POST", `/api/routines/${made.body.routine.id}/run`)));
  }, 120_000);

  it("keeps the definition of 2-capture.md §13, without proposed", () => {
    const listed = availableTools(catalogProfileFromEnv({ OMB_PERSON_TODOS: "1" })).find((tool) => tool.name === "person_todos")!;
    const text = (description: string) => ({ type: "string", description });
    expect({ name: listed.name, description: listed.description, inputSchema: listed.inputSchema }).toEqual({
      name: "person_todos",
      description: "Use for what the person must do, did, moved or dropped, or asks is left. Their own to-do list, shared by every bot; not your plan. An item with no id is added; with an id, changed. All of a call is saved or none of it.",
      inputSchema: { type: "object", additionalProperties: false, properties: {
        said: text("Their exact words for it."),
        items: { type: "array", items: { type: "object", additionalProperties: false, properties: {
          id: text('"#12", or a group: today, earlier, late, all.'),
          title: text("Short, in their words, no time."),
          state: { type: "string", enum: ["open", "done", "cancelled", "skipped"] },
          when: text('"Tue 2026-12-22", plus " 09:00" to ring, or "in 20 minutes". "" means no date. May end with an IANA zone. With done: the day it was done.'),
          by: text("Deadline, same form."),
          remind: { type: "array", items: { type: "string" }, description: 'Rings instead of the default one: "-10m", "-1d 09:00", "by -1d 09:00" or a time.' },
          repeat: text('RRULE, or "after 3 days" from done.'),
          under: text('It is a step of this to-do: "#4", or "@1" for item 1 of this call.'),
          list: text("Only a list they named."),
          note: { type: "string" },
          insist: { type: "boolean", description: "Keep ringing until handled; only if asked." },
          once: { type: "boolean", description: "True for a nudge with nothing to tick: 叫我起床." },
          loud: { type: "string", enum: ["full", "banner", "alarm"], description: "alarm: only if it must ring on silent." },
        } } },
        takes_over: text("Id of a reminder-only automation these items replace."),
        find: text("Words, a list, or today, earlier, late, week, all, done."),
        quiet: text('Their wish about your check-ins: "today", "week", "always", "morning", "evening", "evening 21:00", "evening card only", "suggestions", "hide titles", "resume"; about rings: "rings today" or "rings until Sun 2026-12-27".'),
        undo: { type: "boolean", description: "Undo the last change here." },
      } },
    });
  });

  it("is in a one-to-one list only when the harness says so, never in a team's", () => {
    const listed = (env: Record<string, string>) => availableTools(catalogProfileFromEnv(env)).find((tool) => tool.name === "person_todos");
    expect(listed({ OMB_PERSON_TODOS: "1" })).toBeDefined();
    for (const env of [{}, { OMB_PERSON_TODOS: "1", OMB_ROOM: "1" }, { OMB_PERSON_TODOS: "1", OMB_TEAM_PEOPLE: "1" }, { OMB_PERSON_TODOS: "1", OMB_TEAM_BOARD: "1" }] as Array<Record<string, string>>) expect(listed(env)).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(listed({ OMB_PERSON_TODOS: "1" })!.inputSchema))).toBeLessThanOrEqual(2000);
  });
});
