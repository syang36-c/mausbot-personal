import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { initialState, StoreContext, type AppState, type Bot } from "@/state/store";
import { COORDINATOR_BRIEF, type ExternalAgentRecord, type ExternalAgentStep } from "../../../shared/external-agents";
import type { HerdrSpace } from "../../../shared/herdr-workspace-types";
import {
  AgentBrandIcon, agentBrandLabel, extractSpaceGlyph,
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
import { HerdrWorkspaceHeader } from "./HerdrWorkspaceHeader";
import {
  extractClipboardImageItem,
  formatStagedTerminalPaste,
  resolveTerminalContextMenuState,
} from "./HerdrTerminalPane";
import { SidebarExternalSessions } from "./SidebarExternalSessions";
import { SidebarAtelierTopPill, SidebarWorkspaceModeBar } from "./SidebarWorkspaceModeBar";
import { encodeBytesToBase64 } from "@/lib/terminal-composer";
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
import { resolveDetailScreenPollMs } from "@/lib/use-terminal-details";
import { activeHerdrTab } from "../ExternalAgentCenterView";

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

describe("AgentBrandIcon and SpaceBadge", () => {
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

  it("renders SpaceBadge glyphs on semantic identity tokens", () => {
    expect(extractSpaceGlyph("~")).toBe("~");
    expect(extractSpaceGlyph("storagent 子代理")).toBe("S");
    expect(extractSpaceGlyph("OpenMontage")).toBe("O");
    expect(resolveSpaceColorVar("~")).toBe("var(--identity-teal)");
    expect(resolveSpaceColorVar("StoraGent", "ansi2")).toBe("var(--identity-green)");

    const badgeHtml = renderToStaticMarkup(createElement(SpaceBadge, { name: "storagent 子代理", color: "ansi3" }));
    expect(badgeHtml).toContain(">S<");
    expect(badgeHtml).toContain("var(--identity-orange)");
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

  it("shows another terminal's message as its letter, and hides exit notices and the coordinator's brief", () => {
    const steps = [
      COORDINATOR_BRIEF,
      "已就绪。",
      `<hc from="t3ab count-docs" terminal="t3ab">66 files\nchecked</hc>`,
      "<hc>t3s3 wait-docs exited (exit 0).</hc>",
      "继续",
    ].map((text, index) => ({ index, role: text === "已就绪。" ? "assistant" as const : "user" as const, summary: text, text }));
    const blocks = buildUnifiedTranscriptBlocks(steps);
    expect(blocks.map((block) => block.kind)).toEqual(["auto_run", "user"]);
    expect(blocks[0]).toMatchObject({ count: 2, blocks: [
      { kind: "letter", from: "t3ab count-docs", text: "66 files\nchecked" }, { kind: "letter", text: "t3s3 wait-docs exited (exit 0)." },
    ] });
  });

  const talk = (...lines: Array<string | Partial<ExternalAgentStep>>): ExternalAgentStep[] => lines.map((line, index) => {
    const step = typeof line === "string" ? { content: line.slice(2), role: line.startsWith("< ") ? "assistant" as const : "user" as const } : line;
    return { index, role: "user", summary: step.content ?? "", ...step };
  });
  const CALL: Partial<ExternalAgentStep> = { role: "assistant", toolName: "Bash", toolCalls: [{ name: "Bash", detail: "git log" }] };
  const RESULT: Partial<ExternalAgentStep> = { role: "tool", content: "done" };
  const shape = (blocks: ReturnType<typeof buildUnifiedTranscriptBlocks>): unknown[] =>
    blocks.map((block) => (block.kind === "auto_run" ? [block.count, ...shape(block.blocks)] : "text" in block ? `${block.kind}:${block.text}` : block.kind));

  it("puts the turns that workers, subagents and programs start into one run, and leaves the question and its answer outside", () => {
    expect(shape(buildUnifiedTranscriptBlocks(talk(
      "> 现在到哪了？", CALL, RESULT, "< 两个在做。",
      `> <pasted_content id="1f"><hc from="t2 fix">改好了</hc>\n</pasted_content id="1f">`, CALL, RESULT, "< 收下 t2。",
      "> <task-notification><summary>Review finished</summary></task-notification>", "< 审查过了。",
      "> <hc>t3 build exited (exit 0).</hc>", "< 构建好了。",
      { content: "继续跟进", origin: "program" }, "< 都做完了。",
      "> 装吧", "< 在装。",
    )))).toEqual([
      "user:现在到哪了？", "activity_group", "assistant:两个在做。",
      [2, "letter:改好了", "activity_group", "assistant:收下 t2。", "letter:Review finished"], "assistant:审查过了。",
      [1, "letter:t3 build exited (exit 0)."], "assistant:构建好了。",
      [1, "letter:继续跟进"], "assistant:都做完了。",
      "user:装吧", "assistant:在装。",
    ]);
  });

  it("shows what an automatic turn ends with, and folds one that ends with nothing to say, or with words said on the way", () => {
    const letter = (text: string) => `> <hc from="t2 fix">${text}</hc>`;
    expect(shape(buildUnifiedTranscriptBlocks(talk(
      "> 到哪了？", "< 在做。",
      letter("一"), "< 我先核对。", CALL, RESULT, "< 已处理",
      letter("二"), { role: "assistant", content: "再看一眼。", interim: true }, CALL, RESULT, "< **已处理。**",
      letter("三"), CALL, RESULT, "< t2 的问题已处理，要现在装吗？",
      letter("四"), { role: "assistant", content: "先读屏幕。", interim: true },
    )))).toEqual([
      "user:到哪了？", "assistant:在做。",
      [3, "letter:一", "assistant:我先核对。", "activity_group", "assistant:已处理",
        "letter:二", "assistant:再看一眼。", "activity_group", "assistant:**已处理。**", "letter:三", "activity_group"],
      "assistant:t2 的问题已处理，要现在装吗？",
      [1, "letter:四", "assistant:先读屏幕。"],
    ]);
  });

  it("keeps the last three replies since the person spoke in full, and any older one that is on screen", () => {
    const turns = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => [`> <hc from="t2 fix">信${from + at}</hc>`, `< 答${from + at}`]).flat();
    const steps = talk("> 开始", "< 好。", ...turns(1, 5), "> 继续", "< 好。", ...turns(6, 6));
    expect(shape(buildUnifiedTranscriptBlocks(steps))).toEqual([
      "user:开始", "assistant:好。", [3, "letter:信1", "assistant:答1", "letter:信2", "assistant:答2", "letter:信3"], "assistant:答3",
      [1, "letter:信4"], "assistant:答4", [1, "letter:信5"], "assistant:答5",
      "user:继续", "assistant:好。", [1, "letter:信6"], "assistant:答6",
    ]);
    expect(buildUnifiedTranscriptBlocks(steps)[2]).toMatchObject({ kind: "auto_run", earlier: 2 });
    expect(shape(buildUnifiedTranscriptBlocks(steps, new Set([5]))).slice(0, 6)).toEqual([
      "user:开始", "assistant:好。", [2, "letter:信1", "assistant:答1", "letter:信2"], "assistant:答2", [1, "letter:信3"], "assistant:答3",
    ]);
  });

  it("shows the whole answer when a worker writes before it is given, and when the person speaks during an automatic turn", () => {
    expect(shape(buildUnifiedTranscriptBlocks(talk(
      "> 为什么慢？", CALL, RESULT, `> <hc from="t2 fix">改好了</hc>`, "< 因为要重读。",
      `> <hc from="t3 look">看完了</hc>`, CALL, RESULT, "> 先别装", "< 好，不装。",
      "> 还有吗？", `> <hc from="t4 log">日志在这</hc>`, "< 没有了。",
      "> 查一下", { role: "assistant", content: "我先看看。", interim: true }, "> <hc>t5 exited (exit 0).</hc>", "< 查到了。",
    )))).toEqual([
      "user:为什么慢？", "activity_group", "letter:改好了", "assistant:因为要重读。",
      [1, "letter:看完了", "activity_group"], "user:先别装", "assistant:好，不装。",
      "user:还有吗？", "letter:日志在这", "assistant:没有了。",
      "user:查一下", "assistant:我先看看。", "assistant:查到了。",
    ]);
  });

  it("takes words that follow a letter in the same message for the person's", () => {
    expect(shape(buildUnifiedTranscriptBlocks(talk(`> <hc from="t2 fix">改好了</hc> 这条是什么意思？`, "< 是汇报。"))))
      .toEqual([`user:<hc from="t2 fix">改好了</hc> 这条是什么意思？`, "assistant:是汇报。"]);
  });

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

  it("shows a step's images with the message or the call they belong to", () => {
    const steps: ExternalAgentStep[] = [
      { index: 0, role: "user", summary: "", images: ["10-0"] },
      { index: 1, role: "assistant", summary: "Tool call: Bash, Bash, Read", toolName: "Bash, Bash, Read", toolCalls: [
        { name: "Bash", detail: "Build" }, { name: "Bash", detail: "Test" }, { name: "Read", filePath: "/repo/shot.png", startLine: 3, endLine: 9 },
      ] },
      { index: 2, role: "tool", summary: "" },
      { index: 3, role: "tool", summary: "x", content: "Command exited with code 2\nboom" },
      { index: 4, role: "tool", summary: "", images: ["20-0", "20-1"] },
    ];
    const blocks = buildUnifiedTranscriptBlocks(steps);
    expect(blocks[0]).toMatchObject({ kind: "user", text: "", images: ["10-0"] });
    expect(blocks[1]).toMatchObject({ kind: "activity_group", toolsLabel: "终端命令 ×2 · 读取文件 · 2 张图", steps: [
      { detail: "Build" }, { detail: "Test · 退出码 2" }, { detail: "shot.png · L3-9", images: ["20-0", "20-1"] },
    ] });
    const html = renderWithStore(createElement(UnifiedTranscriptView, { agent: sampleAgent, steps, onSendMessage: vi.fn() }));
    expect(html.match(/<img[^>]*src="[^"]*\/image\?ref=[^"]*"/g)).toHaveLength(3);
    expect(html).toContain(`/api/external-agents/${encodeURIComponent(sampleAgent.id)}/image?ref=20-1`);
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
    expect(html).not.toContain('type="file"');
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
      ["Staged changes", ["a.ts"]],
      ["Changes", ["a.ts", "z.ts"]],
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
    expect(filesHtml).toContain('placeholder="Filter files in expanded folders"');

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
        led: [],
        terminalsListed: false,
        syntheticTab: null,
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
    expect(canRevealOnHostClient({ hostname: "bot.example.net" }, { ownPage: true })).toBe(true);
    expect(canRevealOnHostClient({ hostname: "bot.example.net" }, undefined)).toBe(false);
    expect(canRevealOnHostClient({ hostname: "127.0.0.1" }, { ownPage: true, remoteClient: { active: true } })).toBe(false);
    expect(canRevealOnHostClient(undefined, undefined)).toBe(false);

    const here = dirname(fileURLToPath(import.meta.url));
    const sidebarSource = readFileSync(join(here, "../SidebarExternalAgents.tsx"), "utf8");
    expect(sidebarSource).toContain("canRevealOnHostClient()");
  });

  it("Consolidates sessions into Left Sidebar (3-tab switcher, AGY-mirrored expanded projects, search expand, top-left Atelier pill, clean AGY tool steps, and terminal context menu)", () => {
    setLocale("zh");
    onTestFinished(() => { setLocale("en"); });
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
    setLocale("zh");
    onTestFinished(() => { setLocale("en"); });
    // 1. Terminal clipboard & drag-drop image helpers
    expect(encodeBytesToBase64(new Uint8Array([137, 80, 78, 71]))).toBe("iVBORw==");
    expect(extractClipboardImageItem([{ types: ["text/plain"] }, { types: ["image/png"] }])?.mimeType).toBe("image/png");
    expect(extractClipboardImageItem([{ type: "text/plain" }, { type: "image/webp" }])?.mimeType).toBe("image/webp");
    expect(extractClipboardImageItem([{ types: ["text/plain"] }])).toBeNull();
    expect(formatStagedTerminalPaste({ shellText: "/tmp/openmausbot-clipboard/paste-1.png " })).toBe("/tmp/openmausbot-clipboard/paste-1.png ");
    expect(formatStagedTerminalPaste({ path: "/tmp/p.png" })).toBe("/tmp/p.png ");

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
    // 1. No AGY session is retained in the workspace; a finished one wears no mark
    const candidates: ExternalAgentRecord[] = [
      { id: "agy:done-unread", source: "agy-desktop", machine: "win32", program: "agy", title: "Swarm Workflow For Mec", attention: "done", unreadDone: true, cwd: "C:\\Users\\admin\\自动化实验室", updatedAt: "2026-12-01T01:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
      { id: "agy:blocked", source: "agy-desktop", machine: "win32", program: "agy", title: "等待确认方案", attention: "blocked", cwd: "C:\\Users\\admin\\自动化实验室", updatedAt: "2026-12-01T01:02:00Z", canSend: true, canKeys: false, canInterrupt: true },
      { id: "agy:cold-idle", source: "agy-desktop", machine: "win32", program: "agy", title: "历史已读会话", attention: "idle", unreadDone: false, cwd: "C:\\Users\\admin\\专利处理", updatedAt: "2026-11-25T01:00:00Z", canSend: true, canKeys: false, canInterrupt: false },
    ];
    const retained = filterWorkspaceSidebarAgents(candidates, []);
    expect(retained).toEqual([]);

    const finishedSessionHtml = renderWithStore(
      createElement(SidebarExternalSessions, {
        density: "comfortable",
        query: "",
        mode: "sessions",
        agentsOverride: [{ ...candidates[0]!, projectId: "p-lab" }],
        agyProjectsOverride: [{ id: "p-lab", name: "自动化实验室" }],
      }),
    );
    expect(finishedSessionHtml).toContain("自动化实验室");
    expect(finishedSessionHtml).not.toContain("data-status-mark");

    // 2. looksLikeFileReference & terminal line scanner across WSL, Windows, UNC, file://, and bare/relative filenames
    for (const valid of [
      "/home/yangshuo/project/StoraGent/README.md", "/tmp/openmausbot-clipboard/paste-1.png", "/mnt/c/Users/admin/notes.md",
      "~/project/spec.md", "C:\\Users\\admin\\project\\SKILL.md", "\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\a.py",
      "file:///C:/Users/admin/SKILL.md#L1-L50", "SKILL.md", "narrative-rules.md", "project_ledger.py",
      "anti_ai_lexicon.json", "co-creation-qa-p1.md", "src/foo.tsx:42", "diagram.png", "model.step",
    ]) {
      expect(looksLikeFileReference(valid), valid).toBe(true);
    }
    for (const invalid of ["https://bot.example.net/pair", "http://127.0.0.1:8799", "--list", "-rf", "0.1.181", "v0.1.181", "ask_question", "pnpm test", "stages/01..05"]) {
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
    setLocale("zh");
    onTestFinished(() => { setLocale("en"); });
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
    setLocale("zh");
    onTestFinished(() => { setLocale("en"); });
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

  it("shows every step it is given in UnifiedTranscriptView, the question and answer before >200 trailing tool steps included", () => {
    const steps: ExternalAgentStep[] = [
      { index: 0, role: "user", summary: "检查问题", content: "检查问题" },
      { index: 1, role: "assistant", summary: "收到，开始排查", content: "收到，开始排查" },
      ...Array.from({ length: 240 }, (_, i) => ({
        index: i + 2,
        role: (i % 2 === 0 ? "assistant" : "tool") as "assistant" | "tool",
        summary: i % 2 === 0 ? "Tool call: read_file" : "OK",
        ...(i % 2 === 0 ? { toolName: "read_file" } : { content: "file text" }),
      })),
    ];
    const html = renderWithStore(
      createElement(UnifiedTranscriptView, {
        agent: {
          id: "herdr:wsl:t2bs",
          source: "herdr",
          machine: "wsl",
          program: "antigravity",
          title: "Where Is My Question Bank",
          attention: "working",
          updatedAt: "2026-12-18T10:00:00Z",
          canSend: true,
          canKeys: true,
          canInterrupt: true,
        },
        steps,
        onSendMessage: vi.fn(),
      }),
    );
    expect(html).toContain("检查问题");
    expect(html).toContain("收到，开始排查");
    expect(html).toContain("Ran 120 tool steps");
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
