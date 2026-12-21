import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function rulesFor(name: string, width: number) {
  const viewport = new Window({ width });
  const sheet = new viewport.CSSStyleSheet();
  sheet.replaceSync(css.slice(css.indexOf("@container thread-strip"), css.indexOf(".thread-tab-indicator {")));
  return [...sheet.cssRules].filter((rule) => rule instanceof viewport.CSSContainerRule
    && rule.conditionText.startsWith(name + " ") && viewport.matchMedia(rule.conditionText.slice(name.length + 1)).matches)
    .map((rule) => rule.cssText).join("\n");
}

it.each([360, 440, 560])("reserves controls and clips long titles at %i px of header content", (width) => {
  const rules = rulesFor("chathead", width);
  expect(rules).toContain("grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 8px");
  expect(rules).toContain('[data-header-context] > button { display: block');
  expect(rules).toContain("[data-routine-trigger] > span { display: none");
  expect(rules).toContain("[data-chathead-conversation]");
  expect(rules.includes('[data-tour="computer"] { display: none')).toBe(width < 416);
});

it("limits long read-only models to a provider mark in a narrow advanced header", () => {
  const rule = "[data-advanced-header] [data-model-readonly] { width: 32px";
  expect(rulesFor("chathead", 440)).toContain(rule);
  expect(rulesFor("chathead", 440)).toContain("[data-advanced-header] [data-model-pill-rest]");
  expect(rulesFor("chathead", 800)).not.toContain(rule);
});

it("folds the bot to its avatar then restores the title menu and keeps New when a 96px tab no longer fits", () => {
  expect(rulesFor("thread-strip", 308)).not.toContain("[data-thread-tabs-bot]");
  const minimum = rulesFor("thread-strip", 32 + 20 + 96 + 32);
  expect(minimum).toContain("[data-thread-tabs-bot] { width: 32px");
  expect(minimum).toContain("[data-chathead-pill] { display: none");
  const narrow = rulesFor("thread-strip", 179);
  expect(narrow).toContain('[role="tablist"] { display: none');
  expect(narrow).not.toContain("[data-chathead-pill] { display: none");
  expect(narrow).toContain("[data-thread-tabs-new] { margin: 0");
});

it("keeps the audience and memory target in tab mode and restricts drag styling to caption windows", () => {
  expect(css).toContain("[data-advanced-header][data-chathead-tabs] [data-chathead-audience] > span");
  expect(css).toContain("[data-advanced-header] [data-memory-limit] { width: 32px; height: 32px;");
  expect(css).toContain("[data-chathead-tabs][data-window-drag] [data-chathead-identity] { -webkit-app-region: drag");
  expect(css).not.toContain("[data-chathead-identity] > :not([data-thread-tabs], [data-chathead-status])");
});
