import { describe, expect, it } from "vitest";
import { ctrlEnterSequence, guessInputBoxRows } from "./HerdrTerminalPane";

const rule = "─".repeat(60);

describe("guessInputBoxRows", () => {
  it("finds Claude Code's prompt between the two lowest rules", () => {
    const screen = ["Baked for 18s · done 9:04 PM", "      206901 tokens", rule, "> [Pasted text #6 +9 lines]", "  second line", rule, "user@host:~/project (dev)", "⏵⏵ bypass permissions on"];
    expect(guessInputBoxRows(screen, 60)).toEqual({ top: 3, bottom: 4 });
  });

  it("takes the lowest pair when the transcript above also has rules, and reads rounded boxes", () => {
    const screen = [rule, "old text", rule, "reply", `╭${"─".repeat(58)}╮`, "│ > │", `╰${"─".repeat(58)}╯`];
    expect(guessInputBoxRows(screen, 60)).toEqual({ top: 5, bottom: 5 });
  });

  it("returns null without two rules, for short dashes, and for adjacent rules", () => {
    expect(guessInputBoxRows(["› type here", "status"], 60)).toBeNull();
    expect(guessInputBoxRows(["────", "> x", "────"], 60)).toBeNull();
    expect(guessInputBoxRows([rule, rule], 60)).toBeNull();
    expect(guessInputBoxRows(["text", rule, "> x"], 60)).toBeNull();
  });
});

describe("ctrlEnterSequence", () => {
  it("gives Claude Code the CSI u Ctrl+Enter, and leaves other programs on xterm's Enter", () => {
    expect(ctrlEnterSequence("claude")).toBe("\x1b[13;5u");
    expect(ctrlEnterSequence("shell")).toBeNull();
    expect(ctrlEnterSequence("antigravity")).toBeNull();
  });
});
