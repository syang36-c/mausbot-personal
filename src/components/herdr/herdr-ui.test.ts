import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type AppState, type Bot } from "@/state/store";
import type { ExternalAgentRecord, ExternalAgentStep } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import {
  AgentBrandIcon, agentBrandLabel, AgentStatusRing, extractSpaceGlyph,
  resolveAgentBrand, resolveSpaceColorVar, SpaceBadge,
} from "./AgentBrandIcon";
import { HerdrDocumentViewer, isMarkdownPath, splitPathSegments, type WorkspaceDocItem } from "./HerdrDocumentViewer";
import { buildRawFileUrl, detectRichPreviewKind, parseDelimitedTable, parseJupyterNotebook } from "./HerdrRichPreview";
import {
  buildFsTreeSearchParams, buildGitChangeTree, canRevealOnHostClient, groupGitChanges, HerdrSideInspector,
  joinWorkspaceAbsolutePath, normalizeFileEntries, parseUnifiedDiffRows,
} from "./HerdrSideInspector";
import {
  AgentAtelierPage, resolveAtelierEscapeAction, buildAtelierRoster,
  stepCatPets, stepEspressoGift, teleportAtelierMember,
} from "./AgentAtelierPage";
import { espressoCupsForMember, resolveAtelierAtmosphere } from "./AtelierSceneArt";
import { createInitialAtelierWorld, findTownPath, TOWN_NODES, stepAtelierWorld, townZoneLabelForNode } from "./AtelierLivingWorld";
import { ExternalDockHeaderButton, ExternalSessionsSideDock, groupSessionsByProjectFolder } from "./ExternalSessionsSideDock";
import { HerdrWorkspaceHeader } from "./HerdrWorkspaceHeader";
import {
  encodeBytesToBase64,
  extractClipboardImageItem,
  formatStagedTerminalPaste,
  resolveTerminalContextMenuState,
  stripBracketedPasteWrapper,
} from "./HerdrTerminalPane";
import { SidebarExternalSessions } from "./SidebarExternalSessions";
import { SidebarAtelierTopPill, SidebarWorkspaceModeBar } from "./SidebarWorkspaceModeBar";
import {
  buildUnifiedTranscriptBlocks,
  mergeToolCallAndResultDetail,
  UnifiedTranscriptView,
} from "./UnifiedTranscriptView";
import {
  extractTerminalFileLinks,
  looksLikeFileReference,
  WorkspaceFileContext,
} from "./UniversalFilePreview";
import { ChatMarkdown } from "../ChatMarkdown";
import { filterWorkspaceSidebarAgents, resolveStoreFallbackPollMs } from "@/lib/external-agents-store";
import { activeHerdrTab, resolveDetailScreenPollMs } from "../ExternalAgentCenterView";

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
      toolsLabel: "读取文件",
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

  it("groups changes like VS Code, joins absolute paths per machine, and omits root path in fs/tree query params", () => {
    expect(groupGitChanges([
      { path: "z.ts", group: "workingTree", status: "M" },
      { path: "a.ts", group: "workingTree", status: "U" },
      { path: "a.ts", group: "index", status: "A" },
    ]).map((g) => [g.label, g.changes.map((c) => c.path)])).toEqual([
      ["暂存的更改", ["a.ts"]],
      ["更改", ["a.ts", "z.ts"]],
    ]);
    type Shape = { name: string; status?: string; children?: Shape[] };
    const shape = (nodes: ReturnType<typeof buildGitChangeTree>): Shape[] => nodes.map((n) =>
      n.change ? { name: n.name, status: n.change.status } : { name: n.name, children: shape(n.children) });
    expect(shape(buildGitChangeTree([
      { path: "src/components/herdr/B.tsx", group: "workingTree", status: "M" },
      { path: "src/components/herdr/A.tsx", group: "workingTree", status: "U" },
      { path: "src/lib/x.ts", group: "workingTree", status: "M" },
      { path: "src/App.tsx", group: "workingTree", status: "D" },
      { path: "README.md", group: "workingTree", status: "M" },
      { path: "server\\host\\h.ts", group: "workingTree", status: "M" },
    ]))).toEqual([
      { name: "server/host", children: [{ name: "h.ts", status: "M" }] },
      { name: "src", children: [
        { name: "components/herdr", children: [{ name: "A.tsx", status: "U" }, { name: "B.tsx", status: "M" }] },
        { name: "lib", children: [{ name: "x.ts", status: "M" }] },
        { name: "App.tsx", status: "D" },
      ] },
      { name: "README.md", status: "M" },
    ]);
    expect(buildGitChangeTree([])).toEqual([]);
    expect(normalizeFileEntries({ entries: [{ name: "dist", isDir: true, ignored: true }] }, "")[0]?.ignored).toBe(true);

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
    expect(headerHtml).toContain('aria-label="Space options"');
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

    for (const [path, kind] of [["report.docx", "word"], ["data.xlsx", "sheet"], ["old.xls", "sheet"], ["deck.pptx", "slides"]] as const) {
      expect(detectRichPreviewKind(path)).toBe(kind);
      const officeHtml = renderWithStore(createElement(HerdrDocumentViewer, { doc: { id: `office:${path}`, kind: "file", path, title: path, cwd: "/repo" }, onClose: vi.fn() }));
      expect(officeHtml).toContain('data-testid="herdr-rich-office"');
      expect(officeHtml).not.toContain("Binary file");
    }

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

describe("ExternalSessionsSideDock and groupSessionsByProjectFolder", () => {
  const sampleSpaces: HerdrSpace[] = [
    {
      id: "wsl/sp-storagent",
      machine: "wsl",
      name: "StoraGent",
      cwd: "/home/yangshuo/project/StoraGent",
      color: "ansi2",
      tabs: [],
    },
  ];

  it("groups both agy-desktop and codex-standalone sessions into project folders sorted by active work then recency", () => {
    const agyAgents: ExternalAgentRecord[] = [
      { id: "agy:1", source: "agy-desktop", machine: "win32", program: "agy", title: "整理权利要求书", attention: "idle", cwd: "C:\\Users\\admin\\专利处理", updatedAt: "2026-11-28T04:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
      { id: "agy:2", source: "agy-desktop", machine: "win32", program: "agy", title: "DFT 构型收敛诊断", attention: "working", cwd: "C:\\Users\\admin\\分子计算", updatedAt: "2026-11-28T02:00:00Z", canSend: true, canKeys: false, canInterrupt: true },
      { id: "agy:3", source: "agy-desktop", machine: "win32", program: "agy", title: "临时快速问答", attention: "idle", updatedAt: "2026-11-28T03:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
    ];

    const agyGroups = groupSessionsByProjectFolder(agyAgents);
    expect(agyGroups.map((g) => g.folderName)).toEqual(["分子计算", "专利处理", "一次性会话"]);
    expect(agyGroups[0]?.status.attention).toBe("working");
    expect(agyGroups[0]?.status.hasActiveRing).toBe(true);

    const cliAgents: ExternalAgentRecord[] = [
      { id: "codex:1", source: "codex-standalone", machine: "wsl", program: "codex", title: "视频剪辑流水线优化", attention: "idle", cwd: "/home/yangshuo/project/OpenMontage", updatedAt: "2026-11-28T04:30:00Z", canSend: true, canKeys: false, canInterrupt: false },
      { id: "codex:2", source: "codex-standalone", machine: "wsl", program: "codex", title: "修复存储索引并发锁", attention: "blocked", cwd: "/home/yangshuo/project/StoraGent", updatedAt: "2026-11-28T01:30:00Z", canSend: true, canKeys: false, canInterrupt: true },
      { id: "claude:1", source: "claude-standalone", machine: "wsl", program: "claude", title: "补充子代理单元测试", attention: "idle", cwd: "/home/yangshuo/project/StoraGent", updatedAt: "2026-11-28T03:30:00Z", canSend: true, canKeys: false, canInterrupt: false },
      { id: "codex:scratch", source: "codex-standalone", machine: "wsl", program: "codex", title: "独立脚本实验", attention: "idle", updatedAt: "2026-11-28T02:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
    ];

    const cliGroups = groupSessionsByProjectFolder(cliAgents);
    expect(cliGroups.map((g) => g.folderName)).toEqual(["StoraGent", "OpenMontage", "未分组会话"]);
    expect(cliGroups[0]?.agents.map((a) => a.id)).toEqual(["codex:2", "claude:1"]);
    expect(cliGroups[0]?.status.attention).toBe("blocked");
  });

  it("renders 12 concurrent running tasks cleanly in running tab and comfortable typography without micro-text", () => {
    const twelveRunning: ExternalAgentRecord[] = Array.from({ length: 12 }, (_, idx) => {
      const blocked = idx < 2;
      return {
        id: `run:${idx + 1}`,
        source: idx % 3 === 0 ? "agy-desktop" : idx % 3 === 1 ? "codex-standalone" : "herdr",
        machine: idx % 3 === 0 ? "win32" : "wsl",
        program: idx % 3 === 0 ? "agy" : idx % 3 === 1 ? "codex" : "claude",
        title: blocked ? `待确认任务 #${idx + 1}` : `并发工作任务 #${idx + 1}`,
        attention: blocked ? "blocked" : "working",
        cwd: `/home/yangshuo/project/Repo${(idx % 4) + 1}`,
        updatedAt: `2026-11-28T04:${String(59 - idx).padStart(2, "0")}:00Z`,
        canSend: true,
        canKeys: true,
        canInterrupt: true,
      };
    });

    const runningHtml = renderWithStore(
      createElement(ExternalSessionsSideDock, {
        activeTab: "running",
        onTabChange: vi.fn(),
        onClose: vi.fn(),
        agentsOverride: twelveRunning,
        spacesOverride: sampleSpaces,
      }),
    );

    expect(runningHtml).toContain('data-testid="external-dock-running-list"');
    expect(runningHtml).toContain("等待确认");
    expect(runningHtml).toContain("工作中");
    expect(runningHtml.indexOf("待确认任务 #1")).toBeLessThan(runningHtml.indexOf("并发工作任务 #3"));
    for (let i = 1; i <= 12; i++) {
      expect(runningHtml).toContain(i <= 2 ? `待确认任务 #${i}` : `并发工作任务 #${i}`);
    }
    expect(runningHtml).toContain("text-[14px]");
    expect(runningHtml).toContain("min-h-12");
    expect(runningHtml).toContain("w-[352px]");
    expect(runningHtml).not.toContain("grid-cols-3");
    expect(runningHtml).toContain("whitespace-nowrap");
    expect(runningHtml).toContain("<span>Antigravity</span>");
    expect(runningHtml).toContain("<span>Codex · CLI</span>");
    expect(runningHtml).not.toContain("text-[10px]");
    expect(runningHtml).not.toContain("text-[11px]");

    const agyFolderHtml = renderWithStore(
      createElement(ExternalSessionsSideDock, {
        activeTab: "agy",
        onTabChange: vi.fn(),
        onClose: vi.fn(),
        overlay: true,
        agentsOverride: twelveRunning,
        spacesOverride: sampleSpaces,
      }),
    );
    expect(agyFolderHtml).toContain('data-testid="external-dock-scrim"');
    expect(agyFolderHtml).toContain("Repo1");
    expect(agyFolderHtml).toContain('aria-expanded="false"');
    expect(agyFolderHtml).not.toContain("绑定为项目机器人");

    const btnHtml = renderToStaticMarkup(
      createElement(ExternalDockHeaderButton, {
        open: false,
        runningCount: 12,
        blockedCount: 2,
        totalCount: 37,
        onClick: vi.fn(),
      }),
    );
    expect(btnHtml).toContain('data-testid="external-dock-badge-blocked"');
    expect(btnHtml).toContain(">2<");
  });
});

describe("AgentAtelierPage and AtelierSceneArt", () => {
  const studioSpaces: HerdrSpace[] = [
    {
      id: "wsl/sp-atelier",
      machine: "wsl",
      name: "StoraGent",
      cwd: "/home/yangshuo/project/StoraGent",
      color: "ansi2",
      tabs: [],
    },
  ];

  const studioAgents: ExternalAgentRecord[] = [
    { id: "agy:mvp", source: "agy-desktop", machine: "win32", program: "agy", title: "重构分子轨道可视化管线", attention: "working", cwd: "C:\\Users\\admin\\分子计算", tokensUsed: 551_200, updatedAt: "2026-11-28T06:50:00Z", canSend: true, canKeys: false, canInterrupt: true },
    { id: "codex:blocked", source: "codex-standalone", machine: "wsl", program: "codex", title: "确认数据库迁移脚本", attention: "blocked", cwd: "/home/yangshuo/project/StoraGent", tokensUsed: 84_000, updatedAt: "2026-11-28T06:48:00Z", canSend: true, canKeys: true, canInterrupt: true },
    { id: "claude:lounge", source: "claude-standalone", machine: "wsl", program: "claude", title: "编写压测报告归档", attention: "done", cwd: "/home/yangshuo/project/OpenMontage", tokensUsed: 19_400, updatedAt: "2026-11-28T06:30:00Z", canSend: true, canKeys: false, canInterrupt: false },
  ];

  const sampleBots = [
    { id: "bot-chief", name: "MausBot", color: "teal", threadId: "t-chief", chiefOfStaff: true, busy: true, messages: [] },
    { id: "bot-writer", name: "专利助手", color: "orange", threadId: "t-writer", busy: false, messages: [] },
  ] as never[];

  it("labels only appointed chiefs across departments regardless of desk placement", () => {
    const roles = (bots: Bot[]) => {
      const roster = buildAtelierRoster(bots, [], []);
      return [...roster.deskMembers, ...roster.loungeMembers].map((member) => member.roleLabel);
    };
    expect(roles(sampleBots.slice(1))).toEqual(["MausBot"]);
    const other = { ...sampleBots[0] as Bot, id: "other", section: "Research" };
    expect(roles([...sampleBots, other])).toEqual(["Chief of Staff", "Chief of Staff", "MausBot"]);
  });

  it("builds unified desk and espresso lounge roster, resolves atmospheres, and renders night/rain scenes without emoji", () => {
    expect(resolveAtelierAtmosphere("auto", new Date("2026-11-28T07:30:00"))).toBe("dawn");
    expect(resolveAtelierAtmosphere("auto", new Date("2026-11-28T13:00:00"))).toBe("noon");
    expect(resolveAtelierAtmosphere("auto", new Date("2026-11-28T18:15:00"))).toBe("dusk");
    expect(resolveAtelierAtmosphere("auto", new Date("2026-11-28T23:10:00"))).toBe("night");
    expect(resolveAtelierAtmosphere("rain", new Date("2026-11-28T12:00:00"))).toBe("rain");

    const roster = buildAtelierRoster(sampleBots, studioAgents, studioSpaces);
    expect(roster.deskMembers.map((m) => m.id)).toEqual([
      "bot:bot-chief",
      "ext:codex:blocked",
      "ext:agy:mvp",
    ]);
    expect(roster.loungeMembers.map((m) => m.id)).toEqual([
      "bot:bot-writer",
      "ext:claude:lounge",
    ]);
    expect(roster.mvp?.id).toBe("ext:agy:mvp");
    expect(roster.workingCount).toBe(2);
    expect(roster.blockedCount).toBe(1);

    const nightHtml = renderWithStore(
      createElement(AgentAtelierPage, {
        onClose: vi.fn(),
        initialAtmosphere: "night",
        initialCatPets: 3,
        initialSelectedMemberId: "ext:agy:mvp",
        initialGiftedEspresso: { "ext:agy:mvp": 1 },
        botsOverride: sampleBots,
        agentsOverride: studioAgents,
        spacesOverride: studioSpaces,
      }),
    );

    expect(nightHtml).toContain('data-atmosphere="night"');
    expect(nightHtml).toContain('data-skin="midnight"');
    expect(nightHtml).toContain('data-testid="atelier-sky-night"');
    expect(nightHtml).toContain('data-testid="atelier-split-flap"');
    expect(nightHtml).toContain('data-testid="atelier-analog-clock"');
    expect(nightHtml).toContain('data-testid="atelier-mvp-plaque"');
    expect(nightHtml).toContain('data-testid="atelier-service-bell"');
    expect(nightHtml).toContain('data-testid="atelier-espresso-lounge"');
    expect(nightHtml).toContain('data-testid="atelier-dossier-card"');
    expect(nightHtml).toContain("w-[440px]");
    expect(nightHtml).toContain("551k tok");
    expect(nightHtml).toContain("已喝 4 杯浓缩");
    expect(nightHtml).toContain("今日撸猫 3");
    expect(/\p{Extended_Pictographic}/u.test(nightHtml)).toBe(false);

    const rainHtml = renderWithStore(
      createElement(AgentAtelierPage, {
        onClose: vi.fn(),
        initialAtmosphere: "rain",
        botsOverride: sampleBots,
        agentsOverride: studioAgents,
        spacesOverride: studioSpaces,
      }),
    );
    expect(rainHtml).toContain('data-atmosphere="rain"');
    expect(rainHtml).toContain('data-testid="atelier-sky-rain"');
  });

  it("increments cat petting and espresso gifting counters and fires onClose and teleport callbacks", () => {
    expect(stepCatPets(0)).toBe(1);
    expect(stepCatPets(4)).toBe(5);
    const gifts1 = stepEspressoGift({}, "ext:agy:mvp");
    const gifts2 = stepEspressoGift(gifts1, "ext:agy:mvp");
    expect(gifts2["ext:agy:mvp"]).toBe(2);
    expect(espressoCupsForMember(60_000, gifts2["ext:agy:mvp"])).toBe(4);

    const roster = buildAtelierRoster(sampleBots, studioAgents, studioSpaces);
    const onClose = vi.fn();
    const onTeleportMember = vi.fn();
    const dispatch = vi.fn();

    teleportAtelierMember(roster.deskMembers[0]!, {
      bots: sampleBots,
      showThreads: false,
      dispatch,
      onClose,
      onTeleportMember,
    });
    expect(onTeleportMember).toHaveBeenCalledWith(roster.deskMembers[0]);
    expect(dispatch).toHaveBeenCalledWith({ type: "showChat" });
    expect(onClose).toHaveBeenCalledTimes(1);

    teleportAtelierMember(roster.deskMembers[2]!, {
      bots: sampleBots,
      showThreads: false,
      dispatch,
      onClose,
      onTeleportMember,
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("Wave 6 Living Atelier simulation, Escape-to-close, full-bleed stage, and 60fps CSS keyframes", () => {
  const sampleBots = [
    { id: "chief", name: "MausBot", chiefOfStaff: true, busy: true } as never,
    { id: "helper-1", name: "测试用", busy: false } as never,
    { id: "helper-2", name: "代码巡检", busy: false } as never,
  ];
  const sampleAgents: ExternalAgentRecord[] = [
    { id: "codex:break-1", source: "codex-standalone", machine: "wsl", program: "codex", title: "StoraGent pipeline", attention: "idle", canSend: true, canKeys: false, canInterrupt: false, updatedAt: "2026-11-28T06:00:00Z" },
    { id: "agy:break-2", source: "agy-desktop", machine: "win32", program: "antigravity", title: "OpenMontage review", attention: "done", canSend: true, canKeys: false, canInterrupt: false, updatedAt: "2026-11-28T06:05:00Z" },
  ];

  it("advances strolling actors and roaming studio cat across floor waypoints deterministically", () => {
    const roster = buildAtelierRoster(sampleBots, sampleAgents, []);
    const initial = createInitialAtelierWorld(roster.loungeMembers);
    expect(initial.actors.length).toBeGreaterThanOrEqual(2);
    expect(initial.cat.sleeping).toBe(true);

    // Step 2.5s: moving actors interpolate toward target waypoint and cat finishes initial nap to start walking
    const after2500 = stepAtelierWorld(initial, 2_500);
    expect(after2500.elapsedMs).toBe(2_500);
    expect(after2500.actors[0]?.xPct).not.toBe(initial.actors[0]?.xPct);
    expect(after2500.cat.moving || after2500.cat.xPct !== initial.cat.xPct).toBe(true);

    // Step another 8s: actors reach destinations, pick new waypoints, and stay bounded inside studio floor
    const after10500 = stepAtelierWorld(after2500, 8_000);
    for (const actor of after10500.actors) {
      expect(actor.xPct).toBeGreaterThanOrEqual(4);
      expect(actor.xPct).toBeLessThanOrEqual(96);
      expect(actor.yPct).toBeGreaterThanOrEqual(8);
      expect(actor.yPct).toBeLessThanOrEqual(95);
    }
  });

  it("resolves Escape key priority (dossier first, then Atelier) and renders full-bleed stage with all CSS keyframes", () => {
    expect(resolveAtelierEscapeAction("bot:chief")).toBe("close-dossier");
    expect(resolveAtelierEscapeAction(null)).toBe("close-atelier");

    const html = renderWithStore(
      createElement(AgentAtelierPage, {
        onClose: vi.fn(),
        initialAtmosphere: "noon",
        botsOverride: sampleBots,
        agentsOverride: sampleAgents,
        spacesOverride: [],
      }),
    );
    expect(html).toContain("data-testid=\"atelier-roaming-layer\"");
    expect(html).toContain("data-testid=\"atelier-roaming-cat\"");
    expect(html).toContain("data-testid=\"atelier-town-feed\"");
    const path = findTownPath("cmd-desk-1", "garden-gazebo");
    expect(path.length).toBeGreaterThanOrEqual(4);
    expect(path.at(-1)).toBe("garden-gazebo");
    const chain = ["cmd-desk-1" as const, ...path];
    for (let i = 1; i < chain.length; i++) {
      expect(TOWN_NODES[chain[i - 1]!].neighbors).toContain(chain[i]);
    }
    expect(townZoneLabelForNode("bridge-west")).toBeTruthy();
    expect(html).not.toContain("lucide-menu");
    expect(/\p{Extended_Pictographic}/u.test(html)).toBe(false);

    const here = dirname(fileURLToPath(import.meta.url));
    const appSource = readFileSync(join(here, "../../App.tsx"), "utf8");
    expect(appSource).toContain("const immersiveStage = calendarFocus || atelierShown;");
    expect(appSource).toContain("{!immersiveStage && <PlacesRail />}");
    expect(appSource).toContain("{!immersiveStage && <Sidebar");

    const stylesSource = readFileSync(join(here, "../../styles.css"), "utf8");
    for (const cls of [
      ".atelier-cloud-drift",
      ".atelier-vinyl-spin",
      ".atelier-hand-type-l",
      ".atelier-bell-ring",
      ".atelier-walk-bob",
      ".atelier-leg-stride-l",
      ".atelier-cat-walk",
      ".atelier-cat-tail",
      ".atelier-water-ripple",
      ".atelier-firefly-drift",
      ".atelier-chat-link",
      ".atelier-footstep-puff",
      ".atelier-beacon-ping",
    ]) {
      expect(stylesSource).toContain(cls);
    }
  });

  it("allows host Explorer reveal only on local desktop or loopback browsers, never on remote domains", () => {
    expect(canRevealOnHostClient({ hostname: "127.0.0.1" }, undefined)).toBe(true);
    expect(canRevealOnHostClient({ hostname: "localhost" }, undefined)).toBe(true);
    expect(canRevealOnHostClient({ hostname: "[::1]" }, undefined)).toBe(true);
    expect(canRevealOnHostClient({ hostname: "bot.zhigroup.net" }, { ownPage: true })).toBe(true);
    expect(canRevealOnHostClient({ hostname: "bot.zhigroup.net" }, undefined)).toBe(false);
    expect(canRevealOnHostClient({ hostname: "127.0.0.1" }, { ownPage: true, remoteClient: { active: true } })).toBe(false);
    expect(canRevealOnHostClient(undefined, undefined)).toBe(false);

    const here = dirname(fileURLToPath(import.meta.url));
    const sidebarSource = readFileSync(join(here, "../SidebarExternalAgents.tsx"), "utf8");
    expect(sidebarSource).toContain("canRevealOnHostClient()");
  });

  it("Consolidates sessions into Left Sidebar (3-tab switcher, AGY-mirrored expanded projects, search expand, top-left Atelier pill, clean AGY tool steps, and terminal context menu)", () => {
    // 1. Terminal right-click opens clamped context menu with captured selection instead of blind paste
    const ctxState = resolveTerminalContextMenuState(1180, 760, "echo hello", { width: 1200, height: 800 });
    expect(ctxState).toEqual({ x: 952, y: 460, selectedText: "echo hello" });

    // 2. AGY tool call timestamps & housekeeping OK steps are stripped and collapsed by default even when working
    const noisySteps: ExternalAgentStep[] = [
      { index: 0, role: "user", summary: "自动化移液方案", content: "自动化移液方案" },
      { index: 1, role: "assistant", summary: "Tool call: update_focus, search_web, search_web", toolName: "update_focus, search_web, search_web" },
      { index: 2, role: "tool", summary: "OK", content: "Created At: 2026-11-30T00:40:08-08:00\nCompleted At: 2026-11-30T00:40:09-08:00\nOK" },
      {
        index: 3,
        role: "tool",
        summary: "search",
        content: "Created At: 2026-11-30T00:40:08-08:00\nCompleted At: 2026-11-30T00:40:11-08:00\nCreated At: 2026-11-30T00:40:08-08:00\nCompleted At: 2026-11-30T00:40:11-08:00\nThe search for '\"10.1126/sciadv.adu4391\" science advances' returned the following summary:\n...",
      },
      {
        index: 4,
        role: "tool",
        summary: "search2",
        content: "Created At: 2026-11-30T00:40:12-08:00\nCompleted At: 2026-11-30T00:40:14-08:00\nThe search for '\"adu4391\" aqueous battery' returned the following summary:\n...",
      },
    ];
    const blocks = buildUnifiedTranscriptBlocks(noisySteps);
    expect(blocks).toHaveLength(2);
    const activity = blocks[1];
    expect(activity?.kind).toBe("activity_group");
    if (activity?.kind === "activity_group") {
      expect(activity.totalCount).toBe(2);
      expect(activity.toolsLabel).toBe("网页检索 ×2");
      expect(activity.steps.map((s) => s.detail).join(" ")).not.toContain("Created At:");
      expect(activity.steps[0]?.detail).toContain("10.1126/sciadv.adu4391");
    }

    const testAgents: ExternalAgentRecord[] = [
      {
        id: "agy:mvp",
        source: "agy-desktop",
        machine: "win32",
        program: "agy",
        title: "重构分子轨道可视化管线",
        attention: "working",
        cwd: "C:\\Users\\admin\\分子计算",
        projectId: "p-mol",
        tokensUsed: 551_200,
        updatedAt: "2026-11-28T06:50:00Z",
        canSend: true,
        canKeys: false,
        canInterrupt: true,
      },
    ];

    const workingTranscriptHtml = renderWithStore(
      createElement(UnifiedTranscriptView, {
        agent: testAgents[0]!,
        steps: noisySteps,
        onSendMessage: vi.fn(),
      }),
    );
    expect(workingTranscriptHtml).toContain('aria-expanded="false"');
    const swarmSteps: ExternalAgentStep[] = [
      { index: 0, role: "user", summary: "修复全部", content: "修复全部" },
      { index: 1, role: "assistant", summary: "Tool call: swarm, read_board", toolName: "swarm, read_board" },
    ];
    const swarmTranscript = (onOpenSwarm?: () => void) => renderWithStore(
      createElement(UnifiedTranscriptView, { agent: testAgents[0]!, steps: swarmSteps, onSendMessage: vi.fn(), ...(onOpenSwarm ? { onOpenSwarm } : {}) }),
    );
    expect(swarmTranscript(vi.fn())).toContain("打开蜂群");
    expect(swarmTranscript()).not.toContain("打开蜂群");
    expect(workingTranscriptHtml).not.toContain("打开蜂群");
    expect(workingTranscriptHtml).toContain("网页检索 ×2");
    expect(workingTranscriptHtml).not.toContain("Created At:");

    // 3. Left Sidebar AGY sessions mirror Antigravity: every project expanded, empty projects say so
    const agyLeftHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: testAgents,
        agyProjectsOverride: [{ id: "p-mol", name: "分子计算" }, { id: "p-wiki", name: "wiki搭建" }],
      }),
    );
    expect(agyLeftHtml).toContain("分子计算");
    expect(agyLeftHtml).toContain("重构分子轨道可视化管线");
    expect(agyLeftHtml).toContain("wiki搭建");
    expect(agyLeftHtml).toContain("暂无对话");
    expect(agyLeftHtml).toContain('aria-expanded="true"');

    const searchedLeftHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "分子轨道",
        mode: "bots",
        agentsOverride: testAgents,
        agyProjectsOverride: [{ id: "p-mol", name: "分子计算" }],
      }),
    );
    expect(searchedLeftHtml).toContain('aria-expanded="true"');
    expect(searchedLeftHtml).toContain("重构分子轨道可视化管线");
    // A row's actions sit behind its "⋮" menu, as in Antigravity's sidebar.
    expect(searchedLeftHtml).toContain('aria-label="重构分子轨道可视化管线 · 更多"');

    // 4. Top-left Atelier pill + 3-way Mode Bar (without redundant running summary capsule)
    const pillHtml = renderWithStore(createElement(SidebarAtelierTopPill));
    expect(pillHtml).toContain('data-sidebar-atelier-pill="inline"');
    const modeBarHtml = renderWithStore(
      createElement(SidebarWorkspaceModeBar, { density: "comfortable", query: "" }),
    );
    expect(modeBarHtml).not.toContain("data-running-summary-capsule");
    const modeBarSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "./SidebarWorkspaceModeBar.tsx"), "utf8");
    expect(modeBarSource).not.toContain("data-running-summary-capsule");
  });

  it("Wave 9: supports terminal clipboard image extraction, hides CLI/Running sub-tabs with manual desktop opt-in, relaxes polling, and formats rich toolCalls", () => {
    // 1. Terminal clipboard & drag-drop image helpers
    expect(encodeBytesToBase64(new Uint8Array([137, 80, 78, 71]))).toBe("iVBORw==");
    expect(extractClipboardImageItem([{ types: ["text/plain"] }, { types: ["image/png"] }])?.mimeType).toBe("image/png");
    expect(extractClipboardImageItem([{ type: "text/plain" }, { type: "image/webp" }])?.mimeType).toBe("image/webp");
    expect(extractClipboardImageItem([{ types: ["text/plain"] }])).toBeNull();
    expect(formatStagedTerminalPaste({ shellText: "/tmp/openmausbot-clipboard/paste-1.png " })).toBe("/tmp/openmausbot-clipboard/paste-1.png ");
    expect(formatStagedTerminalPaste({ path: "/tmp/p.png" })).toBe("/tmp/p.png ");
    expect(stripBracketedPasteWrapper("\x1b[200~/tmp/openmausbot-clipboard/paste-1.png \x1b[201~")).toBe("/tmp/openmausbot-clipboard/paste-1.png ");

    // 2. Relaxed frontend fallback & /screen polling intervals
    expect(resolveStoreFallbackPollMs(true)).toBe(30_000);
    expect(resolveStoreFallbackPollMs(false)).toBe(12_000);
    expect(resolveDetailScreenPollMs([{ source: "agy-desktop", attention: "working" }])).toBe(5_000);
    expect(resolveDetailScreenPollMs([{ source: "agy-desktop", attention: "blocked" }])).toBe(5_000);
    expect(resolveDetailScreenPollMs([{ source: "agy-desktop", attention: "idle" }])).toBe(25_000);

    // 3. SidebarExternalSessions hides CLI & 运行 tabs by default, keeps folders collapsed, and offers 接入 trigger
    const mixedAgents: ExternalAgentRecord[] = [
      { id: "agy:main", source: "agy-desktop", machine: "win32", program: "agy", title: "电池电解液分子模拟", attention: "working", cwd: "C:\\Users\\admin\\第一性原理计算", projectId: "p-dft", updatedAt: "2026-11-30T10:00:00Z", canSend: true, canKeys: false, canInterrupt: true },
      { id: "codex:noise", source: "codex-standalone", machine: "wsl", program: "codex", title: "旧 Codex 会话", attention: "idle", cwd: "/home/yangshuo/project/OpenMontage", updatedAt: "2026-11-30T09:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
    ];
    const defaultSidebarHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: mixedAgents,
        agyProjectsOverride: [{ id: "p-dft", name: "第一性原理计算" }],
      }),
    );
    expect(defaultSidebarHtml).toContain('data-testid="external-providers-trigger"');
    expect(defaultSidebarHtml).toContain("接入");
    expect(defaultSidebarHtml).toContain("第一性原理计算");
    expect(defaultSidebarHtml).toContain('aria-expanded="true"');
    expect(defaultSidebarHtml).not.toContain('role="tablist"');
    expect(defaultSidebarHtml).not.toContain(">CLI<");
    expect(defaultSidebarHtml).not.toContain(">运行<");
    expect(defaultSidebarHtml).not.toContain("OpenMontage");

    const optedInCodexHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: mixedAgents,
        providersOverride: { agyDesktop: true, codexDesktop: true, claudeDesktop: false },
      }),
    );
    expect(optedInCodexHtml).not.toContain('role="tablist"');
    expect(optedInCodexHtml).toContain("OpenMontage");
    expect(optedInCodexHtml).toContain("旧 Codex 会话");

    // 4. Informative toolCall rows instead of blind "Lines 1-375 of 375" / "Command exited with code 0."
    expect(mergeToolCallAndResultDetail("read_file", "SKILL.md", "Showing lines 1-375 of 375\n# Skill")).toBe("SKILL.md · L1-375");
    expect(mergeToolCallAndResultDetail("read_file", "SKILL.md (L1-800)", "Showing lines 1-800 of 853\n# Skill")).toBe("SKILL.md · L1-800 / 853");
    const richSteps: ExternalAgentStep[] = [
      { index: 0, role: "user", summary: "审查流水线", content: "审查流水线" },
      {
        index: 1,
        role: "assistant",
        summary: "Tool call: update_focus, read_file, read_file, run_command, run_command, exit_plan_mode",
        toolName: "update_focus, read_file, read_file, run_command, run_command, exit_plan_mode",
        toolCalls: [
          { name: "update_focus", detail: "Inspecting skill and running tests" },
          { name: "read_file", detail: "SKILL.md" },
          { name: "read_file", detail: "agy-desktop.ts (L1-800)" },
          { name: "run_command", detail: "Unit test execution: pnpm test" },
          { name: "run_command", detail: "Typecheck: pnpm typecheck" },
          { name: "exit_plan_mode", detail: "提交方案审批" },
        ],
      },
      { index: 2, role: "tool", summary: "OK", content: "Created At: 2026-11-30T10:00:00Z\nOK" },
      { index: 3, role: "tool", summary: "read", content: "Created At: 2026-11-30T10:00:01Z\nShowing lines 1-375 of 375\n---\nname: skill" },
      { index: 4, role: "tool", summary: "read2", content: "Showing lines 1-800 of 853\nexport function foo() {}" },
      { index: 5, role: "tool", summary: "cmd1", content: "The tool's output was truncated due to being too long. You can find the full output in file:///tmp/out.txt.\n\nHere is a preview with the middle of the output truncated:\nCommand exited with code 0.\nPASS" },
      { index: 6, role: "tool", summary: "cmd2", content: "Command exited with code 1.\nerror TS2322" },
    ];
    const richBlocks = buildUnifiedTranscriptBlocks(richSteps);
    const richGroup = richBlocks[1];
    expect(richGroup?.kind).toBe("activity_group");
    if (richGroup?.kind === "activity_group") {
      expect(richGroup.totalCount).toBe(5);
      expect(richGroup.toolsLabel).toBe("读取文件 ×2 · 终端命令 ×2 · 退出规划");
      expect(richGroup.steps.map((s) => `${s.label} | ${s.detail}`)).toEqual([
        "读取文件 | SKILL.md · L1-375",
        "读取文件 | agy-desktop.ts · L1-800 / 853",
        "终端命令 | Unit test execution: pnpm test · 完成",
        "终端命令 | Typecheck: pnpm typecheck · 退出码 1",
        "退出规划 | 提交方案审批",
      ]);
      expect(richGroup.steps[0]?.filePath).toBe("SKILL.md");
      expect(richGroup.steps[1]?.filePath).toBe("agy-desktop.ts");
    }
  });

  it("Wave 10: keeps no AGY session in workspace, detects WSL/Windows/relative file references, and renders Ctrl+Click file chips & links", () => {
    // 1. Workspace retention for unread completion ("done" / unreadDone: true) & blocked AGY sessions
    const candidates: ExternalAgentRecord[] = [
      { id: "agy:done-unread", source: "agy-desktop", machine: "win32", program: "agy", title: "Swarm Workflow For Mec", attention: "done", unreadDone: true, cwd: "C:\\Users\\admin\\自动化实验室", updatedAt: "2026-12-01T01:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
      { id: "agy:blocked", source: "agy-desktop", machine: "win32", program: "agy", title: "等待确认方案", attention: "blocked", cwd: "C:\\Users\\admin\\自动化实验室", updatedAt: "2026-12-01T01:02:00Z", canSend: true, canKeys: false, canInterrupt: true },
      { id: "agy:cold-idle", source: "agy-desktop", machine: "win32", program: "agy", title: "历史已读会话", attention: "idle", unreadDone: false, cwd: "C:\\Users\\admin\\专利处理", updatedAt: "2026-11-25T01:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
    ];
    const retained = filterWorkspaceSidebarAgents(candidates, []);
    expect(retained).toEqual([]);

    const sessionsWithUnreadHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: [{ ...candidates[0]!, projectId: "p-lab" }],
        agyProjectsOverride: [{ id: "p-lab", name: "自动化实验室" }],
      }),
    );
    expect(sessionsWithUnreadHtml).toContain("自动化实验室");
    expect(sessionsWithUnreadHtml).toContain("bg-accent");

    // 2. looksLikeFileReference & terminal line scanner across WSL, Windows, UNC, file://, and bare/relative filenames
    for (const valid of [
      "/home/yangshuo/project/StoraGent/README.md", "/tmp/openmausbot-clipboard/paste-1.png", "/mnt/c/Users/admin/notes.md",
      "~/project/spec.md", "C:\\Users\\admin\\project\\SKILL.md", "\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\a.py",
      "file:///C:/Users/admin/SKILL.md#L1-L50", "SKILL.md", "narrative-rules.md", "project_ledger.py",
      "anti_ai_lexicon.json", "co-creation-qa-p1.md", "src/foo.tsx:42", "diagram.png", "model.step",
    ]) {
      expect(looksLikeFileReference(valid), valid).toBe(true);
    }
    for (const invalid of ["https://bot.zhigroup.net/pair", "http://127.0.0.1:8799", "--list", "-rf", "0.1.181", "v0.1.181", "ask_question", "pnpm test", "stages/01..05"]) {
      expect(looksLikeFileReference(invalid), invalid).toBe(false);
    }

    const termLinks = extractTerminalFileLinks("Edited /home/yangshuo/project/src/app.tsx:28 and `SKILL.md` (0.1.181).");
    expect(termLinks.map((m) => m.text)).toEqual(["/home/yangshuo/project/src/app.tsx:28", "SKILL.md"]);

    // 3. ChatMarkdown inline file code chips + workspace file:/// links
    const mdHtml = renderWithStore(
      createElement(
        WorkspaceFileContext.Provider,
        { value: { enabled: true, cwd: "/home/yangshuo/project/StoraGent", machine: "wsl" } },
        createElement(ChatMarkdown, {
          text: "请检查 `project_ledger.py`、`narrative-rules.md` 与 [SKILL.md](file:///home/yangshuo/project/StoraGent/SKILL.md#L1-L50)（版本 `0.1.181`）。",
        }),
      ),
    );
    expect(mdHtml).toContain('data-file-chip="project_ledger.py"');
    expect(mdHtml).toContain('data-file-chip="narrative-rules.md"');
    expect(mdHtml).not.toContain('data-file-chip="0.1.181"');
    expect(mdHtml).toContain('data-workspace-file-link="/home/yangshuo/project/StoraGent/SKILL.md"');

    // 4. Single-header preview with pinned workbench action and exactly one Close button
    const singleHeaderHtml = renderWithStore(
      createElement(HerdrDocumentViewer, {
        doc: { id: "u:1", kind: "file", path: "docs/URS.md", title: "URS.md", cwd: "/repo", machine: "wsl" },
        initialContent: "# URS",
        displayPath: "/repo/docs/URS.md",
        headerActions: createElement("button", { type: "button", "data-testid": "herdr-doc-pin-workbench" }, "固定到工作区标签"),
        onClose: vi.fn(),
      }),
    );
    expect(singleHeaderHtml).toContain('data-testid="herdr-doc-pin-workbench"');
    expect(singleHeaderHtml.match(/<header\b/g)?.length).toBe(1);
    expect(singleHeaderHtml.match(/aria-label="Close"/g)?.length).toBe(1);
  });
});

describe("the projects tab", () => {
  it("lists this computer's terminals under their folders with no desktop app connected, and nothing in no folder", () => {
    const agent = (id: string, fields: Partial<ExternalAgentRecord>): ExternalAgentRecord => ({
      id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle",
      updatedAt: "2026-12-07T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true, ...fields,
    });
    const html = renderWithStore(createElement(SidebarExternalSessions, {
      density: "comfortable", query: "", mode: "sessions",
      agentsOverride: [
        agent("herdr:cc", { title: "Claude Code", cwd: "/home/u/project/OpenMausBot" }),
        agent("herdr:bare", { title: "临时终端" }),
        agent("agy:hidden", { source: "agy-desktop", machine: "win32", program: "agy", title: "未接入的对话", projectId: "p" }),
      ],
      providersOverride: { agyDesktop: false, codexDesktop: false, claudeDesktop: false },
      agyProjectsOverride: [{ id: "p", name: "未接入的项目" }],
    }));
    expect(html).toContain("项目");
    expect(html).toContain("OpenMausBot");
    expect(html).toContain("Claude Code");
    expect(html).not.toContain("对话");
    expect(html).not.toContain("临时终端");
    expect(html).not.toContain("未接入");
    expect(html).not.toContain("点击右上角");
  });
});

describe("a project conversation's own actions", () => {
  it("lets this computer's terminal be closed from its row, and keeps a desktop app's conversation to its menu", () => {
    const html = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: [
          { id: "herdr:wsl:t9", source: "herdr", machine: "wsl", program: "agy", title: "agy-ep01-sb", terminalId: "wsl/t9", attention: "idle", cwd: "/home/u/project/agy/libTV", updatedAt: "2026-12-08T10:00:00Z", canSend: true, canKeys: true, canInterrupt: true },
          { id: "agy-desktop:c1", source: "agy-desktop", machine: "win32", program: "agy", title: "桌面对话", projectId: "p1", attention: "idle", updatedAt: "2026-12-08T09:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
        ],
        providersOverride: { agyDesktop: true, codexDesktop: false, claudeDesktop: false },
        agyProjectsOverride: [{ id: "p1", name: "AI4science", cwd: "C:\\Users\\a\\AI4science" }],
      }),
    );
    expect(html).toContain('aria-label="关闭 agy-ep01-sb"');
    expect(html).toContain('aria-label="agy-ep01-sb · 更多"');
    expect(html).not.toContain('aria-label="关闭 桌面对话"');
    expect(html).toContain('aria-label="桌面对话 · 更多"');
  });
});

describe("the tab a space shows", () => {
  const terminal = (id: string): ExternalAgentRecord => ({
    id, source: "herdr", machine: "wsl", program: "claude", title: id, terminalId: id.replace("herdr:", ""),
    attention: "idle", updatedAt: "2026-12-13T00:00:00Z", canSend: true, canKeys: true, canInterrupt: true,
  });
  const space: HerdrSpace = {
    id: "wsl/sp1", machine: "wsl", name: "StoraGent", cwd: "/home/u/StoraGent", color: "ansi4", activeTabId: "tab-b",
    tabs: [
      { id: "tab-a", title: "a", root: { kind: "leaf", id: "pa", terminalId: "wsl/ta", agentId: "herdr:wsl/ta" } },
      { id: "tab-b", title: "b", root: { kind: "leaf", id: "pb", terminalId: "wsl/tb", agentId: "herdr:wsl/tb" } },
    ],
  };
  const agents = new Map(["herdr:wsl/ta", "herdr:wsl/tb", "herdr:wsl/tmin"].map((id) => [id, terminal(id)]));
  const byTerminal = new Map([...agents.values()].map((a) => [a.terminalId!, a]));

  it("is the tab holding the chosen agent, the space's own tab with none chosen, and none for a minimized terminal", () => {
    expect(activeHerdrTab(space, "herdr:wsl/ta", agents, byTerminal)?.id).toBe("tab-a");
    expect(activeHerdrTab(space, null, agents, byTerminal)?.id).toBe("tab-b");
    expect(activeHerdrTab(space, "herdr:wsl/tmin", agents, byTerminal)).toBeNull();
  });
});
