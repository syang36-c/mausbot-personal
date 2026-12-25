import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { CARD_MIN, CARD_SIZE, STACK_SIZE, createCardWindow, onScreen, pulled, unfolded } from "./card-window.mjs";

const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

test("a grip moves or sizes the card, never below its least size, with the far edge still", () => {
  const from = { x: 100, y: 100, width: 468, height: 648 };
  assert.deepEqual(pulled(from, "move", 5, -7), { ...from, x: 105, y: 93 });
  assert.deepEqual(pulled(from, "rb", 50, 60), { ...from, width: 518, height: 708 });
  const narrow = pulled(from, "l", 900, 0);
  assert.equal(narrow.width, CARD_MIN.width);
  assert.equal(narrow.x + narrow.width, from.x + from.width);
  assert.equal(pulled(from, "b", 0, -900).height, CARD_MIN.height);
});

test("a card kept on a screen that is gone comes back within reach", () => {
  const back = onScreen({ x: 4000, y: 200 }, CARD_SIZE, [AREA]);
  assert.ok(back.x < AREA.width && back.y === 200);
  assert.deepEqual(onScreen({ x: -300, y: 50 }, CARD_SIZE, [AREA, { x: -1920, y: 0, width: 1920, height: 1040 }]), { x: -300, y: 50, ...CARD_SIZE });
});

function setup(t, { available = () => true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omb-card-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const windows = [], handlers = {}, calls = { page: [], reveal: 0, links: [] };
  let cursor = { x: 0, y: 0 };
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; this.shown = false; this.top = false; this.gone = false; this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, ipc: { handle() {} }, isDestroyed: () => this.gone, send: (...args) => this.sent.push(args) });
      windows.push(this);
    }
    isDestroyed() { return this.gone; } destroy() { this.gone = true; this.emit("closed"); } isVisible() { return this.shown; }
    show() { this.shown = true; } showInactive() { this.shown = true; } hide() { this.shown = false; } focus() {}
    /** As Windows does for a window already shown on top while another program is in front. */ setAlwaysOnTop(on) { this.top = on && !(this.top && this.shown); } isAlwaysOnTop() { return Boolean(this.top); } getBounds() { return { ...this.bounds }; } setBounds(bounds) { this.bounds = { ...bounds }; } loadURL(url) { this.url = url; return Promise.resolve(); }
  }
  const make = () => createCardWindow({
    BrowserWindow: FakeWindow, ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } }, guard: (_channel, handler) => handler, file: path.join(dir, "card.json"),
    screen: { getAllDisplays: () => [{ workArea: AREA }], getPrimaryDisplay: () => ({ workArea: AREA }), getCursorScreenPoint: () => cursor, on() {} },
    origin: () => "http://127.0.0.1:1", available, page: () => ({ isDestroyed: () => false, send: (...args) => calls.page.push(args) }), reveal: () => { calls.reveal++; }, openLink: (link) => calls.links.push(link), openExternal() {}, contextMenu() {},
  });
  const say = (channel, value) => windows.at(-1).webContents.emit("ipc-message", {}, `card-window:${channel}`, value);
  return { make, windows, handlers, calls, say, point: (x, y) => { cursor = { x, y }; }, saved: () => JSON.parse(readFileSync(path.join(dir, "card.json"), "utf8")) };
}

test("the card shows only when there is something, on top, and stays where it was dragged after a restart", (t) => {
  const s = setup(t);
  s.make().start();
  const [win] = s.windows;
  assert.equal(win.url, "http://127.0.0.1:1/card");
  assert.equal(win.shown, false);
  s.say("wanted", true);
  assert.equal(win.shown, true);
  assert.equal(win.top, true);
  s.say("grab", "move"); s.point(-200, 30); s.say("pull"); s.say("drop");
  s.say("set", { pinned: false });
  assert.equal(win.top, false);
  const { x, y } = win.bounds;
  s.make().start();
  s.say("wanted", true);
  assert.deepEqual([s.windows[1].bounds.x, s.windows[1].bounds.y, s.windows[1].top], [x, y, false]);
});

test("it folds to a stack, opens again at its size, and goes into the app and back", (t) => {
  const s = setup(t);
  s.make().start();
  const [win] = s.windows;
  s.say("wanted", true);
  const before = win.getBounds();
  s.say("set", { where: "stack" });
  assert.deepEqual([win.bounds.width, win.bounds.height], [STACK_SIZE.width, STACK_SIZE.height]);
  s.handlers["cards:open"]({}, { messageId: "m1", evil: "x" });
  assert.deepEqual(win.getBounds(), before);
  assert.deepEqual(win.sent.at(-1), ["cards:open", { messageId: "m1" }]);
  s.say("set", { where: "app" });
  assert.equal(win.shown, false);
  assert.equal(s.calls.reveal, 1);
  assert.deepEqual(s.calls.page.at(-1), ["cards:place", { where: "app", pinned: true }]);
  s.handlers["cards:open"]({}, { cardId: "c1" });
  assert.deepEqual(s.calls.page.at(-1), ["cards:open", { cardId: "c1" }]);
  s.handlers["cards:set"]({}, { where: "card" });
  assert.equal(win.shown, true);
  assert.equal(s.saved().where, "card");
});

test("asked for, an empty card comes up too, until it is folded away", (t) => {
  const s = setup(t);
  s.make().start();
  const [win] = s.windows;
  s.handlers["cards:open"]({}, {});
  assert.equal(win.shown, true);
  s.say("wanted", false);
  assert.equal(win.shown, true);
  s.say("set", { where: "stack" });
  assert.equal(win.shown, false);
  s.handlers["cards:open"]({}, {});
  assert.deepEqual([win.shown, win.bounds.width], [true, CARD_SIZE.width]);
});

test("placed again while it shows, it stays on top", (t) => {
  const s = setup(t), cards = s.make();
  cards.start();
  s.say("wanted", true);
  cards.refresh();
  assert.equal(s.windows[0].top, true);
});

test("away from this computer there is no card, and a page's odd words change nothing", (t) => {
  let here = true;
  const s = setup(t, { available: () => here });
  const cards = s.make();
  cards.start();
  s.say("wanted", true);
  s.say("set", { where: "nowhere", pinned: "yes" });
  assert.deepEqual([s.saved().where, s.saved().pinned], ["card", true]);
  s.say("chat", { botId: "b/../", threadId: "t" });
  s.say("chat", { botId: "b", threadId: "t" });
  assert.deepEqual(s.calls.links, ["openmausbot://thread/t?bot=b"]);
  here = false;
  cards.refresh();
  assert.equal(s.windows[0].shown, false);
});

test("a screen that gives the size back rounded up does not make the card grow with each drag", (t) => {
  const s = setup(t);
  s.make().start();
  const [win] = s.windows;
  win.getBounds = () => ({ ...win.bounds, width: win.bounds.width + 1, height: win.bounds.height + 1 });
  s.say("wanted", true);
  for (const x of [-40, 0, -40]) { s.say("grab", "move"); s.point(x, 0); s.say("pull"); s.say("drop"); }
  assert.deepEqual(s.saved().size, CARD_SIZE);
  s.say("grab", "rb"); s.point(-40 + 30, 20); s.say("pull"); s.say("drop");
  assert.deepEqual(s.saved().size, { width: CARD_SIZE.width + 30, height: CARD_SIZE.height + 20 });
});

test("a card that comes after an empty one was opened neither unfolds the stack nor takes the keyboard, and the window goes with the last", (t) => {
  const s = setup(t);
  s.make().start();
  const [win] = s.windows;
  let focused = 0;
  win.focus = () => { focused++; };
  s.handlers["cards:open"]({}, { cardId: "c1" });
  assert.equal(win.shown, true);
  s.say("set", { where: "stack" });
  focused = 0;
  s.say("wanted", true);
  assert.deepEqual([win.bounds.width, focused], [STACK_SIZE.width, 0]);
  assert.deepEqual(win.sent.at(-1), ["cards:open", { cardId: "c1" }]);
  s.say("wanted", false);
  assert.equal(win.shown, false);
});

test("a stack dragged elsewhere unfolds there, whole on the screen; the top edge sizes it too", () => {
  assert.deepEqual(unfolded({ x: AREA.x + 10, y: AREA.y + AREA.height - 60 }, CARD_SIZE, [AREA]), { x: AREA.x, y: AREA.y + AREA.height - CARD_SIZE.height });
  assert.deepEqual(pulled({ x: 0, y: 100, ...CARD_SIZE }, "t", 0, -50), { x: 0, y: 50, width: CARD_SIZE.width, height: CARD_SIZE.height + 50 });
});
