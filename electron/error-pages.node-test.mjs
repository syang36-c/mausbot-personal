import assert from "node:assert/strict";
import test from "node:test";
import { buildErrorPage } from "./error-pages.mjs";
import nativeText from "./native-text.cjs";

const page = (url) => decodeURIComponent(url.slice("data:text/html;charset=utf-8,".length));

test("server failure shows only the automatic retry in the app language, without a dead log link", () => {
  const html = page(buildErrorPage({}));
  assert.ok(html.includes("Couldn't start the bot server"));
  assert.match(html, /every 5 minutes/);
  assert.doesNotMatch(html, /href|server\.log|port|quit|always-on/i);
  const text = nativeText.createNativeText({ saved: "pt-br" });
  assert.match(page(buildErrorPage({}, text)), /a cada 5 minutos/);
});

test("an unfinished restore keeps its own guidance", () => {
  const html = page(buildErrorPage({ restore: "This computer couldn't finish restoring <Work>." }));
  assert.match(html, /couldn&#39;t finish restoring &#60;Work&#62;/);
});
