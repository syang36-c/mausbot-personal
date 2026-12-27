import {
  Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode,
} from "react";
import { AlertCircle, ArrowUp, ChevronDown, ChevronRight, Square } from "lucide-react";
import { AttachmentThumbnail, imageGalleryLayout, LazyAttachmentPreviewDialog } from "@/components/AttachmentPreview";
import { ImageChip } from "@/components/ComposerAttachments";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { JumpToLatestButton } from "@/components/JumpToLatestButton";
import { CopyButton, MESSAGE_ROW, messageActionClass } from "@/components/MessageActions";
import { StatusMark } from "@/components/StatusMark";
import { WorkingDots } from "@/components/WorkingIndicator";
import {
  bubbleJoins, joinedCorners, SIMPLE_BUBBLE_MAX, SIMPLE_BUBBLE_TEXT,
  SIMPLE_STACKED, SIMPLE_USER_BUBBLE, type BubbleJoin, type TranscriptSlot,
} from "@/components/chat-bubble";
import { ELEVATED_COMPOSER } from "@/components/elevated";
import { attachNoticeText } from "@/lib/attach-notice";
import { cn } from "@/lib/cn";
import {
  AttachError, clipboardHasImages, clipboardImageFiles, dataTransferFiles, dataTransferHasFiles, isImageFile,
  optimisticImageAttachment, releaseAttachmentImagePreview, type ImageAttachment,
} from "@/lib/composer-attachments";
import { cleanHarnessStepText, formatAgentDisplay } from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { reducedMotion } from "../MenuMotion";
import type { MausColor } from "@/lib/mascot";
import { sendKeyLabel, sendsMessage, useSendKey } from "@/lib/send-key";
import {
  inTurn, isUnread, readOwnMessage, runsWhileWorking, stageTerminalImage, unreadMessages, updateDraftImage, updateTerminalComposer, useTerminalComposer, type SendsMessage, type SentMessage,
} from "@/lib/terminal-composer";
import { useSlow } from "@/lib/use-slow";
import { useColorUserBubbles } from "@/lib/user-bubble-preference";
import { userBubbleStyle } from "@/lib/user-bubble-tone";
import { formatTime } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { isCoordinatorDown, stepSpeaker, type ExternalAgentDetail, type ExternalAgentRecord, type ExternalAgentStep, type ExternalAgentToolCall } from "../../../shared/external-agents";
import { bestEffortClaudeCompaction } from "../../../shared/claude-compaction";
import { bestEffortOpenPanel, opensPanel } from "../../../shared/open-panel";
import { plainPreviewText } from "../../../shared/plain-preview";
import { AgentBrandIcon, agentBrandLabel } from "./AgentBrandIcon";
import { foldAutoTurns } from "./auto-turns";
import { buildRawFileUrl } from "./HerdrRichPreview";
import { readNowWords } from "./read-now";
import { useTerminalComposerMenu } from "./terminal-composer-menu";
import { TerminalScreenCard } from "./TerminalScreenCard";
import { toolLabel } from "./tool-names";
import { openFileReferenceMenu, openFileReferenceOnClick, useWorkspaceFileContext } from "./UniversalFilePreview";
import { repliesOnScreen, useTranscriptPlace } from "./use-transcript-place";

const USER_COLLAPSE_CHARS = 600;
const USER_COLLAPSE_LINES = 8;

const HOUSEKEEPING_TOOLS = new Set(["update_focus", "update_steps"]);

function stripToolResultBoilerplate(rawDetail: string): string {
  return rawDetail
    .replace(/(?:^|\r?\n)(?:tool\s+)?(?:Created|Completed)\s+At:\s*\d{4}-\d{2}-\d{2}T[^\r\n]*/gi, "")
    .replace(/^The tool's output was truncated due to being too long\.[^\r\n]*(?:\r?\n+Here is a preview[^\r\n]*:)?/i, "")
    .trim();
}

function summarizeToolDetail(rawDetail: string): string {
  const stripped = stripToolResultBoilerplate(rawDetail);
  if (!stripped || stripped === "OK") return "";
  const searchMatch = /^The search for\s+(['"`][\s\S]+?['"`])\s+returned the following summary:/i.exec(stripped);
  if (searchMatch) return searchMatch[1]!.replace(/\s+/g, " ").trim();
  const linesMatch = /^Showing lines\s+(\d+-\d+\s+of\s+\d+)/i.exec(stripped);
  if (linesMatch) return `Lines ${linesMatch[1]}`;
  const firstMeaningful = stripped.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return firstMeaningful.length > 140 ? `${firstMeaningful.slice(0, 139)}…` : firstMeaningful;
}

export function mergeToolCallAndResultDetail(
  rawToolName: string,
  callDetail: string,
  rawResultText: string,
): string {
  const baseDetail = callDetail.trim().replace(/^"+|"+$/g, "").trim();
  if (!baseDetail) return summarizeToolDetail(rawResultText);

  const stripped = stripToolResultBoilerplate(rawResultText);
  const toolKey = rawToolName.trim();

  if (toolKey === "read_file" || toolKey === "view_file") {
    const reqRangeMatch = /^(.*?)\s*\(L(\d+-\d+)\)\s*$/i.exec(baseDetail);
    const fileLabel = (reqRangeMatch ? reqRangeMatch[1]! : baseDetail).trim() || baseDetail;
    const reqRange = reqRangeMatch?.[2];
    const shownMatch = /(?:^|\r?\n)Showing lines\s+(\d+-\d+)\s+of\s+(\d+)/i.exec(stripped);
    if (shownMatch) {
      const range = shownMatch[1]!;
      const total = shownMatch[2]!;
      return range === `1-${total}` ? `${fileLabel} · L${range}` : `${fileLabel} · L${range} / ${total}`;
    }
    const binaryMatch = /^Showing binary file of type\s+(\S+)/i.exec(stripped);
    if (binaryMatch) return `${fileLabel} · ${binaryMatch[1]}`;
    if (/^Encountered error/i.test(stripped)) return `${fileLabel} · 读取失败`;
    return reqRange ? `${fileLabel} · L${reqRange}` : fileLabel;
  }

  if (toolKey === "run_command" || toolKey === "Bash") {
    const exitMatch = /(?:^|\r?\n)Command exited with code\s+(-?\d+)/i.exec(stripped);
    if (exitMatch) {
      const code = exitMatch[1]!;
      return code === "0" ? `${baseDetail} · 完成` : `${baseDetail} · 退出码 ${code}`;
    }
    if (/^Tool is running as a background task/i.test(stripped)) return `${baseDetail} · 后台运行中`;
    if (/^Encountered error/i.test(stripped)) return `${baseDetail} · 执行失败`;
    return baseDetail;
  }

  if (toolKey === "edit_file" || toolKey === "multi_edit" || toolKey === "write_file") {
    const diffMatch = /\(([+-]\d+\/[+-]\d+)\s+lines\)/i.exec(stripped);
    if (diffMatch) return `${baseDetail} · ${diffMatch[1]}`;
    if (/^Encountered error/i.test(stripped)) return `${baseDetail} · 写入失败`;
    return baseDetail;
  }

  return baseDetail;
}

export type UnifiedTranscriptBlock =
  | { kind: "user"; index: number; text: string; timestamp?: string; images?: string[]; imagePaths?: string[]; unread?: SentMessage }
  /** `closing`: its turn was over once it was said. */
  | { kind: "assistant"; index: number; text: string; timestamp?: string; closing?: boolean }
  /** `from` is the sending terminal's `hc` address and name, or what sent it when that was no terminal. */
  | { kind: "letter"; index: number; from: string; text: string; timestamp?: string }
  | { kind: "stopped"; index: number }
  /** Turns in a row that something other than the person started, by `count` messages; `earlier` of them had words for the person, since followed by newer ones. */
  | { kind: "auto_run"; index: number; count: number; earlier: number; blocks: UnifiedTranscriptBlock[] }
  | { kind: "activity_group"; startIndex: number; totalCount: number; toolsLabel: string; steps: ActivityItem[] };

interface ActivityItem { index: number; label: string; detail: string; filePath?: string; images?: string[] }

const FILE_TOOL_NAMES = new Set(["read_file", "view_file", "view_file_outline", "edit_file", "multi_edit", "write_file"]);

interface PendingToolEntry {
  rawName: string;
  initialDetail: string;
  stepItem: ActivityItem;
}

function fileDetail({ filePath, startLine, endLine }: ExternalAgentToolCall): string {
  const name = filePath?.split(/[\\/]/).at(-1) ?? "";
  return name && startLine ? `${name} · L${startLine}${endLine ? `-${endLine}` : "+"}` : name;
}

const STOPPED_STEP = { role: "system", summary: "", stopped: true } as const;

/** `onScreen`: the steps whose replies the person has in view, which stay in full. */
export function buildUnifiedTranscriptBlocks(steps: readonly ExternalAgentStep[], onScreen: ReadonlySet<number> = new Set()): UnifiedTranscriptBlock[] {
  const top: UnifiedTranscriptBlock[] = [];
  const groups: Extract<UnifiedTranscriptBlock, { kind: "activity_group" }>[] = [];
  /** Where the current turn's blocks go: `top`, or the run it belongs to. */
  let blocks = top;
  let turnOpen = false;
  let pendingToolQueue: PendingToolEntry[] = [];

  const startAutoTurn = (index: number) => {
    blocks = [];
    top.push({ kind: "auto_run", index, count: 0, earlier: 0, blocks });
  };

  const ensureActivityGroup = (index: number) => {
    const prev = blocks.at(-1);
    if (prev && prev.kind === "activity_group") return prev;
    const created: Extract<UnifiedTranscriptBlock, { kind: "activity_group" }> = {
      kind: "activity_group",
      startIndex: index,
      totalCount: 0,
      toolsLabel: "",
      steps: [],
    };
    blocks.push(created);
    groups.push(created);
    return created;
  };

  const enqueueStepToolCalls = (step: ExternalAgentStep, fallbackRaw: string | undefined) => {
    const structured = step.toolCalls;
    const rawCalls: Array<{ name: string; detail: string; filePath?: string }> =
      structured && structured.length > 0
        ? structured
            .map((c) => ({ name: c.name.trim(), detail: (c.detail ?? fileDetail(c)).trim(), ...(c.filePath ? { filePath: c.filePath } : {}) }))
            .filter((c) => Boolean(c.name))
        : (step.toolName || fallbackRaw || "")
            .split(",")
            .map((n) => n.trim())
            .filter(Boolean)
            .map((name) => ({ name, detail: "" }));
    const meaningful = rawCalls.filter((c) => !HOUSEKEEPING_TOOLS.has(c.name));
    if (meaningful.length === 0 && rawCalls.length > 0) return;
    const effective = meaningful.length > 0 ? meaningful : [{ name: "tool", detail: "" }];
    const group = ensureActivityGroup(step.index);
    group.totalCount += effective.length;
    for (const call of effective) {
      const normalizedInitial = call.detail ? mergeToolCallAndResultDetail(call.name, call.detail, "") : "";
      const inferredFilePath = call.filePath
        || (FILE_TOOL_NAMES.has(call.name) && call.detail
          ? call.detail.replace(/\s*\(L\d+-\d+\)\s*$/i, "").replace(/^"+|"+$/g, "").trim() || undefined
          : undefined);
      const stepItem: ActivityItem = {
        index: step.index,
        label: toolLabel(call.name),
        detail: normalizedInitial,
        ...(inferredFilePath ? { filePath: inferredFilePath } : {}),
      };
      group.steps.push(stepItem);
      pendingToolQueue.push({ rawName: call.name, initialDetail: call.detail, stepItem });
    }
  };

  let gettingReady = false;
  for (const step of steps.flatMap((each) => (each.stopped && each.role !== "system" ? [each, { ...STOPPED_STEP, index: each.index }] : [each]))) {
    if (step.stopped && step.role === "system") {
      pendingToolQueue = [];
      turnOpen = false;
      blocks = top;
      top.push({ kind: "stopped", index: step.index });
      continue;
    }
    if (gettingReady && step.role !== "user") continue;
    const sourceRaw = String(step.content || step.summary || "").trim();
    const rawText = cleanHarnessStepText(sourceRaw);
    const toolPrefixMatch = /^Tool(?:\s+call)?:\s*([A-Za-z0-9_.,\s:-]+)$/i.exec(rawText);
    const hasToolCalls = Boolean(step.toolCalls?.length) || Boolean(step.toolName) || Boolean(toolPrefixMatch);
    const isPureToolCall = step.role === "assistant" && ((!step.content?.trim() && hasToolCalls) || Boolean(toolPrefixMatch));

    if (step.role === "user") {
      const speaker = stepSpeaker(step, rawText);
      if (speaker.by === "brief") {
        gettingReady = top.length === 0;
        continue;
      }
      gettingReady = false;
      if (speaker.by === "person") {
        const { text, imagePaths } = readOwnMessage(rawText, Boolean(step.images));
        if (!text && !imagePaths.length && !step.images) continue;
        pendingToolQueue = [];
        blocks = top;
        turnOpen = true;
        blocks.push({
          kind: "user", index: step.index, text, timestamp: step.timestamp,
          ...(step.images ? { images: step.images } : {}), ...(imagePaths.length ? { imagePaths } : {}),
        });
        continue;
      }
      if (!turnOpen) startAutoTurn(step.index);
      turnOpen = true;
      const run = top.at(-1);
      if (run?.kind === "auto_run") run.count += 1;
      else if (speaker.by === "hc") continue;
      else if (speaker.by === "subagent") {
        const group = ensureActivityGroup(step.index);
        group.totalCount += 1;
        group.steps.push({ index: step.index, label: toolLabel("subagent"), detail: summarizeToolDetail(speaker.text) });
        continue;
      }
      pendingToolQueue = [];
      const from = speaker.by === "terminal" ? speaker.from
        : speaker.by === "subagent" ? toolLabel("subagent") : t("externalAgents.transcript.program");
      blocks.push({ kind: "letter", index: step.index, from, text: speaker.text, timestamp: step.timestamp });
      continue;
    }
    if (step.role !== "system") turnOpen = step.role === "tool" || hasToolCalls || !step.content || Boolean(step.interim);
    if (step.role === "assistant" && !isPureToolCall) {
      pendingToolQueue = [];
      if (rawText) blocks.push({ kind: "assistant", index: step.index, text: rawText, timestamp: step.timestamp, ...(turnOpen ? {} : { closing: true }) });
      if (hasToolCalls) enqueueStepToolCalls(step, toolPrefixMatch?.[1]);
      continue;
    }

    if (isPureToolCall) {
      enqueueStepToolCalls(step, toolPrefixMatch?.[1]);
      continue;
    }

    // Tool result / system activity step
    const strippedRaw = stripToolResultBoilerplate(rawText);
    // Antigravity answers a housekeeping call, which has no row here, with a bare "OK".
    if (strippedRaw === "OK" && !step.toolName && !step.images) continue;
    const matchedPending = pendingToolQueue.shift();
    if (!strippedRaw && !step.toolName && !step.images) continue;
    const group = ensureActivityGroup(step.index);
    if (matchedPending) {
      if (step.images) matchedPending.stepItem.images = step.images;
      matchedPending.stepItem.detail = mergeToolCallAndResultDetail(
        matchedPending.rawName,
        matchedPending.initialDetail,
        rawText,
      );
      continue;
    }
    const detail = summarizeToolDetail(rawText);
    const rawLabel = (step.toolName?.trim() || "tool").split(",")[0]!.trim();
    if (HOUSEKEEPING_TOOLS.has(rawLabel) && !detail) continue;
    group.totalCount += 1;
    group.steps.push({
      index: step.index,
      label: rawLabel === "tool" ? "执行结果" : toolLabel(rawLabel),
      detail,
      ...(step.images ? { images: step.images } : {}),
    });
  }

  for (const block of groups) {
    const images = block.steps.reduce((sum, item) => sum + (item.images?.length ?? 0), 0);
    const counts = new Map<string, number>();
    for (const item of block.steps) {
      if (!item.label || item.label === "执行结果" || item.label === "system" || item.label === "assistant") continue;
      counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
    }
    block.toolsLabel = [...counts.entries()]
      .slice(0, 3)
      .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
      .concat(images ? `${images} 张图` : [])
      .join(" · ");
    if (block.totalCount === 0) block.totalCount = block.steps.length;
  }
  const shown = (list: UnifiedTranscriptBlock[]) => list.filter((b) => b.kind !== "activity_group" || b.steps.length > 0);
  for (const block of top) if (block.kind === "auto_run") block.blocks = shown(block.blocks);
  return foldAutoTurns(shown(top), onScreen);
}

function formatStepClock(timestamp: string | undefined): string | null {
  if (!timestamp) return null;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? formatTime(ms) : null;
}

const SWARM_STEP_LABELS = new Set(["swarm", "swarm_wait", "post_message", "read_board"].map(toolLabel));

const stagedImageUrl = (path: string) => buildRawFileUrl("", path, path.startsWith("/") ? "wsl" : "win32");

function StepImages({ agentId, refs = [], paths = [], className }: { agentId: string; refs?: readonly string[]; paths?: readonly string[]; className?: string }) {
  const [shown, setShown] = useState<number | null>(null);
  const images = [
    ...refs.map((ref) => `/api/external-agents/${encodeURIComponent(agentId)}/image?ref=${encodeURIComponent(ref)}`),
    ...paths.map(stagedImageUrl),
  ].map((src, index) => ({ src, name: `图片 ${index + 1}` }));
  return (
    <>
      <div className={cn("grid max-w-full gap-2", imageGalleryLayout(images.length), className)}>
        {images.map((image, index) => <AttachmentThumbnail key={image.src} image={image} onPreview={() => setShown(index)} />)}
      </div>
      {shown !== null && images[shown] && (
        <LazyAttachmentPreviewDialog image={images[shown]} images={images} initialIndex={shown} onClose={() => setShown(null)} />
      )}
    </>
  );
}

function ActivityDisclosure({
  agentId,
  block,
  defaultOpen = false,
  live = false,
  onOpenSwarm,
}: {
  agentId: string;
  block: Extract<UnifiedTranscriptBlock, { kind: "activity_group" }>;
  defaultOpen?: boolean;
  live?: boolean;
  onOpenSwarm?: () => void;
}) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  const panelId = useId();
  const wsCtx = useWorkspaceFileContext();

  const swarmActivity = Boolean(onOpenSwarm) && block.steps.some((step) => SWARM_STEP_LABELS.has(step.label));

  return (
    <div className="my-0.5 flex w-full flex-col items-start">
      <div className="flex max-w-full items-center gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setToggled((prev) => !(prev ?? defaultOpen))}
        className={cn(
          "group inline-flex h-7.5 max-w-full items-center gap-1.5 rounded-full border px-2.5 text-start text-[13px] leading-4 transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none",
          live
            ? "border-accent/25 bg-accent/[0.06] text-ink-secondary hover:bg-accent/[0.1]"
            : "border-hairline/70 bg-raised/45 text-ink-tertiary hover:bg-raised/80 hover:text-ink-secondary",
        )}
      >
        {live && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-success motion-reduce:animate-none" aria-hidden="true" />}
        <ChevronRight
          size={12}
          aria-hidden="true"
          className={cn("shrink-0 text-ink-tertiary transition-transform duration-150 group-hover:text-ink-secondary motion-reduce:transition-none rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")}
        />
        <span className="truncate tabular-nums">
          {t("externalAgents.steps.activityGroup", { count: block.totalCount })}
          {block.toolsLabel ? ` · ${block.toolsLabel}` : ""}
        </span>
      </button>
      {swarmActivity && (
        <button
          type="button"
          onClick={onOpenSwarm}
          className="inline-flex h-7.5 shrink-0 items-center rounded-full border border-hairline/70 px-2.5 text-[13px] leading-4 text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          打开蜂群
        </button>
      )}
      </div>
      <div
        id={panelId}
        hidden={!open}
        className="mt-1.5 flex w-full max-w-(--chat-prose-max) flex-col gap-1 rounded-xl border border-hairline/65 bg-raised/30 px-3 py-2"
      >
        {block.steps.map((item, idx) => (
          <Fragment key={`${item.index}-${idx}`}>
          {item.filePath ? (
            <button
              type="button"
              dir="auto"
              data-step-file-path={item.filePath}
              title={`单击预览 · Ctrl+单击用默认程序打开 · 右键更多 (${item.filePath})`}
              onClick={(e) => void openFileReferenceOnClick(item.filePath!, wsCtx, e)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openFileReferenceMenu(e.clientX, e.clientY, item.filePath!, wsCtx);
              }}
              className="group/step flex w-full cursor-pointer items-baseline gap-2 rounded-md px-1 py-0.5 text-start text-[12px] leading-[18px] transition-colors hover:bg-raised/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <span className="shrink-0 rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary ring-1 ring-hairline/60">
                {item.label}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-secondary underline-offset-2 group-hover/step:text-accent group-hover/step:underline">
                {item.detail || "已完成"}
              </span>
            </button>
          ) : (
            <div dir="auto" className="flex items-baseline gap-2 px-1 py-0.5 text-[12px] leading-[18px]">
              <span className="shrink-0 rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary ring-1 ring-hairline/60">
                {item.label}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-tertiary">
                {item.detail || "已完成"}
              </span>
            </div>
          )}
          {item.images && <StepImages agentId={agentId} refs={item.images} className="my-1" />}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function UserMessageRow({
  agentId, block, join, ownBubbleStyle, readNow, onReadNow, onOpenTerminal, compacting,
}: {
  agentId: string;
  /** The terminal is compacting its conversation, which is what this command asked for. */
  compacting: boolean;
  onOpenTerminal?: () => void;
  readNow: ReturnType<typeof readNowWords>;
  onReadNow: (message: SentMessage) => void;
  block: Extract<UnifiedTranscriptBlock, { kind: "user" }>;
  join: BubbleJoin;
  ownBubbleStyle: ReturnType<typeof userBubbleStyle> | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const longText = block.text.length > USER_COLLAPSE_CHARS || block.text.split("\n").length > USER_COLLAPSE_LINES;
  const collapsible = longText && !expanded;
  const clock = formatStepClock(block.timestamp);
  const passing = block.unread?.passing;
  const slow = useSlow(passing !== undefined);
  // A command is run, not read: it waits for its turn.
  const queued = !passing && block.unread?.text.startsWith("/");

  return (
    <div {...{ [MESSAGE_ROW]: "" }} data-look="message-user" className={cn("group flex w-full flex-col items-end", join.above && SIMPLE_STACKED)}>
      <div className="flex w-full items-center justify-end gap-1.5">
        <div className="flex items-center gap-1 self-end pb-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100 motion-reduce:transition-none">
          {clock && !block.unread && <span className="text-[12px] font-medium leading-4 tabular-nums text-ink-tertiary">{clock}</span>}
          {block.text && <CopyButton text={block.text} className={messageActionClass} />}
        </div>
        {block.unread && (
          <span data-unread="" className="flex shrink-0 flex-col items-end self-end pb-1.5 text-[12px] leading-4 text-ink-tertiary">
            {t(compacting ? "externalAgents.transcript.compacting" : queued ? "externalAgents.transcript.queued" : !passing ? "externalAgents.transcript.unread" : slow ? "externalAgents.transcript.waiting" : passing === "opens" ? "externalAgents.transcript.opening" : "externalAgents.transcript.handing")}
            {slow && onOpenTerminal && <button type="button" onClick={onOpenTerminal} className="text-ink-secondary underline underline-offset-2 hover:text-ink">{t("externalAgents.transcript.seeTerminal")}</button>}
            {readNow && !passing && !block.unread.hurried && (
              <button type="button" title={readNow.about} onClick={() => onReadNow(block.unread!)} className="text-ink-secondary underline underline-offset-2 hover:text-ink">{readNow.label}</button>
            )}
          </span>
        )}
        <div
          data-chat-bubble="simple"
          data-look="user-bubble"
          dir="auto"
          style={ownBubbleStyle}
          className={cn(
            "w-fit whitespace-pre-wrap [overflow-wrap:anywhere] text-ink",
            SIMPLE_BUBBLE_MAX, SIMPLE_USER_BUBBLE,
            ownBubbleStyle && "user-bubble-colored antialiased",
            joinedCorners("end", join),
          )}
        >
          <div className={cn("chat-text", collapsible && "max-h-40 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]")}>
            {block.text}
          </div>
          {Boolean(block.images?.length || block.imagePaths?.length) && <StepImages agentId={agentId} refs={block.images} paths={block.imagePaths} className={cn(block.text && "mt-2")} />}
          {collapsible && (
            <button type="button" onClick={() => setExpanded(true)} className="mt-1 text-[13px] leading-[18px] text-ink-secondary hover:text-ink">{t("chat.showFull")}</button>
          )}
          {longText && expanded && (
            <button type="button" onClick={() => setExpanded(false)} className="mt-1 text-[13px] leading-[18px] text-ink-secondary hover:text-ink">{t("chat.showLess")}</button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A message another terminal sent here with `hc send`. */
function LetterRow({ block, senderTitle }: {
  block: Extract<UnifiedTranscriptBlock, { kind: "letter" }>; senderTitle?: (address: string) => string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [address = "", ...name] = block.from.split(" ");
  const sender = senderTitle?.(address) || name.join(" ") || address;
  const clock = formatStepClock(block.timestamp);
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
      className="flex w-full max-w-(--chat-prose-max) flex-col gap-0.5 rounded-xl border border-hairline/65 bg-raised/30 px-3 py-2 text-start transition-colors duration-[120ms] hover:bg-raised/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus motion-reduce:transition-none">
      <span className="flex w-full items-center justify-between gap-2 text-[12px] leading-4 text-ink-tertiary">
        <span dir="auto" className="truncate font-medium text-ink-secondary">{sender}</span>
        <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
          {clock}
          <ChevronDown size={12} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
        </span>
      </span>
      <span dir="auto" className={cn("w-full whitespace-pre-wrap text-[13px] leading-[18px] text-ink [overflow-wrap:anywhere]", !open && "line-clamp-2")}>{block.text}</span>
    </button>
  );
}

function AssistantMessageRow({ block }: { block: Extract<UnifiedTranscriptBlock, { kind: "assistant" }> }) {
  const clock = formatStepClock(block.timestamp);
  return (
    <div {...{ [MESSAGE_ROW]: "" }} data-look="message-bot" data-step={block.index} className="group flex w-full flex-col items-start">
      <div data-chat-bubble="simple" data-look="bot-bubble" className={cn("w-full max-w-(--chat-prose-max) p-0! text-ink", SIMPLE_BUBBLE_TEXT)}>
        <ChatMarkdown text={block.text} />
      </div>
      <div className="mt-1 flex w-full max-w-(--chat-prose-max) items-center justify-end gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 touch:opacity-100 motion-reduce:transition-none">
        <CopyButton text={block.text} className={messageActionClass} />
        {clock && <span className="text-[12px] font-medium leading-4 tabular-nums text-ink-tertiary">{clock}</span>}
      </div>
    </div>
  );
}

/** The turns the person did not start, on one line; while they go on, with what was said last. */
function AutoRunRow({ block, state, defaultOpen, children }: {
  block: Extract<UnifiedTranscriptBlock, { kind: "auto_run" }>; state: "done" | "live" | "waiting"; defaultOpen: boolean; children: ReactNode;
}) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? defaultOpen;
  const waiting = state === "waiting";
  const last = block.blocks.findLast((each) => each.kind === "assistant" || each.kind === "letter");
  const said = state !== "done" && last?.kind === "assistant" ? last : undefined;
  const clock = formatStepClock(last?.timestamp);
  return (
    <div data-auto-run={state} className="flex w-full max-w-(--chat-prose-max) flex-col">
      <button type="button" aria-expanded={open} onClick={() => setToggled(!open)}
        className={cn(
          "group flex min-h-9 items-start gap-2 rounded-xl px-3 py-2 text-start text-[13px] leading-[18px] transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus touch:min-h-10 motion-reduce:transition-none",
          waiting ? "border border-success/40 bg-success/[0.08] hover:bg-success/[0.12]" : "-mx-3 hover:bg-ink/[0.06]",
        )}>
        <span className="flex h-[18px] shrink-0 items-center">
          <ChevronRight size={12} aria-hidden="true" className={cn("text-ink-tertiary transition-transform duration-150 motion-reduce:transition-none rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")} />
        </span>
        <span className="flex min-w-0 flex-1 flex-wrap gap-x-2">
          <span className="flex h-[18px] items-center gap-1.5 font-medium tabular-nums text-ink-secondary">
            {(waiting || state === "live") && <StatusMark mark={waiting ? "needs" : "working"} label={waiting ? undefined : ""} />}
            {t(state === "live" ? "externalAgents.transcript.autoLive" : "externalAgents.transcript.autoDone", { count: block.count })}
          </span>
          {block.earlier > 0 && !open && <span className="tabular-nums text-ink-tertiary">{t("externalAgents.transcript.autoEarlier", { count: block.earlier })}</span>}
          {said && !open && (
            <span dir="auto" className={cn("min-w-0 grow basis-64 [overflow-wrap:anywhere]", waiting ? "line-clamp-4 text-ink" : "line-clamp-1 text-ink-tertiary")}>
              {plainPreviewText(said.text.slice(0, 600))}
            </span>
          )}
        </span>
        {clock && <span className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">{clock}</span>}
      </button>
      {open && <div className={cn("mt-2 flex flex-col gap-4 border-s border-hairline ps-4", waiting ? "ms-4.5" : "ms-1.5")}>{children}</div>}
    </div>
  );
}

/** Why the steps shown may not be all there is: nothing has been read yet, the last read failed, or the terminal's conversation cannot be told. */
export type ConversationReading = "loading" | "failed" | "unknown";

export function conversationReading(detail: ExternalAgentDetail | undefined, failed: boolean): ConversationReading | undefined {
  if (failed) return "failed";
  if (detail?.conversationUnknown) return "unknown";
  return !detail || ((detail.recentOnly || detail.stepsUnread) && !detail.steps?.length) ? "loading" : undefined;
}

export interface UnifiedTranscriptViewProps {
  agent: ExternalAgentRecord;
  steps: readonly ExternalAgentStep[];
  reading?: ConversationReading;
  screenText?: string;
  error?: string | null;
  /** Keys or a stop are on their way to the terminal. */
  busy?: boolean;
  bubbleColor?: MausColor;
  /** The title of the terminal at an `hc` address, for a message that came from it. */
  senderTitle?: (address: string) => string | undefined;
  onSendMessage: SendsMessage;
  onSendKeys?: (keys: string[], panel?: boolean) => Promise<void> | void;
  onInterrupt?: () => Promise<void> | void;
  onSwitchToTerminal?: () => void;
  /** Set when the conversation coordinates an Antigravity swarm: its swarm steps offer to open the swarm view. */
  onOpenSwarm?: () => void;
  hideComposer?: boolean;
  className?: string;
}

let lastSentId = 0;
/** What an attached picture came from, until it is where its terminal reads it. */
const pastedFiles = new Map<string, File>();

export function UnifiedTranscriptView(props: UnifiedTranscriptViewProps) {
  const { agent } = props;
  // Its own turn is over while it waits for what it started: there is nothing of its own to stop.
  const own = useMemo(() => (agent.helping ? { ...agent, attention: "idle" as const } : agent), [agent]);
  return <ConversationTranscript key={agent.id} {...props} agent={own} />;
}

function ConversationTranscript({
  agent, steps, reading, screenText, error, busy = false, bubbleColor = "chrome", senderTitle,
  onSendMessage, onSendKeys, onInterrupt, onSwitchToTerminal, onOpenSwarm, hideComposer = false, className,
}: UnifiedTranscriptViewProps) {
  const advanced = useAdvancedMode();
  const sendKey = useSendKey();
  const phone = useMediaQuery(PHONE_LAYOUT);
  const colorBubbles = useColorUserBubbles();
  const ownBubbleStyle = useMemo(() => (colorBubbles ? userBubbleStyle(bubbleColor) : undefined), [colorBubbles, bubbleColor]);

  const dispatch = useStoreDispatch();
  const { text: draft, images, sent } = useTerminalComposer(agent.id);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  /** The command whose panel was not seen to open. */
  const [unopened, setUnopened] = useState<string | null>(null);
  const slow = useSlow(reading === "loading");

  const scrollerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const recorded = useMemo(() => buildUnifiedTranscriptBlocks(steps, repliesOnScreen(scrollerRef.current)), [steps]);
  const unread = useMemo(() => unreadMessages(sent, steps), [sent, steps]);
  useEffect(() => {
    if (unread !== sent) updateTerminalComposer(agent.id, (now) => ({ sent: unreadMessages(now.sent, steps) }));
  }, [agent.id, unread, sent, steps]);
  const blocks = useMemo(() => [
    ...recorded,
    ...unread.map((message): UnifiedTranscriptBlock => ({ kind: "user", index: -message.id, ...readOwnMessage(message.text), timestamp: message.at, unread: message })),
  ], [recorded, unread]);
  const personSpoke = blocks.some((block) => block.kind === "user");
  const joins = useMemo(() => {
    const slots: TranscriptSlot[] = blocks.map((b, idx) => ({
      group: b.kind === "user" ? "user" : b.kind === "assistant" ? "bot" : null,
      hidden: false, breakBefore: idx === 0, breakAfter: false,
    }));
    return bubbleJoins(slots);
  }, [blocks]);

  const display = formatAgentDisplay(agent, advanced);
  const brandName = agentBrandLabel(agent.program, agent.source);
  const canStop = Boolean(onInterrupt) && agent.canInterrupt && (agent.attention === "working" || agent.attention === "blocked");

  const { stickToBottomRef, showJumpToLatest, setShowJumpToLatest, handleScroll } = useTranscriptPlace(scrollerRef, { agent, steps, blocks });
  const jumpToLatest = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [setShowJumpToLatest, stickToBottomRef]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [images.length, stickToBottomRef]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  // Until the screen is read again, what is typed after an answer is a message.
  const answeredScreen = useRef<string | null>(null);
  const asks = () => agent.attention === "blocked" && answeredScreen.current !== (screenText ?? "");
  const pressKeys = onSendKeys && ((keys: string[], panel?: boolean) => { answeredScreen.current = screenText ?? ""; return onSendKeys(keys, panel); });
  const sendAnswer = async (text: string) => {
    answeredScreen.current = screenText ?? "";
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    // A failed send is shown through `error` by the caller.
    await Promise.resolve(onSendMessage(text, { force: true })).catch(() => {});
  };

  const uploading = images.some((image) => image.uploading || image.failed);
  const canSubmit = agent.canSend && !uploading && Boolean(draft.trim() || images.length);

  /** Sends what is in the box, or `command` in its place. */
  const submitDraft = async (command?: string, now?: "new") => {
    const attached = command ? [] : images;
    if (!(command ? agent.canSend : canSubmit)) return;
    if (!command && menu.asksFirst(draft.trim())) return;

    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    const typed = command ?? draft.trim();
    // Neither an answer to a prompt nor a command that runs at once is sure to be recorded in the conversation.
    const force = asks();
    const atOnce = typed.startsWith("/") && (agent.attention !== "working" || runsWhileWorking(agent.program, typed));
    const passing = !force && !atOnce ? undefined : !force && opensPanel(agent.program, typed) ? "opens" : "runs";
    setUnopened(null);
    const message: SentMessage = {
      ...(now ? { hurried: true } : {}), ...(passing ? { passing } : {}), id: ++lastSentId, text: [typed, ...attached.map((image) => image.path)].filter(Boolean).join("\n"),
      at: new Date().toISOString(), after: steps.at(-1)?.index ?? -1,
    };
    const unsend = (now: { sent: readonly SentMessage[] }) => ({ sent: now.sent.filter((each) => each.id !== message.id) });
    updateTerminalComposer(agent.id, (now) => ({ text: "", images: command ? now.images : [], sent: [...now.sent, message] }));
    try {
      const result = await inTurn(agent.id, () => onSendMessage(message.text, { force, ...(now ? { now } : {}) }));
      if (passing === "opens" && result?.opened === false) setUnopened(typed);
    } catch {
      // The caller shows the error through `error`.
      updateTerminalComposer(agent.id, (now) => ({
        ...unsend(now), text: [draft, now.text].filter(Boolean).join("\n"), images: [...attached, ...now.images],
      }));
      return;
    }
    attached.forEach(releaseAttachmentImagePreview);
    if (passing) updateTerminalComposer(agent.id, unsend);
  };

  const readNow = agent.attention === "working" && agent.canKeys ? readNowWords(agent.program) : null;
  const hurry = async (message: SentMessage) => {
    const mark = (hurried: boolean) => updateTerminalComposer(agent.id, (now) => ({ sent: now.sent.map((each) => (each.id === message.id ? { ...each, hurried } : each)) }));
    mark(true);
    try { await inTurn(agent.id, () => (isUnread(agent.id, message) ? onSendMessage(message.text, { force: false, now: "waiting" }) : undefined)); }
    catch { mark(false); }
  };

  const removeImage = (image: ImageAttachment) => {
    updateTerminalComposer(agent.id, (now) => ({ images: now.images.filter((each) => each.id !== image.id) }));
    releaseAttachmentImagePreview(image);
    pastedFiles.delete(image.id);
  };
  const stageImage = async (id: string, file: File) => {
    updateDraftImage(id, { uploading: true, failed: false });
    try {
      const { path } = await stageTerminalImage(agent.id, file);
      pastedFiles.delete(id);
      updateDraftImage(id, { path, uploading: false });
    } catch { updateDraftImage(id, { uploading: false, failed: true }); }
  };
  const addImage = (file: File) => {
    try {
      const image = optimisticImageAttachment(file);
      if (!image) return;
      pastedFiles.set(image.id, file);
      updateTerminalComposer(agent.id, (now) => ({ images: [...now.images, image] }));
      void stageImage(image.id, file);
    } catch (err) {
      dispatch({ type: "error", message: (err instanceof AttachError && attachNoticeText([err.problem])) || t("externalAgents.pane.pasteFailed", { name: display.title }) });
    }
  };
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!clipboardHasImages(e.clipboardData)) return;
    e.preventDefault();
    const files = clipboardImageFiles(e.clipboardData);
    if (!files.length) dispatch({ type: "error", message: t("composer.error.clipboardImage") });
    for (const file of files) addImage(file);
  };
  const handleDragOver = (e: DragEvent) => {
    if (hideComposer || !dataTransferHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = agent.canSend ? "copy" : "none";
    setDropping(agent.canSend);
  };
  const handleDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
  };
  const handleDrop = (e: DragEvent) => {
    if (hideComposer || !dataTransferHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    if (!agent.canSend) return;
    const files = dataTransferFiles(e.dataTransfer);
    const pictures = files.filter(isImageFile);
    if (!files.length) dispatch({ type: "error", message: t("attach.dropUnavailable") });
    else if (pictures.length < files.length) {
      dispatch({ type: "error", message: attachNoticeText([{ kind: "unsupported", names: files.filter((file) => !isImageFile(file)).map((file) => file.name) }])! });
    }
    for (const file of pictures) addImage(file);
    textareaRef.current?.focus();
  };
  const previews = images.map((image) => ({ id: image.id, src: image.previewUrl ?? stagedImageUrl(image.path), name: image.name }));
  const previewIndex = previews.findIndex((image) => image.id === previewId);

  const menu = useTerminalComposerMenu({
    agent, text: draft, inputRef: textareaRef, send: (command) => void submitDraft(command),
    said: useMemo(() => blocks.flatMap((block) => (block.kind === "user" && block.text ? [block.text] : [])), [blocks]),
    setText: (text) => updateTerminalComposer(agent.id, () => ({ text })),
  });

  const handleFormSubmit = (e: FormEvent) => { e.preventDefault(); void submitDraft(); };
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu.onKeyDown(e)) return;
    if (sendsMessage(e.nativeEvent, sendKey)) {
      e.preventDefault();
      void submitDraft(undefined, readNow && sendKey !== "mod-enter" && (e.ctrlKey || e.metaKey) ? "new" : undefined);
    }
  };

  const contextSuffix = [display.placeLabel, display.folder].filter(Boolean).join(" · ");
  const pillContent = (
    <>
      <AgentBrandIcon program={agent.program} source={agent.source} size={14} />
      <span className="shrink-0 font-medium text-ink">{brandName}</span>
      {contextSuffix && <span className="truncate text-ink-tertiary">· {contextSuffix}</span>}
    </>
  );

  // Read off the screen here: the list of terminals, which `agent` follows, does not know it.
  const compacting = agent.program === "claude" && agent.attention === "working" && Boolean(screenText && bestEffortClaudeCompaction(screenText));
  const queuedCommand = unread.find((message) => !message.passing && message.text.startsWith("/"));
  const blockRow = (block: UnifiedTranscriptBlock, last: boolean, idx?: number): ReactNode => {
    if (block.kind === "user") return <UserMessageRow agentId={agent.id} key={`u-${block.index}`} block={block} compacting={compacting && block.unread !== undefined && block.unread === queuedCommand} readNow={readNow} onReadNow={hurry} onOpenTerminal={onSwitchToTerminal} join={joins[idx ?? -1] ?? { above: false, below: false }} ownBubbleStyle={ownBubbleStyle} />;
    if (block.kind === "letter") return <LetterRow key={`l-${block.index}`} block={block} senderTitle={senderTitle} />;
    if (block.kind === "stopped") return <div key={`s-${block.index}`} data-turn-stopped="" className="text-[13px] leading-[18px] text-ink-tertiary">{t("chat.turnStopped")}</div>;
    if (block.kind === "assistant") return <AssistantMessageRow key={`a-${block.index}`} block={block} />;
    if (block.kind === "auto_run") {
      const state = !last ? "done" : agent.attention === "working" ? "live" : agent.attention === "blocked" ? "waiting" : "done";
      return (
        <AutoRunRow key={`r-${block.index}`} block={block} state={state} defaultOpen={!personSpoke && !agent.coordinator}>
          {block.blocks.map((each, at) => blockRow(each, last && at === block.blocks.length - 1))}
        </AutoRunRow>
      );
    }
    return <ActivityDisclosure agentId={agent.id} key={`g-${block.startIndex}`} block={block} defaultOpen={false} live={last && agent.attention === "working"} onOpenSwarm={onOpenSwarm} />;
  };

  return (
    <div onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop} className={cn("relative flex min-h-0 flex-1 flex-col bg-app", className)}>
      <div ref={scrollerRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto px-6 max-md:px-4">
        <div onClick={() => requestAnimationFrame(handleScroll)} className={cn("flex w-full flex-col gap-4 py-6", advanced && !phone ? "chat-column" : "mx-auto max-w-(--chat-column-max)")}>
          {reading === "loading" && (
            <div role="status" className="my-12 flex items-center justify-center gap-2 text-[13px] leading-[18px] text-ink-tertiary">
              <StatusMark mark="working" label="" />{t(slow ? "externalAgents.stillWaiting" : "externalAgents.transcript.loading")}
            </div>
          )}
          {blocks.map((block, idx) => blockRow(block, idx === recorded.length - 1, idx))}
          {reading === "failed" && (
            <div role="status" className={cn("text-center text-[13px] leading-[18px] text-ink-tertiary", blocks.length === 0 && "my-12")}>{t("externalAgents.transcript.unreadable")}</div>
          )}
          {reading === "unknown" && !agent.starting && (
            <div role="status" data-testid="conversation-unknown" className={cn("flex flex-wrap items-center justify-center gap-x-2 text-[13px] leading-[18px] text-ink-tertiary", blocks.length === 0 && "my-12")}>
              {t("externalAgents.transcript.unknown")}
              {onSwitchToTerminal && <button type="button" onClick={onSwitchToTerminal} className="text-ink-secondary underline underline-offset-2 hover:text-ink">{t("externalAgents.transcript.seeTerminal")}</button>}
            </div>
          )}
          {blocks.length === 0 && !reading && !agent.starting && agent.attention !== "blocked" && !isCoordinatorDown(agent) && (
            <div className="my-12 text-center text-[13px] leading-[18px] text-ink-tertiary">{t(agent.attention === "working" ? "externalAgents.transcript.emptyBusy" : agent.coordinator ? "externalAgents.coordinator.empty" : "externalAgents.transcript.empty")}</div>
          )}

          {unopened && !bestEffortOpenPanel(screenText ?? "") && (
            <div role="status" className="flex flex-wrap items-center justify-end gap-x-2 text-[13px] leading-[18px] text-ink-tertiary">
              {t("externalAgents.transcript.unopened", { command: unopened })}
              {onSwitchToTerminal && <button type="button" onClick={onSwitchToTerminal} className="text-ink-secondary underline underline-offset-2 hover:text-ink">{t("externalAgents.transcript.seeTerminal")}</button>}
            </div>
          )}

          {agent.attention === "working" && reading !== "loading" && (
            <div className="flex items-center gap-2 py-1 ps-1">
              <WorkingDots />
              {compacting && <span data-doing="" className="text-[13px] leading-[18px] text-ink-tertiary">{t("externalAgents.transcript.compacting")}</span>}
            </div>
          )}

          {reading !== "loading" && <TerminalScreenCard agent={agent} screenText={screenText} busy={busy} onSendKeys={pressKeys} onSendText={sendAnswer} onOpenTerminal={onSwitchToTerminal} />}
        </div>
      </div>

      {error && (
        <div className="shrink-0 px-5 pt-2 max-md:px-3">
          <div role="alert" className="mx-auto flex w-full max-w-(--chat-column-max) items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] leading-[18px] text-danger">
            <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        </div>
      )}

      {!hideComposer && (
        <div className="relative shrink-0 bg-app px-5 pt-2 pb-4 max-md:px-3">
          {showJumpToLatest && <JumpToLatestButton hasNewReply={showJumpToLatest === "reply"} onClick={jumpToLatest} className="-top-10 bottom-auto" />}
          <form onSubmit={handleFormSubmit} data-look="composer" data-advanced-composer={advanced && !phone ? "" : undefined} className={cn("touch-room relative mx-auto flex w-full max-w-(--chat-column-max) flex-col gap-2 rounded-[18px] px-3.5 pt-3 pb-2.5", ELEVATED_COMPOSER, dropping && "ring-2 ring-focus")}>
            {menu.menu}
            {images.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pt-1.5 pe-1.5 *:shrink-0">
                {images.map((image) => (
                  <ImageChip key={image.id} image={image} src={image.previewUrl ?? stagedImageUrl(image.path)} onPreview={() => setPreviewId(image.id)} onRemove={() => removeImage(image)} onRetry={() => void stageImage(image.id, pastedFiles.get(image.id)!)} />
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef}
              rows={1}
              dir="auto"
              disabled={!agent.canSend}
              value={draft}
              onChange={(e) => { const text = e.target.value; updateTerminalComposer(agent.id, () => ({ text })); menu.onSelect(); }}
              onSelect={menu.onSelect}
              {...menu.aria}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              placeholder={agent.canSend ? t("externalAgents.composer.placeholder", { name: display.title }) : t("externalAgents.composer.readOnly")}
              aria-label={t("externalAgents.composer.sendAria", { name: display.title })}
              className="block max-h-36 min-h-6 w-full resize-none overflow-y-auto bg-transparent px-0.5 text-[15px] leading-[22px] text-ink placeholder:text-ink-tertiary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {onSwitchToTerminal && !agent.coordinator ? (
                  <button
                    type="button"
                    onClick={onSwitchToTerminal}
                    className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[13px] leading-[18px] text-ink-secondary transition-colors duration-[120ms] hover:bg-ink/[0.06] hover:text-ink motion-reduce:transition-none"
                  >
                    {pillContent}
                  </button>
                ) : (
                  <span className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full px-2 text-[13px] leading-[18px] text-ink-secondary">{pillContent}</span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {readNow && canSubmit && sendKey !== "mod-enter" && (
                  <span title={readNow.about} className="text-[12px] leading-4 text-ink-tertiary max-md:hidden">{sendKeyLabel("mod-enter")}: {readNow.label}</span>
                )}
                {canStop && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onInterrupt?.()}
                    aria-label={t("externalAgents.interrupt")}
                    title={t("externalAgents.interrupt")}
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink transition-colors duration-[120ms] hover:bg-danger/15 hover:text-danger disabled:opacity-40 motion-reduce:transition-none"
                  >
                    <Square size={12} aria-hidden="true" className="fill-current" />
                  </button>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  aria-label={t("externalAgents.composer.sendAria", { name: display.title })}
                  title={t("externalAgents.send")}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-app transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-25 motion-reduce:transition-none"
                >
                  <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>
          {previews[previewIndex] && (
            <LazyAttachmentPreviewDialog image={previews[previewIndex]} images={previews} initialIndex={previewIndex} onClose={() => setPreviewId(null)} />
          )}
        </div>
      )}
    </div>
  );
}
