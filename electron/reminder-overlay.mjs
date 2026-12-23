import { addTalkPanel } from "./talk-panel.mjs";

/** A click already on its way when the overlay appears must not answer it unread. */
export const SETTLE_MS = 800;
// Navigations this window never makes: main reads the pressed button from the address and stops it, so the page needs no script.
const ANSWERS = "https://reminder.invalid/";
const LOAD_LIMIT_MS = 5_000, REOPENS = 3, REOPEN_WINDOW_MS = 10 * 60_000;

const escaped = (text) => String(text).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const PRIMARY = ["done", "backfill"], DELAYS = ["snooze10", "snooze60", "tomorrow", "skip"];
const BUSY = { saving: "native.todo.saving", slow: "native.todo.slow", failed: "native.todo.failed", rejected: "native.todo.rejected" };

/** Once the keyboard is on the popup, Esc works and the way to get there is no news. */
const FOCUSED = ".esc{display:inline!important}.hint{visibility:hidden}";
const HOTKEY = "Control+Alt+R";

/**
 * The page of everything ringing: one, several, hidden, missed, or the question after a restore.
 * `allowed` is filled with the addresses it offers: nothing else is an answer.
 */
function todoPage({ rows, hideContent, older, halted }, { t, language, revealed, hotkey, allowed }) {
  const one = rows.length === 1, hidden = hideContent && !revealed;
  let landed = false;
  const link = (action, key, label, { className = "", land = false, suffix = "" } = {}) => {
    const path = `todo/${action}/${encodeURIComponent(key)}`;
    allowed.set(path, [action, key]);
    const focus = land && !landed;
    landed ||= focus;
    return `<a class="${className} ${action}"${focus ? " autofocus" : ""} draggable="false" href="${ANSWERS}${path}">${escaped(label)}${suffix}</a>`;
  };
  const esc = `<span class="esc"> Esc</span>`;
  const keyHint = `<span class="hint">${hotkey ? escaped(t("native.todo.keyboard")) : ""}</span>`;
  const dialog = (name, body) => page(`<main role="alertdialog" aria-label="${escaped(name)}" class="${rows.length > 1 && !hidden ? "many" : "one"}${!hidden && rows.some((row) => row.report?.length) ? " read" : ""}">${body}</main>`);
  const older_ = older && !hidden ? `<div class="older">${escaped(t("native.todo.older", { count: older }))} ${link("todos", "", t("native.todo.openTodo"), { className: "quiet" })}</div>` : "";

  if (!rows.length && !halted) {
    const title = t("native.todo.olderOnly", { count: older });
    return dialog(title, `<h2>${escaped(title)}</h2><nav class="answers">${link("todos", "", t("native.todo.openTodo"), { className: "main" })}</nav><footer><span></span>${keyHint}${link("all-close", "", t("native.todo.dismiss"), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }
  if (!rows.length) {
    const at = new Date(halted.backupAt);
    const day = `${new Intl.DateTimeFormat(language(), { weekday: "short" }).format(at)} ${at.getMonth() + 1}/${at.getDate()}`;
    const title = t("native.todo.halted", { count: halted.count });
    return dialog(title, `<h2>${escaped(title)}</h2><p class="wrap">${escaped(t("native.todo.haltedFrom", { day }))}</p><nav class="answers">${link("enable", "", t("native.todo.enable"), { className: "main" })}</nav><footer><span></span>${keyHint}${link("later", "", t("native.todo.later"), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }
  if (hidden) {
    const title = t(one ? "native.todo.hiddenOne" : "native.todo.hiddenMany", { count: rows.length });
    const later = rows.flatMap((row) => row.buttons).find((button) => button.action === "snooze10");
    return dialog(title, `<h2>${escaped(title)}</h2><div class="answers"><nav>${later ? link("all-snooze", "", one ? later.label : t("native.todo.snoozeAll"), { land: true }) : ""}</nav><nav class="first">${link("reveal", "", t("native.todo.reveal"), { className: "main" })}</nav></div><footer><span></span>${keyHint}${link("all-close", "", one ? t("native.todo.dismiss") : t("native.todo.closeAll", { count: rows.length }), { className: "quiet", land: true, suffix: esc })}</footer>`);
  }

  const written = (item) => (item.report?.length ? `<article>${item.report.map(({ kind, parts }) => {
    const tag = { heading: "h3", item: "div", code: "pre" }[kind] ?? "p";
    return `<${tag}>${parts.map((part) => {
      const text = part.strong ? `<b>${escaped(part.text)}</b>` : escaped(part.text);
      if (!part.href) return text;
      const path = `link/${allowed.size}`;
      allowed.set(path, ["link", part.href]);
      return `<a class="web" draggable="false" href="${ANSWERS}${path}">${text}</a>`;
    }).join("")}</${tag}>`;
  }).join("")}</article>` : "");
  const row = (item) => {
    const head = `<time>${escaped(item.when)}</time><h2 title="${escaped(item.title)}">${escaped(item.title)}</h2>${item.step ? `<p>${escaped(item.step)}</p>` : ""}${one ? written(item) : ""}`;
    if (BUSY[item.status]) {
      return `<section>${head}<div class="status" role="status">${escaped(t(BUSY[item.status]))}</div><nav>${item.status === "failed" ? link("retry", item.key, t("native.todo.retry")) : ""}${link("dismiss", item.key, t("native.todo.dismiss"), { land: true })}</nav></section>`;
    }
    const of = (actions, options) => item.buttons.filter((button) => actions.includes(button.action)).map((button) => link(button.action, item.key, button.label, typeof options === "function" ? options(button) : options)).join("");
    // A message to read or answer is what this one is about: opening it comes first.
    const toRead = one && !item.missed && Boolean(item.open.messageId);
    const openLink = item.missed ? "" : link("open", item.key, t(item.open.threadId ? "native.reminder.open" : "native.todo.openTodo"), { className: toRead ? "main" : "quiet" });
    const delays = (actions) => of(actions, (button) => ({ land: button.action === "snooze10" }));
    if (one) {
      return `<section>${head}<div class="answers"><nav>${toRead ? of(PRIMARY) : ""}${delays(DELAYS)}</nav><nav class="first">${toRead ? openLink : of(PRIMARY, { className: "main" })}</nav></div><footer>${toRead ? "<span></span>" : openLink}${keyHint}${of(["close"], { className: "quiet", land: true, suffix: esc })}</footer></section>`;
    }
    const later = of(DELAYS);
    return `<section>${head}<nav>${openLink}${later ? `<input type="checkbox" aria-label="${escaped(t("native.todo.more"))}">` : ""}${of(PRIMARY, { className: "main" })}${item.missed || item.leftover ? of(["close"]) : ""}</nav>${later ? `<nav class="later">${later}</nav>` : ""}${written(item)}</section>`;
  };
  if (one) return dialog(rows[0].title, row(rows[0]) + older_);
  const title = t(rows.every((item) => item.late) ? "native.todo.away" : "native.todo.many", { count: rows.length });
  const snoozable = rows.some((item) => item.buttons.some((button) => button.action === "snooze10"));
  return dialog(title, `<h1>${escaped(title)}</h1>${rows.map(row).join("")}${older_}<footer>${snoozable ? link("all-snooze", "", t("native.todo.snoozeAll"), { className: "quiet", land: true }) : "<span></span>"}${keyHint}${link("all-close", "", t("native.todo.closeAll", { count: rows.length }), { className: "quiet", land: true, suffix: esc })}</footer>`);
}

const page = (body) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escaped("MausBot")}</title><style>
*{box-sizing:border-box}
:root{--card:#161616;--ink:#fcfcfc;--ink2:#b4b4b4;--fill:#ffffff12;--hover:#ffffff26;--edge:#ffffff24;--focus:#4a9eff}
@media(prefers-color-scheme:light){:root{--card:#ffffff;--ink:#0d0d0d;--ink2:#555555;--fill:#00000012;--hover:#00000021;--edge:#0000001a;--focus:#0b62c4}}
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000000a6;font:15px system-ui,"Microsoft YaHei UI",sans-serif;color:var(--ink);user-select:none;overflow:hidden;animation:dim .16s ease-out}
main{width:min(720px,92vw);max-height:92vh;overflow-y:auto;padding:36px 48px 20px;border-radius:14px;border:1px solid var(--edge);background:var(--card);text-align:center;animation:rise .24s cubic-bezier(.22,1,.36,1)}
h1{margin:0 0 16px;font-size:15px;font-weight:500;color:var(--ink2)}
time{display:block;font-size:24px;line-height:32px;font-weight:500;color:var(--ink2);font-variant-numeric:tabular-nums}
h2{margin:12px 0 0;font-size:40px;line-height:48px;font-weight:600;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow-wrap:anywhere}
p{margin:8px 0 0;font-size:18px;line-height:26px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.read{width:min(1080px,94vw)}.one.read{display:flex;max-height:94vh;padding:32px 0 20px;overflow:hidden}.one.read section{display:flex;flex-direction:column;flex:1;min-width:0}.one.read section>:not(article){margin-left:56px;margin-right:56px}
.one.read time{font-size:16px;line-height:24px}.one.read h2{margin-top:4px;font-size:30px;line-height:40px;flex-shrink:0}.one.read .answers{flex-flow:row wrap;justify-content:center;gap:8px;margin-top:20px}.one.read .answers nav{margin-top:0}.one.read a.main{min-height:48px;min-width:160px}.one.read footer{margin-top:12px}
article{text-align:left;font-size:18px;line-height:30px;overflow-wrap:anywhere;user-select:text}.one article{flex:1;min-height:0;overflow-y:auto;margin-top:20px;padding:4px 56px 24px;border-block:1px solid var(--edge)}
.many article{flex-basis:100%;margin:4px 0 12px;padding:4px 20px 16px;border-radius:12px;background:var(--fill);font-size:16px;line-height:26px}
article>*{margin:8px 0 0;font-size:inherit;line-height:inherit;color:inherit;white-space:pre-line}article h3{margin-top:24px;font-size:1.15em;font-weight:600}article div{padding-left:20px}article div::before{content:"•";float:left;margin-left:-16px}article pre{padding:12px 16px;border-radius:8px;background:var(--fill);font:14px/22px Consolas,monospace;white-space:pre-wrap}
.answers{display:flex;flex-direction:column;align-items:center;margin-top:40px}.first{order:-1}
nav{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}.first+*,.answers nav:not(.first){margin-top:16px}
a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:999px;text-decoration:none;color:var(--ink);background:var(--fill)}
a:hover{background:var(--hover)}a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
article a.web{display:inline;min-height:0;padding:0;border-radius:2px;font-size:inherit;color:var(--focus);background:none;text-decoration:underline;text-underline-offset:3px;white-space:normal}
a.main{min-height:56px;min-width:220px;font-size:17px;font-weight:600;color:var(--card);background:var(--ink)}a.main:hover{opacity:.9}
a.quiet{min-height:32px;padding:0 8px;font-size:13px;background:none;color:var(--ink2)}
footer{display:flex;justify-content:space-between;align-items:center;margin-top:32px;font-size:13px;color:var(--ink2)}footer:empty{display:none}
.status{margin:40px 0 16px}.wrap{white-space:normal}.older{margin-top:12px;font-size:13px;color:var(--ink2)}
.many section{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:56px;padding:8px 0;text-align:left}
.many time{width:48px;font-size:14px;line-height:28px}.many h2{flex:1;min-width:160px;margin:0;font-size:20px;line-height:28px;-webkit-line-clamp:2}.many section>p{display:none}
.many nav{flex-wrap:nowrap;align-items:center}.many nav a{min-height:36px;min-width:0;padding:0 12px;font-size:13px;font-weight:400;white-space:nowrap}.many nav a.main{padding:0 16px;color:var(--ink);background:var(--fill)}
.many input{appearance:none;display:grid;place-items:center;width:36px;height:36px;margin:0;border-radius:999px;cursor:pointer;color:var(--ink2)}.many input::before{content:"⋯";font-size:18px}.many input:hover,.many input:checked{background:var(--fill)}.many input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.many .later{display:none;flex-basis:100%;justify-content:flex-end}.many section:has(input:checked) .later{display:flex}
.many .status{margin:0}.many section footer{margin:0}
main:has(h1){padding:32px 32px 20px}h1{text-align:left}main:has(h1)>footer{margin:32px -8px 0}
.esc{display:none;margin-left:6px}
@keyframes dim{from{opacity:0}}@keyframes rise{from{transform:translateY(12px) scale(.98)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style>${body}`)}`;

/**
 * What is ringing, over the whole screen the person is at, above every other app, whether or not this app's own window is
 * open. It takes no focus, so what they are typing elsewhere goes on, and stays until they answer.
 * Only a button or Esc answers: a popup that fails opens again, and one that keeps failing goes to `view.gaveUp()`.
 */
export function createReminderOverlay({ BrowserWindow, screen, t, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, shortcuts, language = () => undefined, openLink = () => {} }) {
  const allowed = new Map();
  let failures = [];
  let win = null, loading = null, view = null, loads = 0, shape = "", painted = "", shownAt = Infinity, revealed = false, hotkey = false, placed = "", watching = false;
  const bounds = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  /** Lays the window out again where the person is now: not a failure, and nothing sounds. */
  const replace = () => {
    if (!win) return;
    takeDown();
    next();
  };

  /** Forgotten before it is destroyed, so its own `closed` is not another failure. */
  const takeDown = () => {
    const target = win;
    win = null;
    clearTimer(loading);
    if (hotkey) shortcuts.unregister(HOTKEY);
    hotkey = false;
    if (target && !target.isDestroyed()) target.destroy();
  };

  const fail = (target) => {
    if (win !== target) return;
    takeDown();
    failures = [...failures.filter((at) => now() - at < REOPEN_WINDOW_MS), now()];
    if (failures.length > REOPENS) { view.gaveUp(); view = null; }
    next();
  };

  const address = () => {
    allowed.clear();
    return todoPage(view, { t, language, revealed, hotkey, allowed });
  };

  /** Keys reach the popup only once asked for: it never takes the focus by itself. */
  function takeKey() {
    if (hotkey || !shortcuts) return;
    hotkey = shortcuts.register(HOTKEY, () => win?.focus());
  }

  function load(target, url) {
    const ticket = ++loads;
    painted = url;
    clearTimer(loading);
    loading = setTimer(() => fail(target), LOAD_LIMIT_MS);
    // A load a later one replaced is refused by Electron; only the latest one's refusal is a failure.
    target.loadURL(url).catch(() => { if (ticket === loads) fail(target); });
  }

  function next() {
    if (win || !view) return;
    // Electron's `screen` cannot be touched before the app is ready, so it is watched from the first popup on.
    if (!watching) for (const event of ["display-removed", "display-metrics-changed"]) screen.on?.(event, replace);
    watching = true;
    const at = bounds();
    placed = JSON.stringify(at);
    const target = new BrowserWindow({
      ...at,
      frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, skipTaskbar: true, show: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // Electron/macOS: lets a click on an inactive window reach the page.
      acceptFirstMouse: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win = target;
    addTalkPanel(target);
    target.setAlwaysOnTop(true, "screen-saver");
    shownAt = Infinity;
    let visible = false, focused = false;
    const settled = () => win === target && now() - shownAt >= SETTLE_MS;
    const contents = target.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (!settled()) return;
      const answer = url.startsWith(ANSWERS) && allowed.get(url.slice(ANSWERS.length));
      if (!answer) return;
      if (answer[0] === "link") {
        // The browser comes up over the popup, which is still there behind it.
        target.setAlwaysOnTop(false);
        return openLink(answer[1]);
      }
      if (answer[0] !== "reveal") return view.act(...answer);
      revealed = true;
      shownAt = Infinity;
      load(target, address());
    });
    contents.on("before-input-event", (_event, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape" || !settled()) return;
      view.act(view.halted ? "later" : "all-close", "");
    });
    contents.on("render-process-gone", () => fail(target));
    target.on("closed", () => fail(target));
    target.on("focus", () => { focused = true; void contents.insertCSS(FOCUSED); });
    contents.on("did-finish-load", () => {
      if (win !== target) return;
      clearTimer(loading);
      if (shownAt === Infinity) shownAt = now();
      if (!visible) { visible = true; target.showInactive(); }
      if (focused) void contents.insertCSS(FOCUSED);
      view?.drawn(view.rows.map((row) => row.key));
    });
    takeKey();
    load(target, address());
  }

  return {
    /** Everything ringing now, or null. A change of what is listed waits out a click again. */
    sync(nextView) {
      const before = view;
      view = nextView;
      if (!view) {
        if (!before) return;
        takeDown();
        revealed = false;
        return;
      }
      const listed = JSON.stringify([view.rows.map((row) => [row.key, row.attempt]), Boolean(view.halted), view.older > 0]);
      const relisted = !before || listed !== shape;
      if (relisted) shownAt = Infinity;
      shape = listed;
      if (!win) return next();
      const rangAgain = before?.rows.some((old) => view.rows.some((row) => row.key === old.key && row.attempt > old.attempt));
      if (rangAgain && JSON.stringify(bounds()) !== placed) return replace();
      takeKey();
      if (relisted) win.setAlwaysOnTop(true, "screen-saver");
      const url = address();
      // The same words still load again: only a finished load starts the settle time.
      if (relisted || url !== painted) load(win, url);
    },
    close() {
      view = null;
      takeDown();
    },
  };
}
