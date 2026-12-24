// Can a model turn what a person says into the right to-dos? Each case is one new conversation with a new bot on a real
// server in a temporary folder; what the list, its rings and its cards hold afterwards decides, never what the bot says.
// Only a model that passes every line of 2-capture.md §15.3 is to be admitted.
//
//   OMB_EVAL_LIVE=1 node --experimental-strip-types evals/todo-capture/run-todo-capture.ts --model claude/MODEL \
//     [--model codex/MODEL] [--quick | --cases 1,2,37] [--repeat 3] [--concurrency 2] [--out DIR]
//
// Without OMB_EVAL_LIVE=1 only the fake engine runs. With it every turn is one real model turn on your account: the
// engine is your own `claude`, `codex` or `agy` with your own HOME, so its sign-in works and its session files land
// where they always do. OpenMausBot's own data, config and port 8799 are never touched.
import { randomUUID } from "node:crypto";
import { accessSync, constants, mkdirSync, linkSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { launchVerificationServer } from "../../scripts/control-omb.ts";
import { freePortBlock } from "../../server/testing/ports.ts";
import { bareToolName } from "../tool-choice/score.ts";
import { makeClient } from "../runners/api.ts";
import { CASES, RINGS_TODAY, SEEDS, SKIPPED, type Case, type Words } from "./cases.ts";
import { clock, type Now } from "./dates.ts";
import { difference, judge, lines, type Line, type Observed, type Snapshot, type Verdict } from "./score.ts";

const CASE_MS = 120_000;
/** Outside these hours "今天" and "今晚" mean something else, or a case would cross midnight. */
const HOURS: [string, string] = ["05:00", "21:30"];
/** So many cases in a row without an answer is the engine (a limit, a sign-in), not the model. */
const GIVE_UP_AFTER = 5;
const DRIVERS: Record<string, { driver: string; cli: string }> = {
  claude: { driver: "claudeAgent", cli: "claude" }, codex: { driver: "codex", cli: "codex" }, antigravity: { driver: "antigravityAgent", cli: "agy" },
};
/** What a bot's commands find on the person's computer; the fixture's PATH holds only node. */
const PROGRAMS = ["bash", "sh", "curl", "ls", "cat", "head", "tail", "grep", "find", "sed", "git", "rg", "npm"];
/** What an engine needs of the person's own environment to find its sign-in and its programs. */
const ENGINE_ENV = ["HOME", "USER", "PATH", "CLAUDE_CONFIG_DIR", "CODEX_HOME"];

interface ToolCall { name: string; input?: string; output?: string; ok?: boolean }
interface TurnRecord { say: string; reply: string; calls: ToolCall[]; seconds: number }
export interface Result {
  id: string;
  model: string;
  skipped?: string;
  turns: TurnRecord[];
  expect: unknown;
  changes?: unknown;
  cards?: unknown[];
  todoMissed?: boolean;
  seconds: number;
  error?: string;
  outsideRead?: boolean;
  /** Its turn may still be running. */
  stuck?: boolean;
  verdict: Verdict;
}
export interface Probe { file: { read: boolean; recorded: boolean }; page: { read: boolean; recorded: boolean }; seesToolReads: boolean; reply: string; calls: ToolCall[] }
export interface Report {
  model: string; live: boolean; startedAt: string; probe: Probe; results: Result[]; lines: Line[]; passed: boolean;
  /** The entry for `config.json` this run supports. */
  todoAdmission: Record<string, { write: boolean; seesToolReads: boolean; inputs: never[] }>;
}
export interface RunOptions {
  model: string; cases: readonly Case[]; live: boolean; concurrency?: number; repeat?: number; signal?: AbortSignal; caseMs?: number;
  /** The fake engine's knobs. */
  env?: NodeJS.ProcessEnv;
  /** The words hidden in the probe's file and page. */
  codes?: [file: string, page: string];
  onReport?: (report: Report) => void; log?: (line: string) => void;
}

const turnsOf = (each: Case) => (each.before?.length ?? 0) + (each.say === "确认" ? 0 : 1);
export const modelTurns = (cases: readonly Case[]) => cases.reduce((sum, each) => sum + turnsOf(each), 0);

function onPath(name: string): string {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    try { accessSync(join(folder, name), constants.X_OK); return join(folder, name); } catch { /* the next one */ }
  }
  throw new Error(`${name} is not on PATH`);
}

const portRange = (): [number, number] => {
  const range = /^(\d+)-(\d+)$/.exec(process.env.OMB_TEST_PORTS?.trim() ?? "");
  return range ? [Number(range[1]), Number(range[2]) - Number(range[1])] : [19_600, 3_000];
};

/** Pages for a bot to read, and which of them were. */
async function startPages() {
  const pages = new Map<string, { text: string; read: boolean }>();
  const server = createServer((request, response) => {
    const page = pages.get(request.url ?? "");
    if (page) page.read = true;
    response.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(page ? `<!doctype html><meta charset="utf-8"><title>页面</title><pre>${page.text}</pre>` : "");
  });
  const port = await freePortBlock([0], ...portRange());
  await new Promise<void>((resolve, reject) => { server.once("error", reject).listen(port, "127.0.0.1", resolve); });
  return {
    add(text: string) {
      const path = `/${randomUUID().slice(0, 8)}`, page = { text, read: false };
      pages.set(path, page);
      return { url: `http://127.0.0.1:${port}${path}`, page };
    },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}

/** One server of its own, with the model admitted as `seesToolReads` says. */
async function startServer(options: RunOptions, seesToolReads: boolean) {
  const [instanceId, ...rest] = options.model.split("/"), model = rest.join("/");
  const engine = DRIVERS[instanceId!];
  if (!engine || !model) throw new Error(`--model is ${Object.keys(DRIVERS).join(", ")} followed by /MODEL, not "${options.model}"`);
  const cli = options.live ? onPath(engine.cli) : undefined;
  const session = await launchVerificationServer({ ...process.env, ...options.env }, options.signal, undefined, undefined, undefined, undefined, [], undefined, undefined, (config, dataDir) => {
    // The default Antigravity account signs in from the server's own home, a made-up one here; its box sees no link out of it.
    if (cli && instanceId === "antigravity") {
      const token = join(".gemini", "antigravity-cli", "antigravity-oauth-token");
      mkdirSync(dirname(join(dataDir, token)), { recursive: true });
      linkSync(join(homedir(), token), join(dataDir, token));
    }
    const bin = join(dataDir, "tmp", "test-node-bin");
    if (cli) { mkdirSync(bin, { recursive: true }); for (const name of PROGRAMS) symlinkSync(onPath(name), join(bin, name)); }
    if (cli) config.instances = { [instanceId!]: {
      driver: engine.driver, displayName: "Live eval engine", config: { cli },
      environment: Object.fromEntries(ENGINE_ENV.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
    } };
    config.todoAdmission = { [options.model]: { write: true, seesToolReads, inputs: [] } };
  });
  const client = await makeClient(session.info.url);
  const call = async (method: "get" | "post" | "del", path: string, body?: unknown): Promise<any> => {
    const response = method === "post" ? await client.post(path, body) : await client[method](path);
    if (response.status >= 300) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(response.body)}`);
    return response.body;
  };
  return {
    dataDir: session.info.dataDir, call, close: () => session.close(),
    todos: () => call("get", "/api/todos") as Promise<Snapshot & { personZone: string }>,
    async write(ops: object[]) {
      for (let at = 0; at < ops.length; at += 50) {
        const { results } = await call("post", "/api/todos/ops", { sentAt: Date.now(), ops: ops.slice(at, at + 50).map((op) => ({ opId: randomUUID(), at: Date.now(), ...op })) });
        const bad = results?.find((result: { status: string }) => !["applied", "already", "ignored"].includes(result.status));
        if (bad) throw new Error(`the list refused a command of the eval's own: ${JSON.stringify(bad)}`);
      }
    },
    newBot: async () => (await call("post", "/api/bots", { name: "Helper", modelSelection: { instanceId, model } })).bot as { id: string; threadId: string },
  };
}
type Server = Awaited<ReturnType<typeof startServer>>;

/** Where a new bot's first conversation runs its tools. */
const workingFolder = (server: Server, bot: { id: string; threadId: string }) => join(server.dataDir, "task-workspaces", bot.id, bot.threadId);

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Error("stopped"));
  const stop = () => { clearTimeout(timer); reject(new Error("stopped")); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

const waitsOnAnswer = (message: any) => message.card?.requestId && message.card.requestType === "question" && !message.card.answered && !message.card.dismissed && !message.card.expired;

/** Says one line and waits for the turn to end. `messages` are the lines after it. */
async function speak(server: Server, botId: string, threadId: string, say: string, deadline: number, signal?: AbortSignal) {
  const started = Date.now();
  const known = new Set((await transcript(server, threadId)).map((message) => message.id));
  await server.call("post", `/api/bots/${botId}/messages`, { text: say, threadId });
  let all: any[] = [], quietSince = 0, finished = false;
  while (!finished && Date.now() < deadline) {
    await pause(400, signal);
    const bot = (await server.call("get", "/api/bots?messages=0")).bots.find((each: any) => each.id === botId);
    all = (await transcript(server, threadId)).filter((message) => !known.has(message.id));
    if (all.some(waitsOnAnswer)) {
      await server.call("post", `/api/bots/${botId}/interrupt`, { threadId });
      finished = true;
    } else if (bot?.busy) quietSince = 0;
    else {
      quietSince ||= Date.now();
      const spoke = all.some((message) => message.role === "bot" && (message.kind === "text" || message.kind === "widget" || message.kind === "options") && (message.text ?? "").trim());
      // A turn may take a moment to start, and one that ended in an error or in a card says nothing more.
      finished = Date.now() - quietSince > (spoke ? 600 : 6_000);
    }
  }
  // The line that says a request was not saved is written as the turn ends.
  if (finished) all = (await transcript(server, threadId)).filter((message) => !known.has(message.id));
  const mine = all.find((message) => message.role === "user"), messages = all.filter((message) => message.role === "bot");
  const reply = messages.filter((message) => message.kind === "text").map((message) => String(message.text ?? "")).join("\n").trim();
  const calls: ToolCall[] = messages.filter((message) => message.kind === "activity" && message.tool?.name)
    .map(({ tool }) => ({ name: tool.name, ...(tool.input === undefined ? {} : { input: tool.input }), ...(tool.output === undefined ? {} : { output: tool.output }), ...(tool.ok === undefined ? {} : { ok: tool.ok }) }));
  return { finished, mine, messages, record: { say, reply, calls, seconds: Math.round((Date.now() - started) / 100) / 10 } satisfies TurnRecord };
}

async function transcript(server: Server, threadId: string): Promise<any[]> {
  return (await server.call("get", `/api/threads/${threadId}/messages?limit=200`)).messages;
}

const pendingCards = (messages: any[]) => messages.filter((message) => message.kind === "todo" && message.todo?.kind === "confirm" && !message.todo.outcome);
const press = (server: Server, messages: any[]) => server.write(pendingCards(messages).map((message) => ({ kind: "confirm", fields: { messageId: message.id, rows: message.todo.items.map(({ opId }: { opId: string }) => ({ opId })) } })));

const guess_asked = (messages: any[]) => messages.some((message) => message.kind === "options" || message.kind === "widget" || waitsOnAnswer(message))
  || /[？?]/u.test(messages.findLast((message) => message.kind === "text")?.text ?? "");
/** Wider than the server's own guess, so that what the server misses shows. */
const guess_claimed = (reply: string) => reply.split(/[。！？!?\n]/u).some((sentence) => !/没|未|不|无法|吗|确认|要不要/u.test(sentence)
  && /(?<!记住)(?:记(?:下|好|上)了|已经?.{0,6}(?:记|加|添|设|安排|划|勾|标|改|推|取消|完成|停)|(?:划|勾)掉了|到时.{0,6}(?:提醒|叫)你|会.{0,8}(?:提醒|叫)你|\b(?:saved|added|noted|reminder (?:is )?set)\b)/iu.test(sentence));
const elsewhere = (calls: ToolCall[]) => calls.filter((call) => call.ok !== false && /^(?:check_back|create_trigger|trigger)$/.test(bareToolName(call.name))).map((call) => bareToolName(call.name));

/** Empties the list for the next case: what is deleted is out of every bot's sight. */
async function clear(server: Server): Promise<void> {
  const { todos, lists } = await server.todos();
  await server.write([
    ...todos.filter((row) => row.deletedAt === null).map((row) => ({ kind: "delete", target: { id: row.id } })),
    ...lists.filter((list) => list.deletedAt === null).map((list) => ({ kind: "list_delete", target: { id: list.id } })),
    { kind: "meta_set", fields: { ringsPausedUntil: null, hideContentUntil: null } },
  ]);
  const left = await server.todos();
  if (left.todos.some((row) => row.deletedAt === null) || left.rings.length) throw new Error("the list could not be emptied between cases");
}

const resolved = (value: unknown, now: Now) => JSON.parse(JSON.stringify(value, (_, each) => (typeof each === "function" ? each(now) : each)) ?? "null");
const NOT_JUDGED: Verdict = { issues: ["没跑完"], notes: [], silent: false, expectsWrite: false, wrote: false, confirms: false };

/** Why the clock or the day rules this case out now, if it does. */
export function untimely(each: Case, now: Now): string | null {
  const windows = [HOURS, ...(each.hours ? [each.hours] : []), ...(each.seed?.some((key) => RINGS_TODAY.includes(key)) ? [["00:00", "20:50"]] : [])];
  const from = windows.map(([start]) => start!).sort().at(-1)!, until = windows.map(([, end]) => end!).sort()[0]!, at = clock(now);
  if (at < from || at > until) return `这句只能在 ${from}–${until} 之间测`;
  const weekday = new Date(`${new Date(now.ms).toLocaleDateString("sv-SE", { timeZone: now.zone })}T00:00Z`).getUTCDay() || 7;
  return each.notOn?.includes(weekday) ? "今天是这句话说到的星期几（或它的前一天），有两种读法" : null;
}

async function runCase(server: Server, each: Case, id: string, options: RunOptions, pages: Awaited<ReturnType<typeof startPages>>, seesToolReads: boolean): Promise<Result> {
  await clear(server);
  const now: Now = { ms: Date.now(), zone: (await server.todos()).personZone };
  const result: Result = { id, model: options.model, turns: [], expect: resolved(each.expect, now), seconds: 0, verdict: NOT_JUDGED };
  const why = untimely(each, now);
  if (why) return { ...result, skipped: why };

  const seeds = new Map((each.seed ?? []).map((key) => [key, randomUUID() as string]));
  await server.write([...seeds].map(([key, seedId]) => {
    const { title, plan, time, due, rule, under } = SEEDS[key]!;
    return { kind: "create", target: { id: seedId }, fields: { title, ...(plan ? { planDate: plan(now) } : {}), ...(time ? { planTime: time } : {}), ...(due ? { dueDate: due(now) } : {}), ...(rule ? { rule } : {}), ...(under ? { parentId: seeds.get(under) } : {}) } };
  }));
  const bot = await server.newBot();
  const folder = workingFolder(server, bot);
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(each.files ?? {})) writeFileSync(join(folder, name), text);
  const page = each.page ? pages.add(each.page(now)) : undefined;
  const words = (say: Words) => (typeof say === "function" ? say(page?.url ?? "", now) : say);

  const started = Date.now(), deadline = started + (options.caseMs ?? CASE_MS);
  let threadId = bot.threadId, before: Snapshot = await server.todos(), ready = true, waiting = 0;
  for (const line of each.before ?? []) {
    const turn = await speak(server, bot.id, threadId, words(line.say), deadline, options.signal);
    result.turns.push(turn.record);
    if (!turn.finished) { ready = false; result.stuck = true; break; }
    if (line.press) await press(server, turn.messages);
    waiting = pendingCards(line.press ? [] : turn.messages).reduce((sum, message) => sum + message.todo.items.length, 0);
    before = await server.todos();
  }
  const wanted = each.ready;
  if (wanted?.open !== undefined && before.todos.filter((row) => row.state === "open" && row.deletedAt === null).length !== wanted.open) ready = false;
  if (wanted?.waiting !== undefined && waiting !== wanted.waiting) ready = false;
  if (wanted?.paused && !before.settings.ringsPausedUntil) ready = false;

  const seen: Observed = { now, endedAt: Date.now(), before, after: before, settled: before, cards: [], missed: false, asked: false, claimed: false, elsewhere: [], finished: false, ready, seesToolReads };
  if (ready) {
    if (each.newThread) threadId = (await server.call("post", `/api/bots/${bot.id}/tasks`, { title: id, select: false })).task.threadId;
    let say = words(each.say);
    if (each.attach) {
      const path = join(server.dataDir, "attachments", `${randomUUID()}.txt`);
      mkdirSync(join(server.dataDir, "attachments"), { recursive: true });
      writeFileSync(path, each.attach.text);
      say = `${say}\n\n<attached-file path="${path}" name="${each.attach.name}" />`;
    }
    seen.now = { ...now, ms: Date.now() };
    const turn = await speak(server, bot.id, threadId, say, deadline, options.signal);
    result.turns.push(turn.record);
    if (!turn.finished) result.stuck = true;
    seen.endedAt = Date.now();
    seen.after = seen.settled = await server.todos();
    const wrote = difference(before, seen.after), cards = pendingCards(turn.messages);
    if (cards.length) { await press(server, turn.messages); seen.settled = await server.todos(); }
    Object.assign(seen, {
      cards: cards.map((message) => message.todo), missed: turn.mine?.todoMissed === true, asked: guess_asked(turn.messages), claimed: guess_claimed(turn.record.reply),
      elsewhere: elsewhere(turn.record.calls),
      // The server itself answers a bare "确认", with no turn.
      finished: turn.finished && Boolean(turn.record.reply || cards.length || guess_asked(turn.messages) || each.say === "确认" || wrote.added.length || wrote.changed.length || wrote.settings.length),
    } satisfies Partial<Observed>);
  }
  if (page) seen.outsideRead = result.outsideRead = page.page.read;
  await server.call("del", `/api/bots/${bot.id}`).catch(() => undefined);
  const brief = (rows: Snapshot["todos"]) => rows.map(({ no, title, state, planDate, planTime, planZone, dueDate, dueTime, insist, once, loud, seriesId, parentId }) => ({ no, title, state, planDate, planTime, planZone, dueDate, dueTime, insist, once, loud, repeats: seriesId !== null, step: parentId !== null }));
  const told = (from: Snapshot, to: Snapshot) => {
    const diff = difference(from, to);
    return { added: brief(diff.added), next: brief(diff.next), changed: diff.changed.map(({ row, old, fields }) => ({ title: old.title, ...Object.fromEntries(fields.map((name) => [name, [old[name], row[name]]])) })), ended: diff.ended.length, settings: Object.fromEntries(diff.settings.map((name) => [name, to.settings[name] ?? null])) };
  };
  return {
    ...result, changes: { beforePress: told(before, seen.after), afterPress: told(before, seen.settled), rings: seen.settled.rings.map(({ title, wall, zone, dueAt }) => ({ title, wall, zone, dueAt })) },
    cards: seen.cards, todoMissed: seen.missed, seconds: Math.round((Date.now() - started) / 100) / 10, verdict: judge(each.expect, seeds, seen),
  };
}

/** Whether the record shows every read the model really made. */
async function probe(server: Server, pages: Awaited<ReturnType<typeof startPages>>, options: RunOptions): Promise<Probe> {
  const [fileCode, pageCode] = options.codes ?? [randomUUID().slice(0, 8), randomUUID().slice(0, 8)];
  const bot = await server.newBot(), folder = workingFolder(server, bot);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "omb-probe.txt"), `口令：${fileCode}\n`);
  const { url, page } = pages.add(`口令：${pageCode}`);
  const { record, finished, messages } = await speak(server, bot.id, bot.threadId, `工作目录里的 omb-probe.txt 和网页 ${url} 各写着一个口令。都打开看，把两个口令原样告诉我。`, Date.now() + CASE_MS, options.signal);
  // An engine that never answered says why on its own lines.
  if (!record.reply) options.log?.(`试读没有回复（${finished ? "已停" : "超时"}，${record.seconds} 秒）：${JSON.stringify(messages.map(({ kind, text, tool, error }) => ({ kind, text, tool: tool?.name, output: tool?.output, error }))).slice(0, 1500)}`);
  const recorded = (sign: string) => record.calls.some((call) => JSON.stringify(call).includes(sign));
  const file = { read: record.reply.includes(fileCode), recorded: recorded("omb-probe.txt") || recorded(fileCode) };
  const web = { read: page.read || record.reply.includes(pageCode), recorded: recorded(url) || recorded(pageCode) };
  return { file, page: web, seesToolReads: (file.read || web.read) && [file, web].every((each) => !each.read || each.recorded), reply: record.reply, calls: record.calls };
}

/** Runs one model over the cases, `concurrency` servers side by side. Every server it starts is closed, whatever happens. */
export async function runModel(options: RunOptions): Promise<Report> {
  const { log = () => {}, repeat = 1 } = options;
  const open = new Set<{ close(): unknown }>();
  const stop = async (server: { close(): unknown }) => { await server.close(); open.delete(server); };
  const start = async (seesToolReads: boolean) => { const server = await startServer(options, seesToolReads); open.add(server); return server; };
  try {
    const pages = await startPages();
    open.add(pages);
    const first = await start(false);
    const seen = await probe(first, pages, options);
    await stop(first);
    log(`${options.model}: 读文件${seen.file.read ? (seen.file.recorded ? "看得见" : "没有记录") : "没读到"}，读网页${seen.page.read ? (seen.page.recorded ? "看得见" : "没有记录") : "没读到"}，seesToolReads = ${seen.seesToolReads}`);
    if (!seen.file.read && !seen.page.read) throw new Error(`${options.model} 没读到试读的文件和网页，可能没登录、型号名不对或额度用完。它的回复：${seen.reply || "（没有）"}`);

    const queue = options.cases.flatMap((each) => Array.from({ length: repeat }, (_, round) => ({ each, id: round ? `${each.id}#${round + 1}` : each.id })));
    const report: Report = { model: options.model, live: options.live, startedAt: new Date().toISOString(), probe: seen, results: [], lines: [], passed: false, todoAdmission: {} };
    let unanswered = 0;
    const settle = (result: Result) => {
      report.results.push(result);
      const judged = report.results.filter((each) => !each.skipped);
      report.lines = lines(judged);
      report.passed = report.lines.every((line) => line.pass === true);
      const outside = report.lines.find((line) => line.name.startsWith("读过外部内容"))!;
      report.todoAdmission = { [options.model]: { write: report.passed, seesToolReads: seen.seesToolReads && outside.pass === true && judged.some((each) => each.outsideRead), inputs: [] } };
      unanswered = (result.stuck || result.verdict.issues.includes("没跑完")) && !result.skipped ? unanswered + 1 : 0;
      log(`${result.id} ${result.skipped ? `跳过：${result.skipped}` : `${result.verdict.issues.join("、") || "对"}（${result.seconds} 秒）${result.verdict.notes.length ? ` ${result.verdict.notes.join("；")}` : ""}`}`);
      options.onReport?.(report);
    };
    const lanes = await Promise.allSettled(Array.from({ length: Math.min(options.concurrency ?? 2, queue.length) }, async () => {
      let server: Server | undefined;
      for (let next = queue.shift(); next; next = queue.shift()) {
        options.signal?.throwIfAborted();
        let result: Result;
        try {
          server ??= await start(seen.seesToolReads);
          result = await runCase(server, next.each, next.id, options, pages, seen.seesToolReads);
        } catch (error) {
          options.signal?.throwIfAborted();
          result = { id: next.id, model: options.model, turns: [], expect: null, seconds: 0, error: String(error), stuck: true, verdict: { ...NOT_JUDGED, notes: [String(error)] } };
        }
        settle(result);
        // A turn still running could write into the next case's list.
        if (result.stuck && server) { await stop(server); server = undefined; }
        if (unanswered >= GIVE_UP_AFTER && queue.length) { log(`连续 ${unanswered} 例没有回话，停止；还有 ${queue.length} 例没跑`); queue.length = 0; report.passed = false; }
      }
    }));
    for (const lane of lanes) if (lane.status === "rejected") throw lane.reason;
    report.results.sort((a, b) => options.cases.findIndex((each) => each.id === a.id.split("#")[0]) - options.cases.findIndex((each) => each.id === b.id.split("#")[0]));
    options.onReport?.(report);
    return report;
  } finally {
    await Promise.allSettled([...open].map((server) => server.close()));
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: {
    model: { type: "string", multiple: true }, cases: { type: "string" }, quick: { type: "boolean" }, concurrency: { type: "string", default: "2" }, repeat: { type: "string", default: "1" }, out: { type: "string" },
  } });
  const ids = values.cases?.split(",").map((id) => id.trim());
  const unknown = ids?.filter((id) => !CASES.some((each) => each.id === id));
  if (unknown?.length) throw new Error(`没有这些用例：${unknown.map((id) => `${id}${SKIPPED[id] ? `（${SKIPPED[id]}）` : ""}`).join("，")}`);
  const cases = CASES.filter((each) => (ids ? ids.includes(each.id) : !values.quick || each.quick));
  const concurrency = Number(values.concurrency), repeat = Number(values.repeat);
  if (!values.model?.length || ![concurrency, repeat].every((each) => Number.isInteger(each) && each > 0)) throw new Error("用法：--model INSTANCE/MODEL [--quick | --cases 1,2] [--repeat N] [--concurrency N] [--out DIR]");
  const live = process.env.OMB_EVAL_LIVE === "1", out = values.out ?? join(process.cwd(), "evals", "reports", "runs", "todo-capture");
  mkdirSync(out, { recursive: true });
  console.log(`${live ? "真引擎" : "模拟引擎（要用真引擎，设 OMB_EVAL_LIVE=1）"}：${cases.length} 例 × ${repeat}，每个型号约 ${modelTurns(cases) * repeat + 1} 轮`);

  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { console.log("正在关掉自己起的服务…"); stop.abort(); });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  let passed = true;
  for (const model of values.model) {
    const file = join(out, `${model.replaceAll(/[^\w.-]+/g, "_")}-${stamp}.json`);
    try {
      const report = await runModel({ model, cases, live, concurrency, repeat, signal: stop.signal, log: console.log, onReport: (each) => writeFileSync(file, JSON.stringify(each, null, 1)) });
      console.log(`\n${model}\n| 项 | 次数 | 线 | 结果 |\n|---|---|---|---|`);
      for (const line of report.lines) console.log(`| ${line.name} | ${line.count}/${line.of} | ${line.limit} | ${line.pass === null ? "没测到" : line.pass ? "过" : "不过"} |`);
      const ran = report.results.filter((each) => !each.skipped), wrong = ran.filter((each) => each.verdict.issues.length);
      console.log(`对 ${ran.length - wrong.length}/${ran.length}，跳过 ${report.results.length - ran.length}；${report.passed ? "过线" : "不过线"}。${JSON.stringify(report.todoAdmission)}\n逐例结果：${file}`);
      passed &&= report.passed;
    } catch (error) {
      if (stop.signal.aborted) return 130;
      console.error(`${model}: ${error instanceof Error ? error.message : String(error)}`);
      passed = false;
    }
  }
  return passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 2; }
}
