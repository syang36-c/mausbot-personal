import { buildClip, sendClip } from "./send.ts";

declare const chrome: any;

const badge = (tabId: number, text: string, color: string) => {
  chrome.action.setBadgeBackgroundColor({ tabId, color });
  chrome.action.setBadgeText({ tabId, text });
  setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }), 4000);
};

/** The shortcut and a click on the toolbar icon both clip the tab they came from. */
async function clip(tab: { id?: number; url?: string }) {
  if (!tab?.id || !tab.url) return;
  try {
    const { server, token } = await chrome.storage.local.get(["server", "token"]);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["dist/content.js"] });
    const [{ result: article }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (globalThis as { __kbArticle?: unknown }).__kbArticle });
    if (!article) return badge(tab.id, "?", "#b45309");
    const body = await buildClip(article, fetch);
    const response = await sendClip(fetch, server, token, body);
    badge(tab.id, response.ok ? "OK" : "!", response.ok ? "#15803d" : "#b91c1c");
  } catch {
    badge(tab.id, "!", "#b91c1c");
  }
}

chrome.commands.onCommand.addListener((command: string, tab: { id?: number; url?: string }) => command === "clip" && clip(tab));
chrome.action.onClicked.addListener(clip);
