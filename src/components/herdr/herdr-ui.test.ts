import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type AppState } from "@/state/store";
import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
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
  buildRawFileUrl,
  detectRichPreviewKind,
  parseDelimitedTable,
  parseJupyterNotebook,
} from "./HerdrRichPreview";
import {
  buildFsTreeSearchParams,
  formatTailDir,
  HerdrSideInspector,
  joinWorkspaceAbsolutePath,
  normalizeFileEntries,
  parseUnifiedDiffRows,
  splitChangeDisplayPath,
} from "./HerdrSideInspector";
import { HerdrWorkspaceHeader } from "./HerdrWorkspaceHeader";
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

describe("HerdrSideInspector, HerdrRichPreview, HerdrDocumentViewer, and HerdrWorkspaceHeader", () => {
  it("parses unified git diff hunks while hiding noisy diff/index/---/+++ metadata lines", () => {
    const rows = parseUnifiedDiffRows(
      [
        "diff --git a/src/app.ts b/src/app.ts",
        "index 1234567..89abcdef 100644",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -10,3 +10,4 @@",
        " const a = 1;",
        "-const b = 2;",
        "+const b = 3;",
        "+const c = 4;",
      ].join("\n"),
    );

    expect(rows.some((r) => r.kind === "meta")).toBe(false);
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

  it("formats tail directories, joins absolute paths per machine, and omits root path in fs/tree query params", () => {
    expect(splitChangeDisplayPath(".agents/skills/ai-film-prompt-studio/SKILL.md")).toEqual({
      basename: "SKILL.md",
      tailDir: "…/ai-film-prompt-studio",
    });
    expect(formatTailDir("src/components", 26)).toBe("src/components");
    expect(joinWorkspaceAbsolutePath("C:\\Users\\admin\\repo", "src/app.ts", "win32")).toBe("C:\\Users\\admin\\repo\\src\\app.ts");
    expect(joinWorkspaceAbsolutePath("/home/yangshuo/project/StoraGent", "todo/spec.md", "wsl")).toBe(
      "/home/yangshuo/project/StoraGent/todo/spec.md",
    );

    const rootQuery = buildFsTreeSearchParams("/home/yangshuo/project/StoraGent", "", "wsl");
    expect(rootQuery.has("path")).toBe(false);

    const rootEntries = normalizeFileEntries(
      { entries: [{ name: "README.md", isDir: false, hidden: false }, { name: "src", path: "src", isDir: true, hidden: false }] },
      "",
    );
    expect(rootEntries.map((e) => e.path)).toEqual(["src", "README.md"]);
  });

  it("renders single-header HerdrSideInspector without duplicate tablist and clean HerdrWorkspaceHeader without view-mode toggle", () => {
    const filesHtml = renderWithStore(
      createElement(HerdrSideInspector, {
        mode: "files",
        cwd: "/home/yangshuo/project/StoraGent",
        spaceName: "StoraGent",
        machine: "wsl",
        onModeChange: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(filesHtml).toContain("Files");
    expect(filesHtml).toContain("StoraGent");
    expect(filesHtml).not.toContain('role="tablist"');
    expect(filesHtml).toContain('placeholder="Filter files"');

    const space: HerdrSpace = {
      id: "wsl/sp1",
      machine: "wsl",
      name: "StoraGent",
      cwd: "/home/yangshuo/project/StoraGent",
      color: "ansi2",
      tabs: [],
    };
    const headerHtml = renderWithStore(
      createElement(HerdrWorkspaceHeader, {
        activeSpace: space,
        syntheticTabId: null,
        agentsById: new Map(),
        agentsByTerminal: new Map(),
        visibleDocs: [],
        activeDocId: null,
        splitDocBeside: false,
        spawningPane: false,
        showViewModeToggle: true,
        effectiveCwd: space.cwd,
        inspectorMode: "files",
        hasActiveAgent: false,
        adopting: false,
        adoptedFlash: false,
        onSelectTerminalTab: vi.fn(),
        onCloseTerminalTab: vi.fn(),
        onSelectDoc: vi.fn(),
        onCloseDoc: vi.fn(),
        onAddTab: vi.fn(),
        onToggleInspector: vi.fn(),
        onAdopt: vi.fn(),
        onRenameSpace: vi.fn(),
      }),
    );
    expect(headerHtml).not.toContain("Live terminal");
    expect(headerHtml).toContain('aria-label="Workspace actions"');
  });

  it("renders HerdrDocumentViewer across images (p1.png), PDF, CSV, Jupyter .ipynb, Markdown, and unified diffs", () => {
    expect(isMarkdownPath("todo/2026-07-16/spec.md")).toBe(true);
    expect(detectRichPreviewKind("outputs/p1.png")).toBe("image");
    expect(detectRichPreviewKind("paper.pdf")).toBe("pdf");
    expect(detectRichPreviewKind("metrics.csv")).toBe("csv");
    expect(detectRichPreviewKind("analysis.ipynb")).toBe("ipynb");
    expect(splitPathSegments("todo/2026-07-16/spec.md")).toEqual(["todo", "2026-07-16", "spec.md"]);
    expect(buildRawFileUrl("/repo", "outputs/p1.png", "wsl")).toContain(
      "/api/external-agents/fs/raw?cwd=%2Frepo&path=outputs%2Fp1.png&machine=wsl",
    );

    const pngHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: { id: "img:1", kind: "file", path: "outputs/p1.png", title: "p1.png", cwd: "/repo", machine: "wsl" },
        onClose: vi.fn(),
      }),
    );
    expect(pngHtml).toContain('data-testid="herdr-rich-image"');
    expect(pngHtml).not.toContain("Binary file");
    expect(pngHtml).toContain("100%");

    const csvParsed = parseDelimitedTable('model,"score, mean"\ngemini,"98,5"', ",");
    expect(csvParsed.headers).toEqual(["model", "score, mean"]);
    expect(csvParsed.rows[0]).toEqual(["gemini", "98,5"]);

    const csvHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: { id: "csv:1", kind: "file", path: "bench.csv", title: "bench.csv", cwd: "/repo" },
        initialContent: "name,val\nalpha,42",
        onClose: vi.fn(),
      }),
    );
    expect(csvHtml).toContain('data-testid="herdr-rich-table"');
    expect(csvHtml).toContain("Table");

    const nbJson = JSON.stringify({
      cells: [
        { cell_type: "markdown", source: ["## Experiment 1"] },
        {
          cell_type: "code",
          execution_count: 3,
          source: ["print(42)"],
          outputs: [{ output_type: "display_data", data: { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure>" } }],
        },
      ],
    });
    expect(parseJupyterNotebook(nbJson)).toHaveLength(2);
    const nbHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: { id: "nb:1", kind: "file", path: "demo.ipynb", title: "demo.ipynb", cwd: "/repo" },
        initialContent: nbJson,
        onClose: vi.fn(),
      }),
    );
    expect(nbHtml).toContain('data-testid="herdr-rich-ipynb"');
    expect(nbHtml).toContain("In [3]:");
    expect(nbHtml).toContain("data:image/png;base64,iVBORw0KGgo=");

    const mdDoc: WorkspaceDocItem = {
      id: "file:wsl:/repo:todo/2026-07-16/spec.md",
      kind: "file",
      path: "todo/2026-07-16/spec.md",
      title: "spec.md",
      cwd: "/repo",
      machine: "wsl",
    };
    const mdHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: mdDoc,
        initialContent: "# Spec: 异步分子结果引用收敛\n\n保留现有工具安全边界。",
        onToggleSplitBeside: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(mdHtml).toContain('data-testid="herdr-doc-markdown"');
    expect(mdHtml).toContain("md-heading");
    expect(mdHtml).toContain("Split beside terminal");
  });
});
