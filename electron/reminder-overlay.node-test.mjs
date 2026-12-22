import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createReminderOverlay, reminderPage, SETTLE_MS } from "./reminder-overlay.mjs";
import { isTalkPanel } from "./talk-panel.mjs";

function world() {
  const windows = [], answers = [], at = { now: 0 };
  class Window extends EventEmitter {
    calls = []; dead = false;
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    constructor(options) { super(); this.options = options; windows.push(this); }
    setAlwaysOnTop(...args) { this.calls.push(["top", ...args]); }
    showInactive() { this.calls.push(["show"]); }
    async loadURL(url) { this.page = decodeURIComponent(url); }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit("closed"); }
    load() { this.webContents.emit("did-finish-load"); }
    press(answer) { let stopped = false; this.webContents.emit("will-navigate", { preventDefault: () => { stopped = true; } }, `https://reminder.invalid/${answer}`); assert.ok(stopped); }
  }
  const overlay = createReminderOverlay({
    BrowserWindow: Window, t: (key) => key, now: () => at.now,
    screen: { getCursorScreenPoint: () => ({ x: 2000, y: 5 }), getDisplayNearestPoint: ({ x }) => ({ bounds: { x: x > 1920 ? 1920 : 0, y: 0, width: 1920, height: 1080 } }) },
  });
  return { overlay, windows, answers, at, add: (id, body = id) => overlay.add({ id, title: "Scout", body, answered: (open) => answers.push([id, open]) }) };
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
  assert.deepEqual(w.answers.at(-1), ["r-3", false]);
  assert.ok(w.windows[2].dead, "a dead page never keeps the screen covered");
  assert.equal(w.windows.length, 3);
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
