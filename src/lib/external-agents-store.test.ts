import { describe, expect, it } from "vitest";
import {
  cleanStepDisplayText,
  formatAgentDisplay,
  getSelectedExternalAgentId,
  groupExternalAgentSteps,
  selectExternalAgent,
  shortenAgentHomePath,
  trimTerminalScreen,
} from "./external-agents-store";
import type { ExternalAgentRecord } from "../../shared/external-agents";

const baseAgent: ExternalAgentRecord = {
  id: "herdr:wsl:t2n",
  source: "herdr",
  machine: "wsl",
  program: "claude",
  title: "wsl/sp62a26465acceaf5f122ba692590571c1",
  space: "wsl/sp62a26465acceaf5f122ba692590571c1",
  cwd: "/home/yangshuo/project/OpenMontage",
  attention: "working",
  tokensUsed: 1_486_283,
  costUsd: 45.9,
  updatedAt: "2026-11-27T10:00:00Z",
  canSend: true,
  canKeys: true,
  canInterrupt: true,
};

describe("formatAgentDisplay & selection store", () => {
  it("strips raw wsl/sp... hashes, extracts project folder basename, and hides token noise in Simple mode", () => {
    const simple = formatAgentDisplay(baseAgent, false);
    expect(simple.title).toBe("Claude Code · OpenMontage");
    expect(simple.title).not.toContain("sp62a26465");
    expect(simple.subtitle).not.toContain("sp62a26465");
    expect(simple.subtitle).not.toContain("tok");
    expect(simple.subtitle).not.toContain("45.9");
    expect(simple.subtitle).toContain("WSL");

    const advanced = formatAgentDisplay(baseAgent, true);
    expect(advanced.subtitle).toContain("1.5M tok");
  });

  it("deduplicates pre-joined 'Claude Code · Claude Code' and '~ / ~' titles from Herdr", () => {
    const projectClaude = formatAgentDisplay(
      {
        ...baseAgent,
        id: "herdr:wsl:t2z",
        title: "Claude Code",
        space: "wsl/sp62a26465acceaf5f122ba692590571c1",
        cwd: "/home/yangshuo/project/StoraGent",
        workspace: "StoraGent / Claude Code",
      },
      false,
    );
    expect(projectClaude.title).toBe("Claude Code · StoraGent");

    const homeShell = formatAgentDisplay(
      {
        ...baseAgent,
        id: "herdr:win32:t1",
        machine: "win32",
        program: "shell",
        title: "~ / ~",
        space: "sp230cbdb37d70a7f66e373e731e1c95a6",
        cwd: "C:\\Users\\admin",
        workspace: "~ / ~",
      },
      false,
    );
    expect(homeShell.title).toBe("Terminal");
  });

  it("groups consecutive tool steps, cleans replacement chars & ASCII divider spam, and trims PTY blank tails", () => {
    const blocks = groupExternalAgentSteps([
      { index: 1, role: "user", summary: "启动服务" },
      { index: 2, role: "assistant", toolName: "Bash", summary: "Tool call: Bash" },
      { index: 3, role: "tool", summary: "\uFFFD ======================== 后端已启动" },
      { index: 4, role: "tool", toolName: "Read", summary: "config.json" },
      { index: 5, role: "user", summary: "<task-notification><summary>Worker done</summary></task-notification>" },
      { index: 6, role: "assistant", content: "前后端都已启动。", summary: "前后端都已启动。" },
    ]);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ kind: "user", index: 1, text: "启动服务" });
    expect(blocks[1]).toMatchObject({
      kind: "activity_group",
      startIndex: 2,
      toolsLabel: "Bash, Read, subagent",
    });
    if (blocks[1]?.kind === "activity_group") {
      expect(blocks[1].steps).toHaveLength(4);
      expect(blocks[1].steps[1]!.detail).not.toContain("\uFFFD");
      expect(blocks[1].steps[1]!.detail).not.toContain("==========");
    }
    expect(blocks[2]).toEqual({ kind: "assistant", index: 6, text: "前后端都已启动。" });

    expect(trimTerminalScreen("hello\uFFFD\nworld\n   \n\n\n")).toBe("hello\nworld");
    expect(cleanStepDisplayText("a\uFFFD====================b")).toBe("a───b");
    expect(shortenAgentHomePath("/home/yangshuo/project/StoraGent")).toBe("~/project/StoraGent");
    expect(shortenAgentHomePath("C:\\Users\\admin\\mausbot-build")).toBe("~\\mausbot-build");
  });

  it("tracks and clears selectedExternalAgentId cleanly", () => {
    expect(getSelectedExternalAgentId()).toBeNull();
    selectExternalAgent("herdr:wsl:t2z");
    expect(getSelectedExternalAgentId()).toBe("herdr:wsl:t2z");
    selectExternalAgent(null);
    expect(getSelectedExternalAgentId()).toBeNull();
  });
});
