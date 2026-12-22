import { addTalkPanel } from "./talk-panel.mjs";

/** A click already on its way when the overlay appears must not answer it unread. */
export const SETTLE_MS = 800;
// Navigations this window never makes: main reads the pressed button from the address and stops it, so the page needs no script.
const ANSWERS = "https://reminder.invalid/";
const LOAD_LIMIT_MS = 5_000, REOPENS = 3, REOPEN_WINDOW_MS = 10 * 60_000;

const escaped = (text) => String(text).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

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
export function createReminderOverlay({ BrowserWindow, screen, t, now = Date.now, gaveUp, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const known = new Set(), queue = [], failures = new Map();
  let win = null, loading = null;

  /** Forgotten before it is destroyed, so its own `closed` is not another failure. */
  const takeDown = () => {
    const target = win;
    win = null;
    clearTimer(loading);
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
    const { id } = queue[0];
    const recent = [...(failures.get(id) ?? []).filter((at) => now() - at < REOPEN_WINDOW_MS), now()];
    failures.set(id, recent);
    if (recent.length > REOPENS) gaveUp(queue.shift());
    next();
  };

  function next() {
    if (win || !queue.length) return;
    const target = new BrowserWindow({
      ...screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds,
      frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, skipTaskbar: true, show: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // Electron/macOS: lets a click on an inactive window reach the page.
      acceptFirstMouse: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win = target;
    addTalkPanel(target);
    target.setAlwaysOnTop(true, "screen-saver");
    let shownAt = Infinity;
    const answer = (open) => { if (win === target && now() - shownAt >= SETTLE_MS) finish(open); };
    const contents = target.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => { event.preventDefault(); answer(url === `${ANSWERS}open`); });
    contents.on("before-input-event", (_event, input) => { if (input.type === "keyDown" && input.key === "Escape") answer(false); });
    contents.on("render-process-gone", () => fail(target));
    target.on("closed", () => fail(target));
    loading = setTimer(() => fail(target), LOAD_LIMIT_MS);
    contents.once("did-finish-load", () => { if (win === target) { clearTimer(loading); shownAt = now(); target.showInactive(); } });
    target.loadURL(reminderPage({ ...queue[0], gotIt: t("native.reminder.gotIt"), open: t("native.reminder.open") })).catch(() => fail(target));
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
      if (at > 0) { queue.splice(at, 1); return; }
      queue.shift();
      takeDown();
      next();
    },
    close() {
      queue.length = 0;
      takeDown();
    },
  };
}
