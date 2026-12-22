import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { clipboardLink, createKbToast, installKbCapture } from "./kb-capture.mjs";

const WORDS = { "native.kb.captured": "Got it: {title}", "native.kb.noLink": "No link on the clipboard", "native.kb.failed": "Couldn't save: {reason}" };
const t = (key, params = {}) => WORDS[key].replace(/\{(\w+)\}/g, (_, name) => params[name]);

function press({ text, request }) {
  const registered = [];
  const toasts = [];
  const calls = [];
  const globalShortcut = { register: (key, handler) => { registered.push({ key, handler }); return true; }, unregister() {} };
  const handle = installKbCapture({
    globalShortcut,
    clipboard: { readText: () => text },
    prefs: { kbCaptureKey: () => "Control+Alt+K" },
    localServerRequest: async (route, init) => { calls.push({ route, init }); return request(); },
    toast: message => toasts.push(message),
    t,
    log() {},
  });
  return { registered, toasts, calls, handle, fire: () => registered[0].handler() };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("clipboardLink takes the first link, the words before it, or the host", () => {
  assert.deepEqual(clipboardLink("周末露营清单 https://xhslink.com/a/AbC ，复制后打开【小红书】"), { url: "https://xhslink.com/a/AbC", title: "周末露营清单" });
  assert.deepEqual(clipboardLink("https://example.com/p?id=1 复制后打开【小红书】"), { url: "https://example.com/p?id=1", title: "example.com" });
  assert.equal(clipboardLink("hello"), null);
  assert.equal(clipboardLink("[文章](https://example.com/post)").url, "https://example.com/post");
  assert.equal(clipboardLink("https://en.wikipedia.org/wiki/Foo_(bar)").url, "https://en.wikipedia.org/wiki/Foo_(bar)");
  assert.equal(clipboardLink("[水星](https://en.wikipedia.org/wiki/Mercury_(planet))").url, "https://en.wikipedia.org/wiki/Mercury_(planet)");
  assert.equal(clipboardLink("https://example.org/search?q=%28x)").url, "https://example.org/search?q=%28x)");
  const long = clipboardLink(`${"字".repeat(79)}😀 https://example.com/a`).title;
  assert.equal(clipboardLink(`${"字".repeat(80)}😀 https://example.com/a`).title, "字".repeat(80));
  assert.equal(long, `${"字".repeat(79)}😀`);
  assert.equal(clipboardLink("x".repeat(100) + " https://a.io/").title.length, 80);
});

test("the shortcut sends the clipboard link to the host and says so", async () => {
  const { registered, toasts, calls, fire } = press({ text: "周末露营清单 https://xhslink.com/a/AbC ，复制后打开【小红书】", request: () => ({ status: 202 }) });
  assert.equal(registered[0].key, "Control+Alt+K");
  fire();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, "/api/kb/captures");
  assert.equal(calls[0].init.method, "POST");
  const body = JSON.parse(calls[0].init.body);
  assert.ok(body.id);
  assert.deepEqual({ ...body, id: undefined }, { id: undefined, url: "https://xhslink.com/a/AbC", title: "周末露营清单", source: "shortcut" });
  assert.deepEqual(toasts, ["Got it: 周末露营清单"]);
});

test("no link on the clipboard sends nothing", async () => {
  const { toasts, calls, fire } = press({ text: "hello", request: () => ({ status: 202 }) });
  fire();
  await settle();
  assert.equal(calls.length, 0);
  assert.deepEqual(toasts, ["No link on the clipboard"]);
});

test("a copied Markdown link is titled by its label", async () => {
  const { calls, fire } = press({ text: "[文章标题](https://example.org/article)", request: () => ({ status: 202 }) });
  fire();
  await settle();
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.url, body.title], ["https://example.org/article", "文章标题"]);
});

test("a bare link is titled by its host in the request and the toast", async () => {
  const { toasts, calls, fire } = press({ text: "https://example.com/p?id=1", request: () => ({ status: 202 }) });
  fire();
  await settle();
  assert.equal(JSON.parse(calls[0].init.body).title, "example.com");
  assert.deepEqual(toasts, ["Got it: example.com"]);
});

test("a refused or non-202 request shows the reason and no success", async () => {
  const refused = press({ text: "https://example.com/", request: () => Promise.reject(new Error("connect ECONNREFUSED")) });
  refused.fire();
  await settle();
  assert.deepEqual(refused.toasts, ["Couldn't save: connect ECONNREFUSED"]);
  const rejected = press({ text: "https://example.com/", request: () => ({ status: 500 }) });
  rejected.fire();
  await settle();
  assert.deepEqual(rejected.toasts, ["Couldn't save: HTTP 500"]);
  const told = press({ text: "https://example.com/", request: () => ({ status: 404, json: async () => ({ error: "There is no knowledge base yet" }) }) });
  told.fire();
  await settle();
  assert.deepEqual(told.toasts, ["Couldn't save: There is no knowledge base yet"]);
});

function toastHarness() {
  const made = [];
  class Win {
    constructor(options) { Object.assign(this, { options, urls: [], calls: [], closed: false, webContents: new EventEmitter() }); made.push(this); }
    setAlwaysOnTop(...args) { this.calls.push(["setAlwaysOnTop", ...args]); }
    loadURL(url) { this.urls.push(url); return Promise.resolve(); }
    showInactive() { this.calls.push(["showInactive"]); }
    isDestroyed() { return this.closed; }
    close() { this.closed = true; }
  }
  const screen = { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) };
  return { made, screen, Win, toast: createKbToast({ BrowserWindow: Win, screen }) };
}

test("the toast is an unfocusable window that closes after 3 seconds", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { made, toast } = toastHarness();
    toast.show("甲");
    assert.equal(made.length, 1);
    assert.equal(made[0].options.focusable, false);
    assert.equal(made[0].options.frame, false);
    assert.equal(made[0].options.skipTaskbar, true);
    assert.ok(made[0].calls.some(call => call[0] === "setAlwaysOnTop" && call[1] === true));
    assert.ok(made[0].calls.some(call => call[0] === "showInactive"));
    mock.timers.tick(2999);
    assert.equal(made[0].closed, false);
    mock.timers.tick(1);
    assert.equal(made[0].closed, true);
  } finally { mock.timers.reset(); }
});

test("a lifted toast leaves the corner free for the other one", () => {
  const { made, screen, Win } = toastHarness();
  const lifted = createKbToast({ BrowserWindow: Win, screen, lift: true }), corner = createKbToast({ BrowserWindow: Win, screen });
  lifted.show("甲");
  corner.show("乙");
  assert.ok(made[0].options.y + made[0].options.height <= made[1].options.y);
  lifted.close();
  corner.close();
});

test("a toast with an action stays 6 seconds and runs it once when pressed", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { made, toast } = toastHarness();
    let ran = 0;
    toast.show("已完成", { action: "撤销", run: () => ran++ });
    mock.timers.tick(5999);
    assert.equal(made[0].closed, false);
    made[0].webContents.emit("will-navigate", { preventDefault() {} });
    assert.deepEqual([ran, made[0].closed], [1, true]);
  } finally { mock.timers.reset(); }
});

test("a second toast reuses the window and restarts the 3 seconds", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { made, toast } = toastHarness();
    toast.show("甲");
    mock.timers.tick(1000);
    toast.show("乙");
    assert.equal(made.length, 1);
    assert.ok(decodeURIComponent(made[0].urls.at(-1)).includes("乙"));
    mock.timers.tick(2999);
    assert.equal(made[0].closed, false);
    mock.timers.tick(1);
    assert.equal(made[0].closed, true);
  } finally { mock.timers.reset(); }
});

test("the toast text is plain markup the page's own policy lets through", () => {
  const { made, toast } = toastHarness();
  toast.show("<b>甲</b> & 乙");
  const page = decodeURIComponent(made[0].urls.at(-1));
  assert.ok(!page.includes("<script"));
  assert.ok(page.includes("&#60;b&#62;甲&#60;/b&#62; &#38; 乙</body>"));
  toast.close();
});

test("a shortcut Electron rejects is logged and does not stop the start", () => {
  const logs = [];
  const capture = installKbCapture({
    globalShortcut: { register() { throw new TypeError("conversion failure"); }, unregister() { throw new Error("never registered"); } },
    clipboard: { readText: () => "" }, prefs: { kbCaptureKey: () => "Bogus+Key" }, localServerRequest() {}, toast() {}, t: key => key, log: line => logs.push(line),
  });
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes("Bogus+Key"));
  capture.close();
});
