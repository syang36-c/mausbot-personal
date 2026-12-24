import { createRef, memo, use, useCallback, useId, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useAdvancedMode } from "@/lib/interface-mode";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { ThreadLinkContext } from "@/components/ThreadLinkMenu";
import { useShowThreads } from "@/lib/thread-preferences";
import { Monitor, Webhook } from "lucide-react";
import { WorkingDots } from "@/components/WorkingIndicator";
import { ChatBusyContext, CopyButton, MESSAGE_ROW, MessageActions, messageActionClass, ReplyAction } from "@/components/MessageActions";
import { ReactAction, ReactionChips } from "@/components/Reactions";
import { replyAndCopy, useBotMessageMenu, userMessageMenu } from "@/components/message-menu";
import { forkMessageItem, ForkLinks, useForkedMessages } from "@/components/ForkMessage";
import { VersionSwitch } from "@/components/VersionSwitch";
import { savesToTeamMemory, TEAM_MEMORY_ITEM, TeamMemorySavesContext } from "@/components/conversation-share/conversation-share";
import { useSpeech } from "@/lib/tts/useSpeech";
import { localSystemVoiceActive } from "@/lib/local-voice";
import { computerStartLine, useScreensWhile } from "@/lib/computer-start";
import { askComputerPanelView, rememberComputerPanelOpen } from "@/lib/computer-panel-focus";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import {
  currentTaskBot,
  formatTime,
  openThread,
  visibleMessages,
  type Bot,
  type InstanceInfo,
  type Message,
  awayFromMainThread,
  openBot,
} from "@/state/store";
import { failedTurnCause } from "@/lib/failed-turn";
import { ErrorRow, FailedTurnRow } from "./FailedTurnRow";
import { isPureLeakedSystemHarnessMessage, stripLeakedSystemHarnessMessages } from "../../shared/system-message-guard.ts";
import { ConversationalReply, QuickModelNote, isConversational, useReplySegments, useThreadOpenedAt } from "./ConversationalReply";
import { isCancelledTranscriptRow, PERSON_STOPPED_TURN_NAME } from "../../shared/client-cancel";
import { stopNoticeDue, useStoppedAt } from "@/lib/stop-turn";
import { BotAvatar } from "./Avatar";
import { TurnPresence } from "./TurnPresence";
import { stateForBot } from "@/lib/mascot";
import { flatPreview, peerLine, peerPreview, peerRequest } from "@/lib/peer-message"; import { PeerCompactRow, PeerLabel, PeerMessagesContext, PeerOpenedActions } from "./PeerExchange"; import { earlierAnswers } from "@/lib/check-rounds";
import { lastRequests } from "@/lib/automation-note"; import { useRunAgain, type RedoStep } from "@/lib/run-again"; import { automationNoteRow } from "./AutomationNoteRow"; import { CardReport } from "./cards/CardReport"; import { teammateNamed } from "./RoomClusterLabel";
import { regenerateTarget, showWorkingDots } from "@/lib/turn-tail";
import { lastNonReceipt } from "@/lib/receipts";
import { useTurnLive } from "@/state/turn-status"; import { isLiveReply, StreamingReplyContext, streamedReply, useHasLiveReply, useLiveRow, useLiveTranscriptLayout } from "@/state/live-reply"; import { useTurnNow } from "./NowCard"; import { useThreadRoutineRun } from "@/state/older-routine-runs";
import { ChatMarkdown } from "./ChatMarkdown";
import { LiveToolsContext, useLiveToolIds } from "@/hooks/use-live-tool-ids";
import { VoiceNoteBubble, type VoiceNoteAttachment } from "./VoiceNoteBubble";
import { RawMarkdownView, RawToggleAction } from "./RawMarkdownToggle";
import { mayRename, useTeammates, useTeamPeople } from "@/state/team-people";
import { NewConversationInstead } from "./NewConversationInstead";
import { SkillBurgerSlot } from "./lazy-views"; import { useFeature } from "@/lib/use-feature";
import { useColorUserBubbles } from "@/lib/user-bubble-preference";
import { userBubbleStyle } from "@/lib/user-bubble-tone";
import { DataResultChip } from "./DataResultChip"; import { PublishedPageCard } from "./PublishedPageCard"; import { LazyTemplateChatCard } from "./lazy-overlays"; import { PublishedSiteCards } from "./published-apps/PublishedSiteCards";
import { ThreadRefText } from "./ThreadRefs"; import { WatchScreenButton } from "./WatchScreenButton";
import { optionsCardRow } from "./OptionsCardRow"; import { TodoCard } from "./todos/TodoCard";
import { MessageBoundary } from "./MessageBoundary";
import { RichMessageRow, UserLineNote, richRowKind } from "./RichMessageRow"; import { localizedGreeting, SetupOffer } from "./SetupOffer"; import { SavedStepsChip } from "./SavedStepsChip";
import { Composer } from "./Composer";
import { ChatErrorBanner, ChatNotice } from "./ChatErrorBanner";
import { ThreadContextWarning } from "./ContextWarning";
import { UsageAlert } from "./EngineUsage";
import { ChatFindBar } from "./ChatFindBar";
import { ReplyQuote } from "./ReplyQuote";
import { ConnectorCard } from "./ConnectorCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { SignInRequestCard } from "./SignInRequestCard";
import { isPinnedSignIn, NO_PINNED_SIGN_INS, PinnedSignInSlot } from "./PinnedSignInSlot";
import { ActivityChip, ChatRowsContext, useChatRows, type ChatRows } from "./ChatRows"; import { useMotionBeat } from "./mascot-beat"; import { PlanRetryContext, usePlanRetry } from "./TaskPlanCard"; import { isPlanStep } from "@/lib/task-plan";
import { AutomationCaption, RoutineRunRow } from "./RoutineRunCard"; import { InboxAnswers, InboxCaption, RelayLabel } from "./InboxLine"; import { InboxCardSlot } from "./inbox/InboxCard";
import { CallRecordRow } from "./CallRecordRow";
import { AttachedFilesCard, AttachmentGallery, collectMessageFiles, replyAttachmentGroup, splitMessageAttachments } from "./AttachmentGallery"; import { pickPictures } from "./browser/annotation-target";
import { ScreenFrame } from "./ScreenFrame";
import { CompactionChip, DigestChip } from "./DigestChip";
import { ChatHeadRole, chiefOfStaffBadge } from "./BotRole"; import { MemoryLimitMark, useMemoryLimitLabel } from "./MemoryLimitMark";
import { BotActivityPicker } from "./TaskPicker"; import { ChatHeadPill } from "./ChatHeadPill"; import { HeaderShare } from "./bot-access/HeaderShare"; import { isPlaceId } from "@/lib/place-chat"; import { fetchKbStatus } from "@/lib/kb"; import { WorkspaceFileContext, type WorkspaceFileContextValue } from "./herdr/UniversalFilePreview"; import { PlacedModelPill } from "./PlacedBotMenu"; import { ThreadPresenceFaces } from "./TeamPresence"; import { useStoreRef } from "@/state/store-ref"; import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select"; import { sameDrawnBots } from "@/lib/drawn-bots"; import { ChatActivityControls, chatActivityMessages, useChatActivity, useToolCalls } from "./ChatActivity"; import { useSubagentsFor } from "@/lib/subagent-rows";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "./elevated"; import { NewThreadHeaderButton } from "./NewThreadHeaderButton"; import { HeaderThreadTabs, useThreadTabsShown } from "./HeaderThreadTabs";
import { ModelPicker } from "./ModelPicker"; import { CloudSignInLine } from "./CloudSignInLine";
import { useHeaderFade } from "@/lib/use-header-fade"; import { ChatHeaderMenu, ChatMoreMenu } from "./ChatMoreMenu"; import { sharedDepartmentName, TeamOwnHelperHeader, TeamPrivateFirstLine, TeamPrivateHeader, TeamSharedHeader } from "./TeamPrivateChatsLine"; import { ownChatStarted } from "@/state/team-chats"; import { isNewChatThread } from "@/state/new-chat"; import { NewChatUnsent } from "./NewChatUnsent";
import { useChatFindRequests, useChatFindShortcut } from "@/lib/chat-find";
import { CitationSelectionToolbar, SentCitations } from "./CitationUI";
import { SpeakButton, speakReady } from "./SpeakButton";
import { CallOverlay } from "./CallView";
import { LiveCallBar } from "./LiveCallBar";
import { BotExchangeLine } from "./BotExchangeLine";
import { LiveCallChip } from "./LiveCallPill";
import { effectivePlace, liveScreenPlace, type EffectivePlace } from "@/lib/place";
import { cn } from "@/lib/cn";
import { activeLocale, intlLocale, t } from "@/lib/i18n";
import { groupTranscript, isStatusActivity, itemIndexOf, turnDurations, workedLabel } from "@/lib/activity-runs";
import { StatusActivityRow } from "@/components/StatusActivityRow";
import { CancelledTurnRow } from "./CancelledTurnRow";
import { ActivityRun } from "./ActivityRun";
import { TurnNarrationRun } from "./TurnNarrationRun";
import { BubbleEditor } from "./BubbleEditor";
import { ReplyBlocks } from "./ReplyBlocks";
import { webhookMessageView } from "@/lib/webhook-message";
import { routineMessageView } from "@/lib/routine-message";
import { splitTranscriptAttachments } from "@/lib/composer-attachments";
import { useComposerDockPad } from "@/lib/composer-dock";
import { ChatBackdrop, GlassBar, GlassScrollFrame } from "./GlassScrollFrame";
import { PagePaneContext } from "./app/PageTools";
import { useTranscriptViewport } from "@/hooks/use-transcript-viewport"; import { useAwaitingTurn } from "@/hooks/use-awaiting-turn"; import { staysInView } from "../../shared/person-wait";
import { useUnreadDivider } from "@/hooks/use-unread-divider"; import { useTabsFrameOnRoot } from "@/hooks/use-tabs-frame-on-root";
import { NewMessagesDivider } from "./NewMessagesDivider";
import { unreadMessageIds } from "@/lib/unread-divider"; import { UnreadContextOverlay } from "./UnreadContextOverlay";
import { addCitationToDraft, useReplyDraft } from "@/lib/drafts";
import { botLineText, localDay, transcriptLookups, type TranscriptLookups } from "@/lib/transcript-derivations"; import { DaySeparator, TranscriptStart } from "./DaySeparator"; import { MediaRow } from "./MediaCard"; import { workingFileStrips } from "@/lib/media-card"; import { TranscriptImageQueueProvider } from "./TranscriptImageQueue";
import { splitTranscriptCitations, type CitationAttachment } from "@/lib/citations";
import { EmptyChat } from "./ChatEmptyState"; import { ChatWelcomeHead, ChatWelcomeStarters, NO_ROWS, useChatWelcome, WELCOME_DOCK } from "./ChatWelcome";
import { PinnedMessagesMenu, pinnedPreview } from "./PinnedMessagesMenu";
import { highlightCitationSource } from "@/lib/citations-dom";
import { useCanWriteIn, useSpeakerViewer } from "@/lib/cloud-guest";
import { formattedReplyWidth, isFormattedReply, splitReplyBlocks } from "@/lib/formatted-reply";
import { otherSpeaker } from "@/lib/own-profile"; import { useSharedRun } from "./SharedQueueLine";
import { latestFailure, latestReply, type TranscriptSnapshot } from "@/lib/transcript-announcer"; import { transcriptRowKeys } from "@/lib/transcript-row-keys";
import { pendingApprovals } from "./PendingApproval";
import { TranscriptAnnouncer } from "./TranscriptAnnouncer";
import { StepDetailsContext } from "@/lib/transcript-follow";
import { JumpToLatestButton } from "./JumpToLatestButton";
import { BOT_BUBBLE_FINISH, isBotTextRow, joinedCorners, needsStamp, quietRow, simpleRowLayout, SIMPLE_BOT_BUBBLE, SIMPLE_BUBBLE_MAX, SIMPLE_BUBBLE_TEXT, SIMPLE_STACKED, SIMPLE_USER_BUBBLE, type BubbleJoin } from "./chat-bubble";
import { ThreadGoals } from "./ThreadGoals";
import { useThreadAccess } from "./TeamSideSwitch";
import { CornerMark } from "./StatusMark";
type EditSession = { id: string; draft: RefObject<string | null>; initial?: string };

function editableRequest(message: Message, viewer: string | null): boolean {
  return message.role === "user" && message.kind === "text" && !message.id.startsWith("optimistic-")
    && !message.automated && !message.automation && !message.fromApp && !message.reaction && !message.queued && !peerLine(message)
    && !webhookMessageView(message.text ?? "") && !routineMessageView(message.text ?? "")
    && (!message.sender?.id || message.sender.id === viewer);
}


export { ErrorRow, FailedTurnRow, MessageBoundary };

const Bubble = memo(function Bubble({
  message: row,
  emerging = false,
  eagerAttachments = false,
  joinAbove = false,
  joinBelow = false,
  timeBelow = false,
  workedFor,
  editing,
  pinned,
  versions,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onRegenerate,
  replyTarget,
  onReply,
  forked = false, earlierRound, fileGroup,
}: {
  message: Message;
  /** A conversation was forked from this message. */
  forked?: boolean; /** Check before done sent this answer back for fixing in this round: it shows as one line until opened. */ earlierRound?: number; /** The files-only lines this one draws as one card, itself first. */ fileGroup?: readonly Message[];
  emerging?: boolean;
  eagerAttachments?: boolean;
  /** Simple mode: this bubble meets the one above (or below) in its sender's group. */
  joinAbove?: boolean;
  joinBelow?: boolean;
  timeBelow?: boolean;
  /** Simple mode: how long the turn this answer ends took, for its tooltip. */
  workedFor?: number;
  editing?: EditSession;
  pinned?: boolean;
  versions?: readonly Message[];
  onStartEdit: (messageId: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (session: EditSession, text: string) => void;
  onRegenerate?: () => void;
  replyTarget?: Message;
  onReply: (message: Message) => void;
}) {
  const { botId, threadId, botName, voiceId, tts, localVoice, playbackRate, bots, mentionPeers, mentionPerson, focus, dispatch, onBranch, bubbleStyle, conversational, simple, canReact, openedAt, speakerViewer, phone } = useChatRows();
  const desktopAdvanced = !simple && !phone;
  const message = useLiveRow(threadId, row);
  const forkAction = !phone && message.kind === "text" && !message.id.startsWith("optimistic-")
    ? [{ ...forkMessageItem({ kind: "bot", ownerId: botId, threadId, messageId: message.id }, dispatch, false), disabledWhileBusy: true }] : [];
  const pin = pinned === undefined ? undefined : {
    pinned,
    onToggle: () => dispatch({ type: "updateTask", botId, threadId, patch: { pinnedMessageId: pinned ? "" : message.id } }),
  };
  const peer = peerLine(message) ?? peerRequest(message, botId);
  const user = message.role === "user" && !peer;
  const speaker = user ? otherSpeaker(message, speakerViewer ?? null) : null;
  const ownBubbleStyle = speaker ? undefined : bubbleStyle;
  // Only a message that arrives while the chat is open plays the entrance; decided once, so the server's copy of a send cannot replay it.
  const [expanded, setExpanded] = useState(false), [folded, setFolded] = useState(false), [entering] = useState(() => message.at >= openedAt);
  const focusedHere = focus?.messageId === message.id, focusedSearch = focusedHere && Boolean(focus.matchText);
  const [viewRaw, setViewRaw] = useState(false);
  const speech = useSpeech();
  const speaking = speech.messageId === message.id && speech.status !== "idle";
  const rawText = peer ? peer.body : botLineText(message);
  const text = user ? rawText : stripLeakedSystemHarnessMessages(rawText);
  const botMenu = useBotMessageMenu({
    text,
    botId, threadId,
    messageId: message.id,
    voiceId, playbackRate,
    tts,
    localVoice,
    canSpeak: message.kind === "text" && !peer,
    viewRaw,
    onToggleRaw: () => setViewRaw((raw) => !raw),
    onRegenerate,
    pin,
  });
  const attached = useMemo(() => splitMessageAttachments(message.attachments), [message.attachments]);
  const generatedPaths = attached.images;
  const linkedFiles = useMemo(
    () => user || isLiveReply(message) ? [] : [...attached.files, ...collectMessageFiles(text, [...attached.images, ...attached.files.map((file) => file.path)])],
    [user, text, attached, message.id],
  );
  const group = useMemo(
    () => !user && !isLiveReply(message) && text.trim() ? replyAttachmentGroup(text, message.attachments) : null,
    [user, text, message.attachments, message.id],
  );
  const voiceNotes = useMemo(
    () => message.attachments?.filter((attachment): attachment is VoiceNoteAttachment => attachment.kind === "audio") ?? [],
    [message.attachments],
  );
  const join: BubbleJoin = { above: joinAbove, below: joinBelow };
  const fullTime = new Date(message.at).toLocaleString(intlLocale()), stampTitle = workedFor === undefined ? fullTime : `${workedLabel(workedFor)} · ${fullTime}`;
  const reply = useReplySegments(conversational && !user && !peer && !viewRaw && !replyTarget && message.kind === "text", text, message.at, openedAt, message.id);
  const split = reply.segments.length > 1;
  const blocks = useMemo(() => simple && !user && !peer && !viewRaw && !split && text ? splitReplyBlocks(text, isLiveReply(message)) : null, [simple, user, peer, viewRaw, split, text, message.id]);
  const gallery = group && group.images.length + group.files.length > 0 && <AttachmentGallery images={group.images} files={group.files} originals={group.originals} message={{ threadId, messageId: message.id }} eager={eagerAttachments} beneath className={blocks ? "mt-0 w-full" : undefined} />;
  const tabled = Boolean(blocks && (gallery || blocks.some((block) => block.kind !== "prose")));
  const formatted = !simple && !user && !split && isFormattedReply(text);
  const webhookView = user ? webhookMessageView(text) : null;
  const routineView = user && !webhookView ? routineMessageView(text) : null, shownText = routineView?.prompt ?? text;
  const cited = user && !webhookView ? splitTranscriptCitations(shownText) : null;
  const attachments = user && !webhookView ? splitTranscriptAttachments(cited?.display ?? shownText) : null;
  const visibleText = webhookView?.task ?? attachments?.display ?? shownText;
  const hasAttachments = Boolean(cited?.citations.length || (attachments && (attachments.images.length || attachments.files.length)));
  const attachmentsOnly = !webhookView && !replyTarget && !visibleText.trim() &&
    (user ? hasAttachments : generatedPaths.length + linkedFiles.length > 0);
  const textId = useId();
  const [overflowing, setOverflowing] = useState(false);
  const measureText = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const measure = () => setOverflowing(el.scrollHeight > 8 * parseFloat(getComputedStyle(el).lineHeight) + 0.5);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleText]);
  const collapsible = user && !webhookView && (desktopAdvanced ? overflowing : visibleText.length > 600 || visibleText.split("\n").length > 8);
  useLayoutEffect(() => {
    setFolded(false);
    if ((focusedSearch && (collapsible || peer)) || (focusedHere && earlierRound !== undefined)) setExpanded(true);
  }, [focusedSearch, focusedHere, collapsible, Boolean(peer), earlierRound, focus?.nonce]);

  const editable = desktopAdvanced ? canReact && editableRequest(message, speakerViewer ?? null)
    : user && !speaker && message.kind === "text" && !webhookView && !hasAttachments && !message.id.startsWith("optimistic-");
  if (editing && editable && (!desktopAdvanced || !use(ChatBusyContext))) {
    return (
      <div className="flex w-full justify-end">
        <BubbleEditor initial={editing.initial ?? message.text ?? ""} editDraft={desktopAdvanced ? editing.draft : undefined} bubbleStyle={bubbleStyle} onCancel={onCancelEdit} onSubmit={(edited) => onSubmitEdit(editing, edited)} />
      </div>
    );
  }

  // A long request from another bot is one line until opened.
  const peerLong = peer ? peerPreview(text) : null;
  if (peer && peerLong && !expanded && (!focusedSearch || folded)) return <div {...{ [MESSAGE_ROW]: "" }} className="group flex w-full flex-col items-start"><PeerLabel peer={peer} bots={bots} /><PeerCompactRow preview={peerLong} onOpen={() => setExpanded(true)} /></div>; if (earlierRound && !expanded) return <div {...{ [MESSAGE_ROW]: "" }} className="group flex w-full flex-col items-start"><PeerCompactRow label={t("chat.checkWork.earlierAnswer", { round: earlierRound })} preview={flatPreview(text)} testId="earlier-answer" onOpen={() => setExpanded(true)} /></div>;
  const forks = user && versions ? versions : [message];
  const versionIndex = forks.findIndex((v) => v.id === message.id);
  const switchTo = (v: Message) => {
    if (!v.id.startsWith("optimistic-")) dispatch({ type: "switchBranch", botId, threadId, messageId: v.id });
  };
  const timestamp = timeBelow && <span data-message-time title={stampTitle} className="mt-0.5 px-1 text-[12px] font-medium leading-4 tabular-nums whitespace-nowrap text-ink-tertiary">{formatTime(message.at)}</span>;
  const botActions = !user && (
    <MessageActions side="bot" forceOpen={viewRaw || speaking} menu={simple ? [...replyAndCopy(() => onReply(message), text, message.id), ...botMenu, ...forkAction] : [...botMenu, ...forkAction]} contextItems={simple ? undefined : replyAndCopy(() => onReply(message), text, message.id)}>
      {!simple && <ReplyAction onReply={() => onReply(message)} />}
      {canReact && !peer && <ReactAction threadId={threadId} message={message} />}
      {!simple && text && <CopyButton text={text} className={messageActionClass} />}
      {text && viewRaw && <RawToggleAction active onToggle={() => setViewRaw(false)} className={messageActionClass} />}
      {text && (speaking || (message.kind === "text" && !peer && speakReady(tts, voiceId, localVoice))) && <SpeakButton text={text} botId={botId} messageId={message.id} voiceId={voiceId} playbackRate={playbackRate} tts={tts} localVoice={localVoice} className={cn(messageActionClass, speaking && "text-accent")} />}
    </MessageActions>
  );

  return (
    <div {...{ [MESSAGE_ROW]: "" }} data-look={user ? "message-user" : "message-bot"} className={cn("group flex w-full flex-col has-[[data-shown=true]]:relative has-[[data-shown=true]]:z-20", user ? cn(entering && "animate-msg-in", "items-end") : "items-start", simple && join?.above && SIMPLE_STACKED)}>
      {message.relay ? <RelayLabel message={message} /> : peer && <PeerLabel peer={peer} bots={bots} />}
      {speaker && <div className="mb-0.5 px-1 text-right text-[13px] [overflow-wrap:anywhere] font-semibold text-ink-secondary">{speaker}</div>}
      {routineView && <div data-routine-label className="mb-0.5 px-1 text-right text-[11px] [overflow-wrap:anywhere] text-ink-tertiary"><bdi dir="auto">{t("routines.kind.routine")} · {routineView.name}</bdi></div>}
      <div data-chat-actions={desktopAdvanced ? formatted ? "below" : "inline" : undefined} className={cn("relative flex w-full items-center gap-1.5", !desktopAdvanced && "has-[[data-force-open]]:max-md:pb-9 has-[[data-force-open]]:touch:pb-9", user ? "justify-end" : "justify-start")}>
        {user && (
          <MessageActions
            side="user" contextItems={simple ? undefined : replyAndCopy(() => onReply(message), visibleText, message.id)}
            menu={[
              ...(simple ? replyAndCopy(() => onReply(message), visibleText, message.id) : []),
              ...userMessageMenu({
                messageId: message.id, save: botMenu.filter((item) => item.key === TEAM_MEMORY_ITEM),
                onEdit: editable
                  ? () => onStartEdit(message.id) : undefined,
                pin,
              }),
              ...forkAction,
            ]}
          >
            {!simple && <ReplyAction onReply={() => onReply(message)} />}
            {!simple && Boolean(visibleText.trim()) && <CopyButton text={visibleText} className={messageActionClass} />}
          </MessageActions>
        )}
        <div
          data-chat-bubble={simple ? "simple" : ""} data-look={user ? "user-bubble" : "bot-bubble"}
          className={cn(
            tabled ? "w-full" : "w-fit",
            desktopAdvanced && "min-w-0",
            simple ? !tabled && SIMPLE_BUBBLE_MAX : "max-w-[min(var(--chat-bubble-max),var(--chat-bubble-pct))] rounded-2xl text-[15px] leading-relaxed",
            desktopAdvanced && "rounded-4xl",
            emerging && !streamedReply(message.id) && "turn-answer",
            user && webhookView
              ? cn("overflow-hidden border border-accent/25 bg-card text-ink", simple ? cn("rounded-[18px]", SIMPLE_BUBBLE_TEXT) : !desktopAdvanced && "shadow-[0_10px_30px_rgba(0,0,0,0.18)]")
              : attachmentsOnly || split || tabled
                ? cn("text-ink", simple && SIMPLE_BUBBLE_TEXT)
                : user
                  ? cn("whitespace-pre-wrap [overflow-wrap:anywhere] text-ink", simple ? SIMPLE_USER_BUBBLE : "bg-bubble-user px-4 py-2.5", ownBubbleStyle && "user-bubble-colored")
                  : formatted
                    ? cn(formattedReplyWidth(text), "px-1 text-ink")
                    : simple ? SIMPLE_BOT_BUBBLE : cn("bg-card px-4 py-2.5 text-ink", BOT_BUBBLE_FINISH),
            simple && join && !split && !attachmentsOnly && !tabled && joinedCorners(user ? "end" : "start", join),
          )}
          style={user && !webhookView && !attachmentsOnly ? ownBubbleStyle : undefined}
          title={stampTitle}
        >
          {replyTarget && (
            <div className="mb-2">
              <ReplyQuote
                message={replyTarget}
                fallbackName={botName}
                compact
                onJump={() =>
                  dispatch({ type: "focusMessage", threadId, messageId: replyTarget.id })
                }
              />
            </div>
          )}
          {user && webhookView ? (
            <div className={desktopAdvanced ? "max-w-[520px]" : "min-w-[300px] max-w-[520px]"}>
              <div className="flex items-center gap-2 border-b border-accent/15 bg-accent/[0.055] px-4 py-2.5 text-[12px] font-medium text-accent">
                <Webhook size={13} />
                <span>{webhookView.app ? t("chat.appTask", { source: webhookView.app }) : t("chat.webhookTask")}</span>
              </div>
              <div className="chat-text px-4 py-3 whitespace-pre-wrap">{webhookView.task}</div>
              {webhookView.payload && (
                <details className="border-t border-hairline/30 bg-inset/25 px-4 py-2.5 text-[12px] text-ink-secondary">
                  <summary className="cursor-pointer select-none hover:text-ink">{t("chat.viewPayload")}</summary>
                  <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-hairline/25 bg-black/25 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-secondary">{webhookView.payload}</pre>
                </details>
              )}
            </div>
          ) : user ? (
            <>
              {attachments && attachments.images.length + attachments.files.length > 0 && <AttachmentGallery images={attachments.images} files={attachments.files} message={{ threadId, messageId: message.id }} wholePictures={pickPictures(message.pointed)} eager={eagerAttachments} className={!visibleText ? "mb-0" : undefined} />}
              {visibleText && (
                <div
                  ref={desktopAdvanced ? measureText : undefined}
                  className={cn("chat-text", collapsible && !expanded && (desktopAdvanced
                    ? "max-h-[8lh] overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%_-_2lh),transparent)]"
                    : "max-h-40 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]"))}
                  id={desktopAdvanced ? textId : undefined}
                  data-citation-source={message.id}
                  data-citation-owner-type="bot"
                  data-citation-owner={botId}
                  data-citation-thread={threadId}
                >
                  <ThreadRefText text={visibleText} peers={mentionPeers} />
                </div>
              )}
              {cited && <SentCitations
                citations={cited.citations}
                onNavigate={async (citation: CitationAttachment) => {
                  if (citation.source.ownerType !== "bot" || !onBranch(citation.source.messageId)) return false;
                  dispatch({ type: "focusMessage", threadId, messageId: citation.source.messageId });
                  return highlightCitationSource(citation);
                }}
              />}
              {message.steered && (
                <div className="mt-1 text-[12px] leading-4 text-ink-tertiary">
                  {t("chat.sentMidTurn")}
                </div>
              )}
              {message.quickModel && <QuickModelNote model={message.quickModel} />}
              <UserLineNote message={message} />
              {collapsible && (
                <button type="button" data-transcript-toggle={desktopAdvanced ? "" : undefined}
                  aria-expanded={expanded} aria-controls={desktopAdvanced ? textId : undefined}
                  onClick={() => setExpanded(!expanded)} className="mt-1 text-[13px] text-ink-secondary hover:text-ink">
                  {t(expanded ? "chat.showLess" : "chat.showFull")}
                </button>
              )}
            </>
          ) : (
            <MessageBoundary key={viewRaw ? "raw" : "rendered"} fallbackText={text || t("chat.generatedImage")}>
              {voiceNotes.length > 0 && (
                <div className={cn("flex flex-col", (text || generatedPaths.length > 0 || linkedFiles.length > 0) && "mb-2")}>
                  {voiceNotes.map((note) => (
                    <VoiceNoteBubble key={note.path} attachment={note} playbackRate={playbackRate} />
                  ))}
                </div>
              )}
              {fileGroup ? <AttachedFilesCard focus={desktopAdvanced ? focus : undefined} threadId={threadId} messages={fileGroup} eager={eagerAttachments} /> : !group && generatedPaths.length + linkedFiles.length > 0 && <AttachmentGallery images={generatedPaths} files={linkedFiles} originals={attached.originals} message={{ threadId, messageId: message.id }} className={text ? undefined : "mb-0"} eager={eagerAttachments} />}
              {split ? (
                <ConversationalReply simple={simple} join={join} segments={reply.segments} firstNew={reply.firstNew} citation={{ messageId: message.id, botId, threadId }}
                  renderSegment={(segment, start) => <ChatMarkdown text={segment} sourceStart={start} mentionPeers={mentionPeers} mentionPerson={mentionPerson} message={{ threadId, messageId: message.id }} delivered={group?.delivered} originals={group?.originals} />} />
              ) : tabled && blocks ? (
                <ReplyBlocks blocks={blocks} join={join} tray={botActions} after={gallery} citation={{ messageId: message.id, ownerType: "bot", ownerId: botId, threadId }}
                  render={(block, start) => <ChatMarkdown text={block} sourceStart={start} mentionPeers={mentionPeers} mentionPerson={mentionPerson} message={{ threadId, messageId: message.id }} delivered={group?.delivered} originals={group?.originals} />} />
              ) : viewRaw && text ? (
                <div data-citation-source={message.id} data-citation-owner-type="bot" data-citation-owner={botId} data-citation-thread={threadId}><RawMarkdownView text={text} /></div>
              ) : text ? (
                <div data-citation-source={message.id} data-citation-owner-type="bot" data-citation-owner={botId} data-citation-thread={threadId}><ChatMarkdown text={text} mentionPeers={mentionPeers} mentionPerson={mentionPerson} message={{ threadId, messageId: message.id }} delivered={group?.delivered} originals={group?.originals} /></div>
              ) : null}
              {!tabled && gallery}
            </MessageBoundary>
          )}
        </div>
        {!tabled && botActions}
        {desktopAdvanced && timestamp}
        {!timeBelow && <span
          className={cn(
            "self-end pb-1 text-[12px] font-medium leading-4 tabular-nums whitespace-nowrap text-ink-tertiary opacity-0 transition-opacity motion-reduce:transition-none group-hover:opacity-100 touch:hidden",
            user ? "order-first me-2" : "ms-2",
          )}
        >
          {formatTime(message.at)}
        </span>}
      </div>
      {Boolean(message.reactions?.length) && <ReactionChips threadId={threadId} message={message} bots={bots} align={user ? "end" : "start"} canReact={canReact} />}
      {!desktopAdvanced && timestamp}
      {peer && expanded && peerLong && <PeerOpenedActions peer={peer} bots={bots} botId={botId} botName={botName} onFold={() => { setExpanded(false); setFolded(true); }} />}{earlierRound !== undefined && expanded && <button type="button" onClick={() => setExpanded(false)} className="mt-1 pl-0.5 text-[13px] text-ink-secondary hover:text-ink">{t("chat.showLess")}</button>}
      {forked && <ForkLinks kind="bot" ownerId={botId} threadId={threadId} messageId={message.id} phone={phone} />}
      {forks.length > 1 && <VersionSwitch versions={forks} index={versionIndex} onSwitch={switchTo} />}
    </div>
  );
});

const MessagesList = memo(function MessagesList({
  messages: saved, drawFrom, atEnd,
  transcript,
  pinnedSignInIds = NO_PINNED_SIGN_INS,
  lookups,
  place,
  canPin,
  pinnedMessageId,
  today,
  edit,
  lastBotTextId,
  emergingId,
  canRetryLast, redo,
  engine,
  unreadDividerId,
  unreadDividerFading,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onRegenerate,
  onReply,
}: {
  messages: Message[];
  /** The oldest row this commit draws; the rows above it keep their places for the next. */
  drawFrom?: string;
  atEnd: boolean;
  transcript: Message[];
  pinnedSignInIds?: ReadonlySet<string>;
  lookups: TranscriptLookups;
  place: EffectivePlace;
  canPin: boolean;
  pinnedMessageId?: string;
  today: number;
  edit: EditSession | null;
  lastBotTextId: string | undefined;
  emergingId?: string | null;
  canRetryLast: boolean; redo: RedoStep | undefined;
  engine: InstanceInfo | undefined;
  unreadDividerId: string | null;
  unreadDividerFading: boolean;
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (session: EditSession, text: string) => void;
  onRegenerate: () => void;
  onReply: (message: Message) => void;
}) {
  const { botId, threadId, botName, botColor, bots, hasMore, focus, showToolCalls, locale, dispatch, canReact, simple = false, phone } = useChatRows(), busy = use(ChatBusyContext);
  const desktopAdvanced = !simple && !phone;
  const messages = useLiveTranscriptLayout(threadId, saved, transcript, atEnd), forked = useForkedMessages("bot", botId, threadId), subagentsFor = useSubagentsFor(transcript);
  const chatFiles = useChatFileContext(botId, threadId);
  const items = useMemo(() => groupTranscript(messages, simple), [messages, simple, locale]), earlier = useMemo(() => earlierAnswers(messages), [messages]);
  const drawnFrom = useMemo(() => drawFrom ? Math.max(0, itemIndexOf(items, drawFrom)) : 0, [items, drawFrom]);
  const newestMessageId = messages.at(-1)?.id, rowKeys = useMemo(() => transcriptRowKeys(messages), [messages]), strips = useMemo(() => workingFileStrips(messages), [messages]);
  let newestUserMessageId: string | undefined;
  for (let i = messages.length - 1; i >= 0 && !newestUserMessageId; i--) {
    if (messages[i]!.role === "user") newestUserMessageId = messages[i]!.id;
  }
  const latestFrom = newestUserMessageId ? itemIndexOf(items, newestUserMessageId) : -1;
  const focusedId = focus && !focus.consumed ? focus.messageId : null;
  const unreadIds = useMemo(() => unreadMessageIds(messages, unreadDividerId), [messages, unreadDividerId]);
  let dividerPlaced = false;
  let lastDrawn: Message | undefined;
  const rowLayout = useMemo(() => simpleRowLayout(items, { botId, showToolCalls, unreadIds }), [items, unreadIds, showToolCalls, botId]), layout = simple ? rowLayout : null;
  const durations = useMemo(() => simple ? turnDurations(messages) : null, [messages, simple]), planRetry = usePlanRetry(transcript, canRetryLast ? lookups.retryableId : undefined, onRegenerate);
  const stepChip = useCallback((step: Message) => <div key={step.id} className="contents" data-mid={step.id}>
    {step.kind === "text" ? <ChatMarkdown text={step.text ?? ""} message={{ threadId, messageId: step.id }} />
      : <ActivityChip message={step} place={place} subagents={subagentsFor(step)} />}
  </div>, [place, subagentsFor, threadId]);
  const dividerAbove = (rows: readonly Message[]) => {
    if (!unreadIds || dividerPlaced || !rows.some((row) => unreadIds.has(row.id))) return null;
    dividerPlaced = true;
    return <NewMessagesDivider fading={unreadDividerFading} />;
  };
  const rows = (
    <PeerMessagesContext value={transcript}><PlanRetryContext value={planRetry.value}>
      {items.map((item, i) => {
        const previous = items[i - 1];
        const prev = previous && (previous.kind === "message" ? previous.message : previous.messages.at(-1));
        const first = item.kind === "message" ? item.message : item.messages[0];
        const before = desktopAdvanced ? lastDrawn : prev;
        const divider = dividerAbove(item.kind === "message" ? [item.message] : item.messages);
        if (i < drawnFrom) return null;
        if (item.kind === "turn" || item.kind === "run") {
          const steps = showToolCalls ? item.messages : item.messages.filter((m) => m.kind === "text");
          if (!steps.length) return divider && <div key={item.id} className="contents">{divider}</div>;
          const head = desktopAdvanced ? steps[0]! : first;
          lastDrawn = steps.at(-1);
          const forceOpen = steps.some((step) => step.id === focusedId);
          return (
            <div key={item.id} className="contents" data-earlier={i < latestFrom ? "" : undefined}>
              {needsStamp(before, head, simple) && <DaySeparator at={head.at} today={today} simple={simple} dateOnly={desktopAdvanced} />}
              {divider}
              {item.kind === "turn"
                ? <TurnNarrationRun label={item.label} elapsed={item.elapsed} title={t("chat.run.showSteps")} forceOpen={forceOpen} steps={steps} step={stepChip} />
                : <ActivityRun messages={item.messages} forceOpen={forceOpen}>{item.messages.map(stepChip)}</ActivityRun>}
            </div>
          );
        }
        const m = item.kind === "files" ? item.messages[0]! : item.message;
        const row = (() => {
          if (isCancelledTranscriptRow(m)) { if (planRetry.stopped.has(m.id)) return null;
            return (
              <CancelledTurnRow
                onRetry={m.id === lookups.retryableId && canRetryLast ? onRegenerate : undefined} name={m.tool?.name} stoppedBy={m.stoppedBy}
              />
            );
          }
          switch (richRowKind(m)) {
            case "secret":
              return m.secret ? <SecretRequestCard botId={botId} botName={botName} color={botColor} threadId={threadId} message={m} /> : null;
            case "signin":
              return m.signIn && !pinnedSignInIds.has(m.id) ? <SignInRequestCard botId={botId} botName={botName} color={botColor} threadId={threadId} message={m} /> : null;
            case "connector":
              return m.connector ? <ConnectorCard botId={botId} color={botColor} threadId={threadId} message={m} /> : null;
            case "options":
              return optionsCardRow({ message: m, transcript, botId, botName, botColor: bots.find((one) => one.id === m.inbox?.from.botId)?.color ?? botColor, threadId, asker: bots.find((one) => one.id === (m.inbox?.from.botId ?? botId)) });
            case "widget":
            case "app":
              return <RichMessageRow botId={botId} botName={botName} threadId={threadId} message={m} />;
            case "routine.run":
              return <RoutineRunRow message={m} botId={botId} />;
            case "call":
              return m.call ? <CallRecordRow message={m} transcript={transcript} botName={botName} threadId={threadId} busy={busy} hasMore={hasMore} /> : null;
            case "activity": {
              if (m.dataResult) return <DataResultChip message={m} />;
              if (isStatusActivity(m)) return <StatusActivityRow message={m} />;
              if (m.tool && failedTurnCause(m.tool.name) !== null) {
                return (
                  <FailedTurnRow desktopAdvanced={desktopAdvanced}
                    tool={m.tool} messageAt={m.at} quiet={m.id !== lookups.retryableId}
                    engine={engine}
                    botId={botId}
                    threadId={threadId}
                    onRetry={m.id === lookups.retryableId && canRetryLast ? onRegenerate : undefined}
                  />
                );
              }
              if (!showToolCalls && !m.comm && !m.threadRef && !m.relay && !m.handoffRefused && !m.checkBack && !m.dataResult && !isPlanStep(m)) return null;
              return <ActivityChip message={m} place={place} subagents={subagentsFor(m)} />;
            }
            case "digest": case "subagent":
              return showToolCalls && m.kind === "digest" ? <DigestChip message={m} canPutBack={canReact} onRedo={canRetryLast && redo && m.turnId === redo.turnId ? redo.run : undefined} /> : null;
            case "todo": return <TodoCard message={m} />; case "compaction":
              return <CompactionChip message={m} onNewChat={m.id === lookups.newChatHintId && canReact ? () => dispatch({ type: "newTask", botId }) : undefined} />;
            case "screen":
              return <ScreenFrame threadId={threadId} message={m} />;
            default: {
              if (m.media) return <MediaRow message={m} strips={strips} threadId={threadId} />; if (m.publishedPage || m.template) return m.template ? <LazyTemplateChatCard message={m} botId={botId} threadId={threadId} /> : <PublishedPageCard message={m} />;
              const note = automationNoteRow(m, transcript);
              if (note) return note;
              const peer = peerLine(m) ?? peerRequest(m, botId);
              const user = m.role === "user" && !peer;
              if (!user && isPureLeakedSystemHarnessMessage(m.text) && !m.attachments?.length) return null;
              return teammateNamed(m, botId, bots, (
                <Bubble
                  message={desktopAdvanced ? localizedGreeting(m, transcript) : m}
                  emerging={m.id === emergingId}
                  eagerAttachments={m.id === newestMessageId || m.id === newestUserMessageId}
                  joinAbove={layout?.joins[i]?.above}
                  joinBelow={layout?.joins[i]?.below}
                  timeBelow={rowLayout.timeBelow[i]}
                  workedFor={durations?.get(m.id)}
                  editing={edit?.id === m.id ? edit : undefined}
                  pinned={canPin ? m.id === pinnedMessageId : undefined}
                  versions={lookups.editVersions(m)}
                  onStartEdit={onStartEdit}
                  onCancelEdit={onCancelEdit}
                  onSubmitEdit={onSubmitEdit}
                  onRegenerate={m.id === lastBotTextId && !m.automation && canRetryLast ? onRegenerate : undefined}
                  replyTarget={lookups.replyTarget(m)}
                  onReply={onReply} forked={forked.has(m.id)} earlierRound={earlier.get(m.id)} fileGroup={item.kind === "files" ? item.messages : undefined}
                />
              ));
            }
          }
        })();
        if (!row) return divider && <div key={rowKeys.get(m.id) ?? m.id} className="contents">{divider}</div>;
        lastDrawn = item.kind === "files" ? item.messages.at(-1) : m;
        const rowId = desktopAdvanced && item.kind === "files" && focus && item.messages.some((file) => file.id === focus.messageId) ? focus.messageId : m.id;
        return (
          <div key={rowKeys.get(m.id) ?? m.id} className="contents" data-mid={rowId} data-tuck={layout?.tucks[i] ? "" : undefined} data-earlier={i < latestFrom ? "" : undefined}>
            {needsStamp(before, m, simple) && <DaySeparator at={m.at} today={today} simple={simple} dateOnly={desktopAdvanced} />}
            {divider}
            {m.automation && prev?.automation?.runId !== m.automation.runId && <AutomationCaption message={m} line={m.automation} botId={botId} />}{m.inbox && <InboxCaption message={m} />}
            <StreamingReplyContext value={isLiveReply(m)}>{m.automation && m.kind === "text" ? <CardReport message={m}>{row}</CardReport> : row}</StreamingReplyContext>{m.role === "bot" && m.kind === "text" && <PublishedSiteCards message={m} />}{m.inbox?.answers && <InboxAnswers message={m} />}{m.inbox && <InboxCardSlot threadId={threadId} messageId={m.id} />}{m.setupOffer && <SetupOffer botId={botId} threadId={threadId} message={m} transcript={transcript} />}{m.savedSteps && <SavedStepsChip botId={botId} message={m} />}
          </div>
        );
      })}
    </PlanRetryContext></PeerMessagesContext>
  );
  return <WorkspaceFileContext value={chatFiles}>{rows}</WorkspaceFileContext>;
});

/** Files a chat names are looked up for its thread; the knowledge-base steward names its pages from the base's root. */
function useChatFileContext(botId: string, threadId: string): WorkspaceFileContextValue {
  const [root, setRoot] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setRoot(null);
    if (!isPlaceId(botId)) void fetchKbStatus().then((status) => { if (live && status.steward === botId) setRoot(status.root); }, () => {});
    return () => { live = false; };
  }, [botId]);
  return useMemo(() => ({ cwd: root, threadId }), [root, threadId]);
}

export const ChatView = memo(function ChatView({ bot: profile, opening, inForkPanel = false, threadsPaneToggle, panelBeside }: { bot: Bot; opening?: "holding" | "target"; inForkPanel?: boolean; threadsPaneToggle?: ReactNode; panelBeside?: boolean }) {
  const bot = useMemo(() => currentTaskBot(profile), [profile]);
  const { bot: listed, side, readOnly } = useThreadAccess(bot);
  const headerBot = side && bot.switchingTo && !listed.tasks?.some(task => task.threadId === bot.threadId)
    ? { ...listed, threadId: bot.switchingTo, awaitingThreadSnapshot: true }
    : listed;
  const state = useStoreSelector((s) => ({ computerStart: s.computerStarts[profile.id], mascotMotion: s.mascotMotion?.botId === profile.id ? s.mascotMotion : null, instances: s.instances, config: s.config, focusMessage: s.focusMessage, forkPanelOpen: s.forkPanel !== null, settingsOpen: s.settingsOpen, computerOpen: s.computerOpen, error: s.error, notice: s.notice }), sameFields), dispatch = useStoreDispatch(), store = useStoreRef();
  const showThreads = useShowThreads();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const { dragProps: headerDragProps, noDragStyle: headerNoDragStyle } = useCaptionChrome();
  const composerDockRef = useRef<HTMLDivElement>(null);
  const composerDock = useComposerDockPad(composerDockRef);
  // An opened page fills the messages area, between the header and the message box, which stays usable.
  const [pagePane, setPagePane] = useState<HTMLDivElement | null>(null);
  const advanced = useAdvancedMode(), activity = useChatActivity(), skillBurger = useFeature("skillBurger");
  const phone = useMediaQuery(PHONE_LAYOUT);
  const phoneMenu = phone && !remoteClient;
  const desktopAdvanced = advanced && !phone;
  const loading = desktopAdvanced && Boolean(bot.awaitingThreadSnapshot);
  const switching = desktopAdvanced && (Boolean(opening) || loading || (bot.switchingTo !== undefined && bot.switchingTo !== bot.threadId));
  const frozen = loading || (switching && opening !== "target");
  const holdingOtherBot = useStoreSelector(s => opening === "holding" && bot.id !== s.selectedId);
  const progressStale = useStoreSelector((s) => desktopAdvanced && s.progressStale);
  const people = useTeamPeople();
  const simpleHead = !advanced && !remoteClient, headTabs = useThreadTabsShown() && !inForkPanel; useTabsFrameOnRoot(headTabs ? (simpleHead ? "simple" : "advanced") : undefined); const memoryAlert = useMemoryLimitLabel(bot.id, Boolean(bot.busy), state.settingsOpen);
  const canWrite = useCanWriteIn(bot.threadId, bot.yourAccess), mayWrite = canWrite !== false;
  const canPin = !remoteClient && !switching && (!desktopAdvanced || (mayWrite && bot.yourAccess !== "view"));

  const computerStarting = !progressStale && computerStartLine(state.computerStart, bot.name); useScreensWhile(Boolean(computerStarting));
  const mascotMotion = state.mascotMotion;
  const [findOpen, setFindOpen] = useState(false);
  const { replyTo, selectReply, clearReply, consumeReply, restoreReply } = useReplyDraft(
    bot.threadId,
    `bot:${bot.id}:${bot.threadId}`,
    bot.messages,
  );
  useEffect(() => setFindOpen(false), [bot.threadId]);
  useChatFindRequests(bot.threadId, findOpen, setFindOpen);
  useChatFindShortcut(inForkPanel, state.forkPanelOpen, setFindOpen);

  const { messages: allMessages, activeLeafId } = bot;
  const showToolCalls = useToolCalls(), routines = !advanced || activity.routines;
  const messages = useMemo(() => visibleMessages({ messages: allMessages, activeLeafId }), [allMessages, activeLeafId]), chatMessages = useMemo(() => chatActivityMessages(messages, routines, showToolCalls, bot.pinnedMessageId), [routines, showToolCalls, messages, bot.pinnedMessageId]);
  const pinnedSignIns = useMemo(() => messages.filter(isPinnedSignIn).map((m) => ({ message: m, botId: bot.id, botName: bot.name, color: bot.color, threadId: bot.threadId })), [messages, bot.id, bot.name, bot.color, bot.threadId]);
  const pinnedSignInIds = useMemo(() => new Set(pinnedSignIns.map((card) => card.message.id)), [pinnedSignIns]);
  const lookups = useMemo(() => transcriptLookups(allMessages, messages), [allMessages, messages]);
  const liveTools = useLiveToolIds(messages, bot);

  const viewport = useTranscriptViewport({
    desktopAdvanced, pinnedSignInIds, opening: opening === "target",
    ownerId: bot.id,
    threadId: bot.threadId,
    messages: chatMessages,
    pinOn: [bot.busy, composerDock.pad],
    hasMore: bot.hasMore, rests: staysInView,
  });

  const { scrollRef, transcriptRef, transcriptKey, following, showJumpToLatest, atLatest, windowedMessages, drawFrom, laterCount, showLater, jumpToLatest, scrollHandlers } = viewport;
  const { answered: lastUserMessage, typed: lastTypedMessage } = useMemo(() => lastRequests(messages), [messages]);
  const lastBotTextId = useMemo(
    () => regenerateTarget(messages, bot.id, desktopAdvanced ? lastUserMessage?.id : undefined),
    [messages, bot.id, desktopAdvanced, lastUserMessage],
  );
  const unreadDivider = useUnreadDivider({ threadId: bot.threadId, messages: chatMessages, following });

  const bots = useStoreSelector((s) => s.bots, sameDrawnBots);
  const teammates = useTeammates(); const mentionPeers = useMemo(() => [...bots.filter((peer) => peer.id !== bot.id), ...teammates.peers], [bots, bot.id, teammates]);
  const focus = state.focusMessage?.threadId === bot.threadId ? state.focusMessage : null;
  const tts = state.config?.tts;
  const localVoice = localSystemVoiceActive();
  const locale = activeLocale();
  const busy = Boolean(bot.busy);
  const stoppedAt = useStoppedAt(bot.threadId);
  const openedAt = useThreadOpenedAt(bot.threadId);
  // A beat the store still holds after it played is no beat: the face neither keeps moving nor replays it when a turn starts.
  const headerBeat = useMotionBeat(mascotMotion?.kind, mascotMotion?.nonce ?? 0), headerMotion = (headerBeat && mascotMotion?.kind) || "none";
  const headerAnimated = !progressStale && (headerBeat || busy);
  const branch = useRef(messages); branch.current = messages;
  const onBranch = useCallback((messageId: string) => branch.current.some((m) => m.id === messageId), []);
  const colorMine = useColorUserBubbles();
  // Simple mode draws your bubble in one flat tone of the bot's colour.
  const bubbleStyle = useMemo(() => (colorMine ? userBubbleStyle(bot.color) : undefined), [colorMine, bot.color]);
  const hasMore = Boolean(bot.hasMore);
  const speakerViewer = useSpeakerViewer();
  const rows = useMemo<ChatRows>(
    () => ({ botId: bot.id, threadId: bot.threadId, botName: bot.name, botColor: bot.color, voiceId: bot.voice, tts, localVoice, playbackRate: bot.voicePlaybackRate ?? tts?.playbackRate ?? 1, hasMore, bots, mentionPeers, mentionPerson: { profileName: state.config?.profile?.name }, focus, showToolCalls, locale, dispatch, onBranch, bubbleStyle, conversational: isConversational(bot.replyStyle), simple: !advanced, canReact: mayWrite, openedAt, speakerViewer, phone }),
    [bot.id, bot.threadId, bot.name, bot.color, bot.voice, bot.voicePlaybackRate, tts, localVoice, hasMore, bots, mentionPeers, state.config?.profile?.name, focus, showToolCalls, locale, dispatch, onBranch, bubbleStyle, bot.replyStyle, advanced, mayWrite, openedAt, speakerViewer, phone],
  );
  const currentTask = bot.tasks?.find((task) => task.threadId === bot.threadId), place = effectivePlace(bot, currentTask), team = state.config?.team, privateChat = Boolean(team) && (currentTask?.private === true || isNewChatThread(bot.threadId) || (ownChatStarted(bot.threadId) && !currentTask?.shared)), ownHelper = Boolean(team) && !privateChat && Boolean(bot.defaultBot?.person), sharedChat = Boolean(team) && !privateChat && !ownHelper;

  const [edit, setEdit] = useState<EditSession | null>(null);
  const editAttempt = useRef(0);
  const cancelEdit = useCallback(() => {
    editAttempt.current++;
    setEdit(null);
  }, []);
  useLayoutEffect(cancelEdit, [transcriptKey, cancelEdit]);
  const startEdit = useCallback((id: string) => {
    editAttempt.current++;
    setEdit({ id, draft: createRef<string>() });
  }, []);
  const submitEdit = useCallback(
    (session: EditSession, text: string) => {
      const attempt = ++editAttempt.current;
      setEdit(null);
      dispatch({ type: "editMessage", botId: bot.id, threadId: bot.threadId, messageId: session.id, text,
        onError: () => {
          if (editAttempt.current === attempt) setEdit(desktopAdvanced ? session : { ...session, initial: text });
        } });
    },
    [bot.id, bot.threadId, desktopAdvanced, dispatch],
  );
  const canEditLast = useMemo(() => {
    if (!lastTypedMessage || busy || switching) return false;
    if (desktopAdvanced) return mayWrite && editableRequest(lastTypedMessage, speakerViewer);
    if (lastTypedMessage.id.startsWith("optimistic-")) return false;
    const cited = splitTranscriptCitations(lastTypedMessage.text ?? "");
    const attached = splitTranscriptAttachments(cited.display);
    return !cited.citations.length && !attached.images.length && !attached.files.length;
  }, [lastTypedMessage, busy, switching, desktopAdvanced, mayWrite, speakerViewer]);
  const editLast = () => {
    if (!lastTypedMessage) return;
    if (desktopAdvanced && !transcriptRef.current?.querySelector(`[data-mid="${CSS.escape(lastTypedMessage.id)}"]`)) {
      dispatch({ type: "focusMessage", threadId: bot.threadId, messageId: lastTypedMessage.id });
    }
    startEdit(lastTypedMessage.id);
  };

  const lastMessage = lastNonReceipt(messages);
  const live = useTurnLive(bot.threadId), now = useTurnNow(bot, messages, lastMessage, live, advanced), awaiting = useAwaitingTurn(bot.threadId, lastMessage, Boolean(bot.busy));
  const toolInFlight = (lastMessage?.kind === "activity" && lastMessage.tool?.ok === undefined) || Boolean(live.status && live.status.activity !== "thinking" && live.status.activity !== "reply");
  // The mascot and its status line show from the send and stay for the whole turn; only its end hides them, never a timer.
  const waiting = bot.busy ? bot.activity !== "waiting-on-you" && showWorkingDots(bot.busy, lastMessage, undefined, live.ended) : awaiting;
  const presenceKey = desktopAdvanced ? transcriptKey : bot.id;
  const wasWaiting = useRef(false);
  const [popping, setPopping] = useState<string | null>(null);
  const poppingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (poppingTimer.current) clearTimeout(poppingTimer.current);
  }, []);
  useLayoutEffect(() => {
    if (poppingTimer.current) clearTimeout(poppingTimer.current);
    poppingTimer.current = null;
    wasWaiting.current = false;
    setPopping(null);
  }, [presenceKey]);
  useEffect(() => {
    wasWaiting.current = waiting;
  }, [presenceKey, waiting]);
  useLayoutEffect(() => {
    if (lastMessage?.role !== "bot" || lastMessage.kind !== "text" || !wasWaiting.current) return;
    const messageId = lastMessage.id;
    if (poppingTimer.current) clearTimeout(poppingTimer.current);
    setPopping(messageId);
    poppingTimer.current = setTimeout(() => {
      poppingTimer.current = null;
      setPopping((current) => current === messageId ? null : current);
    }, 520);
  }, [presenceKey, lastMessage?.id, lastMessage?.role, lastMessage?.kind]);
  const teammatesWorking = !advanced && !bot.busy && Boolean(bot.waitingForTeammates);
  const presenceVisible = waiting || popping !== null || teammatesWorking, sharedRun = useSharedRun(bot, advanced);
  const lastShownRow = windowedMessages.findLast((message) => !quietRow(message, showToolCalls));
  const presenceUnderBubble = useHasLiveReply(bot.threadId) || Boolean(lastShownRow && isBotTextRow(lastShownRow, bot.id));
  const announcement = useMemo((): TranscriptSnapshot => {
    const approval = pendingApprovals(messages)[0];
    return {
      busy: Boolean(bot.busy),
      reply: latestReply(messages, () => bot.name),
      failure: latestFailure(messages, () => bot.name),
      approval: approval ? { id: approval.requestId, name: bot.name } : undefined,
    };
  }, [messages, bot.busy, bot.name]);
  const [busySince, setBusySince] = useState<number | null>(null);
  useEffect(() => {
    setBusySince(bot.busy ? bot.turnStartedAt ?? Date.now() : null);
  }, [bot.busy, bot.id, bot.threadId, bot.turnStartedAt]);

  const { regenerate, redo } = useRunAgain(messages, lastUserMessage, bot, dispatch);

  const currentLink = profile.tasks?.find((task) => task.threadId === bot.threadId)?.link;
  const threadLink = useMemo(() => mayWrite
    ? { link: currentLink, assign: (link: string | null) => dispatch({ type: "updateTask", botId: bot.id, threadId: bot.threadId, patch: { link } }) }
    : null, [mayWrite, currentLink, bot.id, bot.threadId, dispatch]);

  const routineRun = useThreadRoutineRun(bot.id, bot.threadId);
  // A run inside its own results conversation (a wait finishing in this chat) is no execution thread: no banner.
  const routineExecution = routineRun && (routineRun.resultsThreadId ?? routineRun.sourceThreadId) !== bot.threadId ? routineRun : undefined;
  const resultsThreadId = routineExecution?.resultsThreadId ?? routineExecution?.sourceThreadId;
  const canOpenResults = useStoreSelector((s) => Boolean(resultsThreadId) && [...s.bots, ...s.groups].some((owner) => owner.threadId === resultsThreadId || owner.tasks?.some((task) => task.threadId === resultsThreadId)));

  // Simple on desktop: one round monitor button beside the model (Watch while a screen is live, this toggle otherwise).
  const simpleDesktop = !advanced && !phone, welcome = useChatWelcome(bot, messages, simpleDesktop && mayWrite && !inForkPanel), headerFade = useHeaderFade(scrollRef, simpleDesktop && !inForkPanel, bot.threadId);
  const activityControls = advanced && !inForkPanel && <ChatActivityControls desktopAdvanced={desktopAdvanced} key={bot.threadId} activity={activity} botId={bot.id} style={headerNoDragStyle} />;
  const canRename = !desktopAdvanced || (mayWrite && bot.yourAccess !== "view"
    && (people ? mayRename(bot, people) : bot.yourAccess === "edit" || (!team && !bot.yourAccess)));
  const forkComputer = desktopAdvanced && inForkPanel;
  const computerOpen = state.computerOpen && !forkComputer && !(desktopAdvanced && state.forkPanelOpen);
  const computerLabel = t(forkComputer ? "chat.openForkComputer" : "chat.computer");
  const onComputer = (opener: HTMLElement, keyboard: boolean, computerView?: "browser" | "computer") => {
    if (switching) return;
    if (!computerOpen) rememberComputerPanelOpen({ botId: bot.id, opener, tabs: keyboard });
    if (forkComputer) return dispatch({ type: "switchTask", botId: bot.id, threadId: bot.threadId, openPanel: "computer", computerView });
    if (computerView) askComputerPanelView(bot.id, computerView);
    dispatch({ type: "toggleComputer" });
  };
  const screen = !phoneMenu && !computerOpen && liveScreenPlace(messages, liveTools, place);
  const watch = screen && <WatchScreenButton round={simpleDesktop} disabled={switching}
    onClick={event => onComputer(event.currentTarget, event.detail === 0, screen === "browser" ? "browser" : "computer")} />;
  const computerButton = !phoneMenu && <button
    data-tour="computer"
    disabled={switching}
    aria-pressed={desktopAdvanced ? computerOpen : undefined}
    onClick={(event) => onComputer(event.currentTarget, event.detail === 0)}
    className={cn(
      "relative",
      "flex size-9 items-center justify-center rounded-full", ELEVATED_FLOAT, ELEVATED_HOVER,
      computerOpen ? "text-accent" : "text-ink-secondary hover:text-ink",
    )}
    title={computerLabel} aria-label={busy && place === "browser" ? `${computerLabel}, ${t("place.live")}` : computerLabel}
  >
    <Monitor size={16} />{busy && place === "browser" && <span data-testid="computer-button-live"><CornerMark mark="working" label="" className="bottom-auto right-0.5 top-0.5" /></span>}
  </button>;
  return (
    <ThreadLinkContext value={threadLink}>
    {switching && <div role="status" className="sr-only">{t("chat.opening")}</div>}
    <main data-look="chat" className="relative flex h-full min-w-0 flex-1 flex-col bg-app">
      <ChatBackdrop />
      <GlassScrollFrame className="flex-1 [--glass-tint:var(--color-app)]">
      {/* z-[25]: above the room set-up card (z-20). */}
      <GlassBar edge="top" fade={!remoteClient} data-chathead-float={simpleHead ? "" : undefined} className="z-[25]">
      <div
        {...headerDragProps} data-look="chat-header" data-advanced-header={desktopAdvanced ? "" : undefined} data-chathead-tabs={headTabs ? (simpleHead ? "simple" : "advanced") : undefined} data-chathead-faded={headerFade.faded ? "" : undefined} onMouseEnter={headerFade.show}
        className={cn("transition-opacity duration-[260ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none", headerFade.faded && "opacity-0",
          // A container query never matches the container itself, so the row that wraps is the child below.
          "@container/chathead",
          simpleHead ? "px-5 pt-2.5 pb-2.5 max-md:pl-14 max-md:pr-3" : "px-5 py-3 pl-11 md:pl-5 max-md:pl-14 max-md:pr-3",
        )}
      >
        <div data-chathead-row className={cn("flex items-center justify-between", phone ? "gap-2" : cn("grid grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)]", !headTabs && "gap-x-6"))}>
        {activityControls && !phone ? <div className="flex w-fit min-w-0 items-center gap-1 justify-self-start">
          {threadsPaneToggle}
          <div className="contents" inert={frozen}>{activityControls}</div>
        </div> : activityControls}
        <div data-chathead-identity inert={holdingOtherBot} className={cn("flex min-w-0 items-center gap-2", phone ? "flex-1" : "col-start-2 justify-center-safe", simpleHead && phone && "justify-center")} style={headerNoDragStyle}>
          <div key={`${side}:${readOnly}`} data-chathead-primary className="contents">
          {headTabs && <HeaderThreadTabs desktopAdvanced={desktopAdvanced} bot={headerBot} side={side} panelBeside={panelBeside} />}
          <ChatHeadPill desktopAdvanced={desktopAdvanced}
            bot={headerBot} side={side} switcher={!inForkPanel} memoryAlert={advanced ? null : memoryAlert} activityDot={simpleHead}
            avatar={{ state: stateForBot({ ...bot, messages }), motion: headerMotion, motionKey: mascotMotion?.nonce ?? 0, animated: headerAnimated }}
            privacy={!simpleHead ? null : privateChat ? { kind: "private" } : ownHelper ? { kind: "ownHelper" } : sharedChat && team ? { kind: "shared", team: team.name, onlyPeopleAdded: bot.onlyPeopleAdded, department: sharedDepartmentName(bot), plusPeople: bot.departmentPlusPeople, sharedWith: currentTask?.sharedWith?.name } : null}
            onToggle={() => { const open = !state.settingsOpen; dispatch({ type: "toggleSettings", open, section: open && memoryAlert ? "memory" : undefined }); }}
          />
          </div>
          {advanced && memoryAlert && <MemoryLimitMark label={memoryAlert} onOpen={() => dispatch({ type: "toggleSettings", open: true, section: "memory" })} />}{!simpleHead && chiefOfStaffBadge(bot)}
          {!phone && !simpleHead && <ChatHeadRole bot={bot} />}<span role="status" className="sr-only" data-chathead-status>{[bot.busy ? t("sidebar.preview.working") : "", memoryAlert].filter(Boolean).join(" ")}</span>{!simpleHead && privateChat && <TeamPrivateHeader />}{!simpleHead && ownHelper && <TeamOwnHelperHeader />}{!simpleHead && sharedChat && team && <TeamSharedHeader team={team} onlyPeopleAdded={bot.onlyPeopleAdded} department={sharedDepartmentName(bot)} plusPeople={bot.departmentPlusPeople} sharedWith={currentTask?.sharedWith?.name} />}
          {!simpleHead && !bot.busy && bot.waitingForTeammates && <span className="truncate text-[12px] text-ink-secondary" role="status">{t("chat.teammatesWorking")}</span>}
          {(advanced || remoteClient) && awayFromMainThread(headerBot, showThreads) && (
            <button
              type="button"
              data-chathead-back
              onClick={() => openBot(dispatch, profile, false)}
              className="shrink-0 whitespace-nowrap rounded-full bg-raised px-2.5 py-0.5 text-[12px] font-medium text-ink-secondary hover:bg-raised-hover hover:text-ink"
            >
              {t("chat.backToMainThread")}
            </button>
          )}
        </div>
        <div
          data-chathead-controls
          inert={frozen}
          className={cn("flex shrink-0 items-center gap-2", !phone && "col-start-3 justify-self-end")}
        >{sharedChat && <ThreadPresenceFaces threadId={bot.threadId} />}
          <ThreadContextWarning desktopAdvanced={desktopAdvanced} bot={bot} messages={messages} />
          {phone && <UsageAlert engine={bot.modelSelection?.instanceId} />}
          {/* Simple mode keeps the model here and moves only ⋯ into the bot panel; Advanced shows it under the composer's field. */}
          {(phone ? phoneMenu && !isPlaceId(bot.id) : !advanced || canWrite === false) && (isPlaceId(bot.id) ? <PlacedModelPill bot={bot} /> : <ModelPicker readOnly={desktopAdvanced && canWrite === false} key={bot.threadId} bot={bot} threadId={bot.threadId} folded={phone || state.settingsOpen || state.computerOpen} plain={simpleDesktop} />)}
          {simpleDesktop && (watch || computerButton)}
          <LiveCallChip currentBotId={bot.id} onOpen={(botId, threadId) => openThread(dispatch, { botId, threadId }, store.state(), showThreads)} />
          {!simpleDesktop && watch}
          <PinnedMessagesMenu
            pins={switching ? [] : pinnedPreview(messages, bot.pinnedMessageId, bot.name)}
            triggerClassName={cn(ELEVATED_FLOAT, ELEVATED_HOVER)}
            onJump={(messageId) => dispatch({ type: "focusMessage", threadId: bot.threadId, messageId })}
            onUnpin={canPin ? () => dispatch({ type: "updateTask", botId: bot.id, threadId: bot.threadId, patch: { pinnedMessageId: "" } }) : undefined}
          />
          {!simpleDesktop && computerButton}
          {!isPlaceId(bot.id) && <HeaderShare desktopAdvanced={desktopAdvanced} bot={bot} />}{!inForkPanel && !readOnly && <NewThreadHeaderButton desktopAdvanced={desktopAdvanced} yourAccess={bot.yourAccess} botId={bot.id} />}{isPlaceId(bot.id) ? null : phoneMenu ? <ChatMoreMenu bot={bot} phoneHeader /> : (advanced || remoteClient) && <ChatHeaderMenu opening={switching} inForkPanel={inForkPanel} onComputer={desktopAdvanced && !switching ? onComputer : undefined} computerLabel={computerLabel} key={`menu:${bot.threadId}`} bot={bot} />}
        </div>
        </div>
      </div>

      <div className="contents" inert={frozen}>
      {(advanced || remoteClient) && <BotActivityPicker bot={headerBot} />}{privateChat && team && <TeamPrivateFirstLine key={team.id} team={team} />}
      {routineExecution && <div className="mx-5 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[12px] text-ink-secondary">
        <span className="min-w-0 flex-1 truncate">{t("routines.executionDetails", { name: routineExecution.routineName })}</span>
        {canOpenResults && resultsThreadId && <button type="button" onClick={() => openThread(dispatch, { botId: bot.id, threadId: resultsThreadId }, store.state(), showThreads)} className="rounded px-2 py-1 text-accent hover:bg-raised">{t("routines.results.back")}</button>}
        <button type="button" onClick={() => dispatch({ type: "showRoutines", section: "logs", routineId: routineExecution.routineId, botId: bot.id })} className="rounded px-2 py-1 hover:bg-raised hover:text-ink">{t("routines.logs")}</button>
      </div>}
      {findOpen && <ChatFindBar messages={chatMessages} showToolCalls={showToolCalls} hasMore={hasMore} threadId={bot.threadId} inForkPanel={inForkPanel} onClose={() => setFindOpen(false)} />}

      <ChatErrorBanner message={state.error} onDismiss={() => dispatch({ type: "error", message: null })} />
      <ChatNotice notice={state.notice} />
      <UnreadContextOverlay messages={chatMessages} windowedMessages={windowedMessages} unreadMessageId={unreadDivider.messageId} scrollRef={scrollRef} visitKey={`${bot.id}:${bot.threadId}:${openedAt}`} onJump={(messageId) => dispatch({ type: "focusMessage", threadId: bot.threadId, messageId })} />
      <PinnedSignInSlot ref={viewport.pinnedSignInRef} cards={pinnedSignIns} />
      {advanced && <ThreadGoals key={bot.threadId} thread={bot} botId={bot.id} canSwitchVersion={canWrite === true} inForkPanel={inForkPanel} />}
      </div>
      </GlassBar>

      <div
        ref={scrollRef}
        inert={frozen}
        tabIndex={desktopAdvanced ? 0 : undefined}
        className="glass-scroller h-full overflow-x-hidden overflow-y-auto overscroll-y-contain px-4 [overflow-anchor:none] [scrollbar-width:none]" data-top-fade={simpleHead && !headTabs ? "" : undefined}
        {...composerDock.cut({ scrollPaddingBottom: composerDock.pad, "--composer-dock-height": `${composerDock.height}px` } as CSSProperties)}
        {...scrollHandlers}
      >
        <div
          ref={transcriptRef}
          // Simple mode spaces groups 20px apart, Advanced 12px.
          data-simple-rows={advanced ? undefined : ""}
          className="glass-scroller-content chat-column relative flex w-full flex-col gap-3 data-[simple-rows]:gap-5"
          style={{ paddingBottom: welcome ? undefined : composerDock.pad }}
          role="log"
          aria-busy={switching || undefined}
          // off: a polite log re-reads every tick and chip while the bot works; TranscriptAnnouncer speaks once when
          // done.
          aria-live="off"
          aria-label={t("chat.conversationWith", { name: bot.name })}
        >
          {loading ? (
            <div aria-hidden="true" className="flex flex-col gap-8 py-6">
              {[0, 1].map((index) => <div className="flex flex-col gap-3" key={index}>
                <div className="h-9 w-1/3 self-end rounded-2xl bg-bubble-user" />
                <div className="h-4 w-3/4 rounded-full bg-raised" />
                <div className="h-4 w-1/2 rounded-full bg-raised" />
              </div>)}
            </div>
          ) : <>
          <TranscriptStart viewport={viewport} desktopAdvanced={desktopAdvanced} />
          {!welcome && !switching && windowedMessages.length === 0 && !bot.busy && <EmptyChat bot={bot} canWrite={!desktopAdvanced || mayWrite}
            canRename={canRename} />}
          <StepDetailsContext value={viewport.stepDetails}>
          <ChatRowsContext.Provider value={rows}><TeamMemorySavesContext value={savesToTeamMemory(bot, Boolean(team))}><LiveToolsContext value={liveTools}><ChatBusyContext value={busy || switching}><PagePaneContext value={pagePane}><TranscriptImageQueueProvider threadId={bot.threadId} messages={chatMessages}>
            <MessagesList
              messages={welcome ? NO_ROWS : windowedMessages} drawFrom={drawFrom} atEnd={laterCount === 0}
              transcript={messages}
              pinnedSignInIds={pinnedSignInIds}
              lookups={lookups}
              place={place}
              canPin={canPin} pinnedMessageId={bot.pinnedMessageId}
              today={localDay(Date.now())}
              edit={edit}
              lastBotTextId={lastBotTextId}
              emergingId={popping}
              canRetryLast={!switching && !bot.busy && Boolean(lastUserMessage) && sharedRun.mayAct(lastUserMessage?.sender)}
              redo={redo}
              engine={state.instances.find((i) => i.instanceId === bot.modelSelection.instanceId)}
              unreadDividerId={unreadDivider.messageId}
              unreadDividerFading={unreadDivider.fading}
              onStartEdit={startEdit}
              onCancelEdit={cancelEdit}
              onSubmitEdit={submitEdit}
              onRegenerate={regenerate}
              onReply={selectReply}
            />
          </TranscriptImageQueueProvider></PagePaneContext></ChatBusyContext></LiveToolsContext></TeamMemorySavesContext></ChatRowsContext.Provider>
          </StepDetailsContext>
          {stopNoticeDue(messages, stoppedAt, busy) && <CancelledTurnRow name={PERSON_STOPPED_TURN_NAME} />}
          {laterCount > 0 && (
            <div className="flex justify-center">
              <button
                onClick={showLater}
                className="ui-pill"
              >
                {t("chat.showLater", { count: laterCount })}
              </button>
            </div>
          )}
          {computerStarting && (
            <div className="flex justify-start">
              <div className="ui-pill">
                <WorkingDots size={3.5} />
                {computerStarting}
              </div>
            </div>
          )}
          <TurnPresence key={desktopAdvanced ? transcriptKey : undefined} stale={progressStale}
            avatar={
              <BotAvatar
                bot={bot}
                animated={progressStale ? false : undefined}
                state={toolInFlight ? "working" : "thinking"}
                size={advanced ? 36 : 28}
                forward={false}
                lookAround={1}
                trackPointer={false}
              />
            }
            simple={!advanced}
            className={cn(!advanced && presenceUnderBubble && SIMPLE_STACKED)}
            label={teammatesWorking ? t("chat.teammatesWorking") : sharedRun.label}
            visible={presenceVisible} threadId={bot.threadId}
            {...now}
            phrases={teammatesWorking ? undefined : now.phrases}
            seed={`${bot.id}:${bot.threadId ?? ""}:${busySince ?? ""}`}
            answering={popping !== null}
            since={busySince} reserve={windowedMessages.length > 0}
          />{!progressStale && presenceVisible && sharedRun.line}{isNewChatThread(bot.threadId) && <NewChatUnsent botId={bot.id} />}
          </>}
        </div>
      </div>

      <TranscriptAnnouncer threadKey={transcriptKey} snapshot={announcement} />
      <div inert={frozen} ref={setPagePane} data-page-pane-slot className="contents" style={{ "--page-pane-bottom": `${composerDock.box}px` } as CSSProperties} />

      <div inert={frozen} ref={composerDockRef} data-chat-welcome={welcome ? "" : undefined} className={welcome ? WELCOME_DOCK : "pointer-events-none absolute inset-x-0 bottom-0 z-[2] chat-column-dock"}>{welcome && <ChatWelcomeHead bot={bot} />}
      {switching && opening !== "holding" && <div aria-hidden="true" className="mx-auto mb-2 w-fit rounded-full bg-panel px-3 py-1 text-sm text-ink-secondary">{t("chat.opening")}</div>}
      {showJumpToLatest && <div className="relative"><JumpToLatestButton hasNewReply={viewport.hasNewReply} onClick={jumpToLatest} className="pointer-events-auto bottom-2" /></div>}
      {skillBurger && <SkillBurgerSlot botId={bot.id} threadId={bot.threadId} busy={Boolean(bot.busy)} canWrite={mayWrite} messages={messages} liveTools={liveTools} transcriptKey={transcriptKey} />}
      {atLatest && <BotExchangeLine />}{canWrite !== false && <CloudSignInLine bot={bot} />}
      <LiveCallBar bot={bot} /><CallOverlay bot={bot} />
      {canWrite === false ? (
        <NewConversationInstead bot={bot} onNew={() => dispatch({ type: "newTask", botId: bot.id })} />
      ) : (
      <Composer
        key={bot.threadId}
        bot={profile} welcome={welcome} opening={switching}
        replyTo={replyTo}
        onClearReply={clearReply}
        onConsumeReply={consumeReply}
        onRestoreReply={restoreReply}
        onEditLast={canEditLast ? editLast : undefined}
      />
      )}
      {canWrite !== false && (
      <CitationSelectionToolbar
        key={`${bot.id}:${bot.threadId}`}
        viewportRef={scrollRef}
        onAdd={(citation, send) => addCitationToDraft(`bot:${citation.source.ownerId}:${citation.source.threadId}`, citation, send && !switching)}
      />
      )}{welcome && <ChatWelcomeStarters bot={bot} place={place} />}
      </div>
      </GlassScrollFrame>

    </main>
    </ThreadLinkContext>
  );
});
