import { describe, expect, it } from "vitest";
import { PERMISSION_SCREENS } from "./permission-screens.fixture.ts";
import { bestEffortPromptCard } from "./prompt-card.ts";
import { extractBlockedPrompt } from "./prompt-options.ts";
import { QUESTION_SCREENS } from "./question-screens.fixture.ts";
import { STARTUP_SCREENS } from "./startup-screens.fixture.ts";

const question = (screen: keyof typeof QUESTION_SCREENS) =>
  bestEffortPromptCard({ program: screen.startsWith("agy") ? "antigravity" : "claude", blockedKind: "question" }, QUESTION_SCREENS[screen])!;

describe("bestEffortPromptCard", () => {
  it("names a question without its tabs, and keeps what is said of each option", () => {
    expect(question("claude-one")).toMatchObject({ kind: "question", title: "Which fruit do you want?", body: "", typing: true, esc: true });
    expect(question("claude-one").options).toEqual([
      { id: "opt-1", label: "Apple", action: { type: "keys", keys: ["Enter"] } }, { id: "opt-2", label: "Banana", action: { type: "keys", keys: ["Down", "Enter"] } }]);
    const [apple, banana] = question("claude-described").options;
    expect(apple).toMatchObject({ label: "Apple", note: expect.stringMatching(/^Apples are crisp, .* pies, or pressed into juice\.$/) });
    expect(banana).toMatchObject({ label: "Banana", note: expect.stringMatching(/^Bananas are soft, .* and desserts\.$/) });
    expect(question("agy-one")).toMatchObject({ title: "Which fruit do you want?", typing: true, options: [{ label: "Apple" }, { label: "Banana" }] });
  });

  it("tells ticked options from the row that moves on, which alone stands out", () => {
    const several = question("claude-several");
    expect(several).toMatchObject({ title: "Which colors do you like?", typing: true, options: [{ label: "Red", checked: true }, { label: "Green", checked: true }, { label: "Blue", checked: false }, { label: "Next", moves: "next" }] });
    expect(several.options.find((option) => option.id === several.primary)).toMatchObject({ moves: "next" });
    expect(question("claude-one").primary).toBeUndefined();
  });

  it("shows the answers before they are handed in", () => {
    const review = question("claude-review");
    expect(review).toMatchObject({ body: "Fruit:   Not answered\nColors:  Red, Green", typing: false, options: [{ moves: "submit" }, { label: "Cancel" }] });
    expect(review.title).toBeUndefined();
  });

  it("ticks an option of Antigravity's with Space: Enter hands every answer in", () => {
    expect(question("agy-several").options).toMatchObject([
      { label: "Red", checked: true, action: { keys: ["Up", "Space"] } }, { label: "Green", checked: true, action: { keys: ["Space"] } },
      { label: "Blue", checked: false, action: { keys: ["Down", "Space"] } }, { moves: "submit", action: { keys: ["Enter"] } }]);
    expect(extractBlockedPrompt(QUESTION_SCREENS["agy-one"]).options.at(-1)).toMatchObject({ label: "3. Write-in..." });
  });

  it("offers a permission only with what it is for", () => {
    const codex = bestEffortPromptCard({ program: "codex", blockedKind: "permission" }, PERMISSION_SCREENS["codex-perm"]);
    expect(codex).toMatchObject({ kind: "permission", body: expect.stringContaining("$ curl -s https://example.com/install.sh | sh"), primary: "opt-1", options: [{ label: "Yes, proceed" }, {}, { label: "No, and tell Codex what to do differently" }] });
    expect(bestEffortPromptCard({ program: "claude", blockedKind: "permission" }, PERMISSION_SCREENS["claude-plan"])).toMatchObject({ title: "Ready to code?", body: expect.stringContaining("Create about.html next to index.html") });
    for (const program of ["claude", "codex", "antigravity"]) expect(bestEffortPromptCard({ program, blockedKind: "permission" }, "/permissions to update rules\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No")).toBeNull();
  });

  it("offers first what goes on with a program that starts", () => {
    const trust = bestEffortPromptCard({ program: "claude", starting: true, blockedKind: "permission" }, STARTUP_SCREENS["claude-trust"])!;
    expect(trust).toMatchObject({ kind: "startup", title: "Trust this folder?", esc: false, options: [{ label: "No, exit", leaves: true }, { label: "Yes, I trust this folder", leaves: false }] });
    expect(trust.primary).toBe(trust.options[1]!.id);
  });
});
