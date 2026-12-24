import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import nativeText from "./native-text.cjs";
import { createReminderOverlay, SETTLE_MS } from "./reminder-overlay.mjs";
import { createTodoAlertsPanel } from "./todo-alerts.mjs";
import { handOverLegacyPopups } from "./todo-legacy-popups.mjs";

const FILE = "userData/reminder-popups.json", LOCAL = "http://127.0.0.1:8799", OTHER = "https://studio.example.com";
const { t } = nativeText.createNativeText({ saved: "zh" });

const entry = (id, origin = null, profile = null) => ({ id, title: "Scout", body: `Body ${id}`, place: { origin, profile }, target: { botId: "scout", threadId: `t-${id}` } });
const saved = (...reminders) => JSON.stringify({ v: 1, reminders });

function world(content) {
  const files = new Map(content === undefined ? [] : [[FILE, content]]);
  const fs = {
    readFileSync: (file) => { if (!files.has(file)) throw new Error("ENOENT"); return files.get(file); },
    writeFileSync: (file, text) => files.set(file, text),
    renameSync: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    rmSync: (file) => files.delete(file),
  };
  /** One launch of the app over the same disk. */
  const launch = ({ profile } = { profile: null }) => {
    const windows = [], sent = [], opened = [], at = { now: 0 };
    class Window extends EventEmitter {
      dead = false;
      webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
      constructor() { super(); windows.push(this); }
      setAlwaysOnTop() {}
      showInactive() {}
      async loadURL(url) { this.page = decodeURIComponent(url); }
      isDestroyed() { return this.dead; }
      destroy() { this.dead = true; }
    }
    const overlay = createReminderOverlay({
      BrowserWindow: Window, t, language: () => "zh-CN", now: () => at.now, setTimer: () => null, clearTimer: () => {},
      screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    });
    const panel = createTodoAlertsPanel({
      overlay, t, now: () => at.now, setTimer: () => null, clearTimer: () => {}, beep: () => {}, banner: () => ({}), toast: { show() {}, close() {} },
      open: (target, key) => opened.push([target, key]), request: async () => assert.fail("a leftover popup is not a todo"),
    });
    const handOver = handOverLegacyPopups({ file: FILE, fs, localOrigin: () => LOCAL, profile: () => profile, send: (message) => sent.push(message), panel });
    const win = () => windows.at(-1);
    const links = () => [...win().page.matchAll(/href="https:\/\/reminder\.invalid\/(todo\/([\w-]+)\/[^"]*)"[^>]*>(.*?)<\/a>/g)]
      .map(([, path, action, label]) => ({ path, action, label: label.replace(/<[^>]*>/g, "") }));
    const press = (label) => {
      win().webContents.emit("did-finish-load");
      at.now += SETTLE_MS;
      const link = links().find((one) => one.label.startsWith(label));
      assert.ok(link, `no ${label}`);
      win().webContents.emit("will-navigate", { preventDefault() {} }, `https://reminder.invalid/${link.path}`);
    };
    const escape = () => { win().webContents.emit("did-finish-load"); at.now += SETTLE_MS; win().webContents.emit("before-input-event", {}, { type: "keyDown", key: "Escape" }); };
    return { handOver, windows, sent, opened, win, links, press, escape };
  };
  const ids = () => files.has(FILE) ? JSON.parse(files.get(FILE)).reminders.map((one) => one.id) : null;
  return { files, launch, ids };
}

const handed = (...list) => [{ type: "todo.legacy_popups", reminders: list.map((id) => ({ id, title: "Scout", body: `Body ${id}`, botId: "scout", threadId: `t-${id}` })) }];

test("this computer's leftovers go to the server; another server's shows with only got it and open chat", () => {
  const app = world(saved(entry("a"), entry("far", OTHER), entry("b"))).launch();
  assert.deepEqual(app.sent, handed("a", "b"));
  assert.ok(app.win().page.includes("Body far"));
  assert.deepEqual(app.links().map((link) => link.label), ["打开聊天", "知道了 Esc"]);
});

test("nothing is deleted before done; done leaves the other server's, and answering that removes the file", () => {
  const disk = world(saved(entry("a"), entry("far", OTHER), entry("b"), entry("work", null, "work")));
  const before = disk.files.get(FILE);
  disk.launch();
  assert.equal(disk.files.get(FILE), before);
  const app = disk.launch();
  assert.deepEqual(app.sent, handed("a", "b"));
  assert.equal(app.handOver.receive({ type: "todo.alerts" }), false);
  assert.equal(app.handOver.receive({ type: "todo.legacy_popups.done", ids: ["a", "b", "far"] }), true);
  assert.deepEqual(disk.ids(), ["far", "work"], "another workspace's waits for its own launch, and done never takes another server's");
  disk.files.set(FILE, saved(entry("far", OTHER)));
  app.press("知道了");
  assert.equal(disk.files.has(FILE), false);
  assert.equal(app.win().dead, true);
});

test("open chat opens it where it came from, and Esc closes several", () => {
  const disk = world(saved(entry("far", OTHER)));
  const app = disk.launch();
  app.press("打开聊天");
  assert.deepEqual(app.opened, [[{ botId: "scout", threadId: "t-far" }, `${OTHER}\n`]]);
  assert.equal(disk.ids(), null);

  const two = world(saved(entry("far", OTHER), entry("farther", OTHER)));
  const several = two.launch();
  assert.deepEqual(several.links().map((link) => link.label).sort(), ["全部关闭（2 件） Esc", "打开聊天", "打开聊天", "知道了", "知道了"]);
  several.escape();
  assert.equal(two.ids(), null);
});

test("a missing or broken file sends nothing and throws nothing", () => {
  for (const content of [undefined, "{", "null", JSON.stringify({ v: 2, reminders: [] })]) {
    const disk = world(content);
    const app = disk.launch();
    assert.deepEqual([app.sent, app.windows.length, disk.files.get(FILE)], [[], 0, content]);
  }
});

test("a launch on another data folder hands nothing over", () => {
  const disk = world(saved(entry("a")));
  const app = disk.launch();
  assert.deepEqual(app.sent, handed("a"));
  const elsewhere = disk.launch({ profile: undefined });
  assert.deepEqual([elsewhere.sent, disk.ids()], [[], ["a"]]);
});
