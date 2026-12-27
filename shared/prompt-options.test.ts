import { describe, expect, it } from "vitest";
import { extractBlockedPrompt, extractOpenMenu } from "./prompt-options.ts";

describe("extractBlockedPrompt", () => {
  it("extracts Claude Code numbered cursor menus with relative Up/Down + Enter keys", () => {
    const screen = [
      "╭──────────────────────────────────────────────────────╮",
      "│ How would you like to integrate the branch changes?  │",
      "│                                                      │",
      "│ ❯ 1. 快进 main 到本分支                              │",
      "│   2. 先合 issues修复 再快进                          │",
      "│   3. 取消并保持当前状态                              │",
      "╰──────────────────────────────────────────────────────╯",
      "Esc to cancel · Enter to confirm · ↑/↓ to navigate",
    ].join("\n");

    const parsed = extractBlockedPrompt(screen);
    expect(parsed.question).toBe("How would you like to integrate the branch changes?");
    expect(parsed.options).toEqual([
      {
        id: "opt-1",
        label: "1. 快进 main 到本分支",
        action: { type: "keys", keys: ["Enter"] },
      },
      {
        id: "opt-2",
        label: "2. 先合 issues修复 再快进",
        action: { type: "keys", keys: ["Down", "Enter"] },
      },
      {
        id: "opt-3",
        label: "3. 取消并保持当前状态",
        action: { type: "keys", keys: ["Down", "Down", "Enter"] },
      },
    ]);
  });

  it("computes Up keys when cursor starts on a non-first numbered option and strips ANSI", () => {
    const screen = [
      "\u001B[1mDo you want to run `git push origin main`?\u001B[0m",
      "  1. Yes",
      "\u001B[36m❯ 2. Yes, and don't ask again for git push\u001B[39m",
      "  3. No, tell Claude what to do instead",
    ].join("\n");

    const parsed = extractBlockedPrompt(screen);
    expect(parsed.question).toBe("Do you want to run `git push origin main`?");
    expect(parsed.options).toEqual([
      {
        id: "opt-1",
        label: "1. Yes",
        action: { type: "keys", keys: ["Up", "Enter"] },
      },
      {
        id: "opt-2",
        label: "2. Yes, and don't ask again for git push",
        action: { type: "keys", keys: ["Enter"] },
      },
      {
        id: "opt-3",
        label: "3. No, tell Claude what to do instead",
        action: { type: "keys", keys: ["Down", "Enter"] },
      },
    ]);
  });

  it("supports unnumbered > and ●/○ radio TUI menus", () => {
    const arrowMenu = [
      "? Select deployment environment:",
      "> Staging",
      "  Production",
      "  Cancel",
    ].join("\n");

    expect(extractBlockedPrompt(arrowMenu)).toEqual({
      question: "Select deployment environment:",
      options: [
        { id: "opt-1", label: "Staging", action: { type: "keys", keys: ["Enter"] } },
        { id: "opt-2", label: "Production", action: { type: "keys", keys: ["Down", "Enter"] } },
        { id: "opt-3", label: "Cancel", action: { type: "keys", keys: ["Down", "Down", "Enter"] } },
      ],
    });

    const radioMenu = [
      "Approve network access to api.github.com?",
      "  ○ Allow once",
      "  ● Allow for this session",
      "  ○ Deny",
    ].join("\n");

    expect(extractBlockedPrompt(radioMenu)).toEqual({
      question: "Approve network access to api.github.com?",
      options: [
        { id: "opt-1", label: "Allow once", action: { type: "keys", keys: ["Up", "Enter"] } },
        { id: "opt-2", label: "Allow for this session", action: { type: "keys", keys: ["Enter"] } },
        { id: "opt-3", label: "Deny", action: { type: "keys", keys: ["Down", "Enter"] } },
      ],
    });
  });

  it("emits send actions when numbered choices have no cursor glyph", () => {
    const screen = [
      "Multiple target workspaces matched:",
      "1. /home/yangshuo/project/OpenMausBot",
      "2. /home/yangshuo/project/StoraGent",
      "Select an option [1-2]:",
    ].join("\n");

    expect(extractBlockedPrompt(screen)).toEqual({
      question: "Multiple target workspaces matched:",
      options: [
        {
          id: "opt-1",
          label: "1. /home/yangshuo/project/OpenMausBot",
          action: { type: "send", text: "1" },
        },
        {
          id: "opt-2",
          label: "2. /home/yangshuo/project/StoraGent",
          action: { type: "send", text: "2" },
        },
      ],
    });
  });

  it("offers the row that ends a Claude Code multi-select, and counts from it when the cursor is there", () => {
    const parsed = extractBlockedPrompt([
      "  Which colors?",
      "    1. [ ] Red",
      "           Red",
      "    2. [✔] Green",
      "           Green",
      "    3. [ ] Type something else",
      "  ❯    Submit",
      "  ↑/↓ to navigate · enter to confirm · esc to cancel",
    ].join("\n"));

    expect(parsed.options.map((option) => [option.label, option.action])).toEqual([
      ["1. [ ] Red", { type: "keys", keys: ["Up", "Up", "Up", "Enter"] }],
      ["2. [✔] Green", { type: "keys", keys: ["Up", "Up", "Enter"] }],
      ["3. [ ] Type something else", { type: "keys", keys: ["Up", "Enter"] }],
      ["Submit", { type: "keys", keys: ["Enter"] }],
    ]);
  });

  it("extracts [Y/n] and (y/N) confirmation prompts", () => {
    const screen = [
      "Tool request: rm -rf dist/temp",
      "Allow bash command? (y/N)",
    ].join("\n");

    expect(extractBlockedPrompt(screen)).toEqual({
      question: "Tool request: rm -rf dist/temp Allow bash command?",
      options: [
        { id: "yes", label: "Yes (y)", action: { type: "send", text: "y" } },
        { id: "no", label: "No (n)", action: { type: "send", text: "n" } },
      ],
    });
  });

  it("returns empty options when terminal output has no active blocked prompt", () => {
    const prose = [
      "Completed build summary:",
      "1. Compiled TypeScript cleanly",
      "2. Ran 42 unit tests",
      "",
      "All checks passed in 1.84s.",
      "Waiting for your next instruction.",
      "Build artifacts written to dist/server.",
      "Ready.",
      "Done.",
      "❯ ",
    ].join("\n");

    expect(extractBlockedPrompt(prose)).toEqual({ options: [] });
  });
});

describe("extractOpenMenu", () => {
  const picks = (...screen: string[]) => extractOpenMenu(screen.join("\n")).map(({ label, action }) => [label, action.type === "keys" ? action.keys.join(" ") : action.text]);

  it("reads the model menus Claude Code, Codex and Antigravity draw", () => {
    expect(picks(
      "  Select model", "  Your pick is the default for new sessions.", "",
      "    1.  Default (recommended)  For everyday tasks", "  ❯ 2.  Opus 5.6 ✔             For complex work", "    3.  Haiku 5.5              Fastest for quick", "                               answers", "    ▸   More models", "",
      "  ● High effort ←/→ to adjust", "", "  ↑/↓ to navigate · s to use this session only · enter to", "  save · esc to cancel",
    )).toEqual([["1. Default (recommended)  For everyday tasks", "Up Enter"], ["2. Opus 5.6 ✔             For complex work", "Enter"], ["3. Haiku 5.5              Fastest for quick", "Down Enter"]]);
    expect(picks(
      "  Select Model and Effort", "", "› 1. GPT-6.3 (current)  Our most", "                        capable", "  2. GPT-6.1 Terra      Efficient model that", "                        excels at visual", "                        understanding and computer", "                        use.", "↓", "", "  enter select · esc back",
    )).toEqual([["1. GPT-6.3 (current)  Our most", "Enter"], ["2. GPT-6.1 Terra      Efficient model that", "Down Enter"]]);
    expect(picks(
      "Switch Model", "", "  Search:", "          ────────", "", "> Gemini Neon       (current)", "  Gemini Carbon", "",
      "  Effort  ◂      ●━━━◉───○      ▸", "                low      high", "            Balanced speed", "", "Keyboard: ↑/↓ Navigate  ←/→ Effort  enter Select", "  esc Go Back", "", "                         auto · Gemini Neon",
    )).toEqual([["Gemini Neon       (current)", "Enter"], ["Gemini Carbon", "Down Enter"]]);
  });

  it("reads no options above the line a panel starts under", () => {
    expect(picks("> /model", "  ⎿  Exited /model command", "─".repeat(60), "Set Effort", "", "  ◂  ◉────○  ▸", "    low   high", "", "Keyboard: ←/→ Effort  enter Select  esc Go Back")).toEqual([]);
  });

  it("reads no menu from a reply's list, or when the last lines name no Enter and Esc", () => {
    expect(picks("● Do this:", "  1. Press enter", "  2. Press esc", "", "❯ ", "  ~/repo (main)", "  ⏵⏵ auto mode on (shift+tab to cycle)")).toEqual([]);
    expect(picks("❯ 1. Yes", "  2. No", "", "  esc to close")).toEqual([]);
    expect(picks("press enter or esc")).toEqual([]);
    expect(picks("")).toEqual([]);
  });
});
