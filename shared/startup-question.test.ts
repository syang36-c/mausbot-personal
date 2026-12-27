import { describe, expect, it } from "vitest";
import { bestEffortStartupQuestion, guessTakesMessages, suggestedKeys } from "./startup-question.ts";
import { STARTUP_SCREENS } from "./startup-screens.fixture.ts";

const read = (name: keyof typeof STARTUP_SCREENS) => {
  const question = bestEffortStartupQuestion(STARTUP_SCREENS[name])!;
  return { ...question, options: question.options.map(({ id, label, leaves }) => `${id === question.suggested ? "*" : ""}${leaves ? "!" : ""}${label}`) };
};

describe("what an AI asks before it takes messages", () => {
  // `*` is offered first, `!` ends the program.
  it.each([
    ["claude-trust", "Trust this folder?", ["!No, exit", "*Yes, I trust this folder"], false],
    ["claude-bypass", "WARNING: Claude Code running in Bypass Permissions mode", ["!No, exit", "*Yes, I accept"], false],
    ["claude-mcp", "New MCP server found in this project: demo", ["Use this MCP server", "Use this and all future MCP servers in this project", "*Continue without using this MCP server"], true],
    ["claude-login", "Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.", ["*1. Claude account with subscription · Individual, Team, or Enterprise", "2. Anthropic Console account · API usage billing", "3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI"], false],
    ["codex-trust", "Folder access", ["*1. Trust and continue", "!2. Back to Agent Command Center"], false],
    ["codex-login", "Welcome to Codex, OpenAI's command-line coding agent", ["*1. Sign in with ChatGPT", "2. Sign in with Device Code", "3. Sign in another way"], false],
    ["codex-update", "Update available · 0.180.0 → 0.199.0", ["!1. Update now (runs `npm install -g @openai/codex`)", "*2. Skip", "3. Skip until next version"], true],
    ["codex-hooks", "Hooks need review", ["*1. Review hooks", "2. Trust all and continue", "3. Continue without trusting (hooks won't run)"], true],
    ["agy-trust", "Do you trust the contents of this project?", ["*Yes, I trust this folder", "!No, exit"], false],
    ["agy-login", "Welcome to the Antigravity CLI. You are currently not signed in.", ["*1. Continue with Google", "2. Use enterprise SSO"], false],
  ] as const)("reads %s", (name, title, options, skips) => {
    expect(read(name)).toMatchObject({ title, options, skips });
  });

  it("keeps the folder and the reason beside the title", () => {
    expect(read("claude-trust").detail).toBe("/work/shop\nFiles here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions");
    expect(read("codex-trust").detail).toMatch(/^\/work\/shop\nTrust this folder\? Codex can read, edit, .* Your trust decision will be saved\.$/);
    expect(read("agy-trust").detail).toBe("Accessing workspace:\n/work/shop\nAntigravity CLI requires permission to read, edit, and execute files here.");
  });

  it("reads nothing from a message box, a loading screen or a plain list", () => {
    for (const screen of ["", "  Loading…", `${"─".repeat(30)}\n❯ \n${"─".repeat(30)}\n  ? for shortcuts`, "Plan:\n  1. Build\n  2. Test"]) expect(bestEffortStartupQuestion(screen)).toBeNull();
  });

  it("tells a message box from whatever is asked before it", () => {
    const rule = "─".repeat(60);
    for (const box of [`${rule}\n❯\u00a0Try "how does <filepath> work?"\n${rule}\n  ⏸ manual mode on`, `${rule}\n>   \n${rule}\n? for shortcuts`, "› Ask Codex to do anything\n\n  GPT-6.3 Astra low · /work/shop\n  ← for agents"]) expect(guessTakesMessages(box)).toBe(true);
    for (const screen of [...Object.values(STARTUP_SCREENS), "", "Paste code here if prompted >", "  Loading…"]) expect(guessTakesMessages(screen)).toBe(false);
  });

  it("goes on with the keys of the option offered first", () => {
    expect(suggestedKeys(STARTUP_SCREENS["claude-trust"])).toEqual(["Down", "Enter"]);
    expect(suggestedKeys(STARTUP_SCREENS["codex-trust"])).toEqual(["Enter"]);
    expect(suggestedKeys("Paste the code:")).toEqual(["Enter"]);
  });
});
