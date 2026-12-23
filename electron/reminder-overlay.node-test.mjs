import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import nativeText from "./native-text.cjs";
import { createReminderOverlay, SETTLE_MS } from "./reminder-overlay.mjs";
import { createTodoAlertsPanel } from "./todo-alerts.mjs";
import { isTalkPanel } from "./talk-panel.mjs";

function world() {
  const windows = [], acted = [], abandoned = [], timers = new Set(), at = { now: 0, refuseLoad: false };
  class Window extends EventEmitter {
    calls = []; dead = false;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    constructor(options) { super(); this.options = options; windows.push(this); }
    setAlwaysOnTop(...args) { this.calls.push(["top", ...args]); }
    showInactive() { this.calls.push(["show"]); }
    async loadURL(url) { this.page = decodeURIComponent(url); if (at.refuseLoad) { at.refuseLoad = false; throw new Error("ERR_FAILED"); } }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit("closed"); }
    load() { this.webContents.emit("did-finish-load"); }
    press(action) { let stopped = false; this.webContents.emit("will-navigate", { preventDefault: () => { stopped = true; } }, `https://reminder.invalid/todo/${action}/r-1`); assert.ok(stopped); }
  }
  const overlay = createReminderOverlay({
    BrowserWindow: Window, t: (key) => key, now: () => at.now,
    setTimer: (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; },
    clearTimer: (timer) => timers.delete(timer),
    screen: { getCursorScreenPoint: () => ({ x: 2000, y: 5 }), getDisplayNearestPoint: ({ x }) => ({ bounds: { x: x > 1920 ? 1920 : 0, y: 0, width: 1920, height: 1080 } }) },
  });
  const advance = (ms) => {
    at.now += ms;
    for (const timer of timers) if (timer.due <= at.now && timers.delete(timer)) timer.run();
  };
  const show = (title = "Water") => overlay.sync({
    rows: [{ key: "r-1", attempt: 1, title, when: "15:00", open: {}, buttons: [{ action: "done", label: "Done" }] }],
    hideContent: false, older: 0, act: (...args) => acted.push(args), drawn: () => {}, gaveUp: () => abandoned.push(title),
  });
  return { overlay, windows, acted, abandoned, at, advance, show };
}

test("it covers the screen the person is at, above other apps and without taking the focus, and stays until answered", () => {
  const w = world();
  w.show(); w.show();
  assert.equal(w.windows.length, 1);
  const [win] = w.windows;
  assert.deepEqual([win.options.x, win.options.width, win.options.height], [1920, 1920, 1080]);
  assert.deepEqual(win.calls, [["top", true, "screen-saver"]]);
  win.load();
  assert.deepEqual(win.calls.at(-1), ["show"]);
  assert.ok(isTalkPanel(win), "never taken for a window of the app");
  w.at.now = SETTLE_MS - 1; win.press("done");
  assert.deepEqual(w.acted, []);
  w.at.now = SETTLE_MS; win.press("done");
  assert.deepEqual(w.acted, [["done", "r-1"]]);
  w.overlay.close();
  assert.ok(win.dead);
});

test("the person's words are shown as written, never as markup", () => {
  const w = world();
  w.show('<img src=x> & "go"');
  assert.ok(w.windows[0].page.includes("&#60;img src=x&#62; &#38; &#34;go&#34;"));
});

const shows = (win) => !win.dead && win.page.includes("Water");
const crash = (win) => win.webContents.emit("render-process-gone");

test("a popup that crashes, is closed, is refused or never loads opens again, unanswered", async () => {
  const failures = {
    crash: (w) => { w.windows[0].load(); crash(w.windows[0]); },
    closed: (w) => { w.windows[0].load(); w.windows[0].emit("closed"); },
    refused: () => new Promise((resolve) => setImmediate(resolve)),
    slow: (w) => { w.advance(4999); assert.equal(w.windows.length, 1); w.advance(1); },
  };
  for (const [name, fail] of Object.entries(failures)) {
    const w = world();
    w.at.refuseLoad = name === "refused";
    w.show();
    await fail(w);
    assert.equal(w.windows.length, 2, name);
    assert.ok(w.windows[0].dead && shows(w.windows[1]), name);
    assert.deepEqual(w.acted, [], name);
  }
});

test("the fourth failure within ten minutes gives the popup up", () => {
  for (const [fourth, abandoned, count] of [[10 * 60_000 - 1, ["Water"], 4], [10 * 60_000, [], 5]]) {
    const w = world();
    w.show();
    for (let i = 0; i < 3; i++) crash(w.windows.at(-1));
    w.at.now = fourth; crash(w.windows.at(-1));
    assert.deepEqual(w.abandoned, abandoned);
    assert.equal(w.windows.length, count);
    assert.deepEqual(w.acted, []);
  }
});

test("one that loaded is not reopened for being slow, and quitting opens no more", () => {
  const w = world();
  w.show();
  crash(w.windows[0]);
  w.windows[1].load(); w.advance(60_000);
  assert.equal(w.windows.length, 2);
  w.overlay.close();
  w.advance(60_000);
  assert.equal(w.windows.length, 2);
});

const { t } = nativeText.createNativeText({ saved: "zh" });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function todos({ registers = true, openLink } = {}) {
  const windows = [], keys = new Map(), at = { now: 0 }, sent = [], prefs = { asked: null };
  class Window extends EventEmitter {
    dead = false; focused = 0;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, focus: () => {} });
    constructor() { super(); windows.push(this); }
    setAlwaysOnTop() {}
    showInactive() {}
    focus() { this.focused++; }
    async loadURL(url) { this.page = decodeURIComponent(url); }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; }
  }
  const overlay = createReminderOverlay({
    BrowserWindow: Window, t, language: () => "zh-CN", now: () => at.now, setTimer: () => null, clearTimer: () => {},
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    shortcuts: { register: (key, run) => registers && Boolean(keys.set(key, run)), unregister: (key) => keys.delete(key) }, openLink,
  });
  const panel = () => createTodoAlertsPanel({
    overlay, t, now: () => at.now, setTimer: () => null, clearTimer: () => {}, beep: () => {}, banner: () => ({}), toast: { show() {}, close() {} },
    prefs: { todoHaltedEpoch: () => prefs.asked, setTodoHaltedEpoch: (epoch) => { prefs.asked = epoch; } },
    request: async (body) => { sent.push(...body.ops); return { results: body.ops.map(() => ({ status: "applied" })) }; },
  });
  const win = () => windows.at(-1);
  const links = () => [...win().page.matchAll(/<a ([^>]*)href="https:\/\/reminder\.invalid\/(todo\/([\w-]+)\/[^"]*)"[^>]*>(.*?)<\/a>/g)]
    .map(([, before, path, action, label]) => ({ path, action, label: label.replace(/<[^>]*>/g, ""), autofocus: before.includes("autofocus") }));
  const visit = (action) => {
    const link = links().find((one) => one.action === action);
    assert.ok(link, `no ${action}`);
    win().webContents.emit("will-navigate", { preventDefault() {} }, `https://reminder.invalid/${link.path}`);
  };
  const settle = () => { win().webContents.emit("did-finish-load"); at.now += SETTLE_MS; };
  const escape = () => win().webContents.emit("before-input-event", {}, { type: "keyDown", key: "Escape" });
  return { overlay, panel, windows, keys, win, links, visit, settle, escape, sent, prefs };
}

const ringing = (id, title, over = {}) => ({
  key: id, id, attempt: 1, title, when: "15:00", missed: false, open: { todoId: id, threadId: "th" },
  buttons: [{ action: "done", label: "完成" }, { action: "snooze10", label: "10 分钟后" }, { action: "snooze60", label: "1 小时后" }, { action: "tomorrow", label: "明天 15:00" }, { action: "close", label: "关闭" }],
  ...over,
});
const view = (rows, over = {}) => ({ rows, hideContent: false, older: 0, act: () => {}, drawn: () => {}, gaveUp: () => {}, ...over });

test("hidden content shows only the count until asked, then waits again", () => {
  const w = todos();
  const acted = [];
  w.overlay.sync(view([ringing("a", "给妈妈打电话")], { hideContent: true, act: (...args) => acted.push(args) }));
  assert.ok(w.win().page.includes("有 1 件待办到时间了"));
  assert.ok(!w.win().page.includes("给妈妈打电话"));
  assert.deepEqual(w.links().map((link) => link.label), ["10 分钟后", "显示内容", "关闭 Esc"]);
  w.settle(); w.visit("reveal");
  assert.ok(w.win().page.includes("给妈妈打电话"));
  w.win().webContents.emit("did-finish-load");
  w.visit("done");
  assert.deepEqual(acted, []);
  w.settle(); w.visit("done");
  assert.deepEqual(acted, [["done", "a"]]);
});

test("several are one list in order, a missed one only backfills or closes", () => {
  const w = todos();
  w.overlay.sync(view([ringing("a", "寄发票"), ringing("b", "给妈妈打电话"), ringing("c", "吃药")]));
  const { page } = w.win();
  assert.ok(page.includes("3 件到时间了"));
  assert.ok(page.indexOf("寄发票") < page.indexOf("给妈妈打电话") && page.indexOf("给妈妈打电话") < page.indexOf("吃药"));
  assert.ok(page.includes("都推迟 10 分钟") && page.includes("全部关闭（3 件）"));
  const [first] = page.match(/<section>.*?<\/section>/);
  const [always, later] = first.split('<nav class="later">');
  assert.deepEqual([always, later].map((part) => [...part.matchAll(/<a [^>]*>(.*?)<\/a>/g)].map(([, label]) => label)), [["打开聊天", "完成"], ["10 分钟后", "1 小时后", "明天 15:00"]]);

  const late = todos();
  late.overlay.sync(view([ringing("m", "吃药", { missed: true, when: "原定 昨天 20:00", buttons: [{ action: "backfill", label: "补记完成" }, { action: "close", label: "关闭" }] })]));
  assert.deepEqual(late.links().map((link) => link.label), ["补记完成", "关闭 Esc"]);
});

test("the panel appends a later arrival at the end", () => {
  const w = todos();
  const panel = w.panel();
  const frame = (seq, alerts) => panel.receive({ type: "todo.alerts", data: { epoch: "e", seq, alerts, notices: [], older: 0, hideContent: false } });
  const of = (id, title, dueAt) => ({ ...ringing(id, title), todoId: id, dueAt });
  frame(1, [of("late", "寄发票", 20), of("early", "吃药", 10)]);
  frame(2, [of("new", "给妈妈打电话", 5), of("late", "寄发票", 20), of("early", "吃药", 10)]);
  const { page } = w.win();
  assert.ok(page.indexOf("吃药") < page.indexOf("寄发票") && page.indexOf("寄发票") < page.indexOf("给妈妈打电话"));
});

test("after a restore it asks once per epoch, and enables at once when nothing is held", async () => {
  const halted = (epoch, count) => ({ type: "todo.alerts", data: { epoch, seq: 1, alerts: [], notices: [], older: 0, hideContent: false, halted: { reason: "restored", count, backupAt: new Date(2026, 11, 18, 12).getTime() } } });
  const w = todos();
  w.panel().receive(halted("e1", 47));
  assert.ok(w.win().page.includes("47 件提醒先停着") && w.win().page.includes("周五 12/18"));
  w.settle(); w.visit("enable"); await tick();
  assert.deepEqual(w.sent.map((op) => op.kind), ["alerts_enable"]);
  assert.ok(w.win().dead);

  const later = todos();
  later.panel().receive(halted("e2", 3));
  later.settle(); later.visit("later");
  assert.ok(later.win().dead);
  later.panel().receive(halted("e2", 3));
  assert.equal(later.windows.length, 1);
  assert.deepEqual(later.sent, []);

  const none = todos();
  none.panel().receive(halted("e3", 0)); await tick();
  assert.deepEqual([none.windows.length, none.sent.map((op) => op.kind)], [0, ["alerts_enable"]]);
});

test("Ctrl+Alt+R is taken while it is up and lands on 10 minutes; Esc closes", () => {
  const w = todos();
  const acted = [];
  w.overlay.sync(view([ringing("a", "吃药")], { act: (...args) => acted.push(args) }));
  assert.ok(w.win().page.includes("Ctrl+Alt+R"));
  w.settle();
  w.keys.get("Control+Alt+R")();
  assert.equal(w.win().focused, 1);
  assert.deepEqual(w.links().filter((link) => link.autofocus).map((link) => link.label), ["10 分钟后"]);
  w.escape();
  assert.deepEqual(acted, [["all-close", ""]]);
  w.overlay.sync(null);
  assert.equal(w.keys.size, 0);

  const taken = todos({ registers: false });
  taken.overlay.sync(view([ringing("a", "吃药")]));
  assert.ok(!taken.win().page.includes("Ctrl+Alt+R"));
});

test("a new attempt with the same words loads again and waits out a click again", () => {
  const w = todos();
  const acted = [], act = (...args) => acted.push(args);
  w.overlay.sync(view([ringing("a", "吃药")], { act }));
  w.settle();
  let loads = 0;
  w.win().loadURL = async () => { loads++; };
  w.overlay.sync(view([ringing("a", "吃药", { attempt: 2 })], { act }));
  assert.equal(loads, 1);
  w.visit("done");
  assert.deepEqual(acted, []);
  w.settle(); w.visit("done");
  assert.deepEqual(acted, [["done", "a"]]);
});

test("one about a message leads with opening it, and done steps back", () => {
  const w = todos();
  w.overlay.sync(view([ringing("a", "处理: 回复王老师", { open: { todoId: "a", threadId: "th", messageId: "m" } })]));
  assert.deepEqual(w.links().map((link) => link.label), ["完成", "10 分钟后", "1 小时后", "明天 15:00", "打开聊天", "关闭 Esc"]);
  assert.match(w.win().page, /<a class="main open"/);
  assert.doesNotMatch(w.win().page, /class="main done"/);
});

test("a report is laid out whole, alone or among others, and its web links open behind no answer", () => {
  const opened = [], acted = [];
  const w = todos({ openLink: (url) => opened.push(url) });
  const report = ringing("a", "学习: 新模型", { report: [{ kind: "heading", parts: [{ text: "1. Opus 5.6 <b>" }] }, { kind: "text", parts: [{ text: "怎么上手：先读\n再试 · " }, { text: "https://x.y/z?a=1&b=2", href: "https://x.y/z?a=1&b=2" }] }] });
  w.overlay.sync(view([report], { act: (...args) => acted.push(args) }));
  assert.match(w.win().page, /<h3>Opus 5\.6 &#60;b&#62;<\/h3><\/div><div class="row"><h4><span>怎么上手<\/span><\/h4><div class="text">先读<\/div><\/div><div class="row"><div class="text plain ">再试<a class="web site"[^>]*>x\.y\/z\?a=1&#38;b=2<\/a>/);
  assert.match(w.win().page, /<span class="kind">学习<\/span><span class="title">新模型<\/span>/);
  const press = () => w.win().webContents.emit("will-navigate", { preventDefault() {} }, /href="([^"]*link\/[^"]*)"/.exec(w.win().page)[1]);
  press();
  assert.deepEqual(opened, [], "a click already on its way opens nothing");
  w.settle(); press();
  assert.deepEqual([opened, acted], [["https://x.y/z?a=1&b=2"], []]);
  w.overlay.sync(view([report, ringing("b", "吃药")]));
  assert.ok(w.win().page.includes("<article>"));
  w.overlay.sync(view([report], { hideContent: true }));
  assert.ok(!w.win().page.includes("<article>"));
});

test("a report of several lists them to pick from, and its last words stand under the list", () => {
  const w = todos();
  const heading = (text) => ({ kind: "heading", parts: [{ text }] }), text = (words) => ({ kind: "text", parts: [{ text: words }] });
  const report = [heading("1. 甲乙：好用"), text("第一条"), heading("2. 丙丁"), text("第二条"), text("想收就回我")];
  w.overlay.sync(view([ringing("a", "学习：两条", { report })]));
  const { page } = w.win();
  assert.deepEqual([...page.matchAll(/<b>(\d)<\/b><span><strong>(.*?)<\/strong>(.*?)<\/span>/g)].map((found) => found.slice(1)), [["1", "甲乙", "好用"], ["2", "丙丁", ""]]);
  assert.deepEqual([...page.matchAll(/<article>(.*?)<\/article>/g)].map(([, body]) => body.includes("第一条")), [true, false]);
  assert.match(page, /<div class="foot"><p>想收就回我<\/p>/);
  w.overlay.sync(view([ringing("a", "学习：两条", { report, status: "failed" })]));
  assert.deepEqual(w.links().map((link) => link.action), ["retry", "dismiss"]);
  assert.ok(w.win().page.includes("第二条"));
});
