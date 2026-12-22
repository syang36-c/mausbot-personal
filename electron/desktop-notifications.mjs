// A bot's notification on the desktop app, shown by main. A page's own `new Notification` dies with the page: Electron 43
// hands its click to the page that made it, so a banner clicked after a reload, an update or a move to another place does
// nothing, and `window.focus()` from a page never raises a window (shell/browser/api/electron_api_browser_window.cc,
// OnActivateContents). Main knows which page asked, so the click comes back to that place whatever is on screen by then.

import { execFile as nodeExecFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import nodeFs from "node:fs";
import path from "node:path";
import { pageOf } from "./place-page.mjs";
import { COMMANDS } from "./todo-alerts.mjs";

const ID = /^[\w-]{1,128}$/;
const TEXT_LIMIT = 1024;
const KB_PAGE = /^(wiki|raw)\/[^\0]+$/;
/** A click waits this long for its place to open (a Cloud may have to wake), and no longer: opening that place hours later
 * must not jump to an old banner's thread. */
const PLACE_WAIT_MS = 2 * 60_000;
const ICON_WAIT_MS = 1_500;
/** How long a test waits for the system to say it showed or refused the banner. */
export const TEST_WAIT_MS = 8_000;
const REGISTRY_WAIT_MS = 3_000;
/** How long a page has to say what its server answered, and how long its rows outlive it. */
const TODO_WAIT_MS = 30_000;
const TODO_ROWS = 200, TODO_TEXT = 200, TODO_BUTTONS = 5;

/** The system's own notification settings for this app; `?id=` opens its row on macOS 13 and later. */
export const SETTINGS_URL = Object.freeze({
  darwin: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.openmausbot.app",
  win32: "ms-settings:notifications",
});

/**
 * What the system did with the notifications main showed. Electron 43 reads no permission state: macOS's answer to its
 * one request (UNUserNotificationCenter, asked when the first banner is made) and a Windows toast refused by its
 * settings both come back only as that banner's `failed` event, and a banner the system took as `show`.
 * `unasked` is macOS before any banner; `asking` is a first refusal there, which may be macOS still waiting on its question.
 */
export function systemNotificationState({ supported, platform, last, refusedThisRun, windowsOff }) {
  if (!supported) return "unsupported";
  if (windowsOff || last === "failed") return "blocked";
  if (last === "shown") return "on";
  if (platform === "darwin") return refusedThisRun ? "asking" : "unasked";
  return "on";
}

/** The HRESULTs of a Windows toast its settings refused ("Settings prevent the notification [type] from being delivered",
 * Electron 43 shell/browser/notifications/win/windows_toast_notification.cc); any other failure is not about settings. */
const WINDOWS_REFUSED = /\(HRESULT: (?:-2143420143|-2143420140)\)/;
/** Whether a banner's failure means the system refuses this app's notifications. macOS says why only in localized words. */
export const refusedBySystem = (platform, error) => platform !== "win32" || WINDOWS_REFUSED.test(String(error));
const WINDOWS_READ_FOR_MS = 30_000;

/** The last outcome, kept as `{ v: 1, last }`. */
export function parseNotificationOutcome(text) {
  try {
    const value = JSON.parse(text);
    return value?.v === 1 && (value.last === "shown" || value.last === "failed") ? value.last : null;
  } catch { return null; }
}

/** Windows' switch for every app's notifications (Settings → System → Notifications); null when it can't be read. */
export function readWindowsNotificationsOff(execFile = nodeExecFile) {
  return new Promise((resolve) => {
    execFile("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications", "/v", "ToastEnabled"],
      { timeout: REGISTRY_WAIT_MS, windowsHide: true }, (error, stdout) => {
        if (error) return resolve(null);
        const value = /ToastEnabled\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(String(stdout));
        resolve(value ? Number.parseInt(value[1], 16) === 0 : null);
      });
  });
}

const text = (value) => (typeof value === "string" ? value.slice(0, TEXT_LIMIT) : "");
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };

/** Security: a remote page's frame is drawn over the whole screen, so its size and shape are checked whole. */
function validTodoAlerts(data) {
  const short = (value) => typeof value === "string" && value.length <= TODO_TEXT;
  const id = (value) => typeof value === "string" && ID.test(value);
  const optional = (check, value) => value === undefined || check(value);
  const list = (value, check) => Array.isArray(value) && value.length <= TODO_ROWS && value.every((item) => item && typeof item === "object" && check(item));
  return Boolean(data) && typeof data === "object" && short(data.epoch) && Number.isFinite(data.seq) && Number.isFinite(data.older) && typeof data.hideContent === "boolean"
    && optional((halted) => Number.isFinite(halted?.count) && Number.isFinite(halted.backupAt), data.halted)
    && list(data.notices, (notice) => short(notice.key) && text(notice.text) === notice.text && optional(short, notice.messageId))
    && list(data.alerts, (alert) => id(alert.id) && id(alert.todoId) && Number.isInteger(alert.attempt) && Number.isFinite(alert.dueAt)
      && short(alert.title) && alert.title !== "" && short(alert.when) && optional(short, alert.step) && optional(short, alert.seriesId) && optional(short, alert.occurrenceDate)
      && ["full", "banner", "alarm"].includes(alert.loud) && id(alert.open?.todoId) && optional(id, alert.open.threadId)
      && Array.isArray(alert.buttons) && alert.buttons.length <= TODO_BUTTONS && alert.buttons.every((button) => Object.hasOwn(COMMANDS, button?.action) && short(button.label)));
}

/** The unanswered popups a file holds, by id; a bad entry is left out. An `origin` of null is this computer, whose port changes between runs. */
function parsePopups(json) {
  const found = new Map(), value = JSON.parse(json);
  if (value?.v !== 1 || !Array.isArray(value.reminders)) return found;
  for (const entry of value.reminders) {
    const { id, title, body, place, target } = entry ?? {};
    const { origin, profile } = place ?? {}, { botId, threadId } = target ?? {};
    if (![id, botId, threadId].every((part) => typeof part === "string" && ID.test(part))) continue;
    if (!text(title) || typeof body !== "string" || !(origin === null || originOf(origin)) || !(profile === null || typeof profile === "string")) continue;
    found.set(id, { id, title: text(title), body: text(body), place: { origin, profile }, target: { botId, threadId } });
  }
  return found;
}

/**
 * @param {{ ipcMain: { handle(channel: string, handler: (event: any, note: any) => unknown): void },
 *   Notification: { new(options: object): any, isSupported(): boolean },
 *   nativeImage: { createFromBuffer(buffer: Buffer): { isEmpty(): boolean } },
 *   fetch: (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean, arrayBuffer(): Promise<ArrayBuffer> }>,
 *   window: () => any,
 *   mayNotify: (contents: unknown, url: string) => boolean,
 *   reveal: () => void,
 *   openPlace: (origin: string, profile: string | null) => unknown,
 *   popupFile: () => string,
 *   log?: (text: string) => void,
 *   popups: { add(reminder: { id: string, title: string, body: string, answered(open: boolean): void }): void, drop(id: string): void },
 *   localOrigin: () => string,
 *   profile?: () => string | null,
 *   openExternal?: (url: string) => unknown,
 *   stateFile?: () => string,
 *   platform?: string,
 *   fs?: { readFileSync(path: string, encoding: "utf8"): string, writeFileSync(path: string, text: string, options?: { mode: number }): void,
 *     renameSync(from: string, to: string): void, rmSync(path: string, options: { force: boolean }): void, mkdirSync(path: string, options: { recursive: boolean }): void },
 *   windowsOff?: () => Promise<boolean | null>,
 *   now?: () => number }} deps
 * `window`: the main window, if any. `mayNotify`: the same rule that lets its page use `new Notification`. `reveal`: raises
 * the window. `openPlace`: main's own switch to the place at an origin; `profile`: which workspace of this
 * computer is open (they share one origin), so a banner opens its own, not whichever is on screen when it is clicked. `stateFile`: where the system's last answer is kept.
 * `popupFile`: where popups nobody has answered are kept for `restorePopups`; `gaveUp`: one the screen could not show.
 */
export function installDesktopNotifications({
  ipcMain, Notification, nativeImage, fetch, window, mayNotify, reveal, openPlace, popups, localOrigin, profile = () => null, openExternal = () => false, stateFile = null, popupFile, log = () => {},
  platform = process.platform, fs = nodeFs, windowsOff = () => readWindowsNotificationsOff(), now = Date.now,
  todos = null, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  // Electron drops a notification's handlers once nothing holds it, so each is held until it is replaced or dismissed.
  const live = new Map();
  const idOf = new WeakMap();
  const loading = new Set();
  let waiting = null;
  let last;
  let refusedThisRun = false;

  const lastOutcome = () => {
    if (last === undefined) { try { last = stateFile ? parseNotificationOutcome(fs.readFileSync(stateFile(), "utf8")) : null; } catch { last = null; } }
    return last;
  };
  /** A first refusal on macOS is not kept: the banner may have come before the person answered macOS's question. */
  const record = (outcome) => {
    if (outcome === "failed" && platform === "darwin" && lastOutcome() === null && !refusedThisRun) { refusedThisRun = true; return; }
    if (outcome === lastOutcome()) return;
    last = outcome;
    try { if (stateFile) fs.writeFileSync(stateFile(), JSON.stringify({ v: 1, last })); } catch { /* kept for this run */ }
  };
  const watch = (banner) => {
    banner.once("show", () => record("shown"));
    banner.once("failed", (_event, error) => { if (refusedBySystem(platform, error)) record("failed"); });
  };
  let windowsRead = null;
  const readWindows = () => {
    if (platform !== "win32") return null;
    if (!windowsRead || now() - windowsRead.at > WINDOWS_READ_FOR_MS) windowsRead = { at: now(), off: windowsOff().catch(() => null) };
    return windowsRead.off;
  };
  const status = async () => ({
    state: systemNotificationState({ supported: Notification.isSupported(), platform, last: lastOutcome(), refusedThisRun, windowsOff: await readWindows() }),
    settings: Object.hasOwn(SETTINGS_URL, platform),
  });

  const page = () => { const win = window(); return win && !win.isDestroyed() ? pageOf(win) : null; };
  /** The origin of the page on screen, null while one is loading. */
  const shownOrigin = () => { const contents = page(); return contents && !contents.isLoadingMainFrame() ? originOf(contents.getURL()) : null; };
  /** The window's own page may ask, in its main frame: never the rail, a viewer or a frame inside a page. */
  const askingOrigin = (event) => {
    const contents = page(), frame = event.senderFrame;
    return contents && event.sender === contents && frame === contents.mainFrame && mayNotify(contents, frame.url) ? originOf(frame.url) : null;
  };
  const open = (target) => page()?.send("desktop-notifications:open", target);

  const shownHere = (place) => shownOrigin() === place.origin && profile() === place.profile;
  const bring = (place, target) => {
    reveal();
    if (shownHere(place)) { waiting = null; open(target); return; }
    waiting = { place, target, at: now(), asked: shownOrigin() !== null };
    if (waiting.asked) void openPlace(place.origin, place.profile);
  };

  let unanswered;
  const kept = () => {
    if (!unanswered) { try { unanswered = parsePopups(fs.readFileSync(popupFile(), "utf8")); } catch { unanswered = new Map(); } }
    return unanswered;
  };
  const keep = () => {
    let temporary;
    try {
      const file = popupFile();
      temporary = `${file}.${process.pid}.tmp`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(temporary, JSON.stringify({ v: 1, reminders: [...kept().values()] }), { mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch (error) {
      log(`unanswered reminders were not saved, kept for this run only: ${error?.message ?? error}`);
      try { if (temporary) fs.rmSync(temporary, { force: true }); } catch {}
    }
  };
  // Also keeps a late second arrival of an answered reminder from being written back.
  const done = new Set();
  const forget = (id) => {
    done.add(id);
    if (kept().delete(id)) keep();
    for (const [key, banner] of live) if (idOf.get(banner) === id) { live.delete(key); banner.close(); }
  };

  const placeNow = ({ origin, profile }) => ({ origin: origin ?? localOrigin(), profile });
  /** `id`: the banner's, which goes with the popup's answer. */
  const enqueue = ({ id, title, body, place, target }) => popups.add({
    id, title, body,
    answered(wantsOpen) {
      forget(id);
      if (wantsOpen) bring(placeNow(place), target);
    },
  });
  const popup = (place, target, note) => {
    if (done.has(note.id)) return;
    const entry = { ...note, place: { ...place, origin: place.origin === localOrigin() ? null : place.origin }, target };
    kept().set(note.id, entry);
    keep();
    enqueue(entry);
  };

  /** Shows a banner in place of the one at `key`. `id`: the notice it belongs to, null when it has none. */
  const raise = (key, id, place, target, options) => {
    const banner = new Notification(options);
    if (id) idOf.set(banner, id);
    const replaced = live.get(key);
    live.set(key, banner);
    replaced?.close();
    banner.on("close", () => { if (live.get(key) === banner) live.delete(key); });
    banner.on("click", () => { if (live.get(key) === banner) live.delete(key); if (id) { popups.drop(id); forget(id); } bring(place, target); });
    watch(banner);
    banner.show();
  };

  const pictureOf = async (origin, raw) => {
    if (typeof raw !== "string" || !raw) return null;
    try {
      const url = new URL(raw, origin);
      if (url.origin !== origin) return null;
      const answer = await fetch(url.href, { signal: AbortSignal.timeout(ICON_WAIT_MS) });
      if (!answer.ok) return null;
      const image = nativeImage.createFromBuffer(Buffer.from(await answer.arrayBuffer()));
      return image.isEmpty() ? null : image;
    } catch { return null; }
  };

  ipcMain.handle("desktop-notifications:show", async (event, note) => {
    const origin = askingOrigin(event);
    if (!origin || !Notification.isSupported() || !note || typeof note !== "object") return false;
    const { title, body, tag, id, silent, sticky, popup: wantsPopup, picture, botId, threadId, capture, kbPath } = note;
    // A capture that had no conversation carries what its notice said to the page instead.
    const target = capture && typeof capture === "object" && ID.test(String(capture.id))
      ? { capture: { id: capture.id, title: text(capture.title), body: text(capture.body) } }
      : { botId, threadId };
    // A saved page's own notice opens that page; no path (null or empty too) keeps the conversation.
    const wantsPage = kbPath != null && kbPath !== "";
    if (wantsPage && !(typeof kbPath === "string" && KB_PAGE.test(kbPath) && !kbPath.split("/").includes(".."))) return false;
    if (!text(title) || (!("capture" in target) && (typeof botId !== "string" || typeof threadId !== "string" || !ID.test(botId) || !ID.test(threadId)))) return false;
    const click = wantsPage ? { kbPath } : target;
    const place = { origin, profile: profile() };
    const key = `${origin}\n${place.profile ?? ""}\n${text(tag) || ("capture" in target ? target.capture.id : threadId)}`;
    const known = typeof id === "string" && ID.test(id), loads = `${origin}\n${place.profile ?? ""}\n${id}`;
    if (known) loading.add(loads);
    const image = await pictureOf(origin, picture);
    // Read while its picture loaded: it has done its work.
    if (known && !loading.delete(loads)) return true;
    // timeoutType is Windows and Linux only (Electron 43); macOS keeps a banner up by the person's own Alerts setting.
    raise(key, known ? id : null, place, click, { title: text(title), body: text(body), silent: silent === true, ...(sticky === true ? { timeoutType: "never" } : {}), ...(image ? { icon: image } : {}) });
    if (wantsPopup === true && known) popup(place, click, { id, title: text(title), body: text(body) });
    return true;
  });

  ipcMain.handle("desktop-notifications:dismiss", (event, ids) => {
    const origin = askingOrigin(event);
    if (!origin || !Array.isArray(ids)) return false;
    const place = `${origin}\n${profile() ?? ""}\n`;
    for (const id of ids) loading.delete(`${place}${id}`);
    for (const [key, banner] of live) {
      if (!key.startsWith(place) || !ids.includes(idOf.get(banner))) continue;
      live.delete(key);
      banner.close();
    }
    return true;
  });

  ipcMain.handle("desktop-notifications:status", (event) => (askingOrigin(event) ? status() : null));

  ipcMain.handle("desktop-notifications:test", async (event, note) => {
    if (!askingOrigin(event)) return null;
    if (!Notification.isSupported() || !note || typeof note !== "object" || !text(note.title)) return status();
    const banner = new Notification({ title: text(note.title), body: text(note.body), silent: note.silent === true });
    const outcome = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ tested: "unknown" }), TEST_WAIT_MS);
      banner.once("show", () => { clearTimeout(timer); resolve({ tested: "shown" }); });
      banner.once("failed", (_event, error) => { clearTimeout(timer); resolve({ tested: "failed", detail: text(error).slice(0, 300) }); });
      live.set("test", banner);
      banner.on("click", () => reveal());
      watch(banner);
      banner.show();
    });
    return { ...(await status()), ...outcome };
  });

  ipcMain.handle("desktop-notifications:open-settings", (event) => {
    if (!askingOrigin(event) || !Object.hasOwn(SETTINGS_URL, platform)) return false;
    void openExternal(SETTINGS_URL[platform]);
    return true;
  });

  // Another server's todos come through its page, and the answers go back the same way.
  const asks = new Map(), leaving = new Map(), watched = new WeakSet();
  const askPage = (origin, key) => (request) => new Promise((resolve, reject) => {
    if (shownOrigin() !== origin || leaving.has(key)) return reject(new Error("the page is not there"));
    const requestId = randomUUID();
    const settle = (error, results) => {
      clearTimer(timer);
      asks.delete(requestId);
      if (error) reject(new Error(error));
      else resolve({ results });
    };
    const timer = setTimer(() => settle("no answer"), TODO_WAIT_MS);
    asks.set(requestId, { origin, settle });
    page().send("desktop-notifications:todo-ops", { requestId, request });
  });
  const sources = new Map();
  const left = (key) => {
    if (leaving.has(key)) return;
    leaving.set(key, setTimer(() => { leaving.delete(key); sources.delete(key); todos.drop(key); }, TODO_WAIT_MS));
  };
  const watchPage = (contents) => {
    if (watched.has(contents)) return;
    watched.add(contents);
    for (const gone of ["did-navigate", "render-process-gone", "destroyed"]) contents.on(gone, () => { for (const [key, from] of sources) if (from === contents) left(key); });
  };

  ipcMain.handle("desktop-notifications:todo-alerts", (event, data) => {
    const origin = askingOrigin(event);
    // This computer's own server tells main itself.
    if (!todos || !origin || origin === localOrigin() || !validTodoAlerts(data)) return false;
    const key = `${origin}\n${profile() ?? ""}`;
    clearTimer(leaving.get(key));
    leaving.delete(key);
    sources.set(key, event.sender);
    watchPage(event.sender);
    todos.receive({ type: "todo.alerts", data }, { key, request: askPage(origin, key) });
    return true;
  });

  ipcMain.handle("desktop-notifications:todo-sounds", (event, on) => {
    if (askingOrigin(event) && typeof on === "boolean") todos?.sounds(on);
  });

  ipcMain.handle("desktop-notifications:todo-ops-result", (event, answer) => {
    const ask = asks.get(answer?.requestId);
    if (!ask || askingOrigin(event) !== ask.origin) return;
    if (typeof answer.error === "string" || !Array.isArray(answer.results)) ask.settle(text(answer.error) || "no results");
    else ask.settle(null, answer.results);
  });

  return {
    /** Opens what a todo popup or banner names, in the place it came from: `key` is the panel's source, none for this computer. */
    openTodo(target, key) {
      const [origin, name] = key && key !== "local" ? key.split("\n") : [localOrigin(), profile()];
      bring({ origin, profile: name || null }, target);
    },
    /** A reminder straight from this computer's own server, which needs no page: one out of sight does not reconnect. */
    receive(message) {
      if (message?.type !== "reminder") return false;
      const { id, title, body, botId, threadId } = message.reminder ?? {};
      if ([id, botId, threadId].every((value) => typeof value === "string" && ID.test(value)) && text(title)) {
        popup({ origin: localOrigin(), profile: profile() }, { botId, threadId }, { id: `reminder-${id}`, title: text(title), body: text(body) });
      }
      return true;
    },
    /** Shows again, in order, what was still unanswered when the app last stopped. */
    restorePopups() {
      for (const entry of kept().values()) enqueue(entry);
    },
    /** The screen could not show this one: a banner that stays takes over, and it is kept for the next launch. */
    gaveUp({ id }) {
      const entry = kept().get(id);
      if (!entry || !Notification.isSupported()) return;
      const { title, body, target } = entry, place = placeNow(entry.place);
      raise(`${place.origin}\n${place.profile ?? ""}\npopup:${id}`, id, place, target, { title, body, silent: false, timeoutType: "never" });
    },
    /** The window finished loading a page: a click that was waiting for this place lands now. */
    arrived() {
      if (!waiting) return;
      if (now() - waiting.at > PLACE_WAIT_MS) { waiting = null; return; }
      if (!shownHere(waiting.place)) {
        if (!waiting.asked) { waiting.asked = true; void openPlace(waiting.place.origin, waiting.place.profile); }
        return;
      }
      const { target } = waiting;
      waiting = null;
      open(target);
    },
  };
}
