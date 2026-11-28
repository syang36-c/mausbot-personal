import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  ListOrdered,
  Menu,
  Pencil,
  Pin,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { JumpToLatestButton } from "@/components/JumpToLatestButton";
import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import {
  cleanStepDisplayText,
  formatAgentDisplay,
  groupExternalAgentSteps,
  selectExternalAgent,
  shortenAgentHomePath,
  trimTerminalScreen,
  useExternalAgentsStore,
  type StepRenderBlock,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { listenExternalAgentEvents } from "@/lib/live-events";
import { api } from "@/state/store";
import {
  cleanExternalAgentSpace,
  type ExternalAgentAttention,
  type ExternalAgentDetail,
  type ExternalAgentRecord,
} from "../../shared/external-agents";
import {
  extractBlockedPrompt,
  type ExternalAgentPromptOption,
} from "../../shared/prompt-options";

type OutputLens = "screen" | "steps";
type AgentWithPtyMeta = ExternalAgentRecord & {
  cols?: number;
  rows?: number;
  keep?: boolean;
};

function statusDotClass(attention: ExternalAgentAttention): string {
  switch (attention) {
    case "blocked":
      return "bg-warning animate-pulse motion-reduce:animate-none";
    case "working":
      return "bg-success animate-pulse motion-reduce:animate-none";
    case "done":
      return "bg-accent";
    case "error":
      return "bg-danger";
    default:
      return "bg-ink-tertiary/60";
  }
}

function ActivityRunDisclosure({
  block,
  defaultOpen,
}: {
  block: Extract<StepRenderBlock, { kind: "activity_group" }>;
  defaultOpen: boolean;
}) {
  const [toggledOpen, setToggledOpen] = useState<boolean | null>(null);
  const open = toggledOpen ?? defaultOpen;
  const panelId = useId();

  return (
    <div className="my-0.5 flex flex-col items-start">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setToggledOpen((prev) => !(prev ?? defaultOpen))}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-md py-0.5 pe-2 text-start text-[13px] leading-5 text-ink-tertiary transition-colors duration-120 hover:text-ink-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
      >
        <ChevronRight
          size={13}
          aria-hidden="true"
          className={cn(
            "shrink-0 text-ink-tertiary transition-transform duration-150 group-hover:text-ink-secondary motion-reduce:transition-none rtl:-scale-x-100",
            open && "rotate-90 rtl:-rotate-90",
          )}
        />
        <span className="truncate tabular-nums">
          {t("externalAgents.steps.activityGroup", { count: block.steps.length })}
          {block.toolsLabel ? ` · ${block.toolsLabel}` : ""}
        </span>
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="ms-1.5 mt-1.5 flex w-full max-w-[72ch] flex-col gap-1 border-s-2 border-hairline/70 py-0.5 ps-3"
      >
        {block.steps.map((item) => (
          <div
            key={`${item.index}-${item.label}`}
            dir="auto"
            className="text-[12px] leading-[18px] text-ink-secondary"
          >
            <span className="me-1.5 font-medium text-ink-tertiary">{item.label}</span>
            {item.detail && (
              <span className="font-mono break-words whitespace-pre-wrap text-ink-secondary">
                {item.detail}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ExternalAgentCenterView({
  agentId,
  onOpenDrawer,
}: {
  agentId: string;
  onOpenDrawer?: () => void;
}) {
  const advanced = useAdvancedMode();
  const { dragProps, noDragStyle, windowsCaption } = useCaptionChrome();
  const { agents, loading, refresh } = useExternalAgentsStore();

  const [detail, setDetail] = useState<ExternalAgentDetail | null>(null);
  const [userPickedLens, setUserPickedLens] = useState<OutputLens | null>(null);
  const [draft, setDraft] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const [editingMeta, setEditingMeta] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editSpace, setEditSpace] = useState("");

  const scrollerRef = useRef<HTMLDivElement>(null);
  const terminalWrapRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const lastSentPtySizeRef = useRef<{ id: string; cols: number; rows: number } | null>(null);

  const selectedAgent: AgentWithPtyMeta | null = useMemo(() => {
    const storeItem = agents.find((a) => a.id === agentId);
    const detailItem = detail?.agent.id === agentId ? detail.agent : null;
    if (detailItem && storeItem) return { ...storeItem, ...detailItem } as AgentWithPtyMeta;
    return ((detailItem ?? storeItem) as AgentWithPtyMeta | undefined) ?? null;
  }, [agents, agentId, detail]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = (await api(`/api/external-agents/${encodeURIComponent(id)}/screen`, {
        background: true,
      })) as ExternalAgentDetail;
      if (res?.agent) setDetail(res);
    } catch {
      // Preserve last rendered snapshot on transient poll errors
    }
  }, []);

  useEffect(() => {
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    setUserPickedLens(null);
    setEditingMeta(false);
    setError(null);
    void loadDetail(agentId);
    const unsub = listenExternalAgentEvents((ev) => {
      if (!ev.agent || ev.agent.id === agentId) void loadDetail(agentId);
    });
    const timer = setInterval(() => void loadDetail(agentId), 2_500);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [agentId, loadDetail]);

  const cleanedScreen = useMemo(
    () => trimTerminalScreen(detail?.screenText ?? ""),
    [detail?.screenText],
  );
  const steps = detail?.steps ?? [];
  const stepBlocks = useMemo(
    () => groupExternalAgentSteps(steps.slice(-160)),
    [steps],
  );
  const blockedPrompt = useMemo(
    () =>
      selectedAgent?.attention === "blocked" && detail?.screenText
        ? extractBlockedPrompt(detail.screenText)
        : { options: [] },
    [selectedAgent?.attention, detail?.screenText],
  );

  const hasTerminal = Boolean(selectedAgent?.terminalId) || Boolean(cleanedScreen);
  const effectiveLens: OutputLens = !hasTerminal
    ? "steps"
    : (userPickedLens ?? (cleanedScreen ? "screen" : steps.length > 0 ? "steps" : "screen"));

  const { state: copyState, copy: copyScreen } = useCopyFeedback(cleanedScreen);

  useEffect(() => {
    if (!selectedAgent || selectedAgent.source !== "herdr" || effectiveLens !== "screen") return;
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const targetId = selectedAgent.id;
    const reportedCols = selectedAgent.cols ?? 0;

    const scheduleResize = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const boxEl = terminalWrapRef.current ?? scroller;
        const boxWidth = boxEl.clientWidth;
        const scrollerHeight = scroller.clientHeight;
        if (boxWidth < 260 || scrollerHeight < 160) return;

        const cols = Math.max(84, Math.min(160, Math.floor((boxWidth - 40) / 7.85)));
        const rows = Math.max(28, Math.min(60, Math.floor(scrollerHeight / 20)));
        const prev = lastSentPtySizeRef.current;
        if (
          prev &&
          prev.id === targetId &&
          Math.abs(prev.cols - cols) < 4 &&
          Math.abs(prev.rows - rows) < 3
        ) {
          return;
        }
        if (reportedCols > 0 && Math.abs(reportedCols - cols) < 4 && prev?.id === targetId) {
          return;
        }
        if (reportedCols > 0 && Math.abs(reportedCols - cols) < 4 && !prev) {
          lastSentPtySizeRef.current = { id: targetId, cols, rows };
          return;
        }

        lastSentPtySizeRef.current = { id: targetId, cols, rows };
        void api(`/api/external-agents/${encodeURIComponent(targetId)}/resize`, {
          method: "POST",
          background: true,
          body: JSON.stringify({ cols, rows }),
        })
          .then(() => loadDetail(targetId))
          .catch(() => {});
      }, 250);
    };

    scheduleResize();
    const observer = new ResizeObserver(() => scheduleResize());
    observer.observe(scroller);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      observer.disconnect();
    };
  }, [selectedAgent, effectiveLens, loadDetail]);

  const jumpToLatest = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [cleanedScreen, steps.length, effectiveLens]);

  const syncScrollStickiness = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 120;
    stickToBottomRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom && distance > 220);
  };

  const adjustTextareaHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  const handleInterrupt = async () => {
    if (!selectedAgent || busyAction) return;
    setBusyAction("interrupt");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/interrupt`, {
        method: "POST",
        body: "{}",
      });
      await loadDetail(selectedAgent.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloseTerminal = async () => {
    if (!selectedAgent || busyAction) return;
    setBusyAction("close");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/close`, {
        method: "POST",
        body: "{}",
      });
      selectExternalAgent(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  };

  const handleToggleKeep = async () => {
    if (!selectedAgent || busyAction) return;
    setBusyAction("keep");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/label`, {
        method: "POST",
        body: JSON.stringify({ keep: !selectedAgent.keep }),
      });
      await Promise.all([loadDetail(selectedAgent.id), refresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const openEditMeta = () => {
    if (!selectedAgent) return;
    const disp = formatAgentDisplay(selectedAgent, advanced);
    setEditTitle(disp.title);
    setEditSpace(cleanExternalAgentSpace(selectedAgent.space) ?? "");
    setEditingMeta((v) => !v);
  };

  const handleSaveMeta = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedAgent || busyAction) return;
    setBusyAction("label");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/label`, {
        method: "POST",
        body: JSON.stringify({
          title: editTitle.trim(),
          space: editSpace.trim(),
        }),
      });
      setEditingMeta(false);
      await Promise.all([loadDetail(selectedAgent.id), refresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleKeys = async (keys: string[]) => {
    if (!selectedAgent || busyAction) return;
    setBusyAction(keys.join("+"));
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/keys`, {
        method: "POST",
        body: JSON.stringify({ keys }),
      });
      await loadDetail(selectedAgent.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePromptOption = async (option: ExternalAgentPromptOption) => {
    if (!selectedAgent || busyAction) return;
    if (option.action.type === "keys") {
      await handleKeys(option.action.keys);
      return;
    }
    if (!selectedAgent.canSend) return;
    setBusyAction(`opt:${option.id}`);
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/send`, {
        method: "POST",
        body: JSON.stringify({ text: option.action.text, force: true }),
      });
      stickToBottomRef.current = true;
      setShowJumpToLatest(false);
      await loadDetail(selectedAgent.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const submitMessage = async () => {
    const trimmed = draft.trim();
    if (!selectedAgent || !trimmed || busyAction || !selectedAgent.canSend) return;
    setBusyAction("send");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/send`, {
        method: "POST",
        body: JSON.stringify({
          text: trimmed,
          force: selectedAgent.attention === "blocked" || selectedAgent.attention === "working",
        }),
      });
      setDraft("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      stickToBottomRef.current = true;
      setShowJumpToLatest(false);
      await loadDetail(selectedAgent.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitMessage();
    }
  };

  if (loading && !selectedAgent) {
    return (
      <main data-look="chat" className="relative flex h-full min-w-0 flex-1 items-center justify-center bg-app text-[14px] text-ink-secondary">
        {t("externalAgents.loading")}
      </main>
    );
  }

  if (!selectedAgent) {
    return (
      <main data-look="chat" className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-2 bg-app px-6 text-center">
        <Terminal size={22} className="text-ink-tertiary" aria-hidden="true" />
        <div className="text-[15px] font-medium text-ink">{t("externalAgents.emptyTitle")}</div>
        <p className="max-w-sm text-[13px] leading-5 text-ink-secondary">{t("externalAgents.emptyBody")}</p>
      </main>
    );
  }

  const display = formatAgentDisplay(selectedAgent, advanced);
  const shortCwd = shortenAgentHomePath(selectedAgent.cwd);
  const isHerdr = selectedAgent.source === "herdr";
  const canStop =
    selectedAgent.canInterrupt &&
    (selectedAgent.attention === "working" || selectedAgent.attention === "blocked");
  const contextMeta = [display.placeLabel, display.folder].filter(Boolean).join(" · ");

  return (
    <main
      data-look="chat"
      data-external-agent-center={selectedAgent.id}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-app"
    >
      {/* Clean Solid Non-Clipping 48px Header Bar */}
      <header
        {...dragProps}
        data-look="chat-header"
        className={cn(
          "flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline/50 bg-app px-5 max-md:px-3",
          windowsCaption && "pe-36",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5" style={noDragStyle}>
          {onOpenDrawer && (
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label={t("app.openBotList")}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors duration-120 hover:bg-ink/[0.06] hover:text-ink motion-reduce:transition-none md:hidden"
            >
              <Menu size={18} aria-hidden="true" />
            </button>
          )}
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              statusDotClass(selectedAgent.attention),
            )}
          />
          <span className="truncate text-[14px] font-medium leading-5 text-ink">
            {display.title}
          </span>
          {contextMeta && (
            <span className="hidden truncate text-[12px] leading-4 text-ink-tertiary sm:inline">
              {contextMeta}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5" style={noDragStyle}>
          {hasTerminal && (
            <div
              role="group"
              aria-label={t("externalAgents.viewAria")}
              className="inline-flex h-7 items-center rounded-lg border border-hairline/60 bg-inset p-0.5 text-[12px]"
            >
              <button
                type="button"
                onClick={() => setUserPickedLens("screen")}
                aria-pressed={effectiveLens === "screen"}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-2.5 transition-colors duration-120 motion-reduce:transition-none",
                  effectiveLens === "screen"
                    ? "bg-app font-medium text-ink shadow-xs"
                    : "text-ink-secondary hover:text-ink",
                )}
              >
                <Terminal size={12} aria-hidden="true" />
                <span>{t("externalAgents.center.terminal")}</span>
              </button>
              <button
                type="button"
                onClick={() => setUserPickedLens("steps")}
                aria-pressed={effectiveLens === "steps"}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-2.5 transition-colors duration-120 motion-reduce:transition-none",
                  effectiveLens === "steps"
                    ? "bg-app font-medium text-ink shadow-xs"
                    : "text-ink-secondary hover:text-ink",
                )}
              >
                <ListOrdered size={12} aria-hidden="true" />
                <span>{t("externalAgents.center.steps")}</span>
                {steps.length > 0 && (
                  <span className="tabular-nums text-[11px] text-ink-tertiary">
                    {steps.length}
                  </span>
                )}
              </button>
            </div>
          )}

          {isHerdr && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                aria-pressed={Boolean(selectedAgent.keep)}
                onClick={() => void handleToggleKeep()}
                aria-label={t("externalAgents.keepToggle")}
                title={t("externalAgents.keepHint")}
                className={cn(
                  "ui-icon-button size-7 min-h-0 rounded-md p-1",
                  selectedAgent.keep && "bg-ink/[0.08] text-ink",
                )}
              >
                <Pin size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                aria-expanded={editingMeta}
                onClick={openEditMeta}
                aria-label={t("externalAgents.editMeta")}
                title={t("externalAgents.editMeta")}
                className="ui-icon-button size-7 min-h-0 rounded-md p-1"
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCloseTerminal()}
                aria-label={t("externalAgents.closeTerminal")}
                title={t("externalAgents.closeTerminal")}
                className="ui-icon-button size-7 min-h-0 rounded-md p-1 hover:text-danger"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </>
          )}

          {canStop && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleInterrupt()}
              className="ui-button ui-button-sm border-danger/30 bg-danger/10 text-danger hover:bg-danger/15 disabled:opacity-50"
            >
              <Square size={11} aria-hidden="true" />
              <span>{t("externalAgents.interrupt")}</span>
            </button>
          )}
        </div>
      </header>

      {/* Inline Rename / Space Bar for Herdr Terminals */}
      {isHerdr && editingMeta && (
        <form
          onSubmit={(e) => void handleSaveMeta(e)}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline/50 bg-inset px-5 py-2 max-md:px-3"
        >
          <input
            type="text"
            dir="auto"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder={t("externalAgents.editTitlePlaceholder")}
            aria-label={t("externalAgents.editTitle")}
            className="h-7 min-w-[160px] flex-1 rounded-md border border-hairline/60 bg-app px-2.5 text-[12px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          <input
            type="text"
            dir="auto"
            value={editSpace}
            onChange={(e) => setEditSpace(e.target.value)}
            placeholder={t("externalAgents.spawn.spacePlaceholder")}
            aria-label={t("externalAgents.spawn.space")}
            className="h-7 w-40 rounded-md border border-hairline/60 bg-app px-2.5 text-[12px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="ui-button ui-button-sm ui-button-primary"
          >
            {t("externalAgents.editSave")}
          </button>
          <button
            type="button"
            onClick={() => setEditingMeta(false)}
            aria-label={t("externalAgents.spawn.cancel")}
            className="ui-icon-button size-7 min-h-0 rounded-md p-1"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </form>
      )}

      {/* Non-Overlapping Blocked Banner + One-Tap Decision Pills */}
      {selectedAgent.attention === "blocked" && (
        <div className="shrink-0 border-b border-warning/25 bg-warning/[0.08] px-5 py-2.5 max-md:px-3">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span dir="auto" className="min-w-0 flex-1 font-medium text-ink">
                {blockedPrompt.question || t("externalAgents.blockedPrompt")}
              </span>
              {selectedAgent.canKeys && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {blockedPrompt.options.length === 0 && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleKeys(["Enter"])}
                      className="ui-button ui-button-sm ui-button-pill ui-button-primary"
                    >
                      {t("externalAgents.allowEnter")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    aria-label="Up"
                    onClick={() => void handleKeys(["Up"])}
                    className="ui-button ui-button-sm ui-button-pill font-mono"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    aria-label="Down"
                    onClick={() => void handleKeys(["Down"])}
                    className="ui-button ui-button-sm ui-button-pill font-mono"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleKeys(["Tab"])}
                    className="ui-button ui-button-sm ui-button-pill font-mono"
                  >
                    Tab
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleKeys(["Escape"])}
                    className="ui-button ui-button-sm ui-button-pill"
                  >
                    {t("externalAgents.cancelEsc")}
                  </button>
                </div>
              )}
            </div>
            {blockedPrompt.options.length > 0 && (
              <div
                role="group"
                aria-label={t("externalAgents.decisionAria")}
                className="flex flex-wrap items-center gap-1.5"
              >
                {blockedPrompt.options.map((opt, idx) => {
                  const canRun =
                    opt.action.type === "keys"
                      ? selectedAgent.canKeys
                      : selectedAgent.canSend;
                  if (!canRun) return null;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      dir="auto"
                      disabled={busyAction !== null}
                      onClick={() => void handlePromptOption(opt)}
                      className={cn(
                        "ui-button ui-button-sm ui-button-pill max-w-full truncate",
                        idx === 0 && "ui-button-primary",
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Clean Non-Clipping Scrollable Open Canvas */}
      <div
        ref={scrollerRef}
        onScroll={syncScrollStickiness}
        className="min-h-0 flex-1 overflow-y-auto px-6 max-md:px-4"
      >
        {error && (
          <div
            role="alert"
            className="mx-auto mt-4 flex w-full max-w-[760px] items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2 text-[13px] text-danger"
          >
            <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        )}

        {effectiveLens === "screen" && hasTerminal ? (
          <div ref={terminalWrapRef} className="mx-auto w-full max-w-[1080px] py-4">
            <div className="overflow-hidden rounded-xl border border-hairline bg-inset">
              <div className="flex h-9 items-center justify-between gap-2 border-b border-hairline/60 px-3.5 text-[12px] text-ink-secondary">
                <div className="flex min-w-0 items-center gap-2">
                  <Terminal size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                  {shortCwd && (
                    <span className="truncate font-mono text-[12px] text-ink-secondary">
                      {shortCwd}
                    </span>
                  )}
                  <span className="ui-chip shrink-0 bg-control text-ink-secondary">
                    {selectedAgent.program}
                  </span>
                  {selectedAgent.cols && selectedAgent.rows && (
                    <span className="hidden font-mono text-[11px] tabular-nums text-ink-tertiary sm:inline">
                      {selectedAgent.cols}×{selectedAgent.rows}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={copyScreen}
                  aria-label={t("externalAgents.console.copy")}
                  title={t("externalAgents.console.copy")}
                  className="ui-icon-button size-7 min-h-0 shrink-0 rounded-md p-1"
                >
                  {copyState === "copied" ? (
                    <Check size={14} aria-hidden="true" className="text-success" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                </button>
              </div>
              <pre
                dir="auto"
                className="m-0 overflow-x-auto whitespace-pre-wrap break-words px-4 py-3.5 font-mono text-[13px] leading-[20px] text-ink"
              >
                {cleanedScreen}
              </pre>
            </div>
          </div>
        ) : stepBlocks.length > 0 ? (
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 py-6">
            {stepBlocks.map((block, idx) => {
              if (block.kind === "user") {
                return (
                  <div
                    key={`u-${block.index}`}
                    dir="auto"
                    className="ms-auto w-fit max-w-[75%] rounded-3xl bg-raised px-4 py-2.5 text-[14px] leading-[22px] whitespace-pre-wrap break-words text-ink"
                  >
                    {block.text}
                  </div>
                );
              }
              if (block.kind === "assistant") {
                return (
                  <div
                    key={`a-${block.index}`}
                    dir="auto"
                    className="chat-text w-full space-y-3 text-[15px] leading-[26px] break-words text-ink"
                  >
                    <ChatMarkdown text={cleanStepDisplayText(block.text)} />
                  </div>
                );
              }
              const isLatestRunning =
                idx === stepBlocks.length - 1 && selectedAgent.attention === "working";
              return (
                <ActivityRunDisclosure
                  key={`g-${block.startIndex}`}
                  block={block}
                  defaultOpen={isLatestRunning}
                />
              );
            })}
          </div>
        ) : (
          <div className="mx-auto my-12 w-full max-w-[760px] text-center text-[13px] text-ink-tertiary">
            {t("externalAgents.noSteps")}
          </div>
        )}
      </div>

      {/* Calm Non-Overlapping Bottom Composer Footer */}
      <div className="relative shrink-0 bg-app px-5 pt-2 pb-4 max-md:px-3">
        {showJumpToLatest && (
          <JumpToLatestButton
            onClick={jumpToLatest}
            className="-top-10 bottom-auto"
          />
        )}
        <form
          onSubmit={handleFormSubmit}
          className="mx-auto flex w-full max-w-[760px] items-end gap-2.5 rounded-2xl border border-hairline/80 bg-card px-4 py-2.5 shadow-xs transition-colors focus-within:border-ink/25"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            dir="auto"
            disabled={!selectedAgent.canSend || busyAction === "send"}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              adjustTextareaHeight();
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder={
              selectedAgent.canSend
                ? t("externalAgents.composer.placeholder", { name: display.title })
                : t("externalAgents.composer.readOnly")
            }
            className="max-h-[180px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-[14px] leading-5 text-ink placeholder:text-ink-tertiary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!selectedAgent.canSend || !draft.trim() || busyAction === "send"}
            aria-label={t("externalAgents.composer.sendAria", { name: display.title })}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-app transition-opacity duration-120 hover:opacity-90 disabled:opacity-30 motion-reduce:transition-none"
          >
            <ArrowUp size={16} aria-hidden="true" />
          </button>
        </form>
      </div>
    </main>
  );
}
