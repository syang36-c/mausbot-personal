import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createReminderOverlay, reminderPage, SETTLE_MS } from "./reminder-overlay.mjs";
import { isTalkPanel } from "./talk-panel.mjs";

function world() {
  const windows = [], answers = [], abandoned = [], timers = new Set(), at = { now: 0, refuseLoad: false };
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
    press(answer) { let stopped = false; this.webContents.emit("will-navigate", { preventDefault: () => { stopped = true; } }, `https://reminder.invalid/${answer}`); assert.ok(stopped); }
  }
  const overlay = createReminderOverlay({
    BrowserWindow: Window, t: (key) => key, now: () => at.now, gaveUp: (reminder) => abandoned.push(reminder.id),
    setTimer: (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; },
    clearTimer: (timer) => timers.delete(timer),
    screen: { getCursorScreenPoint: () => ({ x: 2000, y: 5 }), getDisplayNearestPoint: ({ x }) => ({ bounds: { x: x > 1920 ? 1920 : 0, y: 0, width: 1920, height: 1080 } }) },
  });
  const advance = (ms) => {
    at.now += ms;
    for (const timer of timers) if (timer.due <= at.now && timers.delete(timer)) timer.run();
  };
  return { overlay, windows, answers, abandoned, at, advance, add: (id, body = id) => overlay.add({ id, title: "Scout", body, answered: (open) => answers.push([id, open]) }) };
}

test("a reminder covers the screen the person is at, above other apps and without taking the focus, once however often it arrives", () => {
  const w = world();
  w.add("r-1"); w.add("r-1");
  assert.equal(w.windows.length, 1);
  const [win] = w.windows;
  assert.deepEqual([win.options.x, win.options.width, win.options.height], [1920, 1920, 1080]);
  assert.deepEqual(win.calls, [["top", true, "screen-saver"]]);
  win.load();
  assert.deepEqual(win.calls.at(-1), ["show"]);
  assert.ok(isTalkPanel(win), "never taken for a window of the app");
});

test("it stays until answered, not by a click already on its way, and the next one follows", () => {
  const w = world();
  w.add("r-1"); w.add("r-2"); w.add("r-3");
  w.windows[0].load();
  w.at.now = SETTLE_MS - 1; w.windows[0].press("ok");
  assert.deepEqual(w.answers, []);
  w.at.now = SETTLE_MS; w.windows[0].press("ok");
  assert.deepEqual(w.answers, [["r-1", false]]);
  assert.ok(w.windows[0].dead);
  w.windows[1].load(); w.at.now += SETTLE_MS; w.windows[1].press("open");
  assert.deepEqual(w.answers.at(-1), ["r-2", true]);
  w.windows[2].webContents.emit("render-process-gone");
  assert.equal(w.answers.length, 2, "a crash answers nothing");
  assert.ok(w.windows[2].dead, "a dead page never keeps the screen covered");
  assert.equal(w.windows.length, 4);
});

test("one whose banner was clicked goes without an answer; quitting takes all down", () => {
  const w = world();
  w.add("r-1"); w.add("r-2"); w.add("r-3");
  w.overlay.drop("r-1"); w.overlay.drop("r-3");
  assert.deepEqual([w.windows.length, w.windows[0].dead], [2, true]);
  w.overlay.close();
  assert.deepEqual([w.windows.length, w.windows[1].dead, w.answers.length], [2, true, 0]);
});

test("the person's words are shown as written, never as markup", () => {
  const page = decodeURIComponent(reminderPage({ title: "S", body: "<img src=x> & \"go\"\nnow", gotIt: "OK", open: "Open" }));
  assert.ok(page.includes("&#60;img src=x&#62; &#38; &#34;go&#34;\nnow"));
});

const shows = (win, id) => !win.dead && win.page.includes(`<p id="b">${id}</p>`);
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
    w.add("r-1");
    await fail(w);
    assert.equal(w.windows.length, 2, name);
    assert.ok(w.windows[0].dead && shows(w.windows[1], "r-1"), name);
    assert.deepEqual(w.answers, [], name);
  }
});

test("the fourth failure within ten minutes gives that popup up and shows the next", () => {
  for (const [fourth, abandoned, shown] of [[10 * 60_000 - 1, ["r-1"], "r-2"], [10 * 60_000, [], "r-1"]]) {
    const w = world();
    w.add("r-1"); w.add("r-2");
    for (let i = 0; i < 3; i++) crash(w.windows.at(-1));
    w.at.now = fourth; crash(w.windows.at(-1));
    assert.deepEqual(w.abandoned, abandoned);
    assert.ok(shows(w.windows.at(-1), shown));
    assert.deepEqual(w.answers, []);
  }
});

test("a reopened popup is answered as usual, and quitting opens no more", () => {
  const w = world();
  w.add("r-1"); w.add("r-2");
  crash(w.windows[0]);
  w.windows[1].load(); w.advance(SETTLE_MS); w.windows[1].press("ok");
  assert.deepEqual(w.answers, [["r-1", false]]);
  w.windows[2].load(); w.advance(60_000);
  assert.equal(w.windows.length, 3, "one that loaded is not reopened for being slow");
  w.overlay.close();
  w.advance(60_000);
  assert.equal(w.windows.length, 3);
});
