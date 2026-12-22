import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { installDesktopNotifications } from "./desktop-notifications.mjs";
import nativeText from "./native-text.cjs";
import { createReminderOverlay, SETTLE_MS } from "./reminder-overlay.mjs";
import { createTodoAlertsPanel } from "./todo-alerts.mjs";

const REMOTE = "https://studio.example.com", COMPUTER = "http://127.0.0.1:8799";
const LEFT = { x: 0, y: 0, width: 1920, height: 1080 }, RIGHT = { x: 1920, y: 0, width: 1920, height: 1080 };
const { t } = nativeText.createNativeText({ saved: "zh" });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function world({ operating = false } = {}) {
  const at = { now: 1_000_000_000, display: LEFT, operating }, timers = new Set(), windows = [], beeps = [], abandoned = [], boxes = [], opened = [], places = [], handlers = new Map(), sent = [];
  const setTimer = (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; };
  const clearTimer = (timer) => timers.delete(timer);
  class Window extends EventEmitter {
    dead = false;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, focus() {} });
    constructor(options) { super(); this.options = options; windows.push(this); }
    setAlwaysOnTop() {}
    showInactive() {}
    focus() {}
    async loadURL(url) { this.page = decodeURIComponent(url); }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; }
  }
  const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ bounds: at.display }) });
  const overlay = createReminderOverlay({ BrowserWindow: Window, screen, t, now: () => at.now, setTimer, clearTimer, gaveUp: () => {} });
  let notifications;
  const panel = createTodoAlertsPanel({
    overlay, t, now: () => at.now, setTimer, clearTimer, ...(operating ? { operating: async () => at.operating } : {}),
    beep: () => beeps.push(at.now), banner: () => ({}), toast: { show() {}, close() {} },
    holdBox: { show: (text, options) => boxes.push({ text, ...options }), close: () => boxes.push(null) },
    prefs: { todoHaltedEpoch: () => null, setTodoHaltedEpoch() {} },
    open: (target, key) => notifications.openTodo(target, key),
    request: async (body) => { sent.push(...body.ops); return { results: body.ops.map(() => ({ status: "applied" })) }; },
  });
  const webContents = Object.assign(new EventEmitter(), { url: `${COMPUTER}/`, isLoadingMainFrame: () => false, getURL() { return this.url; }, send: (channel, value) => { if (channel === "desktop-notifications:open") opened.push(value); } });
  Object.defineProperty(webContents, "mainFrame", { get: () => frameOf });
  const frameOf = { get url() { return webContents.url; } };
  notifications = installDesktopNotifications({
    ipcMain: { handle: (channel, run) => handlers.set(channel, run) }, Notification: class {}, nativeImage: {}, fetch: async () => {},
    window: () => ({ isDestroyed: () => false, webContents }), mayNotify: () => true, popups: { add() {}, drop() {} }, localOrigin: () => COMPUTER,
    reveal: () => {}, openPlace: (...place) => places.push(place), todos: panel, setTimer, clearTimer,
  });
  const fromPage = () => ({ sender: webContents, senderFrame: frameOf });
  const advance = async (ms) => {
    const end = at.now + ms;
    for (;;) {
      await tick();
      const next = [...timers].filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      timers.delete(next);
      at.now = next.due;
      next.run();
    }
    at.now = end;
    await tick();
  };
  const win = () => windows.at(-1);
  const press = async (action) => {
    win().webContents.emit("did-finish-load");
    await advance(SETTLE_MS);
    const link = new RegExp(`https://reminder\\.invalid/(todo/${action}/[^"]*)`).exec(win().page);
    assert.ok(link, `no ${action}`);
    win().webContents.emit("will-navigate", { preventDefault() {} }, link[0]);
    await tick();
  };
  const data = (alerts, seq = 1) => ({ kind: "todo.alerts", epoch: "e", seq, hideContent: false, older: 0, alerts, yields: [], notices: [] });
  const frame = (alerts, seq) => panel.receive({ type: "todo.alerts", data: data(alerts, seq) });
  return {
    at, windows, win, beeps, abandoned, boxes, opened, places, sent, screen, webContents, notifications, advance, press, frame,
    invoke: (channel, value) => handlers.get(channel)(fromPage(), value), data,
    open: () => windows.filter((window) => !window.dead),
  };
}

const alert = (at, over = {}) => ({ id: "r1", attempt: 1, todoId: "todo-1", title: "吃药", dueAt: at.now, when: "15:00", loud: "full", insist: false, once: false, shownBefore: false, missed: false, buttons: [{ action: "done", label: "完成" }, { action: "close", label: "关闭" }], open: { todoId: "todo-1" }, ...over });
const three = (at, late) => [1, 2, 3].map((n) => alert(at, { id: `r${n}`, todoId: `todo-${n}`, title: `事${n}`, dueAt: at.now - late }));

test("sound is on until the page says the switch is off", () => {
  const w = world();
  w.frame([alert(w.at)]);
  assert.equal(w.beeps.length, 1);
  const muted = world();
  muted.invoke("desktop-notifications:todo-sounds", false);
  muted.frame([alert(muted.at)]);
  assert.deepEqual([muted.open().length, muted.beeps.length], [1, 0]);
});

test("open hands the page the chat and the todo, or the todo alone", async () => {
  for (const open of [{ threadId: "t-1", todoId: "todo-1" }, { todoId: "todo-1" }]) {
    const w = world();
    w.frame([alert(w.at, { open })]);
    await w.press("open");
    assert.deepEqual(w.opened, [open]);
  }
});

test("open on a remote row switches to its server first", async () => {
  const w = world();
  w.webContents.url = `${REMOTE}/`;
  assert.equal(w.invoke("desktop-notifications:todo-alerts", w.data([alert(w.at, { open: { threadId: "t-1", todoId: "todo-1" } })])), true);
  w.webContents.url = `${COMPUTER}/`;
  await w.press("open");
  assert.deepEqual([w.places, w.opened], [[[REMOTE, null]], []]);
  w.webContents.url = `${REMOTE}/`;
  w.notifications.arrived();
  assert.deepEqual(w.opened, [{ threadId: "t-1", todoId: "todo-1" }]);
});

test("rows first shown late say they came due while away", () => {
  for (const [late, title] of [[5 * 60_000, "不在的时候有 3 件到时间了"], [30_000, "3 件到时间了"]]) {
    const w = world();
    w.frame(three(w.at, late));
    assert.ok(w.win().page.includes(`<h1>${title}</h1>`), title);
  }
});

test("a removed screen lays the popup out where the person is, without another sound", () => {
  for (const event of ["display-removed", "display-metrics-changed"]) {
    const w = world();
    w.frame([alert(w.at)]);
    w.at.display = RIGHT;
    w.screen.emit(event);
    assert.deepEqual([w.windows.length, w.windows[0].dead, w.win().options.x, w.beeps.length, w.abandoned.length], [2, true, 1920, 1, 0], event);
  }
});

test("a new attempt follows the person to another screen", () => {
  const w = world();
  w.frame([alert(w.at)]);
  w.at.display = RIGHT;
  w.frame([alert(w.at, { attempt: 2 })], 2);
  assert.deepEqual([w.windows.length, w.win().options.x, w.beeps.length], [2, 1920, 2]);
});

test("while a bot works this computer it sounds once and waits in the small box, at most 2 minutes", async () => {
  for (const stops of [true, false]) {
    const w = world({ operating: true });
    w.frame([alert(w.at)]);
    await w.advance(0);
    assert.deepEqual([w.windows.length, w.boxes[0].text, w.beeps.length, w.sent.length], [0, "有待办到时间了", 1, 0]);
    if (stops) w.at.operating = false;
    await w.advance(stops ? 15_000 : 119_999);
    assert.equal(w.open().length, stops ? 1 : 0);
    await w.advance(stops ? 0 : 1);
    assert.deepEqual([w.open().length, w.beeps.length], [1, 1]);
  }
});
