import { buildClip, sendClip } from "./send.ts";

declare const chrome: any;

// The one way a tab's badge is set; a state with `clearAfterMs` wipes itself, "Saving…" stays until the clip ends.
// Each state bumps the tab's serial, so an older timer finds it changed and leaves the newer state alone.
const serials = new Map<number, number>();
const badge = (tabId: number, text: string, color: string, clearAfterMs?: number) => {
  const serial = (serials.get(tabId) ?? 0) + 1;
  serials.set(tabId, serial);
  chrome.action.setBadgeBackgroundColor({ tabId, color });
  chrome.action.setBadgeText({ tabId, text });
  if (clearAfterMs) setTimeout(() => serials.get(tabId) === serial && chrome.action.setBadgeText({ tabId, text: "" }), clearAfterMs);
};

/** Tabs with a clip in flight: a second click on the same tab would extract and send the page twice. */
const clipping = new Set<number>();

/** What the desktop said, or its status; a refused token is fixed by pairing again. */
async function refusal(response: Response): Promise<string> {
  const said = await response.json().then((body: { error?: unknown }) => body?.error, () => undefined);
  const reason = typeof said === "string" && said ? said : `HTTP ${response.status}`;
  return response.status === 401 || response.status === 403 ? `${reason}. Pair again in the extension's options` : reason;
}

/** The shortcut and a click on the toolbar icon both clip the tab they came from. */
async function clip(tab: { id?: number; url?: string }) {
  if (!tab?.id || !tab.url) return;
  const tabId = tab.id;
  if (clipping.has(tabId)) return;
  clipping.add(tabId);
  badge(tabId, "…", "#475569");
  chrome.action.setTitle({ tabId, title: "Saving…" });
  // The icon's title keeps why until the next clip.
  const fail = (reason: string) => {
    chrome.action.setTitle({ tabId, title: `Clip failed: ${reason}` });
    badge(tabId, "!", "#b91c1c", 4000);
  };
  try {
    const { server, token } = await chrome.storage.local.get(["server", "token"]);
    if (!server || !token) return fail("pair this browser in the extension's options first");
    await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/content.js"] });
    const [{ result: article }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => (globalThis as { __kbArticle?: unknown }).__kbArticle });
    if (!article) {
      chrome.action.setTitle({ tabId, title: "No article found here. Select the part to save, then click again" });
      return badge(tabId, "?", "#b45309", 4000);
    }
    // A send that got no answer may have been saved all the same: its id goes again, so the desktop keeps one copy.
    const key = `pending:${article.url}`;
    const { [key]: pending } = await chrome.storage.session.get(key);
    const body = await buildClip(article, fetch, pending);
    await chrome.storage.session.set({ [key]: body.id });
    const response = await sendClip(fetch, server, token, body);
    await chrome.storage.session.remove(key);
    if (!response.ok) return fail(await refusal(response));
    const wanted = article.imageUrls.length;
    chrome.action.setTitle({ tabId, title: wanted ? `Saved with ${body.images.length} of ${wanted} images` : "Saved" });
    badge(tabId, "OK", "#15803d", 4000);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    clipping.delete(tabId);
  }
}

chrome.commands.onCommand.addListener((command: string, tab: { id?: number; url?: string }) => command === "clip" && clip(tab));
chrome.action.onClicked.addListener(clip);
