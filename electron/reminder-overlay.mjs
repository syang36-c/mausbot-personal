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
  const dialog = (name, body) => page(`<main role="alertdialog" aria-label="${escaped(name)}" class="${rows.length > 1 && !hidden ? "many" : "one"}">${body}</main>`);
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

  const row = (item) => {
    const head = `<time>${escaped(item.when)}</time><h2 title="${escaped(item.title)}">${escaped(item.title)}</h2>${item.step ? `<p>${escaped(item.step)}</p>` : ""}`;
    if (BUSY[item.status]) {
      return `<section>${head}<div class="status" role="status">${escaped(t(BUSY[item.status]))}</div><nav>${item.status === "failed" ? link("retry", item.key, t("native.todo.retry")) : ""}${link("dismiss", item.key, t("native.todo.dismiss"), { land: true })}</nav></section>`;
    }
    const of = (actions, options) => item.buttons.filter((button) => actions.includes(button.action)).map((button) => link(button.action, item.key, button.label, typeof options === "function" ? options(button) : options)).join("");
    const openLink = item.missed ? "" : link("open", item.key, t(item.open.threadId ? "native.reminder.open" : "native.todo.openTodo"), { className: "quiet" });
    const delays = (actions) => of(actions, (button) => ({ land: button.action === "snooze10" }));
    if (one) {
      return `<section>${head}<div class="answers"><nav>${delays(DELAYS)}</nav><nav class="first">${of(PRIMARY, { className: "main" })}</nav></div><footer>${openLink}${keyHint}${of(["close"], { className: "quiet", land: true, suffix: esc })}</footer></section>`;
    }
    const more = of(["snooze60"]) + openLink;
    return `<section>${head}<div class="answers"><nav>${delays(["snooze10", "tomorrow", "skip"])}</nav><nav class="first">${of(PRIMARY, { className: "main" })}${item.missed ? of(["close"]) : ""}</nav></div>${more ? `<details><summary aria-label="${escaped(t("native.todo.more"))}">⋯</summary><nav>${more}</nav></details>` : ""}</section>`;
  };
  if (one) return dialog(rows[0].title, row(rows[0]) + older_);
  const title = t(rows.every((item) => item.late) ? "native.todo.away" : "native.todo.many", { count: rows.length });
  const snoozable = rows.some((item) => item.buttons.some((button) => button.action === "snooze10"));
  return dialog(title, `<h1>${escaped(title)}</h1>${rows.map(row).join("")}${older_}<footer>${snoozable ? link("all-snooze", "", t("native.todo.snoozeAll"), { className: "quiet" }) : "<span></span>"}${keyHint}${link("all-close", "", t("native.todo.closeAll", { count: rows.length }), { className: "quiet", land: true, suffix: esc })}</footer>`);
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
.answers{display:flex;flex-direction:column;align-items:center;margin-top:40px}.first{order:-1}
nav{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}.first+*,.answers nav:not(.first){margin-top:16px}
a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:999px;text-decoration:none;color:var(--ink);background:var(--fill)}
a:hover{background:var(--hover)}a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
a.main{min-height:56px;min-width:220px;font-size:17px;font-weight:600;color:var(--card);background:var(--ink)}a.main:hover{opacity:.9}
a.quiet{min-height:32px;padding:0 8px;font-size:13px;background:none;color:var(--ink2)}
footer{display:flex;justify-content:space-between;align-items:center;margin-top:32px;font-size:13px;color:var(--ink2)}footer:empty{display:none}
.status{margin:40px 0 16px}.wrap{white-space:normal}.older{margin-top:12px;font-size:13px;color:var(--ink2)}
.many section{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:56px;padding:8px 0;text-align:left}
.many time{width:48px;font-size:14px;line-height:28px}.many h2{flex:1;min-width:160px;margin:0;font-size:20px;line-height:28px;-webkit-line-clamp:2}.many p{display:none}
.many .answers{flex-direction:row;align-items:center;margin:0;gap:8px}.many .first{order:1;margin:0}.many .answers nav:not(.first){margin:0}
.many .answers a,.many a.main{min-height:36px;min-width:0;padding:0 8px;font-size:13px;font-weight:400;color:var(--ink2);background:none;white-space:nowrap}.many .answers .tomorrow,.many .answers .skip{min-width:104px}.many .answers a.main{padding:0 16px;color:var(--ink);background:var(--fill)}
.many .status{margin:0}.many section footer{margin:0}
main:has(h1){padding:32px 32px 20px}h1{text-align:left}main:has(h1)>footer{margin:32px -8px 0}
details{position:relative}summary{list-style:none;cursor:pointer;padding:0 8px;color:var(--ink2)}details nav{justify-content:flex-end}
.esc{display:none;margin-left:6px}
@keyframes dim{from{opacity:0}}@keyframes rise{from{transform:translateY(12px) scale(.98)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style>${body}`)}`;

export const reminderPage = ({ title, body, gotIt, open }) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escaped(title)}</title><style>
*{box-sizing:border-box}
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#000000a6;font:16px system-ui,"Microsoft YaHei UI",sans-serif;color:#fcfcfc;user-select:none;overflow:hidden;animation:dim .2s ease-out}
main{width:min(640px,86vw);padding:44px 48px 36px;border-radius:28px;border:1px solid #ffffff24;background:#161616;box-shadow:0 32px 120px #000000b3;text-align:center;animation:rise .35s cubic-bezier(.2,1.2,.3,1)}
svg{width:56px;height:56px;color:#ffab2e;animation:ring .9s ease-in-out .35s 3}
h1{margin:14px 0 0;font-size:16px;font-weight:500;color:#b4b4b4}
p{margin:14px 0 32px;max-height:50vh;overflow-y:auto;font-size:30px;line-height:1.45;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere}
a{display:inline-block;margin:0 6px;padding:13px 30px;border-radius:999px;font-size:16px;text-decoration:none;color:#fcfcfc;background:#ffffff1f}
a:hover{background:#ffffff33}a:focus-visible{outline:3px solid #4a9eff;outline-offset:2px}
a.main{color:#111;background:#fcfcfc}a.main:hover{background:#dedede}
@keyframes dim{from{opacity:0}}@keyframes rise{from{transform:translateY(28px) scale(.94)}}
@keyframes ring{0%,100%{transform:rotate(0)}20%,60%{transform:rotate(-16deg)}40%,80%{transform:rotate(16deg)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style><main role="alertdialog" aria-labelledby="t" aria-describedby="b"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3M6.4 18.7 4 21M17.6 18.7 20 21"/></svg><h1 id="t">${escaped(title)}</h1><p id="b">${escaped(body)}</p><a class="main" draggable="false" href="${ANSWERS}ok">${escaped(gotIt)}</a><a draggable="false" href="${ANSWERS}open">${escaped(open)}</a></main>`)}`;

/**
 * A reminder over the whole screen the person is at, above every other app, whether or not this app's own window is open.
 * It takes no focus, so what they are typing elsewhere goes on, and stays until they answer; several take their turn.
 * Only a button or Esc answers: a popup that fails opens again, and one that keeps failing goes to `gaveUp(reminder)`.
 */
export function createReminderOverlay({ BrowserWindow, screen, t, now = Date.now, gaveUp, setTimer = setTimeout, clearTimer = clearTimeout, shortcuts, language = () => undefined }) {
  const known = new Set(), queue = [], failures = new Map(), allowed = new Map();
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

  const finish = (open) => {
    const reminder = queue.shift();
    takeDown();
    reminder?.answered(open);
    next();
  };

  const fail = (target) => {
    if (win !== target) return;
    takeDown();
    const id = view ? "todo" : queue[0].id;
    const recent = [...(failures.get(id) ?? []).filter((at) => now() - at < REOPEN_WINDOW_MS), now()];
    failures.set(id, recent);
    if (recent.length > REOPENS) {
      if (view) { view.gaveUp(); view = null; } else gaveUp(queue.shift());
    }
    next();
  };

  /** What is ringing comes before the single reminders, in the one window. */
  const address = () => {
    if (!view) return reminderPage({ ...queue[0], gotIt: t("native.reminder.gotIt"), open: t("native.reminder.open") });
    allowed.clear();
    return todoPage(view, { t, language, revealed, hotkey, allowed });
  };

  /** Keys reach the popup only once asked for: it never takes the focus by itself. */
  function takeKey() {
    if (!view || hotkey || !shortcuts) return;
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
    if (win || (!view && !queue.length)) return;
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
      if (!view) return finish(url === `${ANSWERS}open`);
      const answer = url.startsWith(ANSWERS) && allowed.get(url.slice(ANSWERS.length));
      if (!answer) return;
      if (answer[0] !== "reveal") return view.act(...answer);
      revealed = true;
      shownAt = Infinity;
      load(target, address());
    });
    contents.on("before-input-event", (_event, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape" || !settled()) return;
      if (!view) return finish(false);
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
    /** Shows a reminder once by id, however many ways it arrives. `answered(open)`: whether they want its conversation. */
    add(reminder) {
      if (known.has(reminder.id)) return;
      known.add(reminder.id);
      queue.push(reminder);
      next();
    },
    /** Answered elsewhere, by a click on its banner. */
    drop(id) {
      const at = queue.findIndex((reminder) => reminder.id === id);
      if (at < 0) return;
      if (at > 0 || view) { queue.splice(at, 1); return; }
      queue.shift();
      takeDown();
      next();
    },
    /** Everything ringing now, or null. A change of what is listed waits out a click again. */
    sync(nextView) {
      const before = view;
      view = nextView;
      if (!view) {
        if (!before) return;
        takeDown();
        revealed = false;
        return next();
      }
      const listed = JSON.stringify([view.rows.map((row) => [row.key, row.attempt]), Boolean(view.halted), view.older > 0]);
      const relisted = !before || listed !== shape;
      if (relisted) shownAt = Infinity;
      shape = listed;
      if (!win) return next();
      const rangAgain = before?.rows.some((old) => view.rows.some((row) => row.key === old.key && row.attempt > old.attempt));
      if (rangAgain && JSON.stringify(bounds()) !== placed) return replace();
      takeKey();
      const url = address();
      // The same words still load again: only a finished load starts the settle time.
      if (relisted || url !== painted) load(win, url);
    },
    close() {
      queue.length = 0;
      view = null;
      takeDown();
    },
  };
}
