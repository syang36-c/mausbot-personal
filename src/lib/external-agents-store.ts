import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";
import { listenExternalAgentEvents } from "@/lib/live-events";
import { api } from "@/state/api";
import {
  cleanExternalAgentTitle,
  extractExternalAgentFolder,
  isLiveExternalAgent,
  type ExternalAgentAttention,
  type ExternalAgentRecord,
  type ExternalAgentStep,
  type ExternalAgentsListResponse,
  type ExternalAgentSource,
} from "../../shared/external-agents";

export const EXTERNAL_SOURCE_PRIORITY: Record<ExternalAgentSource, number> = {
  herdr: 0,
  "agy-desktop": 1,
  "claude-standalone": 2,
  "codex-standalone": 3,
};

export const EXTERNAL_ATTENTION_PRIORITY: Record<ExternalAgentAttention, number> = {
  blocked: 0,
  working: 1,
  done: 2,
  error: 3,
  idle: 4,
  finished: 5,
};

export function compareExternalAgents(a: ExternalAgentRecord, b: ExternalAgentRecord): number {
  const liveDiff = Number(isLiveExternalAgent(b)) - Number(isLiveExternalAgent(a));
  if (liveDiff !== 0) return liveDiff;
  const attDiff = EXTERNAL_ATTENTION_PRIORITY[a.attention] - EXTERNAL_ATTENTION_PRIORITY[b.attention];
  if (attDiff !== 0) return attDiff;
  const srcDiff = EXTERNAL_SOURCE_PRIORITY[a.source] - EXTERNAL_SOURCE_PRIORITY[b.source];
  if (srcDiff !== 0) return srcDiff;
  return b.updatedAt.localeCompare(a.updatedAt);
}

export function statusLabelForAgent(attention: ExternalAgentAttention): string {
  switch (attention) {
    case "blocked":
      return t("externalAgents.status.blocked");
    case "working":
      return t("externalAgents.status.working");
    case "done":
      return t("externalAgents.status.done");
    case "error":
      return t("externalAgents.status.error");
    case "finished":
      return t("externalAgents.status.finished");
    default:
      return t("externalAgents.status.idle");
  }
}

function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tok`;
  return `${tokens} tok`;
}

export interface AgentDisplayInfo {
  title: string;
  subtitle: string;
  placeLabel: string;
  folder: string | null;
  statusLabel: string;
}

/** Humanized 2-line display with zero raw wsl/sp... hashes and DESIGN.md §13 Simple-mode calm metrics. */
export function formatAgentDisplay(agent: ExternalAgentRecord, advanced: boolean): AgentDisplayInfo {
  const title = cleanExternalAgentTitle(agent);
  const folder = extractExternalAgentFolder(agent.cwd, agent.workspace);
  const placeLabel =
    agent.source === "agy-desktop"
      ? "AGY"
      : agent.machine === "wsl"
        ? "WSL"
        : "Windows";
  const statusLabel = statusLabelForAgent(agent.attention);
  const parts: string[] = [placeLabel];
  if (folder && !title.toLowerCase().includes(folder.toLowerCase())) {
    parts.push(folder);
  }
  parts.push(statusLabel);
  if (advanced && typeof agent.tokensUsed === "number" && agent.tokensUsed > 0) {
    parts.push(compactTokens(agent.tokensUsed));
  }
  return {
    title,
    subtitle: parts.join(" · "),
    placeLabel,
    folder,
    statusLabel,
  };
}

let selectedExternalAgentId: string | null = null;
const selectionListeners = new Set<() => void>();

export function getSelectedExternalAgentId(): string | null {
  return selectedExternalAgentId;
}

export function selectExternalAgent(id: string | null): void {
  if (selectedExternalAgentId === id) return;
  selectedExternalAgentId = id;
  for (const listener of selectionListeners) listener();
}

export function useSelectedExternalAgentId(): string | null {
  return useSyncExternalStore(
    (listener) => {
      selectionListeners.add(listener);
      return () => selectionListeners.delete(listener);
    },
    () => selectedExternalAgentId,
    () => null,
  );
}

interface Snapshot {
  agents: ExternalAgentRecord[];
  herdrConnected: boolean;
  agyConnected: boolean;
  available: boolean;
  loading: boolean;
}

let snapshot: Snapshot = {
  agents: [],
  herdrConnected: false,
  agyConnected: false,
  available: false,
  loading: true,
};

const subscribers = new Set<() => void>();
let unsubEvents: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;

function notify() {
  for (const sub of subscribers) sub();
}

async function fetchSnapshot(): Promise<void> {
  if (inflight) return inflight;
  inflight = api<ExternalAgentsListResponse>("/api/external-agents", { background: true })
    .then((res) => {
      if (res && Array.isArray(res.agents)) {
        snapshot = {
          agents: res.agents,
          herdrConnected: Boolean(res.herdrConnected),
          agyConnected: Boolean(res.agyConnected),
          available: res.agents.length > 0 || Boolean(res.herdrConnected) || Boolean(res.agyConnected),
          loading: false,
        };
        notify();
      } else if (snapshot.loading) {
        snapshot = { ...snapshot, loading: false };
        notify();
      }
    })
    .catch(() => {
      if (snapshot.loading) {
        snapshot = { ...snapshot, loading: false };
        notify();
      }
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function attachSharedSubscription() {
  if (unsubEvents) return;
  void fetchSnapshot();
  unsubEvents = listenExternalAgentEvents((event) => {
    if (Array.isArray(event.agents)) {
      snapshot = { ...snapshot, agents: event.agents, available: true, loading: false };
      notify();
      return;
    }
    if (event.removedId) {
      if (selectedExternalAgentId === event.removedId) {
        selectExternalAgent(null);
      }
      snapshot = { ...snapshot, agents: snapshot.agents.filter((a) => a.id !== event.removedId) };
      notify();
      return;
    }
    if (event.agent) {
      const updated = event.agent;
      const idx = snapshot.agents.findIndex((a) => a.id === updated.id);
      const next =
        idx === -1
          ? [updated, ...snapshot.agents]
          : snapshot.agents.map((item, i) => (i === idx ? updated : item));
      snapshot = { ...snapshot, agents: next, available: true, loading: false };
      notify();
    }
  });
  pollTimer = setInterval(() => {
    void fetchSnapshot();
  }, 10_000);
}

function detachSharedSubscriptionIfIdle() {
  if (subscribers.size > 0) return;
  unsubEvents?.();
  unsubEvents = null;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

export function useExternalAgentsStore() {
  const [state, setState] = useState<Snapshot>(() => snapshot);

  useEffect(() => {
    const onUpdate = () => setState(snapshot);
    subscribers.add(onUpdate);
    attachSharedSubscription();
    onUpdate();
    return () => {
      subscribers.delete(onUpdate);
      detachSharedSubscriptionIfIdle();
    };
  }, []);

  const refresh = useCallback(() => fetchSnapshot(), []);
  return { ...state, refresh };
}

export function trimTerminalScreen(raw: string): string {
  return String(raw ?? "")
    .replace(/\uFFFD/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/(?:\n[ \t]*)+$/, "")
    .trimEnd();
}

export function shortenAgentHomePath(cwd: string | undefined | null): string | null {
  const raw = String(cwd ?? "").trim();
  if (!raw) return null;
  return raw
    .replace(/^\/home\/[^/]+(?=\/|$)/, "~")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
}

export function cleanStepDisplayText(raw: string | undefined | null): string {
  return String(raw ?? "")
    .replace(/\uFFFD/g, "")
    .replace(/[=\u2500\u2550]{14,}/g, "───")
    .trim();
}

export type StepRenderBlock =
  | { kind: "user"; index: number; text: string }
  | { kind: "assistant"; index: number; text: string }
  | {
      kind: "activity_group";
      startIndex: number;
      toolsLabel: string;
      steps: Array<{ index: number; label: string; detail: string }>;
    };

export function groupExternalAgentSteps(steps: readonly ExternalAgentStep[]): StepRenderBlock[] {
  const blocks: StepRenderBlock[] = [];
  const pushActivity = (index: number, label: string, detail: string) => {
    const compactDetail = detail.length > 260 ? detail.slice(0, 259) + "…" : detail;
    const prev = blocks.at(-1);
    if (prev && prev.kind === "activity_group") {
      prev.steps.push({ index, label, detail: compactDetail });
    } else {
      blocks.push({
        kind: "activity_group",
        startIndex: index,
        toolsLabel: "",
        steps: [{ index, label, detail: compactDetail }],
      });
    }
  };

  for (const step of steps) {
    const rawText = cleanStepDisplayText(step.content || step.summary);
    const toolPrefixMatch = /^Tool(?:\s+call)?:\s*([A-Za-z0-9_.:-]+)/i.exec(rawText);
    const isTaskNotification = /^<task-notification>/i.test(rawText);
    const isAssistantToolCall =
      step.role === "assistant" &&
      ((!step.content?.trim() && Boolean(step.toolName)) || Boolean(toolPrefixMatch));

    if (step.role === "user" && !isTaskNotification) {
      if (rawText) blocks.push({ kind: "user", index: step.index, text: rawText });
      continue;
    }
    if (step.role === "assistant" && !isAssistantToolCall) {
      if (rawText) blocks.push({ kind: "assistant", index: step.index, text: rawText });
      continue;
    }

    if (isTaskNotification) {
      const cleanedXml = rawText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      pushActivity(step.index, "subagent", cleanedXml);
      continue;
    }

    const label = (step.toolName?.trim() || toolPrefixMatch?.[1] || step.role).trim();
    const detail = toolPrefixMatch
      ? rawText.slice(toolPrefixMatch[0].length).replace(/^[·:\-\s]+/, "").trim()
      : rawText;
    pushActivity(step.index, label, detail);
  }

  for (const block of blocks) {
    if (block.kind !== "activity_group") continue;
    const uniqueTools = [
      ...new Set(
        block.steps
          .map((s) => s.label)
          .filter((l) => l && l !== "tool" && l !== "system" && l !== "assistant"),
      ),
    ];
    block.toolsLabel = uniqueTools.slice(0, 3).join(", ");
  }
  return blocks;
}
