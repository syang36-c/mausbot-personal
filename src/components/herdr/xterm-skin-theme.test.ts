import { describe, expect, it } from "vitest";
import { terminalDisplayColors } from "./xterm-skin-theme";

describe("terminalDisplayColors", () => {
  it("reports the pane's colors as #rrggbb, from computed rgb() or hex", () => {
    expect(terminalDisplayColors({ background: "rgb(255, 255, 255)", foreground: "#18181B", cursor: "rgb(24, 24, 27)" }))
      .toEqual({ bg: "#ffffff", fg: "#18181b", cursor: "#18181b" });
  });

  it("leaves out a color it cannot read", () => {
    expect(terminalDisplayColors({ background: "transparent", foreground: "rgb(9, 9, 11)" })).toEqual({ fg: "#09090b" });
  });
});
