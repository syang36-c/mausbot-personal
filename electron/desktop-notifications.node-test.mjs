import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

import {
  installDesktopNotifications, parseNotificationOutcome, readWindowsNotificationsOff, refusedBySystem, SETTINGS_URL, systemNotificationState,
} from "./desktop-notifications.mjs";

const CLOUD = "https://studio.example.com", COMPUTER = "http://127.0.0.1:8799";
const NOTE = { title: "Scout resumed", body: "Results in", tag: "openmausbot:scout", botId: "scout", threadId: "work-thread" };

const POPUPS = "userData/reminder-popups.json";

function world({ shown = CLOUD, supported = true, mayNotify = true, picture = async () => null, platform = "darwin", saved = null, windowsOff = async () => null, answer = "show", error = "refused", files = new Map(), computer = COMPUTER, renames = true } = {}) {
  const banners = [], log = [], popups = [];
  class Banner extends EventEmitter {
    closed = false;
    constructor(options) { super(); this.options = options; banners.push(this); }
    show() { log.push("show"); if (this.options.title === "Test" && answer) this.emit(answer, ...(answer === "failed" ? [{}, error] : [])); }
    close() { this.closed = true; this.emit("close"); }
    static isSupported() { return supported; }
  }
  const at = { shown, now: 1_000, profile: null };
  const mainFrame = { url: `${shown}/` };
  const webContents = {
    mainFrame, isLoadingMainFrame: () => at.shown === null, getURL: () => `${at.shown}/somewhere`,
    send: (channel, target) => { assert.equal(channel, "desktop-notifications:open"); log.push(`open ${target.botId}/${target.threadId}`); },
  };
  const handlers = new Map();
  const asked = [], opened = [], logged = [];
  if (saved !== null) files.set("state.json", saved);
  const installed = installDesktopNotifications({
    ipcMain: { handle: (channel, run) => { handlers.set(channel, run); } },
    Notification: Banner,
    nativeImage: { createFromBuffer: (buffer) => ({ isEmpty: () => buffer.length === 0, bytes: buffer.length }) },
    fetch: async (url) => { asked.push(url); const body = await picture(url); return { ok: body !== null, arrayBuffer: async () => new TextEncoder().encode(body ?? "").buffer }; },
    window: () => ({ isDestroyed: () => false, webContents }), mayNotify: () => mayNotify,
    popups: { add: (reminder) => popups.push(reminder), drop: (id) => log.push(`drop ${id}`) }, localOrigin: () => computer, reveal: () => log.push("reveal"), openPlace: (origin, profile) => log.push(`place ${origin}${profile ? ` ${profile}` : ""}`), profile: () => at.profile, now: () => at.now,
    platform, windowsOff, openExternal: (url) => opened.push(url), stateFile: () => "state.json",
    fs: { readFileSync: (file) => { if (!files.has(file)) throw new Error("ENOENT"); return files.get(file); }, writeFileSync: (file, text) => files.set(file, text), renameSync: (from, to) => { if (!renames) throw new Error("EPERM"); files.set(to, files.get(from)); files.delete(from); }, rmSync: (file) => files.delete(file), mkdirSync: () => {} },
    popupFile: () => POPUPS, log: (line) => logged.push(line),
  });
  const fromPage = { sender: webContents, senderFrame: mainFrame };
  const call = (channel, ...args) => handlers.get(`desktop-notifications:${channel}`)(...args);
  return {
    ...installed, at, banners, log, popups, asked, opened, logged, files, fromPage, webContents,
    show: (note = NOTE, event = fromPage) => call("show", event, note),
    status: (event = fromPage) => call("status", event),
    test: (event = fromPage) => call("test", event, { title: "Test", body: "It works" }),
    openSettings: (event = fromPage) => call("open-settings", event),
    dismiss: (ids, event = fromPage) => call("dismiss", event, ids),
  };
}

test("a click with the place on screen raises the window and opens the thread", async () => {
  const w = world();
  assert.equal(await w.show(), true);
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["show", "reveal", "open scout/work-thread"]);
});

test("a click after the page reloaded still lands: main holds the banner, not the page that asked", async () => {
  const w = world();
  await w.show();
  w.at.shown = null;
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["show", "reveal"], "still loading: nothing is sent to a page on its way out, and the load is left alone");
  w.at.shown = CLOUD;
  w.arrived();
  assert.deepEqual(w.log, ["show", "reveal", "open scout/work-thread"]);
});

test("a click while another place loads asks for the banner's place once that page is up", async () => {
  const w = world();
  await w.show();
  w.at.shown = null;
  w.banners[0].emit("click");
  w.at.shown = COMPUTER;
  w.arrived();
  w.arrived();
  assert.deepEqual(w.log, ["show", "reveal", `place ${CLOUD}`]);
  w.at.shown = CLOUD;
  w.arrived();
  assert.equal(w.log.at(-1), "open scout/work-thread");
});

test("a click with another place on screen opens that place, then the thread there, and never tells the other page", async () => {
  const w = world();
  await w.show();
  w.at.shown = COMPUTER;
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["show", "reveal", `place ${CLOUD}`]);
  w.arrived();
  assert.equal(w.log.includes("open scout/work-thread"), false, "this computer's page has no such thread");
  w.at.shown = CLOUD;
  w.arrived();
  assert.equal(w.log.at(-1), "open scout/work-thread");
  w.arrived();
  assert.equal(w.log.filter((line) => line === "open scout/work-thread").length, 1, "once");
});

test("a place that took too long does not jump to an old banner's thread when opened later", async () => {
  const w = world();
  await w.show();
  w.at.shown = COMPUTER;
  w.banners[0].emit("click");
  w.at.now += 2 * 60_000 + 1;
  w.at.shown = CLOUD;
  w.arrived();
  assert.equal(w.log.some((line) => line.startsWith("open ")), false);
});

test("a later click replaces the one still waiting for its place", async () => {
  const w = world();
  await w.show();
  await w.show({ ...NOTE, tag: "openmausbot:atlas", botId: "atlas", threadId: "atlas-thread" });
  w.at.shown = COMPUTER;
  w.banners[0].emit("click");
  w.banners[1].emit("click");
  w.at.shown = CLOUD;
  w.arrived();
  assert.deepEqual(w.log.filter((line) => line.startsWith("open ")), ["open atlas/atlas-thread"]);
});

test("only the window's own page may ask, in its main frame, and only where it may notify", async () => {
  const w = world();
  assert.equal(await w.show(NOTE, { sender: {}, senderFrame: w.webContents.mainFrame }), false, "the rail or a viewer");
  assert.equal(await w.show(NOTE, { sender: w.webContents, senderFrame: { url: `${CLOUD}/frame` } }), false, "a frame inside the page");
  assert.equal(w.banners.length, 0);
  const refused = world({ mayNotify: false });
  assert.equal(await refused.show(), false, "a place the permission rule refuses");
  assert.equal(refused.banners.length, 0);
});

test("with no system support the page is told, and shows its own", async () => {
  const w = world({ supported: false });
  assert.equal(await w.show(), false);
  assert.equal(w.banners.length, 0);
});

test("refuses a note that names no thread to open", async () => {
  const w = world();
  for (const note of [null, "text", { ...NOTE, threadId: "../../etc" }, { ...NOTE, botId: "" }, { ...NOTE, title: "" }]) assert.equal(await w.show(note), false);
  assert.equal(w.banners.length, 0);
});

test("a banner that waits on the person never times out; any other goes by itself", async () => {
  const w = world();
  await w.show({ ...NOTE, sticky: true });
  await w.show({ ...NOTE, tag: "openmausbot:other", threadId: "other-thread" });
  assert.deepEqual(w.banners.map((banner) => banner.options.timeoutType), ["never", undefined]);
});

test("a page's reminder also pops up over the screen; answering takes its banner down, a click on the banner takes the popup down", async () => {
  const w = world();
  await w.show();
  assert.equal(w.popups.length, 0, "any other banner only");
  await w.show({ ...NOTE, tag: "r", id: "reminder-1", popup: true });
  await w.show({ ...NOTE, tag: "r2", id: "reminder-2", popup: true });
  assert.deepEqual(w.popups.map(({ id, title, body }) => [id, title, body]), [["reminder-1", NOTE.title, NOTE.body], ["reminder-2", NOTE.title, NOTE.body]]);
  w.log.length = 0;
  w.popups[0].answered(false);
  assert.deepEqual([w.banners.map((banner) => banner.closed), w.log], [[false, true, false], []]);
  w.banners[2].emit("click");
  assert.deepEqual(w.log, ["drop reminder-2", "reveal", "open scout/work-thread"]);
});

test("the server's own reminder pops up with no page asking, and opens its conversation on this computer", () => {
  const w = world();
  assert.equal(w.receive({ type: "other" }), false);
  assert.equal(w.receive({ type: "reminder", reminder: { id: "1", title: "Scout", body: "Water", botId: "../x", threadId: "t" } }), true);
  assert.equal(w.popups.length, 0);
  assert.equal(w.receive({ type: "reminder", reminder: { id: "1", title: "Scout", body: "Water", botId: "scout", threadId: "t-1" } }), true);
  assert.equal(w.popups[0].id, "reminder-1");
  w.popups[0].answered(true);
  assert.deepEqual(w.log, ["reveal", `place ${COMPUTER}`]);
});

test("reading a notification takes down its banner in that place only, and only its own page may ask", async () => {
  const w = world();
  await w.show({ ...NOTE, id: "n-1" });
  await w.show({ ...NOTE, tag: "openmausbot:other", id: "n-2" });
  w.at.profile = "work";
  await w.show({ ...NOTE, id: "n-1" });
  assert.equal(await w.dismiss(["n-1"], { sender: {}, senderFrame: w.fromPage.senderFrame }), false);
  assert.deepEqual(w.banners.map((banner) => banner.closed), [false, false, false]);
  assert.equal(await w.dismiss(["n-1"]), true);
  assert.deepEqual(w.banners.map((banner) => banner.closed), [false, false, true]);
  w.at.profile = null;
  await w.dismiss(["n-1"]);
  assert.deepEqual(w.banners.map((banner) => banner.closed), [true, false, true]);
});

test("a notification read while its picture loads shows no banner", async () => {
  let loaded;
  const w = world({ picture: () => new Promise((resolve) => { loaded = resolve; }) });
  const shown = w.show({ ...NOTE, id: "n-1", picture: "/avatar.png" });
  await w.dismiss(["n-1"]);
  loaded("png");
  assert.equal(await shown, true);
  assert.equal(w.banners.length, 0);
});

test("one banner per tag, as a page's tag does; the one replaced no longer opens anything", async () => {
  const w = world();
  await w.show();
  await w.show({ ...NOTE, threadId: "newer-thread" });
  assert.equal(w.banners[0].closed, true);
  assert.equal(w.banners[1].closed, false);
  w.banners[1].emit("click");
  assert.equal(w.log.at(-1), "open scout/newer-thread");
});

test("the same bot and thread id in two places are two banners, and each click opens its own place", async () => {
  const w = world({ shown: COMPUTER });
  await w.show();
  w.at.shown = CLOUD;
  w.webContents.mainFrame.url = `${CLOUD}/`;
  await w.show();
  assert.deepEqual(w.banners.map((banner) => banner.closed), [false, false], "one place's banner never replaces the other's");
  w.log.length = 0;
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["reveal", `place ${COMPUTER}`]);
  w.at.shown = COMPUTER;
  w.arrived();
  assert.deepEqual(w.log.slice(2), ["open scout/work-thread"]);
  w.log.length = 0;
  w.banners[1].emit("click");
  assert.deepEqual(w.log, ["reveal", `place ${CLOUD}`]);
});

test("two workspaces of this computer share an origin and are still two places: a click opens the banner's own", async () => {
  const w = world({ shown: COMPUTER });
  w.at.profile = "work";
  await w.show();
  w.at.profile = "home";
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["show", "reveal", `place ${COMPUTER} work`], "the other workspace's page is never told");
  w.arrived();
  assert.equal(w.log.some((line) => line.startsWith("open")), false);
  w.at.profile = "work";
  w.arrived();
  assert.equal(w.log.at(-1), "open scout/work-thread");
  const tagged = world({ shown: COMPUTER });
  tagged.at.profile = "work";
  await tagged.show();
  tagged.at.profile = "home";
  await tagged.show();
  tagged.at.profile = "work";
  await tagged.show();
  assert.deepEqual(tagged.banners.map((banner) => banner.closed), [true, false, false], "a banner is replaced only within its own workspace");
});

test("a bot's picture comes only from the page's own origin, and a failed one still shows the banner", async () => {
  const w = world({ picture: async (url) => { if (url.includes("broken")) throw new Error("nope"); return url.includes("missing") ? null : "png-bytes"; } });
  await w.show({ ...NOTE, picture: "/api/attachments/face.png" });
  assert.equal(w.banners[0].options.icon.bytes, "png-bytes".length);
  assert.deepEqual(w.asked, [`${CLOUD}/api/attachments/face.png`]);
  await w.show({ ...NOTE, tag: "a", picture: "https://elsewhere.example.com/track.png" });
  assert.equal(w.asked.length, 1, "never fetches another origin");
  assert.equal(w.banners[1].options.icon, undefined);
  for (const [tag, picture] of [["b", "/broken.png"], ["c", "/missing.png"]]) {
    assert.equal(await w.show({ ...NOTE, tag, picture }), true);
    assert.equal(w.banners.at(-1).options.icon, undefined);
  }
});

test("main opens a thread only from the window's own load, and a page gets the bridge whatever server it comes from", () => {
  const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
  assert.match(source("./main.mjs"), /did-stop-loading", \(\) => \{[^}]*desktopNotifications\.arrived\(\)/);
  assert.match(source("./preload.cjs"), /const REMOTE_SAFE = new Set\(\[[^\]]*"desktopNotifications"/);
});

test("the bridge asks main, and holds a click that comes back before the page has listened", async () => {
  const require = createRequire(import.meta.url);
  const channels = new Map(), invoked = [];
  let api = null;
  const electron = require.resolve("electron");
  const held = require.cache[electron];
  require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
    ipcRenderer: { on: (channel, run) => channels.set(channel, run), removeListener: () => undefined, invoke: async (...args) => { invoked.push(args); return true; }, send: () => undefined, sendSync: () => undefined },
    contextBridge: { exposeInMainWorld: (_name, exposed) => { api = exposed; } }, webUtils: { getPathForFile: () => "" },
  } };
  const preload = require.resolve("./preload.cjs");
  delete require.cache[preload];
  try { require(preload); } finally { if (held) require.cache[electron] = held; else delete require.cache[electron]; delete require.cache[preload]; }
  assert.equal(await api.desktopNotifications.show(NOTE), true);
  assert.deepEqual(invoked.at(-1), ["desktop-notifications:show", NOTE]);
  const target = { botId: "scout", threadId: "work-thread" };
  channels.get("desktop-notifications:open")({}, target);
  const heard = [];
  const stop = api.desktopNotifications.onOpen((seen) => heard.push(seen));
  assert.deepEqual(heard, [target]);
  channels.get("desktop-notifications:open")({}, { botId: "atlas", threadId: "next" });
  assert.equal(heard.length, 2);
  stop();
});

test("a note with a knowledge-base page opens that page; a bad path shows nothing; no path keeps the thread", async () => {
  const w = world();
  const sent = [];
  w.webContents.send = (_channel, target) => { sent.push(target); };
  assert.equal(await w.show({ ...NOTE, botId: "b1", threadId: "t1", kbPath: "wiki/a.md" }), true);
  w.banners[0].emit("click");
  assert.deepEqual(sent, [{ kbPath: "wiki/a.md" }]);
  for (const kbPath of ["../x", "wiki/../x.md", "/etc/passwd", "notes/a.md"]) assert.equal(await w.show({ ...NOTE, botId: "b1", threadId: "t1", kbPath }), false, kbPath);
  assert.equal(w.banners.length, 1);
  // A title's ellipsis is part of a name, not a step up.
  assert.equal(await w.show({ ...NOTE, botId: "b1", threadId: "t1", kbPath: "wiki/如何看待...的讨论.md" }), true);
  for (const kbPath of [undefined, null, ""]) {
    const before = w.banners.length;
    assert.equal(await w.show({ ...NOTE, botId: "b1", threadId: "t1", kbPath }), true);
    w.banners[before].emit("click");
    assert.deepEqual(sent.at(-1), { botId: "b1", threadId: "t1" });
  }
});

test("a click on a capture that failed before it had a conversation carries its error to the page", async () => {
  const w = world();
  let sent;
  w.webContents.send = (_channel, target) => { sent = target; };
  const note = { title: "Couldn't save “A”", body: "boom", tag: "kb:c1", capture: { id: "c1", title: "A", body: "boom" } };
  assert.equal(await w.show(note), true);
  w.banners[0].emit("click");
  assert.deepEqual(sent, { capture: { id: "c1", title: "A", body: "boom" } });
  assert.equal(await w.show({ title: "x", body: "", capture: { id: "bad id", title: "", body: "" } }), false);
});

test("the system's state: only what a banner's show or failed said, and macOS before its question is not yet asked", () => {
  const base = { supported: true, platform: "darwin", last: null, refusedThisRun: false, windowsOff: null };
  assert.equal(systemNotificationState(base), "unasked");
  assert.equal(systemNotificationState({ ...base, refusedThisRun: true }), "asking");
  assert.equal(systemNotificationState({ ...base, last: "shown" }), "on");
  assert.equal(systemNotificationState({ ...base, last: "failed" }), "blocked");
  assert.equal(systemNotificationState({ ...base, supported: false, last: "shown" }), "unsupported");
  assert.equal(systemNotificationState({ ...base, platform: "win32" }), "on", "Windows asks nobody: on unless its settings say off");
  assert.equal(systemNotificationState({ ...base, platform: "win32", windowsOff: true, last: "shown" }), "blocked");
  assert.equal(systemNotificationState({ ...base, platform: "linux" }), "on");
  assert.equal(systemNotificationState({ ...base, platform: "linux", last: "failed" }), "blocked");
});

test("the last answer is read back only in its own shape", () => {
  assert.equal(parseNotificationOutcome('{"v":1,"last":"shown"}'), "shown");
  assert.equal(parseNotificationOutcome('{"v":1,"last":"failed"}'), "failed");
  assert.equal(parseNotificationOutcome('{"v":2,"last":"shown"}'), null);
  assert.equal(parseNotificationOutcome('{"v":1,"last":"maybe"}'), null);
  assert.equal(parseNotificationOutcome("not json"), null);
});

test("Windows' switch for all notifications is read from the registry, and anything unreadable is unknown", async () => {
  const reg = (error, stdout) => (command, args, options, done) => {
    assert.equal(command, "reg");
    assert.equal(args.at(-1), "ToastEnabled");
    assert.equal(options.windowsHide, true);
    done(error, stdout);
  };
  assert.equal(await readWindowsNotificationsOff(reg(null, "    ToastEnabled    REG_DWORD    0x0\r\n")), true);
  assert.equal(await readWindowsNotificationsOff(reg(null, "    ToastEnabled    REG_DWORD    0x1\r\n")), false);
  assert.equal(await readWindowsNotificationsOff(reg(new Error("not found"), "")), null);
  assert.equal(await readWindowsNotificationsOff(reg(null, "garbage")), null);
});

test("a test the system showed turns the status on and is kept for the next launch", async () => {
  const w = world();
  assert.deepEqual(await w.status(), { state: "unasked", settings: true });
  assert.deepEqual(await w.test(), { state: "on", settings: true, tested: "shown" });
  assert.equal(w.files.get("state.json"), '{"v":1,"last":"shown"}');
  assert.deepEqual(await world({ saved: w.files.get("state.json") }).status(), { state: "on", settings: true });
});

test("on macOS a first refusal may be its question still open; a second one is blocked, and kept", async () => {
  const w = world({ answer: "failed" });
  assert.deepEqual(await w.test(), { state: "asking", settings: true, tested: "failed", detail: "refused" });
  assert.equal(w.files.has("state.json"), false);
  assert.deepEqual(await w.test(), { state: "blocked", settings: true, tested: "failed", detail: "refused" });
  assert.equal(w.files.get("state.json"), '{"v":1,"last":"failed"}');
  assert.equal((await world({ answer: "failed", saved: '{"v":1,"last":"shown"}' }).test()).state, "blocked", "turned off after it worked");
});

test("a bot's own banner counts as much as a test, either way", async () => {
  const w = world({ saved: '{"v":1,"last":"shown"}' });
  await w.show();
  w.banners[0].emit("failed", {}, "refused");
  assert.equal((await w.status()).state, "blocked");
  await w.show({ ...NOTE, tag: "other" });
  w.banners[1].emit("show");
  assert.equal((await w.status()).state, "on");
});

test("on Windows only a toast its settings refused counts as blocked; another failure is passed on as it is", async () => {
  const SETTINGS = "Notification failed - Settings prevent the notification from being delivered. (HRESULT: -2143420143)";
  assert.equal(refusedBySystem("win32", SETTINGS), true);
  assert.equal(refusedBySystem("win32", "Notification failed -  (HRESULT: -2143420140)"), true);
  assert.equal(refusedBySystem("win32", "XML: Invalid XML, ERROR  (HRESULT: -2147024809)"), false);
  assert.equal(refusedBySystem("darwin", "Notifications are not allowed for this application"), true);
  const refused = world({ platform: "win32", answer: "failed", error: SETTINGS });
  assert.deepEqual(await refused.test(), { state: "blocked", settings: true, tested: "failed", detail: SETTINGS });
  const broken = world({ platform: "win32", answer: "failed", error: "WinAPI: Show failed, ERROR  (HRESULT: -2147024809)" });
  assert.equal((await broken.test()).state, "on");
  assert.equal(broken.files.has("state.json"), false);
});

test("Windows reads its own switch, at most every half minute; a test the system said nothing about leaves the state as it was", async () => {
  let reads = 0;
  const off = world({ platform: "win32", windowsOff: async () => { reads++; return true; } });
  assert.deepEqual(await off.status(), { state: "blocked", settings: true });
  await off.status();
  assert.equal(reads, 1);
  off.at.now += 31_000;
  await off.status();
  assert.equal(reads, 2);
  const quiet = world({ platform: "linux", answer: null });
  quiet.at.now = 0;
  const timers = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (run) => { timers.push(run); return 0; };
  try {
    const pending = quiet.test();
    await Promise.resolve();
    timers.forEach((run) => run());
    assert.deepEqual(await pending, { state: "on", settings: false, tested: "unknown" });
  } finally { globalThis.setTimeout = realSetTimeout; }
});

test("only the window's own page may read the status, send a test or open the system's settings", async () => {
  const w = world();
  const other = { sender: {}, senderFrame: {} };
  assert.equal(await w.status(other), null);
  assert.equal(await w.test(other), null);
  assert.equal(await w.openSettings(other), false);
  assert.equal(w.banners.length, 0);
  assert.equal(await w.openSettings(), true);
  assert.deepEqual(w.opened, [SETTINGS_URL.darwin]);
  assert.equal(await world({ platform: "linux" }).openSettings(), false);
  assert.equal(await world({ supported: false }).test().then((answer) => answer.state), "unsupported");
});

const reminder = (id) => ({ type: "reminder", reminder: { id, title: `Title ${id}`, body: `Body ${id}`, botId: "scout", threadId: `t-${id}` } });
/** The same computer after the app starts again. */
const restart = (w, computer = COMPUTER) => { const next = world({ files: w.files, shown: computer, computer }); next.restorePopups(); return next; };

test("an unanswered popup is back after a restart, as it was, and still opens its conversation", () => {
  const w = world({ shown: COMPUTER });
  w.receive(reminder("1")); w.receive(reminder("2"));
  w.popups[0].answered(false);
  w.receive(reminder("1"));
  const next = restart(w);
  assert.deepEqual(next.popups.map(({ id, title, body }) => [id, title, body]), [["reminder-2", "Title 2", "Body 2"]]);
  next.popups[0].answered(true);
  assert.deepEqual(next.log, ["reveal", "open scout/t-2"]);
  assert.equal(restart(next).popups.length, 0);
});

test("a popup kept by this computer opens its conversation though the server came back on another port", async () => {
  const w = world({ shown: COMPUTER });
  w.receive(reminder("1"));
  await w.show({ ...NOTE, id: "reminder-2", popup: true }, w.fromPage);
  const next = restart(w, "http://127.0.0.1:8801");
  for (const popup of next.popups) popup.answered(true);
  assert.deepEqual(next.log, ["reveal", "open scout/t-1", "reveal", "open scout/work-thread"]);
});

test("a popup opened from its banner stays gone; one the screen gave up on gets a lasting banner and comes back", async () => {
  const clicked = world({ shown: COMPUTER });
  await clicked.show({ ...NOTE, id: "reminder-2", popup: true }, clicked.fromPage);
  clicked.banners[0].emit("click");
  assert.equal(restart(clicked).popups.length, 0);

  const w = world({ shown: COMPUTER });
  w.receive(reminder("2"));
  w.gaveUp(w.popups[0]);
  assert.deepEqual(w.banners[0].options, { title: "Title 2", body: "Body 2", silent: false, timeoutType: "never" });
  assert.deepEqual(w.log, ["show"]);
  assert.deepEqual(restart(w).popups.map(({ id }) => id), ["reminder-2"]);
  w.banners[0].emit("click");
  assert.deepEqual(w.log, ["show", "drop reminder-2", "reveal", "open scout/t-2"]);
  assert.equal(restart(w).popups.length, 0);
});

test("answering a popup, by its button or either banner, takes down every banner about it", async () => {
  for (const [answer, left] of [[(w) => w.banners[0].emit("click"), 1], [(w) => w.banners[1].emit("click"), 1], [(w) => w.popups[0].answered(false), 0]]) {
    const w = world({ shown: COMPUTER });
    await w.show({ ...NOTE, id: "reminder-2", popup: true }, w.fromPage);
    w.gaveUp(w.popups[0]);
    answer(w);
    assert.equal(w.banners.filter((banner) => !banner.closed).length, left, "only the clicked one is left to the system");
  }
});

test("a popup that cannot be kept is still shown, and the log says so", () => {
  const w = world({ shown: COMPUTER, renames: false });
  w.receive(reminder("1"));
  assert.equal(w.popups.length, 1);
  assert.deepEqual([...w.files.keys()], []);
  assert.match(w.logged[0], /EPERM/);
});

test("a missing or broken popup file starts clean, and a bad entry is skipped alone", () => {
  for (const contents of [undefined, "{broken"]) {
    const next = restart({ files: new Map(contents === undefined ? [] : [[POPUPS, contents]]) });
    assert.equal(next.popups.length, 0);
  }
  const w = world({ shown: COMPUTER });
  w.receive(reminder("1")); w.receive(reminder("2"));
  const file = JSON.parse(w.files.get(POPUPS));
  file.reminders[0].target.botId = "../x";
  w.files.set(POPUPS, JSON.stringify(file));
  assert.deepEqual(restart(w).popups.map(({ id }) => id), ["reminder-2"]);
});
