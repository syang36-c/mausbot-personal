import { randomUUID } from "node:crypto";

const LINK = /https?:\/\/[^\s\u3000-\u303f\uff00-\uffef<>"']+/i;
const MAX_TITLE = 80;

/** The first web link in `text` with the words before it as its title, or its host when nothing comes before it. */
export function clipboardLink(text) {
  const found = LINK.exec(String(text ?? ""));
  if (!found) return null;
  let host;
  try { host = new URL(found[0]).hostname; } catch { return null; }
  const raw = text.slice(0, found.index);
  // In Markdown's `[text](link)` the last ")" closes the link; a bare link keeps all it has.
  const markdown = raw.endsWith("](") && found[0].endsWith(")");
  const url = markdown ? found[0].slice(0, -1) : found[0];
  // A Markdown link is titled by its label: the text inside its last "[".
  const before = (markdown ? raw.slice(raw.lastIndexOf("[") + 1, -2) : raw).replace(/\s+/g, " ").trim();
  // By characters: half an emoji would break the toast page's encoding.
  return { url, title: Array.from(before || host).slice(0, MAX_TITLE).join("") };
}

export function installKbCapture({ globalShortcut, clipboard, prefs, localServerRequest, toast, t, log }) {
  const key = prefs.kbCaptureKey();
  const send = async () => {
    const link = clipboardLink(clipboard.readText());
    if (!link) return toast(t("native.kb.noLink"));
    try {
      const response = await localServerRequest("/api/kb/captures", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: randomUUID(), ...link, source: "shortcut" }),
      });
      if (response.status === 202) return toast(t("native.kb.captured", { title: link.title }));
      // The server says why in its body; a body that is not JSON leaves the status.
      const said = await response.json?.().then((body) => body?.error, () => undefined);
      toast(t("native.kb.failed", { reason: typeof said === "string" && said ? said : `HTTP ${response.status}` }));
    } catch (error) {
      toast(t("native.kb.failed", { reason: error?.message ?? String(error) }));
    }
  };
  // The key comes from a file the person can edit: Electron throws on one it cannot read.
  let registered = false;
  try { registered = globalShortcut.register(key, () => { void send(); }); } catch {}
  if (!registered) log(`kb capture: ${key} is taken by another app or not a shortcut`);
  return { close() { if (registered) globalShortcut.unregister(key); } };
}

const TOAST = { width: 320, height: 64, margin: 24, showMs: 3000 };

const toastPage = text => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><body style="margin:0;display:flex;align-items:center;height:100vh;padding:0 16px;box-sizing:border-box;font:14px system-ui,sans-serif;color:#fcfcfc;background:#111;border-radius:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;user-select:none">${String(text).replace(/[&<>]/g, ch => `&#${ch.charCodeAt(0)};`)}</body>`)}`;

/** A small box at the bottom right that never takes focus and goes away by itself. */
export function createKbToast({ BrowserWindow, screen }) {
  let win = null;
  let timer = null;
  const live = () => win && !win.isDestroyed();
  const close = () => {
    clearTimeout(timer);
    timer = null;
    if (live()) win.close();
    win = null;
  };
  return {
    show(text) {
      if (!live()) {
        const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
        win = new BrowserWindow({
          x: x + width - TOAST.width - TOAST.margin,
          y: y + height - TOAST.height - TOAST.margin,
          width: TOAST.width,
          height: TOAST.height,
          frame: false,
          transparent: true,
          focusable: false,
          skipTaskbar: true,
          resizable: false,
          show: false,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        });
        win.setAlwaysOnTop(true, "screen-saver");
      }
      win.loadURL(toastPage(text)).catch(() => {});
      win.showInactive();
      clearTimeout(timer);
      timer = setTimeout(close, TOAST.showMs);
    },
    close,
  };
}
