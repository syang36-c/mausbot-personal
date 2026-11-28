import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import {
  AgentBrandIcon,
  agentBrandLabel,
  AgentStatusRing,
  extractSpaceGlyph,
  resolveAgentBrand,
  resolveSpaceColorVar,
  SpaceBadge,
} from "./AgentBrandIcon";
import {
  HerdrDocumentViewer,
  isMarkdownPath,
  splitPathSegments,
  type WorkspaceDocItem,
} from "./HerdrDocumentViewer";
import {
  buildFsTreeSearchParams,
  HerdrSideInspector,
  normalizeFileEntries,
  parseUnifiedDiffRows,
} from "./HerdrSideInspector";
import { buildUnifiedTranscriptBlocks, UnifiedTranscriptView } from "./UnifiedTranscriptView";

function renderWithStore(node: ReactElement): string {
  return renderToStaticMarkup(
    createElement(
      StoreContext.Provider,
      {
        value: {
          state: { ...initialState } as AppState,
          dispatch: vi.fn(),
          flushBotPatches: vi.fn(),
          refreshInstances: vi.fn(),
          refreshModels: vi.fn(),
        } as never,
      },
      node,
    ),
  );
}

describe("AgentBrandIcon, SpaceBadge, and AgentStatusRing", () => {
  it("resolves brand icons and generates collision-free SVG IDs across multiple instances", () => {
    expect(resolveAgentBrand("claude", "herdr")).toBe("claude");
    expect(resolveAgentBrand("agy", "agy-desktop")).toBe("agy");
    expect(resolveAgentBrand("codex", "codex-standalone")).toBe("codex");
    expect(resolveAgentBrand("bash", "herdr")).toBe("terminal");
    expect(agentBrandLabel("agy", "agy-desktop")).toBe("Antigravity");
    expect(agentBrandLabel("claude", "claude-standalone")).toBe("Claude Code");

    const html = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(AgentBrandIcon, { program: "claude" }),
        createElement(AgentBrandIcon, { program: "agy", source: "agy-desktop" }),
        createElement(AgentBrandIcon, { program: "agy", source: "agy-desktop" }),
        createElement(AgentBrandIcon, { program: "codex" }),
      ),
    );
    expect(html).toContain("#D97757");
    const maskIds = [...html.matchAll(/<mask id="([^"]+)"/g)].map((m) => m[1]);
    expect(maskIds).toHaveLength(2);
    expect(maskIds[0]).not.toBe(maskIds[1]);
  });

  it("renders SpaceBadge glyphs on semantic identity tokens and AgentStatusRing states", () => {
    expect(extractSpaceGlyph("~")).toBe("~");
    expect(extractSpaceGlyph("storagent 子代理")).toBe("S");
    expect(extractSpaceGlyph("OpenMontage")).toBe("O");
    expect(resolveSpaceColorVar("~")).toBe("var(--identity-teal)");
    expect(resolveSpaceColorVar("StoraGent", "ansi2")).toBe("var(--identity-green)");

    const badgeHtml = renderToStaticMarkup(createElement(SpaceBadge, { name: "storagent 子代理", color: "ansi3" }));
    expect(badgeHtml).toContain(">S<");
    expect(badgeHtml).toContain("var(--identity-orange)");

    const workingHtml = renderToStaticMarkup(createElement(AgentStatusRing, { attention: "working" }));
    expect(workingHtml).toContain("animate-spin");

    const unreadDoneHtml = renderToStaticMarkup(createElement(AgentStatusRing, { attention: "done", unreadDone: true }));
    expect(unreadDoneHtml).toContain("bg-accent");
  });
});

describe("UnifiedTranscriptView", () => {
  const sampleAgent: ExternalAgentRecord = {
    id: "agy-desktop:7dfa0954",
    source: "agy-desktop",
    machine: "win32",
    program: "agy",
    title: "识别图片中的文字",
    attention: "blocked",
    workspace: "分子计算",
    space: "分子计算",
    updatedAt: "2026-11-28T01:05:35Z",
    canSend: true,
    canKeys: true,
    canInterrupt: true,
  };

  const sampleSteps: ExternalAgentStep[] = [
    {
      index: 0,
      role: "user",
      summary: "识别提土旁",
      content: "<USER_REQUEST>\n识别提土旁\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>\nModel changed\n</USER_SETTINGS_CHANGE>",
      timestamp: "2026-11-28T01:05:25Z",
    },
    {
      index: 1,
      role: "assistant",
      summary: "Tool call: read_file",
      toolName: "read_file",
    },
    {
      index: 2,
      role: "tool",
      summary: "file contents",
      content: "export const ok = true;",
    },
    {
      index: 3,
      role: "assistant",
      summary: "没有设置屏幕常亮",
      content: "**没有设置屏幕常亮**，但设置了系统从不睡眠：\n\n> 注：检查需要管理员权限。",
      timestamp: "2026-11-28T01:05:35Z",
    },
  ];

  it("groups user, activity_group, and assistant blocks while preserving timestamps and stripping XML", () => {
    const blocks = buildUnifiedTranscriptBlocks(sampleSteps);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({
      kind: "user",
      index: 0,
      text: "识别提土旁",
      timestamp: "2026-11-28T01:05:25Z",
    });
    expect(blocks[1]).toMatchObject({
      kind: "activity_group",
      toolsLabel: "read_file",
    });
    expect(blocks[2]).toMatchObject({
      kind: "assistant",
      index: 3,
      timestamp: "2026-11-28T01:05:35Z",
    });
  });

  it("renders ChatView-unified user bubble, ChatMarkdown prose, blocked decision card, and 2-row composer", () => {
    const html = renderWithStore(
      createElement(UnifiedTranscriptView, {
        agent: sampleAgent,
        steps: sampleSteps,
        screenText: "Allow bash command?\n❯ 1. Yes\n  2. No",
        onSendMessage: vi.fn(),
        onSendKeys: vi.fn(),
        onInterrupt: vi.fn(),
      }),
    );

    expect(html).toContain('data-look="user-bubble"');
    expect(html).toContain("user-bubble-colored");
    expect(html).toContain("识别提土旁");
    expect(html).not.toContain("USER_SETTINGS_CHANGE");
    expect(html).toContain("没有设置屏幕常亮");
    expect(html).toContain("blockquote");
    expect(html).toContain('data-testid="blocked-decision-card"');
    expect(html).toContain('data-look="composer"');
    expect(html).toContain("Antigravity");
    expect(html).toContain("分子计算");
  });
});

describe("HerdrSideInspector and HerdrDocumentViewer", () => {
  it("parses unified git diff hunks, additions, deletions, and line numbers", () => {
    const rows = parseUnifiedDiffRows(
      [
        "diff --git a/src/app.ts b/src/app.ts",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -10,3 +10,4 @@",
        " const a = 1;",
        "-const b = 2;",
        "+const b = 3;",
        "+const c = 4;",
      ].join("\n"),
    );

    expect(rows.filter((r) => r.kind === "hunk")).toHaveLength(1);
    expect(rows.find((r) => r.kind === "del")).toEqual({
      kind: "del",
      oldLine: 11,
      text: "const b = 2;",
    });
    expect(rows.filter((r) => r.kind === "add")).toEqual([
      { kind: "add", newLine: 11, text: "const b = 3;" },
      { kind: "add", newLine: 12, text: "const c = 4;" },
    ]);
  });

  it("omits root path in fs/tree query params and preserves relative entry paths without double-joining cwd", () => {
    const rootQuery = buildFsTreeSearchParams("/home/yangshuo/project/StoraGent", "", "wsl");
    expect(rootQuery.get("cwd")).toBe("/home/yangshuo/project/StoraGent");
    expect(rootQuery.has("path")).toBe(false);
    expect(rootQuery.get("machine")).toBe("wsl");

    const subQuery = buildFsTreeSearchParams("/home/yangshuo/project/StoraGent", "src/components", "wsl");
    expect(subQuery.get("path")).toBe("src/components");

    const rootEntries = normalizeFileEntries(
      {
        entries: [
          { name: "README.md", isDir: false, hidden: false },
          { name: "src", path: "src", isDir: true, hidden: false },
        ],
      },
      "",
    );
    expect(rootEntries.map((e) => ({ name: e.name, path: e.path, isDir: e.isDir }))).toEqual([
      { name: "src", path: "src", isDir: true },
      { name: "README.md", path: "README.md", isDir: false },
    ]);

    const childEntries = normalizeFileEntries([{ name: "index.ts", isDir: false }], "src");
    expect(childEntries[0]?.path).toBe("src/index.ts");
  });

  it("renders pure HerdrSideInspector tree/changes without cramped inline preview boxes or squeezed folder chip", () => {
    const onOpenFile = vi.fn();
    const onOpenDiff = vi.fn();
    const filesHtml = renderWithStore(
      createElement(HerdrSideInspector, {
        mode: "files",
        cwd: "/home/yangshuo/project/StoraGent",
        spaceName: "storagent 子代理",
        machine: "wsl",
        activeFilePath: "todo/2026-07-16/spec.md",
        onOpenFile,
        onModeChange: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(filesHtml).toContain('placeholder="Filter files"');
    expect(filesHtml).not.toContain("storagent 子代理");
    expect(filesHtml).not.toContain("max-h-72");

    const changesHtml = renderWithStore(
      createElement(HerdrSideInspector, {
        mode: "changes",
        cwd: "/home/yangshuo/project/StoraGent",
        machine: "wsl",
        activeDiffPath: "src/app.ts",
        onOpenDiff,
        onCreateWorktree: vi.fn(),
      }),
    );
    expect(changesHtml).toContain("Changes");
    expect(changesHtml).toContain("Worktree");
    expect(changesHtml).not.toContain("max-h-72");
  });

  it("renders HerdrDocumentViewer in Markdown preview mode, line-numbered source mode, and unified diff mode", () => {
    expect(isMarkdownPath("todo/2026-07-16/spec.md")).toBe(true);
    expect(isMarkdownPath("src/index.ts")).toBe(false);
    expect(splitPathSegments("todo/2026-07-16/spec.md")).toEqual(["todo", "2026-07-16", "spec.md"]);

    const mdDoc: WorkspaceDocItem = {
      id: "file:wsl:/repo:todo/2026-07-16/spec.md",
      kind: "file",
      path: "todo/2026-07-16/spec.md",
      title: "spec.md",
      cwd: "/repo",
      machine: "wsl",
    };

    const mdRenderedHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: mdDoc,
        initialContent: "# Spec: 异步分子结果引用收敛\n\n## Problem Statement\n\n保留现有工具安全边界。",
        splitBeside: false,
        onToggleSplitBeside: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(mdRenderedHtml).toContain('data-testid="herdr-doc-markdown"');
    expect(mdRenderedHtml).toContain("Spec: 异步分子结果引用收敛");
    expect(mdRenderedHtml).toContain("md-heading");
    expect(mdRenderedHtml).toContain("Preview");
    expect(mdRenderedHtml).toContain("Source");
    expect(mdRenderedHtml).toContain("Split beside terminal");

    const sourceHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: { ...mdDoc, id: "file:wsl:/repo:src/app.ts", path: "src/app.ts", title: "app.ts" },
        initialContent: "const alpha = 1;\nconst beta = 2;",
        onClose: vi.fn(),
      }),
    );
    expect(sourceHtml).toContain('data-testid="herdr-doc-source"');
    expect(sourceHtml).toContain("const alpha = 1;");
    expect(sourceHtml).toContain("2 lines");

    const diffHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: {
          id: "diff:wsl:/repo:src/app.ts",
          kind: "diff",
          path: "src/app.ts",
          title: "app.ts",
          cwd: "/repo",
          machine: "wsl",
          status: "M",
          additions: 2,
          deletions: 1,
        },
        initialContent: "@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;",
        onClose: vi.fn(),
      }),
    );
    expect(diffHtml).toContain('data-testid="herdr-doc-diff-rows"');
    expect(diffHtml).toContain("+2");
    expect(diffHtml).toContain("-1");
    expect(diffHtml).toContain("const c = 4;");
  });
});
