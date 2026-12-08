import { describe, expect, it, vi } from "vitest";
import type { IBufferCell, IBufferLine } from "@xterm/xterm";
import { TERMINAL_LINKS, ctrlEnterSequence, guessInputBoxRows, readTerminalRow } from "./HerdrTerminalPane";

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

describe("readTerminalRow", () => {
  it("gives each character the cell it starts in, skipping the empty cell after a wide one, and trims the right", () => {
    // How xterm 6 stores "复制 /a  ": 复 and 制 are width 2 with an empty width-0 cell after each.
    const laid: Array<[string, number]> = [["复", 2], ["", 0], ["制", 2], ["", 0], [" ", 1], ["/", 1], ["a", 1], ["", 1], ["", 1]];
    const line = { length: laid.length, getCell: (x: number) => ({ getChars: () => laid[x]![0], getWidth: () => laid[x]![1] }) as IBufferCell } as unknown as IBufferLine;
    expect(readTerminalRow(line)).toEqual({ text: "复制 /a", cells: [0, 2, 4, 5, 6] });
    expect(readTerminalRow(undefined)).toEqual({ text: "", cells: [] });
  });
});

describe("TERMINAL_LINKS", () => {
  it("opens a link the terminal prints in the system browser, without asking first", async () => {
    const openExternal = vi.fn(async () => {});
    const confirm = vi.fn(() => true);
    vi.stubGlobal("window", { ogb: { openExternal }, confirm });
    vi.stubGlobal("confirm", confirm);
    try {
      TERMINAL_LINKS.activate({} as MouseEvent, "https://github.com/lixiaoxiao9888-create/manju-laoli-skill", { start: { x: 1, y: 1 }, end: { x: 2, y: 1 } });
      await vi.waitFor(() => expect(openExternal).toHaveBeenCalledWith("https://github.com/lixiaoxiao9888-create/manju-laoli-skill"));
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
