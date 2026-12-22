import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { installDesktopNotifications } from "./desktop-notifications.mjs";
import { COMMANDS, createTodoAlertsPanel } from "./todo-alerts.mjs";

const REMOTE = "https://studio.example.com", COMPUTER = "http://127.0.0.1:8799";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function world() {
  const at = { now: 0 }, timers = new Set(), asks = [], local = [], handlers = new Map();
  const setTimer = (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; };
  const clearTimer = (timer) => timers.delete(timer);
  let view = null;
  const panel = createTodoAlertsPanel({
    overlay: { sync: (next) => { view = next; } }, t: (key) => key, now: () => at.now, setTimer, clearTimer,
    beep: () => {}, banner: () => ({}), toast: { show() {}, close() {} }, prefs: { todoHaltedEpoch: () => null, setTodoHaltedEpoch() {} },
    request: async (body) => { local.push(body); return { results: body.ops.map(() => ({ status: "applied" })) }; },
  });
  const webContents = Object.assign(new EventEmitter(), { mainFrame: { url: `${REMOTE}/` }, url: `${REMOTE}/`, isLoadingMainFrame: () => false, getURL() { return this.url; }, send: (channel, ask) => { assert.equal(channel, "desktop-notifications:todo-ops"); asks.push(ask); } });
  installDesktopNotifications({
    ipcMain: { handle: (channel, run) => handlers.set(channel, run) }, Notification: class {}, nativeImage: {}, fetch: async () => {},
    window: () => ({ isDestroyed: () => false, webContents }), mayNotify: () => true, popups: { add() {}, drop() {} }, localOrigin: () => COMPUTER,
    reveal: () => {}, openPlace: () => {}, todos: panel, setTimer, clearTimer,
  });
  const fromPage = { sender: webContents, senderFrame: webContents.mainFrame };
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
  const data = (alerts, seq = 1) => ({ kind: "todo.alerts", epoch: "r", seq, hideContent: false, older: 0, alerts, yields: [], notices: [] });
  return {
    panel, at, asks, local, webContents, fromPage, advance, data,
    remote: (alerts, seq, event = fromPage) => handlers.get("desktop-notifications:todo-alerts")(event, data(alerts, seq)),
    result: (answer) => handlers.get("desktop-notifications:todo-ops-result")(fromPage, answer),
    rows: () => view?.rows ?? [],
    done: (title) => view.act("done", view.rows.find((row) => row.title === title).key),
  };
}

const alert = (title, over = {}) => ({ id: "r1", attempt: 1, todoId: "t1", title, dueAt: 0, when: "15:00", loud: "full", insist: false, once: false, shownBefore: true, missed: false, buttons: [{ action: "done", label: "完成" }], open: { todoId: "t1" }, ...over });
const both = (w) => {
  w.panel.receive({ type: "todo.alerts", data: { ...w.data([alert("本机的")]), epoch: "l" } });
  assert.equal(w.remote([alert("远程的")]), true);
  assert.deepEqual(w.rows().map((row) => row.title), ["本机的", "远程的"]);
};

test("a remote row is answered by its page, never by this computer", async () => {
  const w = world();
  both(w);
  w.done("远程的");
  await tick();
  const [ask] = w.asks;
  assert.ok(ask.requestId);
  assert.deepEqual([ask.request.ops[0].kind, ask.request.ops[0].target.ringId, w.local.length], ["done", "r1", 0]);
  w.result({ requestId: ask.requestId, results: [{ opId: ask.request.ops[0].opId, status: "applied" }] });
  await tick();
  assert.deepEqual(w.rows().map((row) => row.title), ["本机的"]);
});

test("an error or 30 seconds of silence is not saved", async () => {
  for (const answered of [true, false]) {
    const w = world();
    both(w);
    w.done("远程的");
    for (let waited = 0; waited < 31; waited++) {
      if (answered) w.result({ requestId: w.asks.at(-1).requestId, error: "offline" });
      await w.advance(1000);
    }
    assert.deepEqual(w.rows().map((row) => row.status), [undefined, "failed"]);
  }
});

test("an empty remote frame takes only the remote row", () => {
  const w = world();
  both(w);
  w.remote([], 2);
  assert.deepEqual(w.rows().map((row) => row.title), ["本机的"]);
});

test("another origin, a subframe, or an oversized frame is refused", () => {
  const w = world();
  both(w);
  const button = { action: "done", label: "完成" };
  const refused = [
    [[alert("x")], 2, { sender: {}, senderFrame: w.webContents.mainFrame }],
    [[alert("x")], 2, { sender: w.webContents, senderFrame: { url: `${REMOTE}/frame` } }],
    [Array.from({ length: 201 }, (_, i) => alert("x", { id: `r${i}` })), 2],
    [[alert("x".repeat(201))], 2],
    [[alert("x", { buttons: Array(6).fill(button) })], 2],
  ];
  for (const [alerts, seq, event] of refused) assert.equal(w.remote(alerts, seq, event), false);
  assert.deepEqual(w.rows().map((row) => row.title), ["本机的", "远程的"]);
});

test("rows of a page that went away stay 29 seconds and go at 30, unless it comes back", async () => {
  const w = world();
  both(w);
  w.webContents.emit("did-navigate");
  await w.advance(29_000);
  assert.equal(w.rows().length, 2);
  await w.advance(1000);
  assert.deepEqual(w.rows().map((row) => row.title), ["本机的"]);
  both(w);
  w.webContents.emit("render-process-gone");
  await w.advance(10_000);
  w.remote([alert("远程的")], 1);
  await w.advance(60_000);
  assert.equal(w.rows().length, 2);
});

test("a remote button is accepted exactly when the panel has a command for it", () => {
  const w = world();
  for (const action of Object.keys(COMMANDS)) assert.equal(w.remote([alert("x", { buttons: [{ action, label: action }] })]), true, action);
  for (const action of ["purge", "toString"]) assert.equal(w.remote([alert("x", { buttons: [{ action, label: action }] })]), false, action);
});
