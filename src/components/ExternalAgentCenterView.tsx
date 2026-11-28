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
  Square,
  Terminal,
} from "lucide-react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import {
  BOT_BUBBLE_FINISH,
  SIMPLE_BOT_BUBBLE,
  SIMPLE_USER_BUBBLE,
} from "@/components/chat-bubble";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { ELEVATED_COMPOSER, ELEVATED_FLOAT } from "@/components/elevated";
import {
  ChatBackdrop,
  GlassBar,
  GlassScrollFrame,
} from "@/components/GlassScrollFrame";
import { JumpToLatestButton } from "@/components/JumpToLatestButton";
import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import {
  cleanStepDisplayText,
  formatAgentDisplay,
  groupExternalAgentSteps,
  shortenAgentHomePath,
  trimTerminalScreen,
  useExternalAgentsStore,
  type StepRenderBlock,
} from "@/lib/external-agents-store";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { listenExternalAgentEvents } from "@/lib/live-events";
import { api } from "@/state/store";
import type {
  ExternalAgentAttention,
  ExternalAgentDetail,
  ExternalAgentRecord,
} from "../../shared/external-agents";
import {
  extractBlockedPrompt,
  type ExternalAgentPromptOption,
} from "../../shared/prompt-options";

type OutputLens = "screen" | "steps";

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
      return "bg-ink-tertiary";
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
        className="group inline-flex max-w-full items-center gap-1.5 rounded-lg py-1 pe-2 ps-1 text-start text-[13px] leading-5 text-ink-secondary transition-colors duration-120 hover:bg-ink/[0.04] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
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
        className="ms-2 mt-1 flex w-full max-w-[72ch] flex-col gap-1.5 border-s border-hairline ps-3.5"
      >
        {block.steps.map((item) => (
          <div
            key={`${item.index}-${item.label}`}
            dir="auto"
            className="text-[12px] leading-[18px] text-ink-secondary"
          >
            <span className="ui-code-chip me-1.5">{item.label}</span>
            {item.detail && (
              <span className="font-mono break-words whitespace-pre-wrap">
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
  const { agents, loading } = useExternalAgentsStore();

  const [detail, setDetail] = useState<ExternalAgentDetail | null>(null);
  const [userPickedLens, setUserPickedLens] = useState<OutputLens | null>(null);
  const [draft, setDraft] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);

  const selectedAgent: ExternalAgentRecord | null = useMemo(
    () =>
      agents.find((a) => a.id === agentId) ??
      (detail?.agent.id === agentId ? detail.agent : null),
    [agents, agentId, detail],
  );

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
  const effectiveLens: OutputLens =
    userPickedLens ?? (cleanedScreen ? "screen" : steps.length > 0 ? "steps" : "screen");

  const { state: copyState, copy: copyScreen } = useCopyFeedback(cleanedScreen);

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
    el.style.height = `${Math.min(el.scrollHeight, 156)}px`;
  };

  const handleKeys = async (keys: string[]) => {
    if (!selectedAgent || busyAction) return;
    setBusyAction("keys");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/keys`, {
        method: "POST",
        body: JSON.stringify({ keys }),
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

  const handleInterrupt = async () => {
    if (!selectedAgent || busyAction) return;
    setBusyAction("interrupt");
    setError(null);
    try {
      await api(`/api/external-agents/${encodeURIComponent(selectedAgent.id)}/interrupt`, {
        method: "POST",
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
  const canStop =
    selectedAgent.canInterrupt &&
    (selectedAgent.attention === "working" || selectedAgent.attention === "blocked");

  return (
    <main
      data-look="chat"
      data-external-agent-center={selectedAgent.id}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-app"
    >
      <ChatBackdrop />
      <GlassScrollFrame className="flex-1 [--glass-tint:var(--color-app)]">
        {/* Seamless floating header matching ChatView */}
        <GlassBar
          edge="top"
          fade
          data-chathead-float={!advanced ? "" : undefined}
          className="z-[25] pointer-events-none"
        >
          <div
            {...dragProps}
            data-look="chat-header"
            className={cn(
              "pointer-events-auto flex h-[60px] items-center justify-between gap-2 px-5 max-md:px-3",
              advanced && "border-b border-hairline/60 bg-app/85 backdrop-blur-md",
              windowsCaption && "pe-36",
            )}
          >
            <div className="flex min-w-0 items-center gap-2" style={noDragStyle}>
              {onOpenDrawer && (
                <button
                  type="button"
                  onClick={onOpenDrawer}
                  aria-label={t("app.openBotList")}
                  className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors duration-120 hover:text-ink motion-reduce:transition-none md:hidden", ELEVATED_FLOAT)}
                >
                  <Menu size={18} aria-hidden="true" />
                </button>
              )}
              <div
                data-chathead-identity=""
                className={cn(
                  "flex h-9 min-w-0 items-center gap-2 rounded-full px-3.5",
                  ELEVATED_FLOAT,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    statusDotClass(selectedAgent.attention),
                  )}
                />
                <span className="truncate text-[14px] font-medium text-ink">
                  {display.title}
                </span>
                <span aria-hidden="true" className="hidden text-ink-tertiary sm:inline">
                  ·
                </span>
                <span className="hidden truncate text-[13px] text-ink-secondary sm:inline">
                  {display.subtitle}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2" style={noDragStyle}>
              <div
                role="group"
                aria-label={t("externalAgents.viewAria")}
                className={cn(
                  "inline-flex h-8 items-center rounded-full p-0.5 text-[13px]",
                  ELEVATED_FLOAT,
                )}
              >
                <button
                  type="button"
                  onClick={() => setUserPickedLens("screen")}
                  aria-pressed={effectiveLens === "screen"}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full px-3 transition-colors duration-120 motion-reduce:transition-none",
                    effectiveLens === "screen"
                      ? "bg-ink/[0.08] font-medium text-ink"
                      : "text-ink-secondary hover:text-ink",
                  )}
                >
                  <Terminal size={13} aria-hidden="true" />
                  <span>{t("externalAgents.center.terminal")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUserPickedLens("steps")}
                  aria-pressed={effectiveLens === "steps"}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full px-3 transition-colors duration-120 motion-reduce:transition-none",
                    effectiveLens === "steps"
                      ? "bg-ink/[0.08] font-medium text-ink"
                      : "text-ink-secondary hover:text-ink",
                  )}
                >
                  <ListOrdered size={13} aria-hidden="true" />
                  <span>{t("externalAgents.center.steps")}</span>
                  {steps.length > 0 && (
                    <span className="tabular-nums text-[12px] text-ink-tertiary">
                      {steps.length}
                    </span>
                  )}
                </button>
              </div>

              {canStop && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleInterrupt()}
                  className="ui-button ui-button-md ui-button-pill border-danger/30 bg-danger/10 text-danger hover:bg-danger/15 disabled:opacity-50"
                >
                  <Square size={11} aria-hidden="true" />
                  <span>{t("externalAgents.interrupt")}</span>
                </button>
              )}
            </div>
          </div>

          {/* Inline Blocked / Interactive TUI Bar + One-Tap Decision Pills */}
          {selectedAgent.attention === "blocked" && (
            <div className="pointer-events-auto mx-auto w-full max-w-4xl px-6 pb-2 max-md:px-3">
              <div className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-[13px] backdrop-blur-md">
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
        </GlassBar>

        {/* Masked Scroll Viewport */}
        <div
          ref={scrollerRef}
          onScroll={syncScrollStickiness}
          className="h-full overflow-y-auto px-6"
        >
          <div className="mx-auto w-full max-w-4xl pb-28 pt-[max(4rem,calc(var(--glass-top,60px)+0.75rem))]">
            {error && (
              <div
                role="alert"
                className="mb-4 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2 text-[13px] text-danger"
              >
                <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{error}</span>
              </div>
            )}

            {effectiveLens === "screen" ? (
              cleanedScreen ? (
                <div className="overflow-hidden rounded-xl border border-hairline bg-inset">
                  <div className="flex h-9 items-center justify-between gap-2 border-b border-hairline/60 px-3.5 text-[12px] text-ink-secondary">
                    <div className="flex min-w-0 items-center gap-2">
                      <Terminal
                        size={14}
                        aria-hidden="true"
                        className="shrink-0 text-ink-tertiary"
                      />
                      {shortCwd && (
                        <span className="truncate font-mono text-[12px] text-ink-secondary">
                          {shortCwd}
                        </span>
                      )}
                      <span className="ui-chip shrink-0 bg-control text-ink-secondary">
                        {selectedAgent.program}
                      </span>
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
                    className="m-0 whitespace-pre-wrap break-words px-4 py-3.5 font-mono text-[13px] leading-[20px] text-ink"
                  >
                    {cleanedScreen}
                  </pre>
                </div>
              ) : (
                <div className="rounded-xl border border-hairline bg-inset px-6 py-12 text-center text-[13px] text-ink-tertiary">
                  {t("externalAgents.noScreen")}
                </div>
              )
            ) : stepBlocks.length > 0 ? (
              <div className="mx-auto flex w-full max-w-[76ch] flex-col gap-3.5">
                {stepBlocks.map((block, idx) => {
                  if (block.kind === "user") {
                    return (
                      <div
                        key={`u-${block.index}`}
                        dir="auto"
                        className={cn(
                          "ms-auto w-fit max-w-[min(68ch,82%)] whitespace-pre-wrap break-words text-ink",
                          SIMPLE_USER_BUBBLE,
                        )}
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
                        className={cn(
                          "chat-text w-fit max-w-[min(72ch,90%)] break-words",
                          !advanced
                            ? SIMPLE_BOT_BUBBLE
                            : `rounded-xl bg-card ${BOT_BUBBLE_FINISH} px-4 py-3 text-[15px] leading-relaxed text-ink`,
                        )}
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
              <div className="rounded-xl border border-hairline bg-inset px-6 py-12 text-center text-[13px] text-ink-tertiary">
                {t("externalAgents.noSteps")}
              </div>
            )}
          </div>
        </div>

        {/* Floating Bottom Composer Dock + JumpToLatestButton */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[20] bg-gradient-to-t from-app via-app/90 to-transparent pt-4">
          {showJumpToLatest && (
            <div className="relative">
              <JumpToLatestButton
                onClick={jumpToLatest}
                className="pointer-events-auto bottom-2"
              />
            </div>
          )}
          <div className="pointer-events-auto mx-auto w-full max-w-3xl px-4 pb-4">
            <form
              onSubmit={handleFormSubmit}
              className={cn(
                "flex items-end gap-2.5 rounded-[22px] px-4 py-2.5",
                ELEVATED_COMPOSER,
              )}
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
                aria-label={t("externalAgents.composer.placeholder", { name: display.title })}
                className="max-h-[156px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-[15px] leading-[22px] text-ink placeholder:text-ink-tertiary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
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
        </div>
      </GlassScrollFrame>
    </main>
  );
}
