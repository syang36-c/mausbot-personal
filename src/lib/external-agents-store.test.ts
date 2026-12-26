import { describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import {
  cleanHarnessStepText,
  cleanStepDisplayText,
  compactSidebarRowTitle,
  formatAgentDisplay,
  getSelectedExternalAgentId,
  groupExternalAgentSteps,
  projectFolderForAgent,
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
  it("strips raw wsl/sp... and UUID hashes, extracts project folder basename, and hides token noise in Simple mode", () => {
    const simple = formatAgentDisplay(baseAgent, false);
    expect(simple.title).toBe("Claude Code · OpenMontage");
    expect(simple.title).not.toContain("sp62a26465");
    expect(simple.subtitle).not.toContain("sp62a26465");
    expect(simple.subtitle).not.toContain("tok");
    expect(simple.subtitle).not.toContain("45.9");
    expect(simple.subtitle).toContain("WSL");

    expect(compactSidebarRowTitle(baseAgent, "OpenMontage")).toBe("Claude Code");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "antigravity", title: "libTV", space: undefined }, "libTV")).toBe("Antigravity");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "antigravity", title: "antigravity (wsl/t1bx)", space: undefined }, "libTV")).toBe("Antigravity");
    expect(compactSidebarRowTitle({ ...baseAgent, title: "修复侧边栏图标", space: undefined }, "libTV")).toBe("修复侧边栏图标");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "claude", title: "Review (tests)", space: undefined }, "libTV")).toBe("Review (tests)");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "claude", title: "登录 (test)", space: undefined }, null)).toBe("登录 (test)");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "claude", title: "Tests", cwd: "/home/u/wiki", space: undefined }, "wiki")).toBe("Tests");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "claude", title: "wiki · Tests", cwd: "/home/u/wiki", space: undefined }, "wiki")).toBe("Tests");
    expect(compactSidebarRowTitle({ ...baseAgent, program: "claude", title: "claude (wsl/t1bx)", terminalId: "wsl/t1bx", space: undefined }, "libTV")).toBe("Claude Code");
    setLocale("zh");
    for (const title of ["shell (wsl/t3k5)", "shell", "~ / ~"]) {
      expect(compactSidebarRowTitle({ ...baseAgent, program: "shell", title, terminalId: "wsl/t3k5", cwd: "/home/u/wiki", space: undefined }, "知识库")).toBe("终端");
    }
    expect(compactSidebarRowTitle({ ...baseAgent, program: "shell", title: "跑夜间导出", space: undefined }, "知识库")).toBe("跑夜间导出");
    setLocale("en");
    expect(
      projectFolderForAgent({
        ...baseAgent,
        cwd: undefined,
        workspace: "0414a52a-1e82-41ba-a1c5-8c37c7b3aac6",
        space: "0414a52a-1e82-41ba-a1c5-8c37c7b3aac6",
      }),
    ).toBeNull();
    expect(
      projectFolderForAgent({
        ...baseAgent,
        cwd: undefined,
        workspace: "分子计算",
      }),
    ).toBe("分子计算");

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

  it("strips <USER_REQUEST> / <CONTEXT_SUMMARY> / <SYSTEM_MESSAGE> XML wrappers", () => {
    const wrapped = "<CONTEXT_SUMMARY>old summary</CONTEXT_SUMMARY>\n<USER_REQUEST>\n天环星联与「烬海防线」设定讨论\n</USER_REQUEST>\n<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>";
    expect(cleanHarnessStepText(wrapped)).toBe("天环星联与「烬海防线」设定讨论");

    const settingsWrapped = "<USER_SETTINGS_CHANGE>model=fast</USER_SETTINGS_CHANGE>\n<USER_REQUEST>\n识别提土旁\n</USER_REQUEST>";
    expect(cleanHarnessStepText(settingsWrapped)).toBe("识别提土旁");
    const truncatedWrapped = "<USER_REQUEST>\n天环星联未闭合摘要";
    expect(cleanHarnessStepText(truncatedWrapped)).toBe("天环星联未闭合摘要");

    const blocks = groupExternalAgentSteps([
      { index: 1, role: "user", summary: wrapped },
      { index: 2, role: "user", summary: "<SYSTEM_MESSAGE>internal wakeup</SYSTEM_MESSAGE>" },
      { index: 3, role: "assistant", toolName: "Bash", summary: "Tool call: Bash" },
      { index: 4, role: "tool", summary: "\uFFFD ======================== 后端已启动" },
      { index: 5, role: "tool", toolName: "Read", summary: "config.json" },
      { index: 6, role: "user", summary: "<task-notification><summary>Worker done</summary></task-notification>" },
      { index: 7, role: "assistant", content: "前后端都已启动。", summary: "前后端都已启动。" },
    ]);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ kind: "user", index: 1, text: "天环星联与「烬海防线」设定讨论" });
    expect(blocks[1]).toMatchObject({
      kind: "activity_group",
      startIndex: 3,
      toolsLabel: "Bash, Read, subagent",
    });
    expect(blocks[2]).toEqual({ kind: "assistant", index: 7, text: "前后端都已启动。" });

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
