import { expect, it } from "vitest";
import { bestEffortOpenPanel } from "./open-panel.ts";

const RULE = "─".repeat(60);
const screen = (...lines: string[]) => lines.join("\n");

it("reads the panel each program leaves open over its message box", () => {
  expect(bestEffortOpenPanel(screen(
    "❯ /context", "  ⎿  Kept", "", "▔".repeat(60), "  Select model", "", "    1.  Opus 5.6", "  ❯ 2.  Haiku 5.5 ✔", "", "  ↑/↓ to navigate · enter to", "  save · esc to", "  cancel",
  ))).toEqual({ text: "  Select model\n\n    1.  Opus 5.6\n  ❯ 2.  Haiku 5.5 ✔", keys: ["Up", "Down", "Enter"] });
  expect(bestEffortOpenPanel(screen(
    "› hello", "• hi", "", "", "", "", "", "  >_ Session status      v0.180.0", "", "  Model:  GPT-6.3 Astra", "", "", "", "  ←/→ tabs · c copy all · esc close",
  ))).toEqual({ text: "  >_ Session status      v0.180.0\n\n  Model:  GPT-6.3 Astra", keys: ["Left", "Right"] });
  expect(bestEffortOpenPanel(screen(
    "› hello", "", "• Working (3s)", "", "  >_ Session status      v0.180.0", "", "  Model:  GPT-6.3 Astra", "", "  ←/→ tabs · c copy all · esc close",
  ))?.text).toBe("  >_ Session status      v0.180.0\n\n  Model:  GPT-6.3 Astra");
  expect(bestEffortOpenPanel(screen(
    RULE, ">", `${RULE} ctx 0% ──`, "└ Context Usage", "□ □   0/512.0k tokens", "", "  ↑/↓ Scroll · ctrl+home Top · esc Close", "      auto · Gemini Neon · low",
  ))).toEqual({ text: "└ Context Usage\n□ □   0/512.0k tokens", keys: ["Up", "Down"] });
  expect(bestEffortOpenPanel(screen(
    "▔".repeat(60), "  Effort", "", `${" ".repeat(20)}${RULE}`, "        low   medium   high", "", "  ←/→ to adjust · enter to save · esc to cancel",
  ))).toEqual({ text: `  Effort\n\n${" ".repeat(20)}${RULE}\n        low   medium   high`, keys: ["Left", "Right", "Enter"] });
});

it("reads Claude Code's panel that is taller than the screen, whose key hints are cut off", () => {
  const usage = screen("❯ /usage", "", "▔".repeat(60), "  Settings  Status   Config   Usage   Stats", "", "  Current week (all models) · 2x", "  Session", `  Estimated cost:         $0.0000${" ".repeat(20)}↓`);
  expect(bestEffortOpenPanel(usage)).toMatchObject({ text: expect.stringMatching(/^ {2}Settings[^]*\$0\.0000/), keys: ["Up", "Down"] });
  expect(bestEffortOpenPanel(screen(usage, RULE, "❯ ", RULE, "  ? for shortcuts"))).toBeNull();
});

it("reads none where the message box is in reach", () => {
  for (const text of [
    "",
    screen("● Press esc to close it.", "", RULE, "❯ ", RULE, "  ~/repo (main)", "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt"),
    screen("• Press esc to close it.", "", "› Ask Codex to do anything", "", "  GPT-6.3 Astra low · ~/repo", "  ← for agents · ? for shortcuts"),
    screen("● Running (sleep 9)", "⣻ Running command... 1s", RULE, ">", RULE, "esc to cancel      auto · Gemini Neon · low"),
    screen("⣻ Running command... 1s", RULE, "> a draft", RULE, "  ● [01:30:46] sleep 40 running", RULE, "esc to cancel      auto · Gemini Neon · low"),
    screen(RULE, "> /config      Open settings panel", "  /context     Visualize current context usage", "", "  ↑/↓ Navigate · enter Select · tab Complete", "esc to cancel      auto · Gemini Neon · low"),
    screen(" ┃ Introducing Gemini Helium", " ┃ esc to dismiss", RULE, ">", RULE, "? for shortcuts      auto · Gemini Neon · low"),
  ]) expect(bestEffortOpenPanel(text)).toBeNull();
});
