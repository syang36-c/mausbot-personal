import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import nativeText from "./native-text.cjs";
import { createReminderOverlay, SETTLE_MS } from "./reminder-overlay.mjs";
import { createTodoAlertsPanel } from "./todo-alerts.mjs";

const { t } = nativeText.createNativeText({ saved: "zh" });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function world({ sound = true, fail = 0, prefs = { asked: null }, presenting } = {}) {
  const opens = [], boxes = [], windows = [], sent = [], beeps = [], banners = [], toasts = [], timers = new Set(), at = { now: 0, fail };
  class Window extends EventEmitter {
    dead = false; loads = 0;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, focus() {} });
    constructor() { super(); windows.push(this); }
    setAlwaysOnTop() {}
    showInactive() {}
    focus() {}
    async loadURL(url) { this.page = decodeURIComponent(url); this.loads++; }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit("closed"); }
  }
  const setTimer = (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; };
  const clearTimer = (timer) => timers.delete(timer);
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) };
  const overlay = createReminderOverlay({ BrowserWindow: Window, screen, t, now: () => at.now, setTimer, clearTimer, gaveUp: () => {} });
  const request = async (body) => {
    sent.push(body);
    if (at.fail > 0) { at.fail--; throw new Error("down"); }
    return { results: body.ops.map((op) => ({ opId: op.opId, status: at.refuse ? "rejected" : "applied" })) };
  };
  const panel = createTodoAlertsPanel({
    overlay, request, t, now: () => at.now, setTimer, clearTimer, presenting,
    holdBox: { show: (text) => boxes.push(text), close: () => boxes.push(null) },
    open: (target) => opens.push(target), beep: () => beeps.push(at.now), banner: (note) => { banners.push(note); return { close() { note.closed = true; } }; },
    toast: { show: (text, options) => toasts.push({ text, ...options }), close() {} },
    prefs: { todoHaltedEpoch: () => prefs.asked, setTodoHaltedEpoch: (epoch) => { prefs.asked = epoch; } },
  });
  if (!sound) panel.sounds(false);
  /** Moves the clock in order, letting each timer's request settle. */
  const advance = async (ms) => {
    const end = at.now + ms;
    for (;;) {
      await tick();
      const next = [...timers].filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      timers.delete(next);
      at.now = Math.max(at.now, next.due);
      next.run();
    }
    at.now = end;
    await tick();
  };
  const win = () => windows.at(-1);
  const load = () => win().webContents.emit("did-finish-load");
  const visit = (path) => win().webContents.emit("will-navigate", { preventDefault() {} }, `https://reminder.invalid/${path}`);
  /** Presses the link the page offers for `action`, after the settle time. */
  const press = async (action, text) => {
    load();
    await advance(SETTLE_MS);
    const links = [...win().page.matchAll(/href="https:\/\/reminder\.invalid\/(todo\/[\w-]+\/[^"]*)"[^>]*>([^<]*)/g)];
    const link = links.find(([, path, label]) => path.split("/")[1] === action && (!text || label.includes(text)));
    assert.ok(link, `no ${action} on the page`);
    visit(link[1]);
    await tick();
  };
  const frame = (alerts, over = {}) => panel.receive({ type: "todo.alerts", data: { kind: "todo.alerts", epoch: "e1", seq: 1, hideContent: false, older: 0, alerts, yields: [], notices: [], ...over } });
  return { opens, boxes, panel, windows, win, sent, beeps, banners, toasts, at, prefs, advance, load, press, visit, frame, ops: () => sent.flatMap((body) => body.ops), open: () => windows.filter((window) => !window.dead) };
}

const alert = (over = {}) => ({
  id: "r1", attempt: 1, todoId: "t1", title: "给妈妈打电话", step: "问体检报告出来没有", dueAt: 1000, when: "15:00", loud: "full", insist: false, once: false,
  shownBefore: false, missed: false, open: { todoId: "t1" },
  buttons: [{ action: "done", label: "完成" }, { action: "snooze10", label: "10 分钟后" }, { action: "snooze60", label: "1 小时后" }, { action: "tomorrow", label: "明天 15:00" }, { action: "close", label: "关闭" }],
  ...over,
});

test("a due todo pops up, sounds once per attempt, and reports shown once it is drawn", async () => {
  const w = world();
  w.frame([alert()]);
  assert.ok(w.win().page.includes("给妈妈打电话") && w.win().page.includes("问体检报告出来没有"));
  assert.equal(w.beeps.length, 1);
  assert.deepEqual(w.ops(), [], "not drawn yet");
  w.load(); await tick();
  assert.deepEqual(w.ops().map((op) => [op.kind, op.target.ringId, op.target.attempt, op.fields]), [["shown", "r1", 1, { on: "desktop" }]]);
  w.frame([alert()]);
  assert.equal(w.beeps.length, 1);
  w.frame([alert({ attempt: 2 })], { seq: 2 });
  assert.equal(w.beeps.length, 2);
});

test("an attempt already shown, or sound switched off, is drawn silently", async () => {
  const seen = world();
  seen.frame([alert({ shownBefore: true })]);
  seen.load(); await tick();
  assert.equal(seen.open().length, 1);
  assert.deepEqual([seen.beeps.length, seen.sent.length], [0, 0]);
  const muted = world({ sound: false });
  muted.frame([alert()]);
  assert.deepEqual([muted.open().length, muted.beeps.length], [1, 0]);
});

test("a banner-only one and a notice are a silent banner and one beep, once", () => {
  const w = world();
  w.frame([alert({ loud: "banner" })]);
  assert.deepEqual([w.windows.length, w.banners.length, w.beeps.length], [0, 1, 1]);
  const notices = [{ kind: "deadline", key: "k1", text: "周四截止" }];
  w.frame([], { seq: 2, notices });
  w.frame([], { seq: 3, notices });
  assert.deepEqual([w.banners.length, w.beeps.length, w.banners[1].body], [2, 2, "周四截止"]);
});

test("a locked screen gets a banner without the title, and the popup on unlock", async () => {
  const w = world();
  w.panel.desktop({ locked: true });
  w.frame([alert()]);
  assert.equal(w.windows.length, 0);
  assert.ok(!JSON.stringify(w.banners).includes("给妈妈打电话"));
  w.panel.desktop({ locked: false });
  assert.equal(w.open().length, 1);
});

test("done is retried after 1 and 2 seconds with the same opId, then offers undo", async () => {
  const w = world();
  w.frame([alert()]);
  w.load(); await tick();
  w.sent.length = 0;
  w.at.fail = 2;
  await w.press("done");
  const start = w.at.now;
  await w.advance(999); assert.equal(w.sent.length, 1);
  await w.advance(1); assert.equal(w.sent.length, 2);
  await w.advance(2000); assert.equal(w.sent.length, 3);
  assert.equal(w.at.now - start, 3000);
  assert.equal(new Set(w.sent.map((body) => body.ops[0].opId)).size, 1);
  assert.equal(w.open().length, 0);
  const [toast] = w.toasts;
  assert.deepEqual([toast.text, toast.action], ["已完成：给妈妈打电话", "撤销"]);
  toast.run(); await tick();
  assert.deepEqual([w.ops().at(-1).kind, w.ops().at(-1).fields.batchId], ["undo", w.sent[0].batchId]);
});

test("after 30 seconds it says it was not saved and can be closed; a new epoch stops the retries", async () => {
  const w = world();
  w.frame([alert()]);
  w.load(); await tick();
  w.at.fail = Infinity;
  await w.press("done");
  await w.advance(3000);
  assert.ok(w.win().page.includes("还没存上，正在重试"));
  await w.advance(27_000);
  assert.ok(w.win().page.includes("没存上：后台没有响应"));
  const tried = w.sent.length;
  await w.advance(60_000);
  assert.equal(w.sent.length, tried);
  await w.press("dismiss");
  assert.equal(w.open().length, 0);

  const moved = world();
  moved.frame([alert()]);
  moved.load(); await tick();
  moved.at.fail = Infinity;
  await moved.press("done");
  const before = moved.sent.length;
  moved.frame([], { epoch: "e2" });
  await moved.advance(30_000);
  assert.equal(moved.sent.length, before);
});

test("forged ids and actions submit nothing, words stay words, and frames take rows down", async () => {
  const w = world();
  w.frame([alert({ title: "<img src=x>" })], { seq: 5 });
  assert.ok(w.win().page.includes("&#60;img src=x&#62;"));
  w.load(); await w.advance(SETTLE_MS);
  w.sent.length = 0;
  const real = /todo\/done\/([^"]*)/.exec(w.win().page)[1];
  w.visit("todo/done/forged"); w.visit(`todo/purge/${real}`); w.visit(`todo/skip/${real}`); await tick();
  assert.deepEqual(w.sent, []);
  w.frame([], { seq: 4 });
  assert.equal(w.open().length, 1, "older seq ignored");
  w.frame([], { seq: 6 });
  assert.equal(w.open().length, 0);
});

test("postponing all is one batch, so one undo takes it back", async () => {
  const w = world();
  w.frame([alert(), alert({ id: "r2", todoId: "t2", title: "吃药" })]);
  w.load(); await tick();
  w.sent.length = 0;
  await w.press("all-snooze");
  assert.deepEqual(w.sent.map((body) => body.ops.map((op) => [op.kind, op.fields.minutes])), [[["snooze", 10], ["snooze", 10]]]);
  assert.equal(w.open().length, 0);
  w.toasts[0].run(); await tick();
  assert.equal(w.ops().at(-1).fields.batchId, w.sent[0].batchId);
});

test("an undo that was refused says so", async () => {
  const w = world();
  w.frame([alert()]);
  w.load(); await tick();
  await w.press("snooze10");
  w.at.refuse = true;
  w.toasts[0].run(); await tick();
  assert.equal(w.toasts.at(-1).text, "没撤销上");
});

test("what was only missed long ago pops up once with its count, and is answered for good", async () => {
  for (const [action, opened] of [["all-close", 0], ["todos", 1]]) {
    const w = world();
    w.frame([], { older: 3 });
    assert.equal(w.beeps.length, 1);
    assert.ok(w.win().page.includes("有 3 件更早的错过了"));
    w.frame([], { older: 3, seq: 2 });
    assert.equal(w.beeps.length, 1);
    await w.press(action);
    assert.deepEqual([w.open().length, w.ops().map((op) => op.kind), w.opens.length], [0, ["older_seen"], opened]);
    w.frame([], { older: 3, seq: 2 });
    assert.equal(w.open().length, 0);
    w.frame([], { older: 0, seq: 3 });
    w.frame([], { older: 1, seq: 4 });
    assert.equal(w.open().length, 1, "later ones are new");
  }
});

test("a click meant for the question after a restore does not answer the count that follows it", async () => {
  const w = world();
  w.frame([], { older: 2, halted: { count: 4, backupAt: 0 } });
  await w.press("later");
  assert.ok(w.win().page.includes("有 2 件更早的错过了"));
  w.visit("todo/all-close/"); await tick();
  assert.equal(w.open().length, 1);
  await w.press("all-close");
  assert.equal(w.open().length, 0);
});

test("the count under other rows is answered with them, and waits while presenting", async () => {
  const w = world();
  w.frame([alert()], { older: 2 });
  assert.ok(w.win().page.includes("另有 2 件更早的"));
  await w.press("done");
  assert.deepEqual([w.open().length, w.ops().map((op) => op.kind)], [0, ["shown", "done", "older_seen"]]);
  let busy = true;
  const shown = world({ presenting: { check: async () => busy } });
  shown.frame([], { older: 2 }); await tick();
  assert.deepEqual([shown.open().length, shown.boxes], [0, ["有待办到时间了"]]);
  busy = false;
  await shown.advance(15_000);
  assert.equal(shown.open().length, 1);
});

test("open todos under the rows clears the screen without answering them", async () => {
  const w = world();
  w.frame([alert()], { older: 2 });
  await w.press("todos");
  assert.deepEqual([w.open().length, w.opens.length, w.ops().map((op) => op.kind)], [0, 1, ["shown", "older_seen"]]);
  w.frame([alert()], { seq: 2 });
  assert.equal(w.open().length, 0);
  w.frame([alert({ attempt: 2 })], { seq: 3 });
  assert.equal(w.open().length, 1);
});

test("a banner goes once its todo no longer rings, and the locked one on unlocking", () => {
  const w = world();
  w.frame([alert({ loud: "banner" })]);
  w.frame([alert({ loud: "banner" })], { seq: 2 });
  assert.deepEqual(w.banners.map((note) => note.closed), [undefined]);
  w.frame([], { seq: 3 });
  assert.equal(w.banners[0].closed, true);
  w.panel.desktop({ locked: true });
  w.frame([alert({ id: "r2" })], { seq: 4 });
  assert.equal(w.banners[1].closed, undefined);
  w.panel.desktop({ locked: false });
  assert.deepEqual([w.banners[1].closed, w.open().length], [true, 1]);
});

test("closing one row of a batch takes only that row down; the batch goes on until saved", async () => {
  const w = world();
  w.frame([alert(), alert({ id: "r2", todoId: "t2", title: "吃药" })]);
  w.load(); await tick();
  w.sent.length = 0;
  w.at.fail = 4;
  await w.press("all-snooze");
  await w.advance(500);
  await w.press("dismiss");
  await w.advance(29_000);
  assert.equal(w.sent.length, 5);
  assert.deepEqual(w.sent.at(-1).ops.map((op) => op.target.ringId), ["r1", "r2"]);
  assert.equal(w.open().length, 0);
});

test("hidden content and a locked screen keep titles and notices out of banners", () => {
  for (const [locked, hideContent] of [[false, true], [true, false]]) {
    const w = world();
    w.panel.desktop({ locked });
    w.frame([alert({ loud: "banner" })], { hideContent, notices: [{ kind: "deadline", key: "k1", text: "周四交论文" }] });
    assert.deepEqual(w.banners.map((note) => [note.title, note.body]), [["有待办到时间了", ""], ["有待办到时间了", ""]]);
  }
});

test("a banner is not reported shown while locked or presenting", async () => {
  const locked = world();
  locked.panel.desktop({ locked: true });
  locked.frame([alert({ loud: "banner" })]); await tick();
  const presenting = world({ presenting: { check: async () => true } });
  presenting.frame([alert({ loud: "banner" })]); await tick();
  const free = world({ presenting: { check: async () => false } });
  free.frame([alert({ loud: "banner" })]); await tick();
  assert.deepEqual([locked, presenting, free].map((w) => w.ops().map((op) => op.kind)), [[], [], ["shown"]]);
});

test("the same id and attempt in a new epoch is a new ring", async () => {
  const w = world();
  w.frame([alert()]);
  w.load(); await tick();
  await w.press("done");
  w.frame([], { epoch: "e2" });
  w.frame([alert()], { epoch: "e2", seq: 2 });
  assert.deepEqual([w.open().length, w.beeps.length], [1, 2]);
});

test("more than 50 go in batches of at most 50, with no undo across them", async () => {
  const w = world();
  w.frame(Array.from({ length: 51 }, (_, i) => alert({ id: `r${i}`, todoId: `t${i}` })));
  w.load(); await tick();
  assert.deepEqual(w.sent.map((body) => body.ops.length), [50, 1]);
  w.sent.length = 0;
  await w.press("all-snooze");
  assert.deepEqual(w.sent.map((body) => body.ops.length), [50, 1]);
  assert.ok(w.toasts.every((toast) => !toast.action));
});

test("the box held up while presenting is not the undo box", async () => {
  let busy = false;
  const w = world({ presenting: { check: async () => busy } });
  w.frame([alert()]); await tick();
  w.load(); await tick();
  busy = true;
  w.frame([alert(), alert({ id: "r2", todoId: "t2", title: "吃药" })], { seq: 2 }); await tick();
  await w.press("done");
  assert.deepEqual([w.boxes, w.toasts.map((toast) => toast.action)], [["有待办到时间了"], ["撤销"]]);
});
