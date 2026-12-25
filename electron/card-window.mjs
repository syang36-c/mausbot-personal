// The pending cards' window: a frameless card that can stand anywhere on the desktop, above the other windows or not,
// folded to a small stack, or put back in the app as a panel. It shows when the page (src/card.tsx) says there is
// something to show, or when they ask for it; where the card is, its size and its pin are kept for the next run. A transparent window has no edges of its own
// to size it by (Electron), so its page takes hold of the card and this side follows the pointer.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { addTalkPanel } from "./talk-panel.mjs";

/** Room around the card for its shadow and the pile under it (src/components/cards/card.css .pc-window). */
export const CARD_MARGIN = 24;
export const CARD_MIN = { width: 320 + 2 * CARD_MARGIN, height: 400 + 2 * CARD_MARGIN };
export const CARD_SIZE = { width: 420 + 2 * CARD_MARGIN, height: 600 + 2 * CARD_MARGIN };
export const STACK_SIZE = { width: 88, height: 88 };
const WHERE = new Set(["card", "stack", "app"]);
const GRIPS = new Set(["move", "l", "r", "t", "b", "lt", "rt", "lb", "rb"]);
const ID = /^[\w:-]{1,200}$/;

/** `size` at `spot`, moved so that enough of it to take hold of stays on a screen. */
export function onScreen(spot, size, areas) {
  const KEEP = 72;
  const reach = ({ x, y, width, height }) => ({
    x: Math.min(Math.max(spot.x, x + KEEP - size.width), x + width - KEEP), y: Math.min(Math.max(spot.y, y - CARD_MARGIN), y + height - KEEP),
  });
  const [best] = areas.map(reach).sort((a, b) => Math.hypot(a.x - spot.x, a.y - spot.y) - Math.hypot(b.x - spot.x, b.y - spot.y));
  return { ...best, ...size };
}

/** Where a card of `size` unfolds from a stack dropped at `spot`: its corner there, all of it on that screen. */
export function unfolded(spot, size, areas) {
  const { x, y, width, height } = areas.find((area) => spot.x + STACK_SIZE.width / 2 >= area.x && spot.x + STACK_SIZE.width / 2 < area.x + area.width && spot.y >= area.y - CARD_MARGIN && spot.y < area.y + area.height) ?? areas[0];
  const within = (value, from, room) => Math.max(from, Math.min(value, from + room));
  return { x: within(spot.x + STACK_SIZE.width - size.width, x, width - size.width), y: within(spot.y, y, height - size.height) };
}

/** The bounds a grip dragged by `dx`, `dy` gives a window that had `from`. */
export function pulled(from, grip, dx, dy) {
  if (grip === "move") return { ...from, x: from.x + dx, y: from.y + dy };
  const next = { ...from };
  if (grip.startsWith("r")) next.width = Math.max(CARD_MIN.width, from.width + dx);
  if (grip.startsWith("l")) { next.width = Math.max(CARD_MIN.width, from.width - dx); next.x = from.x + from.width - next.width; }
  if (grip.endsWith("b")) next.height = Math.max(CARD_MIN.height, from.height + dy);
  if (grip.endsWith("t")) { next.height = Math.max(CARD_MIN.height, from.height - dy); next.y = from.y + from.height - next.height; }
  return next;
}

const point = (value) => (Number.isFinite(value?.x) && Number.isFinite(value?.y) ? { x: Math.round(value.x), y: Math.round(value.y) } : null);

/** `origin()`: where this computer's own page loads from. `available()`: this computer's own app is at home here.
 * `guard(channel, handler)`: only the app's own page may ask. `page()`: that page, told where the cards are.
 * `contextMenu(window, params)`: Electron has none of its own. `reveal()`: brings the app's window up. `openLink(link)`: opens a conversation there. */
export function createCardWindow({ BrowserWindow, screen, ipcMain, guard, file, origin, available, page, reveal, openLink, openExternal, contextMenu, log = () => {} }) {
  let win = null, wanted = false, asked = false, hold = null, waiting = null;
  const saved = (() => { try { return JSON.parse(readFileSync(file, "utf8")) ?? {}; } catch { return {}; } })();
  const kept = {
    where: WHERE.has(saved.where) ? saved.where : "card", pinned: saved.pinned !== false,
    card: point(saved.card), stack: point(saved.stack),
    size: { width: Math.max(CARD_MIN.width, Math.round(saved.size?.width) || CARD_SIZE.width), height: Math.max(CARD_MIN.height, Math.round(saved.size?.height) || CARD_SIZE.height) },
  };
  const live = () => win && !win.isDestroyed();
  const place = () => ({ where: kept.where, pinned: kept.pinned });
  const save = () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(kept));
      renameSync(`${file}.tmp`, file);
    } catch (error) { log(`card place was not saved: ${error?.message ?? error}`); }
  };
  const tell = (channel, value) => {
    for (const contents of [live() ? win.webContents : null, page()]) if (contents && !contents.isDestroyed()) contents.send(channel, value);
  };

  const sized = () => (kept.where === "stack" ? STACK_SIZE : kept.size);

  function bounds() {
    const areas = screen.getAllDisplays().map((display) => display.workArea), { x, y, width } = screen.getPrimaryDisplay().workArea;
    // The first time, at the right of the screen; folded, the stack stands where the card's corner was.
    const first = { x: x + width - kept.size.width - 24, y: y + 48 }, card = kept.card ?? first;
    return onScreen(kept.where === "stack" ? kept.stack ?? { x: card.x + kept.size.width - STACK_SIZE.width, y: card.y } : card, sized(), areas);
  }

  function settle() {
    if (!live()) return;
    const show = (wanted || asked) && kept.where !== "app" && available();
    if (!show) { win.hide(); return; }
    win.setBounds(bounds());
    // Windows takes a shown window off the top when it is told again to be there and another program is in front.
    if (win.isAlwaysOnTop() !== kept.pinned) win.setAlwaysOnTop(kept.pinned, "floating");
    if (!win.isVisible()) win.showInactive();
  }

  function set(change) {
    if (WHERE.has(change?.where)) { kept.where = change.where; asked = false; }
    if (typeof change?.pinned === "boolean") kept.pinned = change.pinned;
    save();
    tell("cards:place", place());
    settle();
    if (change?.where === "app") reveal();
  }

  function open(target) {
    const at = Object.fromEntries(["cardId", "messageId", "automationId"].flatMap((key) => (typeof target?.[key] === "string" && ID.test(target[key]) ? [[key, target[key]]] : [])));
    if (kept.where === "stack") set({ where: "card" });
    if (kept.where === "app") page()?.send("cards:open", at);
    else if (live()) {
      asked = true;
      // A page still loading, or with nothing to show yet, is told once it has something.
      if (wanted) win.webContents.send("cards:open", at); else waiting = at;
      settle();
      if (win.isVisible()) { win.show(); win.focus(); }
    }
  }

  function create() {
    const target = new BrowserWindow({
      ...bounds(), show: false, frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, skipTaskbar: true,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, title: "MausBot",
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, preload: fileURLToPath(new URL("./card-preload.cjs", import.meta.url)) },
    });
    addTalkPanel(target);
    const web = (link) => { if (/^https?:\/\//i.test(link)) openExternal(link); };
    target.webContents.setWindowOpenHandler(({ url }) => { web(url); return { action: "deny" }; });
    target.webContents.on("context-menu", (_event, params) => contextMenu(target, params));
    target.webContents.on("will-navigate", (event, url) => { event.preventDefault(); web(url); });
    target.webContents.on("render-process-gone", () => { wanted = false; if (win === target) { target.destroy(); win = null; setTimeout(start, 5_000).unref?.(); } });
    target.on("closed", () => { if (win === target) win = null; });
    target.webContents.on("ipc-message", (_event, channel, value) => {
      if (win !== target) return;
      if (channel === "card-window:wanted") {
        wanted = value === true;
        // Opened while empty, it stayed for their asking; what comes later neither unfolds it nor takes the keyboard.
        if (wanted) asked = false;
        settle();
        if (wanted && waiting) { target.webContents.send("cards:open", waiting); waiting = null; }
      } else if (channel === "card-window:set") set(value);
      else if (channel === "card-window:open") open(value);
      // On a screen scaled by a fraction Windows gives the size back rounded up, so a size read back grows with each drag.
      else if (channel === "card-window:grab" && GRIPS.has(value)) hold = { grip: value, from: { ...target.getBounds(), ...sized() }, at: screen.getCursorScreenPoint() };
      else if (channel === "card-window:pull" && hold) {
        const now = screen.getCursorScreenPoint();
        hold.to = pulled(hold.from, hold.grip, now.x - hold.at.x, now.y - hold.at.y);
        target.setBounds(hold.to);
      } else if (channel === "card-window:drop" && hold) {
        const { to } = hold;
        hold = null;
        if (!to) return;
        const { x, y, width, height } = to;
        if (kept.where === "stack") Object.assign(kept, { stack: { x, y }, card: unfolded({ x, y }, kept.size, screen.getAllDisplays().map((display) => display.workArea)) });
        else Object.assign(kept, { card: { x, y }, size: { width, height } }, { stack: null });
        save();
      } else if (channel === "card-window:chat" && ID.test(value?.botId ?? "") && ID.test(value?.threadId ?? "")) {
        openLink(`openmausbot://thread/${encodeURIComponent(value.threadId)}?bot=${encodeURIComponent(value.botId)}`);
      }
    });
    target.webContents.ipc.handle("cards:place", place);
    target.loadURL(`${origin()}/card`).catch((error) => log(`cards did not load: ${error?.message ?? error}`));
    return target;
  }

  /** Once this computer's server is up; its page loads hidden and says when it has cards. */
  function start() {
    if (!live() && available()) { wanted = false; win = create(); }
  }

  ipcMain.handle("cards:place", guard("cards:place", place));
  ipcMain.handle("cards:set", guard("cards:set", (_event, change) => { start(); set(change); }));
  ipcMain.handle("cards:open", guard("cards:open", (_event, target) => { start(); open(target); }));
  for (const change of ["display-removed", "display-metrics-changed"]) screen.on(change, settle);

  return { start, /** Home changed: this computer's cards show only while the app is at home here. */ refresh: () => { start(); settle(); }, window: () => (live() ? win : null), destroy: () => { if (live()) win.destroy(); win = null; } };
}
