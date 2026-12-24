import { groupDisplayName } from "@/lib/group-name";
import { directMessageSent, roomMessageSent } from "@/lib/product-events";
import { FollowConversationSide } from "./TeamSideSwitch";
import { useComposerDictation } from "@/lib/use-composer-dictation"; import { DismissWarning } from "./DismissWarning"; import { composerOrderStyle, useComposerLayout } from "@/lib/composer-layout"; import { isPlaceId, placedWords } from "@/lib/place-chat";
import { ComposerForkError, useComposerFork } from "./ComposerFork"; import { SideQuestionDrawer, useComposerSideQuestion } from "./SideQuestionDrawer";
import { isNewChatThread, newChatThreadId } from "@/state/new-chat"; import { useSideQuestion } from "@/state/side-question";
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { Gauge, LoaderCircle, Mic, Square } from "lucide-react";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select"; import { useStoreRef } from "@/state/store-ref"; import { sameDrawnBots } from "@/lib/drawn-bots";
import { visibleMessages, currentTaskBot, type Bot, type Group, type InstanceInfo, type Message } from "@/state/store"; import type { Action } from "@/state/actions";
import { cn } from "@/lib/cn"; import { useComposerFocusHandlers } from "@/lib/composer-focus"; import { tapHaptic } from "@/lib/haptics";
import { PHONE_LAYOUT, useMediaQuery } from "@/lib/use-media-query";
import { useMenuMotion } from "./MenuMotion";
import { ELEVATED_CARD, ELEVATED_COMPOSER, ELEVATED_FLOAT } from "./elevated";
import { uploadDraftImage } from "@/lib/composer-uploads";
import { useStopping } from "@/lib/stop-turn";
import { useApprovalSending } from "@/state/approval-decisions";
import { activeLocale, t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { isDictationToggle, isMacPlatform } from "@/lib/keyboard-shortcuts";
import { applyComposerListKey } from "@/lib/composer-list";
import { imeComposing, sendKeyLabel, sendsMessage, useSendKey } from "@/lib/send-key";
import { alternateSend, alternateSendLabel, useFollowUpDefault } from "@/lib/follow-up"; import { followUpChoices, resolveFollowUp, type FollowUp } from "../../shared/follow-up";
import {
  draftRevision,
  appendDraftAttachments,
  finishDraftAttachments,
  changeDraftAttachmentPending,
  beginFailedComposerRetry, cancelDraftSendRequest,
  markDraftEdited,
  prependComposerDraft,
  forgetPendingSend,
  recoverFailedComposerSend,
  rememberPendingSend,
  rememberFailedComposerSend, forgetUnsentInBox,
  takeRestoredSend,
  useComposerDraft,
  useComposerChannelMode,
  useDraftAttachmentPending, useSendOnRequest, keepReadingPlaceFor,
  useFailedComposerSends,
  type ComposerSendSnapshot,
  type FailedComposerSend,
} from "@/lib/drafts";
import { inMentionSections, MentionMenu, teammateChoices, typedSpaceAgain, unmatchedMention, type MentionChoice } from "./MentionMenu"; import { useMentionApps } from "./use-mention-apps"; import { appsField } from "@/lib/app-mentions"; import { useTeammates } from "@/state/team-people"; import { hiddenFromSidebar, useViewerEmail } from "@/lib/default-bot"; import { useMayAct } from "./SharedQueueLine";
import { SlashCommandMenu } from "./SlashCommandMenu"; import { ComposerFailedSends } from "./ComposerFailedSends"; import { noteTodo } from "@/lib/todo-capture";
import { MentionTextarea, revealCaret } from "./MentionTextarea"; import { useSuggestedReply } from "./use-suggested-reply"; import { SUGGESTION_HINT_ID, SuggestedReplyGhost } from "./SuggestedReplyGhost";
import { ComposerAttachments, pickFiles } from "./ComposerAttachments";
import { PointedChips } from "./app/PointedChips"; import { SetupRequestChip, setupRequestPlaceholder } from "./SetupOffer";
import { pointedChipCount, requeueFileComments, takePointedChips, useFileComments } from "@/lib/pointed-chips";
import { picturesForSend, takeAllPointed, usePickPictureIntake } from "@/lib/browser-picks";
import { openPageFor } from "@/lib/open-page";
import { splitTranscriptCitations, type CitationAttachment } from "@/lib/citations";
import { ComposerAdvancedTools } from "./ComposerAdvancedTools";
import { approvalModeFor } from "../../shared/approval-mode";
import { useOnCall } from "@/lib/call";
import { isLiveCallRunning, useLiveMedia } from "@/lib/live-call-media";
import {
  appendPastedText,
  clipboardFilesToAttach,
  clipboardHasImages,
  clipboardImageFiles,
  composeMessage,
  dataContextFor,
  discardUnsentUpload,
  composerShouldRefocus,
  composerTakesFocusOnOpen,
  imageBytesLeft,
  imageSlotsLeft,
  imagesThatFit,
  instanceTakesImages,
  replyTargetTakesFocus,
  isLongPaste,
  pasteAttachment,
  releaseAttachmentImagePreview, draftAttachmentsFrom, splitTranscriptAttachments,
  type Attachment,
  type PasteAttachment,
} from "@/lib/composer-attachments";
import { goalCoordinatorForComposer, jevRoomRoutingOn, openTaskWorking, roomRouteForComposer, sameNameNotice, sideQuestionBotForComposer } from "@/lib/group-routing";
import { composerForkOwner, composerPlaceholder, sendLabels, SIMPLE_COMPOSER, SIMPLE_CONTROL, slotColors } from "./composer-simple"; import { ComposerSendButton } from "./ComposerSendButton"; import { ComposerContextMenu } from "./ComposerContextMenu"; import { useDevsEmailAsk } from "./DevsEmailDialog";
import { PendingApprovalActions, PendingApprovalPanel, pendingApprovals } from "./PendingApproval";
import { CallButton } from "./CallView";
import { GroupCallButton } from "./GroupCallView";
import { ApprovalChip, ComposerPlusMenu, GoalToggle } from "./ComposerPlusMenu";
import { PlaceMark } from "./PlaceChip";
import type { Place } from "@/lib/place";
import { PhonePlus } from "./PhonePlus";
import { useThreadApproval } from "./thread-approval";
import { useTallPill } from "./composer-wrap";
import { ComposerReplyStrip } from "./ReplyQuote";
import { escapeCancelsReply, replySnippet } from "@/lib/replies";
import { useThreadRefs } from "./ThreadRefs";
import {
  QueuedComposerMessages,
  composerCanSteerQueuedMessages,
  isTurnVideo, queuedMediaBlocksSteering,
  roomSteersQueued,
} from "./ComposerQueuedMessages";
import { skillReviewEnabled } from "@/lib/feature-flags";
import { departmentChoices, mentionChoicesForQuery, mentionQueryAt, teamDepartmentChoices } from "@/lib/mentions"; import { editMentionPicks, mentionPicksFor, type MentionPick } from "@/lib/mention-picks";
import { serializeThreadRefs, threadTokenFromPaste, threadTokenSpacing } from "@/lib/thread-refs";
import {
  composerSlashTrigger,
  goalTextFromComposer,
  builtInCommandText, SIDE_QUESTION_ALIASES, scheduleTextFromComposer, sideQuestionFromComposer,
  replaceComposerSlashTrigger,
  skillSlashCommands,
  slashCommandMatches,
  TODO_ALIASES, todoTextFromComposer,
  type ComposerSlashCommand,
} from "@/lib/composer-commands";
import { useSlashSkills } from "@/lib/use-slash-skills";
import { randomUuid } from "@/lib/random-uuid";
import { conversationCommands, useComposerThreadCommand } from "./use-composer-thread-command"; import { RoomMessageSchedule } from "./RoomMessageSchedule";

const supportsAgents = (instances: InstanceInfo[], candidate?: Bot) =>
  Boolean(candidate && instances.find((instance) => instance.instanceId === candidate.modelSelection.instanceId)?.capabilities?.agentsMcp);

export function Composer({
  bot: profile,
  group,
  members,
  onEditLast, welcome = false, opening = false,
  replyTo,
  onClearReply,
  onConsumeReply,
  onRestoreReply,
  onSendGroup,
}: {
  bot?: Bot;
  group?: Group;
  members?: Bot[];
  onEditLast?: () => void; welcome?: boolean; opening?: boolean;
  replyTo?: Message | null;
  onClearReply?: () => void;
  onConsumeReply?: () => void;
  onRestoreReply?: (message: Message, threadId: string) => void;
  /** Takes a room's send instead of the store: the room feed starts a new thread with it. */
  onSendGroup?: (action: Extract<Action, { type: "sendGroup" }>) => void;
}) {
  const bot = profile ? currentTaskBot(profile) : undefined;
  const locked = Boolean(bot?.awaitingThreadSnapshot) || (profile?.switchingTo !== undefined && profile.switchingTo !== profile.threadId);
  const switching = locked || opening;
  const state = useStoreSelector((s) => ({ instances: s.instances, config: s.config, departmentMeta: s.departmentMeta, queued: s.pendingQueued[group?.threadId ?? bot?.threadId ?? ""] }), sameFields), dispatch = useStoreDispatch(), store = useStoreRef(), bots = useStoreSelector((s) => s.bots, sameDrawnBots);
  const { threads, currentBotId } = useThreadRefs();
  const advanced = useAdvancedMode();
  // On a phone the composer is a dock: a round + (attach and every other tool), then one pill with the field, the mic and the voice button.
  const singleRow = useMediaQuery(PHONE_LAYOUT);
  // Simple mode on a wider screen: one pill holding a round +, the field, the mic and one round button in the bot's colour.
  const simpleDock = !advanced && !singleRow;
  // Advanced mode on a wider screen: the field on its own line, with one quiet footer row of tools under it.
  const stacked = advanced && !singleRow;
  const sendKey = useSendKey(); const followUpDefault = useFollowUpDefault();
  const sendLabel = sendKeyLabel(sendKey); const devsEmail = useDevsEmailAsk();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const threadId = group?.threadId ?? bot?.threadId ?? "";
  const currentGroupTask = group?.tasks?.find((task) => task.threadId === threadId);
  const groupBusyBotId = currentGroupTask?.busyBotId ?? (currentGroupTask?.working ? group?.busyBotId : (group?.threadId === threadId ? group?.busyBotId : null));
  const groupWorking = group ? openTaskWorking(group) : false;
  const busy = group ? Boolean(groupWorking || groupBusyBotId) : Boolean(bot?.busy);
  const steerInstanceId = group
    ? members?.find((member) => member.id === groupBusyBotId)?.modelSelection.instanceId
    : bot?.modelSelection.instanceId;
  const steerCapabilities = state.instances.find((i) => i.instanceId === steerInstanceId)?.capabilities;
  const engineSteers = steerCapabilities?.queueing === true;
  const composerTask = profile?.tasks?.find((task) => task.threadId === threadId);
  // Visible branch only: an approval left on an abandoned branch must not block the composer.
  const messages = group ? group.messages : bot ? visibleMessages(bot) : [];
  const approvals = useMemo(() => pendingApprovals(messages), [messages]);
  const approval = approvals[0];
  // A Turn on card can wait while the person walks to their computer: they can still write meanwhile.
  const blocking = Boolean(approval && !approval.message.card?.computerAsk);
  const asker = useStoreSelector((s) => s.bots.find((one) => one.id === approval?.message.inbox?.from.botId)), approvalBot = group
    ? members?.find((member) => member.id === approval?.message.from?.botId) ??
      members?.find((member) => member.id === groupBusyBotId)
    : asker ?? bot;
  const busyName = group
    ? (members?.find((b) => b.id === groupBusyBotId)?.name ??
      (groupWorking ? t("composer.busy.team") : t("composer.busy.aBot")))
    : (bot?.name ?? t("composer.busy.theBot"));
  const draftId = group
    ? `group:${group.id}:${group.threadId}`
    : `bot:${bot?.id ?? ""}:${bot?.threadId ?? ""}`;
  const [text, setText, attachments, setAttachments] = useComposerDraft(
    draftId,
    !group && bot && !state.config?.team ? `bot:${bot.id}` : undefined,
  );
  const forkOwnerId = composerForkOwner({ phone: singleRow, group, botId: bot?.id, threadId: threadId && !isNewChatThread(threadId) ? threadId : undefined, startsThread: Boolean(onSendGroup) });
  const attachmentPending = useDraftAttachmentPending(draftId);
  const failedSends = useFailedComposerSends(draftId);
  const picks = mentionPicksFor(draftId, text);
  const [channelMode, setChannelMode] = useComposerChannelMode(draftId);
  const editText = useCallback(
    (next: string, at?: number, picked?: MentionPick) => {
      editMentionPicks(draftId, next, at, picked);
      markDraftEdited(draftId);
      setText(next);
    },
    [draftId, setText],
  );
  const editAttachments = useCallback(
    (next: SetStateAction<Attachment[]>) => {
      markDraftEdited(draftId);
      setAttachments(next);
    },
    [draftId, setAttachments],
  );
  const restoreDraft = (sent: ComposerSendSnapshot, keepBeside: boolean, reason?: string) => {
    const outcome = recoverFailedComposerSend(sent, keepBeside, reason);
    forgetPendingSend(sent.sendId);
    if (outcome === "restored") {
      picks.restore(sent.draftId, sent.text);
      if (sent.reply) onRestoreReply?.(sent.reply as Message, sent.threadId);
    }
    return outcome;
  };
  const removeAttachment = useCallback(
    (id: string) => {
      const removed = attachments.find((attachment) => attachment.id === id);
      if (removed?.kind === "image") releaseAttachmentImagePreview(removed);
      if (removed) discardUnsentUpload(removed);
      editAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
    },
    [attachments, editAttachments],
  );
  const displayPasteInChatBox = useCallback(
    function displayPasteInChatBox(attachment: PasteAttachment) {
      const nextText = appendPastedText(text, attachment.text);
      editText(nextText);
      editAttachments((prev) => prev.filter((a) => a.id !== attachment.id));
      setCaret(nextText.length);
      setDismissedAt(null);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(nextText.length, nextText.length);
      });
    },
    [text, editText, editAttachments],
  );
  const composerLayout = useComposerLayout(), { recording, ready: micReady, speechError, dismissSpeechError, toggle: toggleMic, stop: stopDictation } = useComposerDictation({ draftId, text, onText: editText });
  const fork = useComposerFork({ ownerId: forkOwnerId, kind: group ? "group" : "bot", threadId,
    branchLeafId: group ? undefined : bot?.activeLeafId ?? undefined, draftId, text, editText, stopDictation });
  const openSide = useSideQuestion(), sideRoute = group ? sideQuestionBotForComposer(sideQuestionFromComposer(text) ?? "", members ?? [], group, picks.ids(text), openSide?.threadId === threadId ? openSide.botId : undefined) : null, sideBot = group ? sideRoute?.bot : bot; const side = useComposerSideQuestion({ target: sideBot && forkOwnerId && threadId ? { botId: sideBot.id, threadId } : undefined, text, editText: (next) => { editText(next); picks.clear(); }, stopDictation, focusComposer: () => inputRef.current?.focus() });
  const micShown = !locked && !busy && micReady;
  const [caret, setCaret] = useState(0);
  const shellRef = useRef<HTMLDivElement>(null); const composerFocus = useComposerFocusHandlers(threadId);
  const tall = useTallPill(shellRef, simpleDock);
  const multiline = simpleDock && (tall || text.includes("\n"));
  const [highlight, setHighlight] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [dismissedSlashAt, setDismissedSlashAt] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef(0);
  caretRef.current = caret;
  const escapeBlurs = useRef(0);
  const refocusInput = useCallback((escapesBefore: number) => {
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (escapeBlurs.current !== escapesBefore || !input || input.disabled || !composerShouldRefocus(document.activeElement, input)) return;
      const at = Math.min(caretRef.current, input.value.length);
      input.focus();
      input.setSelectionRange(at, at);
    });
  }, []);
  const initialFocus = useRef(true);
  // Touch screens are skipped: focusing there pops the on-screen keyboard over the conversation.
  useEffect(() => {
    if (locked || !initialFocus.current) return;
    if (window.matchMedia?.("(hover: none) and (pointer: coarse)").matches) return;
    const frame = requestAnimationFrame(() => {
      initialFocus.current = false;
      const input = inputRef.current;
      if (!input || input.disabled || !composerTakesFocusOnOpen(document.activeElement, input)) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [locked]);
  const replyToId = replyTo?.id ?? null;
  const focusedReplyRef = useRef(replyToId);
  useEffect(() => {
    const previous = focusedReplyRef.current;
    focusedReplyRef.current = replyToId;
    if (!replyTargetTakesFocus(previous, replyToId)) return;
    if (window.matchMedia?.("(hover: none) and (pointer: coarse)").matches) return;
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input || input.disabled || !composerTakesFocusOnOpen(document.activeElement, input)) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [replyToId]);
  const mentionListRef = useRef<HTMLDivElement>(null); const spaceAfterPick = useRef<number | null>(null);
  const commandListId = useId(), mentionListId = useId();
  const commandListRef = useRef<HTMLDivElement>(null);

  const botSupportsImages = (candidate?: Bot) =>
    Boolean(candidate && instanceTakesImages(state.instances, candidate.modelSelection.instanceId));
  const imageTargetsSupport = (message: string, mode: "chat" | "goal", mentions: string[] | undefined) => {
    if (!group) return botSupportsImages(bot);
    if (mode === "goal") {
      return botSupportsImages(goalCoordinatorForComposer(message, members ?? [], group, mentions) ?? undefined);
    }
    const route = roomRouteForComposer(message, members ?? [], group, mentions);
    return route.ambiguous || (route.responders.length > 0 && route.responders.every(botSupportsImages));
  };
  const typedGoalText = !group?.dm ? goalTextFromComposer(text) : null; const typedScheduleText = group && !group.dm ? scheduleTextFromComposer(text) : null; const [scheduleOpen, setScheduleOpen] = useState(false);
  const effectiveText = typedGoalText ?? text;
  const threadCommandAvailable = !group && Boolean(composerTask);
  const startedThread = Boolean(bot && threadCommandAvailable && !isNewChatThread(threadId) && messages.length > 0);
  const { command: threadCommand, freshPrompt, run: runThreadCommand, dialog: threadCommandDialog, contextMenu } = useComposerThreadCommand({
    text, bot: !group ? bot : undefined, threadId, mainThreadId: profile?.mainThreadId, threads: profile?.tasks, threadActions: threadCommandAvailable, started: startedThread,
    title: composerTask?.title, busy, dispatch, returnFocusRef: inputRef,
    clearText: () => { stopDictation(); editText(""); picks.clear(); setCaret(0); },
    onCleared: () => { editText(""); setAttachments([]); picks.clear(); setCaret(0); setDismissedSlashAt(null); onConsumeReply?.(); setChannelMode("chat"); },
  });
  const effectiveChannelMode = typedGoalText !== null ? "goal" : channelMode;
  const engineSupportsImages = imageTargetsSupport(effectiveText, effectiveChannelMode, picks.ids(effectiveText));

  const slash = composerSlashTrigger(text, caret);
  const locale = activeLocale();
  const slashSkills = useSlashSkills((group ? (members ?? []).filter((member) => !isPlaceId(member.id)) : bot ? [bot] : []).map((member) => member.id), threadId, Boolean(slash) && slash?.start !== dismissedSlashAt);
  const canRefine = !group && skillReviewEnabled(state.config);
  const commandCandidates = useMemo(() => {
    if (!slash || slash.start === dismissedSlashAt) return [];
    const available: ComposerSlashCommand[] = [];
    const builtIns = slash.start === 0; // Built-in commands only work at the start of a message; skills can be named anywhere.
    if (builtIns && !group?.dm) available.push({
      kind: "command",
      id: "goal",
      label: "/goal",
      description: t(group ? "composer.command.goalDesc" : "composer.command.goalBotDesc"),
    });
    if (builtIns && group && !group.dm) available.push({ kind: "command", id: "schedule", label: "/schedule", description: t("composer.command.scheduleDesc") });
    if (builtIns && !group && supportsAgents(state.instances, bot)) available.push({
      kind: "command",
      id: "setup",
      label: "/setup",
      description: t("composer.command.setupDesc"),
    }, { kind: "command", id: "swarm", label: "/swarm", description: t("composer.command.burstDesc") });
    if (builtIns && forkOwnerId) available.push({ kind: "command", id: "fork", label: "/fork", description: t("composer.command.forkDesc") }); if (builtIns && side.available) available.push({ kind: "command", id: "btw", label: "/btw", description: t("composer.command.btwDesc"), aliases: SIDE_QUESTION_ALIASES }); if (builtIns && canRefine) available.push({ kind: "command", id: "refine", label: "/refine", description: t("chat.reviewNow") });
    if (builtIns) available.push({ kind: "command", id: "todo", label: "/todo", description: t("composer.command.todoDesc"), aliases: TODO_ALIASES });
    if (builtIns && threadCommandAvailable && bot) available.push(...conversationCommands(startedThread));
    available.push(...skillSlashCommands(slashSkills).filter((command) => !available.some((builtIn) => builtIn.id === command.id)));
    return available.filter((command) => slashCommandMatches(command, slash.query))
      .sort((a, b) => Number(b.id === slash.query.toLowerCase()) - Number(a.id === slash.query.toLowerCase()));
  }, [slash, dismissedSlashAt, group, bot, threadCommandAvailable, startedThread, state.instances, locale, slashSkills, forkOwnerId, side.available, canRefine]);
  const commandPickerOpen = commandCandidates.length > 0;

  const mention = mentionQueryAt(text, caret); const teammates = useTeammates(); const viewer = useViewerEmail(); const appChoices = useMentionApps(bot, Boolean(bot && !group && !isPlaceId(bot.id)), text, bots, teammates.people);
  const candidates = useMemo(() => {
    if (!mention || mention.start === dismissedAt || isPlaceId(bot?.id)) return []; // a My Cloud bot's chat names none of this computer's
    const pool: MentionChoice[] = group
      ? [
          ...(!group.dm ? [{ id: "__everyone__", name: "everyone" }, ...departmentChoices(members ?? []), ...teamDepartmentChoices(bots, state.departmentMeta.members, departmentChoices(members ?? []))] : []),
          ...(members ?? []).map((member) => ({ id: member.id, name: member.name, bot: member })),
        ]
      : [...(!bot?.defaultBot?.person ? teamDepartmentChoices(bots, state.departmentMeta.members) : []), ...bots.filter((member) => member.id !== bot?.id && !member.hidden && !isPlaceId(member.id) && !hiddenFromSidebar(member, viewer)).map((member) => ({ id: member.id, name: member.name, bot: member })), ...appChoices];
    return inMentionSections(mentionChoicesForQuery([...pool, ...teammateChoices(teammates.people)], mention.query));
  }, [mention, dismissedAt, bots, bot?.id, bot?.defaultBot?.person, group, members, teammates, viewer, state.departmentMeta.members, appChoices]);
  const mentionPickerOpen = candidates.length > 0;
  const listId = commandPickerOpen ? commandListId : mentionPickerOpen ? mentionListId : undefined;
  const unmatched = mention && mention.start !== dismissedAt && !isPlaceId(bot?.id) ? unmatchedMention(mention.query, candidates) : null;
  const commandMotion = useMenuMotion(commandPickerOpen);
  const mentionMotion = useMenuMotion(mentionPickerOpen || unmatched !== null);

  useEffect(
    () => setHighlight(0),
    [mention?.start, mention?.query, slash?.start, slash?.query],
  );

  useEffect(() => {
    const count = commandCandidates.length || candidates.length;
    if (count) setHighlight((current) => Math.min(current, count - 1));
  }, [commandCandidates.length, candidates.length]);

  useEffect(() => {
    if (!commandPickerOpen) return;
    commandListRef.current
      ?.querySelector<HTMLElement>(`[data-command-index="${highlight}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [highlight, commandPickerOpen]);

  useEffect(() => {
    if (!mentionPickerOpen) return;
    mentionListRef.current
      ?.querySelector<HTMLElement>(`[data-mention-index="${highlight}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [highlight, mentionPickerOpen]);

  const pickMention = (peer: MentionChoice) => {
    if (!mention) return;
    const after = text.slice(caret);
    const next = `${text.slice(0, mention.start)}@${peer.name}${/^\s/.test(after) ? "" : " "}${after}`;
    editText(next, next.length - after.length, peer.bot ? { id: peer.id, name: peer.name, start: mention.start } : undefined);
    const newCaret = mention.start + peer.name.length + 2; spaceAfterPick.current = after ? null : newCaret;
    setCaret(newCaret);
    setDismissedAt(mention.start);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(newCaret, newCaret);
    });
  };

  const pickCommand = (command: ComposerSlashCommand | undefined) => {
    if (!slash || !command) return;
    const spaceAfter = /^\s/.test(text.slice(slash.end)) ? "" : " ";
    const replacement = command.kind === "skill" ? `${command.label}${spaceAfter}`
      : builtInCommandText(command.id);
    const next = replaceComposerSlashTrigger(text, slash, replacement);
    editText(next.text, next.caret);
    setCaret(next.caret);
    setDismissedSlashAt(slash.start);
    if (command.kind === "command") setChannelMode(command.id === "goal" ? "goal" : "chat");
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const sharedChat = Boolean(state.config?.team && !group && profile?.tasks?.some((task) => task.threadId === threadId && !task.private));
  const queuedMessages = sharedChat ? [] : state.queued ?? [];
  const pendingCount = queuedMessages.length;
  const canSteer = engineSteers && !attachments.some((a) => a.kind === "image" ? !steerCapabilities.steerImages : a.kind === "file" && isTurnVideo(a));
  const canSteerQueued = composerCanSteerQueuedMessages(
    busy,
    switching,
    pendingCount,
    blocking,
  );
  const roomSteers = Boolean(group) && roomSteersQueued(engineSteers, groupBusyBotId);
  const offerSteer = canSteerQueued && (group ? roomSteers : engineSteers) && !queuedMessages.some((item, index) =>
    (!group || index === 0) && queuedMediaBlocksSteering(item.text, steerCapabilities?.steerImages));
  const [steering, setSteering] = useState(false);
  const stopping = useStopping(threadId) && stacked;
  const deciding = useApprovalSending(threadId, approval?.requestId);
  const interruptTurn = () => {
    if (group) dispatch({ type: "interruptGroup", groupId: group.id, threadId });
    else if (bot) dispatch({ type: "interrupt", botId: bot.id, threadId });
  };
  const queueHeadId = queuedMessages[0]?.queueId;
  const steerQueued = () => {
    if (!queueHeadId) return;
    setSteering(true);
    const settle = () => setSteering(false);
    if (group) dispatch({ type: "steerGroupQueued", groupId: group.id, threadId, queueId: queueHeadId, onError: settle, onSettled: settle });
    else if (bot) dispatch({ type: "steerQueued", botId: bot.id, threadId, queueId: queueHeadId, onError: settle, onSettled: settle });
  };
  useEffect(() => setSteering(false), [threadId, queueHeadId]);
  const restoreQueuedEdit = (text: string) => {
    const cited = splitTranscriptCitations(text), attached = splitTranscriptAttachments(cited.display);
    if (attached.display) prependComposerDraft(draftId, attached.display);
    appendDraftAttachments(draftId, [...cited.citations, ...draftAttachmentsFrom(attached)]);
  };
  const editQueued = (queueId: string, text: string) => {
    if (group) return dispatch({ type: "editGroupQueued", groupId: group.id, threadId, queueId, text, onError: () => restoreQueuedEdit(text) });
    const onCancelled = () => {
      const sendId = randomUuid();
      const send = { text, threadId, sendId, followUp: "queue" as const, onError: (reason?: string) => rememberFailedComposerSend(draftId, {
        sendId, text: replySnippet(text), requestText: text, threadId, followUp: "queue", ...(reason ? { reason } : {}),
      }) };
      if (bot) dispatch({ type: "send", botId: bot.id, ...send, ...appsField(text, appChoices, bots) });
    };
    const onError = () => restoreQueuedEdit(text);
    if (bot) dispatch({ type: "cancelQueued", botId: bot.id, threadId, queueId, onCancelled, onError });
  };
  useEffect(() => {
    if (!busy || pendingCount === 0) {
      setSteering(false);
      return;
    }
    if (!steering) return;
    const timeout = window.setTimeout(() => setSteering(false), 20_000);
    return () => window.clearTimeout(timeout);
  }, [busy, pendingCount, steering]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null), placed = isPlaceId(bot?.id), filesThere = () => setAttachmentNotice(placedWords(bot?.id, "files")); // a My Cloud bot open in place takes no files here
  const modeBot = group ? undefined : bot;
  const pinPlace = (surface: Place | null) => modeBot && dispatch({ type: "updateTask", botId: modeBot.id, threadId: modeBot.threadId, patch: { surface } });
  const place = modeBot && !remoteClient && advanced ? { bot: modeBot, task: composerTask, disabled: Boolean(modeBot.busy), onPin: pinPlace } : undefined;
  const { choice: approvalChoice, dialogs: approvalDialogs } = useThreadApproval(modeBot);
  const uploadImage = useCallback((file: File) => (placed ? Promise.resolve(null) : uploadDraftImage(draftId, file)), [draftId, placed]);
  const fileTarget = {
    items: attachments, allowImages: engineSupportsImages, filesUnavailable: placed ? filesThere : undefined,
    onAdd: (next: Attachment[]) => finishDraftAttachments(draftId, next), onNotice: setAttachmentNotice, uploadImage,
    onIncomplete: () => cancelDraftSendRequest(draftId),
    onPendingChange: (pending: boolean) => {
      if (pending) markDraftEdited(draftId);
      changeDraftAttachmentPending(draftId, pending);
    },
  };
  const attachFiles = async (picked: FileList | readonly File[] | null, keep?: (attachment: Attachment) => boolean): Promise<Attachment[]> => {
    if (!picked?.length) return [];
    const escapesBefore = escapeBlurs.current;
    const added = await pickFiles(fileTarget, Array.from(picked), keep);
    refocusInput(escapesBefore);
    return added;
  };

  usePickPictureIntake(draftId, threadId, attachFiles);
  const hasContent = Boolean(effectiveText.trim()) || attachments.length > 0;
  const commentsQueued = useFileComments(threadId).some((comment) => comment.status === "queued") && !group && effectiveChannelMode !== "goal";
  const sendable = hasContent || commentsQueued;
  const suggestion = useSuggestedReply({ botId: group ? undefined : bot?.id, threadId, messages: group ? [] : messages, working: busy || Boolean(bot?.waitingForTeammates), held: switching || blocking || pendingCount > 0 || Boolean(replyTo) || recording, draft: text, attached: attachments.length > 0, inputRef, fill: (value) => { editText(value); setCaret(value.length); } });
  const onCall = useOnCall();
  const media = useLiveMedia();
  const callTarget = group?.id ?? bot?.id;
  const calling = callTarget !== undefined && (onCall === callTarget || (isLiveCallRunning(media.phase) && media.botId === callTarget));
  const mayAct = useMayAct(), mayStop = !sharedChat || mayAct(profile?.tasks?.find((task) => task.threadId === threadId)?.askedBy);
  const stoppable = (busy || Boolean(!group && bot?.waitingForTeammates)) && mayStop;
  const stopInSlot = simpleDock && stoppable && !locked && !sendable && !calling;
  const callShown = !sendable || calling || (advanced && (singleRow || busy || Boolean(!group && bot?.waitingForTeammates)));
  const contextItems = advanced ? [] : [{ key: "context", label: t("contextMenu.title"), icon: <Gauge size={16} />, onSelect: () => contextMenu.current?.open() }];
  const slot = slotColors(bot?.color, Boolean(group));
  // A bot at work: Enter does the chosen follow-up and Ctrl/⌘ with it the other one. A room joins in when its speaking engine can steer,
  // without the send menu: a room's turn has no restart.
  const followUpFor = (alternate: boolean) => resolveFollowUp({ running: busy && (group ? roomSteers : Boolean(bot)), alternate, preferred: followUpDefault, canSteer }) ?? undefined;
  const steersNow = followUpFor(false) === "steer";
  const sendNames = fork.command || side.command ? { label: t(fork.command ? "composer.command.forkDesc" : "composer.command.btwSend"), title: t(fork.command ? "composer.command.forkDesc" : "composer.command.btwSend") }
    : sendLabels({ simple: !advanced, busy, canSteer: steersNow, name: busyName, sendLabel });
  const retryFailedSend = (failed: FailedComposerSend) => {
    if (switching || blocking) return;
    const failedMode = failed.channelMode ?? "chat";
    if (failed.requestText.includes("<attached-image ") && !imageTargetsSupport(failed.requestText, failedMode, failed.mentions)) {
      dispatch({ type: "error", message: t("composer.error.noImages") });
      return;
    }
    const callbacks = beginFailedComposerRetry(draftId, failed);
    if (!callbacks) return;
    const retry = {
      sendId: failed.sendId,
      text: failed.requestText,
      replyToId: failed.replyToId,
      threadId: failed.threadId, mentions: failed.mentions,
      ...callbacks,
    };
    if (group) {
      (onSendGroup ?? dispatch)({ type: "sendGroup", groupId: group.id, mode: failedMode, pointed: failed.pointed?.filter((item) => "appId" in item), ...(failed.followUp ? { followUp: failed.followUp } : {}), ...retry });
    } else if (bot) {
      dispatch({ type: "send", botId: bot.id, mode: failedMode, dataContext: failed.dataContext, openPage: failed.openPage, followUp: failed.followUp, ...(failed.pointed ? { pointed: failed.pointed } : {}), ...appsField(failed.requestText, appChoices, bots), ...retry });
    }
  };
  // Kept until the todo saves, so sending the same words again is the same todo.
  const todoDraft = useRef<{ words: string; id: string; saving?: boolean } | null>(null);
  const latestText = useRef(text);
  latestText.current = text;
  const saveTodo = async (words: string, typed: string) => {
    if (todoDraft.current?.words !== words) todoDraft.current = { words, id: randomUuid() };
    const held = todoDraft.current;
    if (held.saving) return;
    held.saving = true;
    const why = await noteTodo(words, held.id);
    held.saving = false;
    if (why) return;
    todoDraft.current = null;
    if (latestText.current === typed) setText("");
  };
  const send = (followUp: FollowUp | undefined = followUpFor(false), fromCiteCard = false, emailAsked = false) => {
    if (switching || blocking || attachmentPending) return;
    const newMessage = threadCommand === "new" && !group && bot && (freshPrompt || attachments.length > 0) ? freshPrompt : null;
    if (threadCommand && newMessage === null) { setDismissedSlashAt(slash?.start ?? 0); runThreadCommand(); return; }
    if (side.command && attachments.length) return void dispatch({ type: "error", message: t("sideQuestion.textOnly") });
    if (side.command && sideRoute?.sameName) return void dispatch({ type: "error", message: sameNameNotice(sideRoute.sameName) });
    if (fork.command || side.command) {
      setDismissedSlashAt(slash?.start ?? 0);
      (fork.command ? fork : side).submit();
      return;
    }
    const todoText = todoTextFromComposer(text);
    if (todoText !== null) {
      if (attachments.length) return void dispatch({ type: "error", message: t("todos.chat.textOnly") });
      if (todoText) void saveTodo(todoText, text);
      return;
    }
    if (typedScheduleText !== null) {
      if (attachments.length > 0) dispatch({ type: "error", message: t("routines.editor.roomMessageAttachments") });
      else { stopDictation(); setScheduleOpen(true); }
      return;
    }
    if (
      attachments.some((attachment) => attachment.kind === "image") &&
      !engineSupportsImages
    ) {
      dispatch({ type: "error", message: t("composer.error.noImages") });
      return;
    }
    const sentThread = newMessage !== null && startedThread && bot ? newChatThreadId(bot.id) : threadId, sentDraftId = sentThread === threadId ? draftId : `bot:${bot?.id ?? ""}:${sentThread}`;
    const { sent: sentAttachments, left: leftPictures } = picturesForSend(threadId, attachments, !bot || Boolean(group) || (effectiveChannelMode !== "goal" && sentThread === threadId));
    const composed = composeMessage(serializeThreadRefs(newMessage ?? effectiveText, threads, currentBotId), sentAttachments);
    if (!composed && !commentsQueued) return; if (!emailAsked && devsEmail.asks(newMessage ?? effectiveText, [...bots.map((one) => one.name), ...(store.state().sections ?? [])], () => send(followUp, fromCiteCard, true))) return;
    stopDictation();
    const points = !group && effectiveChannelMode !== "goal" ? takeAllPointed(sentThread, attachments) : null;
    const restored = newMessage === null ? takeRestoredSend(sentDraftId, points?.commentIds ?? []) : null;
    const body = restored?.requestText ?? composed;
    forgetUnsentInBox(draftId);
    const dataContext = restored ? restored.dataContext : dataContextFor(body, store.state().computerOpen ? store.state().dataView : null, !group && bot ? { botId: bot.id, threadId: sentThread } : undefined);
    const page = restored ? restored.openPage : effectiveChannelMode === "goal" || group ? undefined : openPageFor(sentThread);
    const sentDraft: ComposerSendSnapshot = {
      draftId: sentDraftId,
      revision: draftRevision(sentDraftId),
      sendId: restored?.sendId ?? randomUuid(),
      text: newMessage ?? text,
      requestText: body,
      dataContext, openPage: page,
      ...(points ? { pointed: points.pointed, commentIds: points.commentIds } : {}),
      attachments: sentThread === threadId ? [...attachments] : sentAttachments,
      reply: sentThread === threadId ? replyTo ?? null : null,
      replyToId: sentThread === threadId ? replyTo?.id ?? restored?.replyToId : undefined,
      threadId: sentThread,
      channelMode: effectiveChannelMode, mentions: picks.ids(body), followUp,
    };
    const settled = () => forgetPendingSend(sentDraft.sendId);
    if (group) {
      const points = effectiveChannelMode === "goal" ? null : takePointedChips(threadId, { files: false });
      if (points) sentDraft.pointed = points.pointed;
      rememberPendingSend(sentDraft);
      if (fromCiteCard) keepReadingPlaceFor(sentDraft.sendId);
      (onSendGroup ?? dispatch)({
        type: "sendGroup",
        groupId: group.id,
        text: body,
        sendId: sentDraft.sendId,
        replyToId: sentDraft.replyToId,
        threadId,
        mode: effectiveChannelMode, mentions: sentDraft.mentions,
        ...(points ? { pointed: points.pointed } : {}), ...(followUp ? { followUp } : {}),
        onError: (reason) => { if (restoreDraft(sentDraft, !!points && pointedChipCount(threadId) > 0, reason) === "restored") points?.restore(); },
        onSettled: settled,
      });
      roomMessageSent(effectiveChannelMode, busy);
    } else if (bot) {
      rememberPendingSend(sentDraft);
      if (newMessage !== null && startedThread) dispatch({ type: "newTask", botId: bot.id });
      const pointed = points?.pointed;
      if (fromCiteCard) keepReadingPlaceFor(sentDraft.sendId);
      dispatch({
        type: "send", botId: bot.id, text: body, sendId: sentDraft.sendId, replyToId: sentDraft.replyToId, threadId: sentThread, dataContext, mode: effectiveChannelMode, mentions: sentDraft.mentions,
        ...(pointed ? { pointed } : {}), ...(page ? { openPage: page } : {}), ...(followUp ? { followUp } : {}), ...appsField(body, appChoices, bots),
        onError: (reason) => { if (restoreDraft(sentDraft, points ? !points.fits() : false, reason) === "restored") points?.restore(); },
        onSettled: settled,
      });
      directMessageSent(state.instances, bot.modelSelection?.instanceId, busy && followUp !== "steer");
    }
    setText("");
    setAttachments(leftPictures); picks.clear();
    onConsumeReply?.();
    setChannelMode("chat");
  };

  const sendRequested = useSendOnRequest(draftId, () => send(followUpFor(false), true), !switching && !blocking && !attachmentPending);
  useEffect(() => {
    if (stacked && switching && sendRequested) cancelDraftSendRequest(draftId);
  }, [draftId, stacked, switching, sendRequested]);
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = clipboardFilesToAttach(e.clipboardData); if (placed && (pastedFiles.length || clipboardHasImages(e.clipboardData))) { e.preventDefault(); filesThere(); return; }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void attachFiles(pastedFiles);
      return;
    }
    const imageFiles = clipboardImageFiles(e.clipboardData);
    if (imageFiles.length > 0 || clipboardHasImages(e.clipboardData)) {
      e.preventDefault();
      if (!engineSupportsImages) {
        dispatch({
          type: "error",
          message: t("composer.error.noImages"),
        });
        return;
      }
      if (!imageFiles.length) {
        dispatch({ type: "error", message: t("composer.error.clipboardImage") });
        return;
      }
      const kept = imagesThatFit(imageFiles, imageSlotsLeft(attachments), setAttachmentNotice, imageBytesLeft(attachments));
      changeDraftAttachmentPending(draftId, true);
      void (async () => {
        try {
          const results = await Promise.allSettled(kept.map(uploadImage));
          for (const result of results) {
            if (result.status === "rejected") {
              dispatch({
                type: "error",
                message: result.reason instanceof Error ? result.reason.message : t("composer.error.imageUploadFailed"),
              });
            }
          }
        } finally {
          changeDraftAttachmentPending(draftId, false);
        }
      })();
      return;
    }
    const pasted = e.clipboardData.getData("text/plain");
    const reference = threadTokenFromPaste(pasted, threads, currentBotId);
    if (reference) {
      e.preventDefault();
      const start = e.currentTarget.selectionStart ?? text.length;
      const end = e.currentTarget.selectionEnd ?? start;
      const { lead, trail } = threadTokenSpacing(text, start, end);
      const token = lead + reference.token + trail;
      const at = start + token.length;
      editText(text.slice(0, start) + token + text.slice(end), at);
      setCaret(at);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(at, at);
      });
      return;
    }
    const { selectionStart: start, selectionEnd: end, value } = e.currentTarget;
    if ((stacked && (start !== end || end !== value.length)) || !isLongPaste(pasted)) return;
    e.preventDefault();
    if (start !== end) {
      editText(`${text.slice(0, start)}${text.slice(end)}`);
      setCaret(start);
    }
    editAttachments((prev) => [...prev, pasteAttachment(pasted)]);
  };

  const toggleGoal = () => {
    markDraftEdited(draftId);
    if (typedGoalText !== null) {
      const nextCaret = Math.max(0, caret - (text.length - typedGoalText.length));
      editText(typedGoalText);
      setCaret(nextCaret);
      setChannelMode("chat");
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(nextCaret, nextCaret);
      });
      return;
    }
    setChannelMode((current) => current === "goal" ? "chat" : "goal");
  };
  const goal = !group?.dm ? { on: effectiveChannelMode === "goal", onToggle: toggleGoal, solo: !group } : undefined;
  const showAndTellBotId = bot && !group && !isPlaceId(bot.id) ? bot.id : undefined;

  return (
    <div className={cn("pointer-events-none relative px-4", simpleDock ? "pb-4" : "pb-3")}>
      {speechError && <div className="pointer-events-auto mb-2 flex w-full items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
        <span role="status" className="min-w-0 flex-1 break-words">{speechError}</span><DismissWarning onDismiss={() => { dismissSpeechError(); inputRef.current?.focus(); }} /></div>}
      <div className="pointer-events-auto relative w-full">
        {side.target && <SideQuestionDrawer target={side.target} onClosed={side.focusComposer} forkable={!group} answerer={group ? members?.find((member) => member.id === side.target?.botId)?.name : undefined} />}{fork.error && <ComposerForkError message={fork.error} onRetry={() => { inputRef.current?.focus(); send(); }} />}
        <ComposerFailedSends desktopAdvanced={stacked} retryDisabled={switching || blocking} waitingForUpload={sendRequested && attachmentPending} draftId={draftId} failedSends={failedSends}
          focusComposer={() => inputRef.current?.focus()} onRetry={retryFailedSend} onDismiss={(failed) => requeueFileComments(failed.threadId, failed.commentIds ?? [])} />
        <SlashCommandMenu listId={commandListId} listRef={commandListRef} motion={commandMotion} commands={commandCandidates} highlight={highlight}
          onPick={pickCommand} onHighlight={setHighlight} />
        <MentionMenu listId={mentionListId} listRef={mentionListRef} motion={mentionMotion} choices={candidates} highlight={highlight} unmatched={unmatched} onPick={pickMention} onHighlight={setHighlight} />
        {approval && (
          <div className={cn("mb-2 overflow-hidden rounded-[18px]", ELEVATED_CARD)}>
            <PendingApprovalPanel
              key={approval.requestId}
              pending={approval}
              botName={approvalBot?.name} asker={approvalBot}
              count={approvals.length}
              index={0}
              locale={activeLocale()} threadId={threadId}
              composer={stacked ? { bot: approvalBot, onCancelTurn: interruptTurn } : undefined}
              actions={stacked ? undefined : <PendingApprovalActions part="primary" pending={approval} threadId={threadId} bot={approvalBot} onCancelTurn={interruptTurn} />}
              more={stacked || approval.message.inbox ? undefined : <PendingApprovalActions part="more" pending={approval} threadId={threadId} bot={approvalBot} onCancelTurn={interruptTurn} />}
            />
          </div>
        )}
        <PointedChips threadId={threadId} onPictureRemoved={(name) => { const picture = attachments.find((attachment) => "name" in attachment && attachment.name === name); if (picture) removeAttachment(picture.id); }} />{!group && bot && <SetupRequestChip bot={bot} threadId={threadId} />}
        <div className={stacked ? "max-h-[35dvh] overflow-y-auto overscroll-contain" : "contents"}>
          <ComposerAttachments
            {...fileTarget} stacked={stacked}
            onRemove={removeAttachment}
            onChangeCitation={(citation: CitationAttachment) => editAttachments((current) => current.map((attachment) => attachment.id === citation.id ? citation : attachment))}
            onDisplayInChatBox={displayPasteInChatBox}
            notice={attachmentNotice}
          />
          <QueuedComposerMessages
            stacked={stacked}
            items={queuedMessages}
            oneThreadPerBot={state.config?.cloudStarter === true}
            onSeePlans={() => dispatch({ type: "toggleAppSettings", open: true, section: "cloudAccount" })}
            onSteer={offerSteer ? steerQueued : undefined}
            held={Boolean(group) && busy && !offerSteer}
            steerMode={group ? "next" : "all"}
            steering={steering}
            onCancel={(queueId) => {
              if (group) dispatch({ type: "cancelGroupQueued", groupId: group.id, threadId, queueId });
              else if (bot) dispatch({ type: "cancelQueued", botId: bot.id, threadId, queueId });
            }}
            onEdit={switching ? undefined : editQueued}
            onEditUnsent={restoreQueuedEdit}
          />
        </div>
        <FollowConversationSide bot={bot} group={group} />
        <div className="relative">
          {/* Plain canvas from the composer's middle down, so the transcript wraps the corners of its top half. The
              phone row starts it at the top in both modes: its + stands apart from the pill. */}
          <div
            aria-hidden
            data-composer-backdrop
            className={cn("pointer-events-none absolute -left-4 -right-4 bg-app", singleRow ? "top-0" : "top-1/2", simpleDock ? "-bottom-4" : "-bottom-3")}
          />
        <div ref={shellRef} data-tour="composer" data-advanced-composer={stacked ? "" : undefined} aria-busy={stacked && switching || undefined} data-look="composer" data-multiline={multiline ? "" : undefined} className={cn("@container/composer relative z-[1]", singleRow ? "flex items-end gap-2" : simpleDock ? cn(SIMPLE_COMPOSER, multiline ? "rounded-[18px]" : "rounded-[22px]") : cn("rounded-[18px] px-2 pb-2 pt-2.5", ELEVATED_COMPOSER))}>
        {!advanced && !locked && <ComposerContextMenu fromPlus bot={bot} group={group} members={members} handle={contextMenu} />}
        {singleRow && !locked && (
          <div className="flex shrink-0 items-center">
            <PhonePlus extraItems={contextItems}
              onAttach={() => fileInput.current?.click()}
              goal={goal}
              approval={approvalChoice && modeBot && { name: modeBot.name, choice: approvalChoice }}
              callBotId={bot && !group ? bot.id : undefined} showAndTellBotId={showAndTellBotId}
              place={place}
            />
          </div>
        )}
        <div className={singleRow ? cn("min-w-0 flex-1 rounded-[26px] px-3 py-1.5", ELEVATED_FLOAT) : "contents"}>
        {replyTo && <ComposerReplyStrip message={replyTo} fallbackName={bot?.name} onClear={onClearReply} />}
        <div data-composer-row className={cn("flex items-end", simpleDock ? "gap-1.5" : stacked ? "flex-wrap gap-x-1 gap-y-1.5" : "gap-1")}>
          <input
            ref={fileInput}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void attachFiles(e.target.files);
              // Reset so picking the same file again still fires onChange.
              e.target.value = "";
            }}
          />
          {!locked && simpleDock && (
            <div className="flex items-center gap-1 shrink-0">
              <ComposerPlusMenu extraItems={contextItems} onAttach={() => fileInput.current?.click()} goal={goal} showAndTellBotId={showAndTellBotId} />
              {/* Simple mode shows a mode's chip only while it is on, so a choice made in the + menu or the bot panel stays in view. */}
              {goal?.on && <GoalToggle {...goal} />}
              {approvalChoice && profile && bot && approvalModeFor(bot) !== approvalModeFor(profile) && <ApprovalChip choice={approvalChoice} />}
              {modeBot && <PlaceMark bot={modeBot} task={composerTask} />}
            </div>
          )}
          <MentionTextarea
          stacked={stacked}
          aria-controls={listId}
          aria-autocomplete={listId ? "list" : undefined}
          aria-activedescendant={listId ? `${listId}-${highlight}` : undefined}
          wrapperClassName={stacked ? "basis-full" : undefined} ghost={suggestion.text ? <SuggestedReplyGhost text={suggestion.text} onUse={suggestion.accept} /> : undefined}
          inputRef={inputRef} {...composerFocus}
          peers={[...(group ? [...(members ?? []), ...(group.dm ? [] : [...departmentChoices(members ?? []), ...teamDepartmentChoices(bots, state.departmentMeta.members, departmentChoices(members ?? []))]) ] : [...bots.filter((member) => member.id !== bot?.id), ...teamDepartmentChoices(bots, state.departmentMeta.members), ...appChoices]), ...teammates.peers]}
          everyone={Boolean(group && !group.dm)}
          dir="auto"
          rows={1}
          value={text}
          onChange={(e) => {
            if (recording) stopDictation();
            if (typedSpaceAgain(text, e.target.value, spaceAfterPick.current)) return; spaceAfterPick.current = null;
            editText(e.target.value, e.target.selectionStart);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissedAt(null);
            setDismissedSlashAt(null);
          }}
          onPaste={handlePaste}
          onKeyUp={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
          onClick={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
          onKeyDown={(e) => {
            // An input method's confirming Enter and arrows pick its own candidates, not a mention or command.
            if (imeComposing(e.nativeEvent) || suggestion.onKeyDown(e)) return;
            const submitsFork = ((fork.command && commandCandidates[highlight]?.id === "fork") || (side.command && commandCandidates[highlight]?.id === "btw")) && sendsMessage(e.nativeEvent, sendKey);
            const submitsThreadCommand = Boolean(threadCommand) && commandCandidates[highlight]?.id === threadCommand && sendsMessage(e.nativeEvent, sendKey);
            const menuKey = !stacked || !(e.shiftKey || e.ctrlKey || e.metaKey || e.altKey);
            if (menuKey && e.key === "Escape" && (listId || (stacked && unmatched !== null))) {
              e.preventDefault();
              if (commandPickerOpen) setDismissedSlashAt(slash?.start ?? null);
              else setDismissedAt(mention?.start ?? null);
              return;
            }
            if (menuKey && listId && !submitsFork && !submitsThreadCommand) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const delta = e.key === "ArrowDown" ? 1 : -1;
                const count = commandPickerOpen ? commandCandidates.length : candidates.length;
                setHighlight((current) => (current + delta + count) % count);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                if (commandPickerOpen) pickCommand(commandCandidates[highlight]);
                else pickMention(candidates[highlight]);
                return;
              }
            }
            if (micShown && isDictationToggle(e.nativeEvent)) {
              e.preventDefault();
              if (!e.nativeEvent.repeat) toggleMic();
              return;
            }
            if (onClearReply && escapeCancelsReply(e.nativeEvent, { replying: Boolean(replyTo), recording })) {
              e.preventDefault();
              onClearReply();
              return;
            }
            if (e.key === "ArrowUp" && !hasContent && onEditLast) {
              e.preventDefault();
              onEditLast();
              return;
            }
            if (sendsMessage(e.nativeEvent, sendKey)) {
              e.preventDefault();
              send(followUpFor(alternateSend(e.nativeEvent, sendKey)));
            } else if (applyComposerListKey(e, text, caret, (n) => { if (recording) stopDictation(); editText(n.text, n.caret); setCaret(n.caret); requestAnimationFrame(() => { const input = inputRef.current; if (!input) return; input.focus(); input.setSelectionRange(n.caret, n.caret); revealCaret(input); }); })) return;
            if (e.key !== "Escape") return;
            if (recording) stopDictation();
            else if (!e.defaultPrevented) {
              escapeBlurs.current += 1;
              e.currentTarget.blur();
            }
          }}
          // Not disabled during an upload: a disabled element drops keyboard focus for good. send() refuses while one
          // is pending.
          disabled={blocking || locked}
          aria-busy={(stacked ? switching : bot?.awaitingThreadSnapshot) || undefined} aria-describedby={suggestion.text ? SUGGESTION_HINT_ID : undefined}
          placeholder={stacked && switching ? t("composer.switching") : suggestion.text ?? composerPlaceholder({
            simple: !advanced, approval: blocking, attaching: attachmentPending, listening: recording,
            replying: Boolean(replyTo), busy, canSteer: steersNow, busyName, sendLabel, group, members: members ?? [],
            jevOn: jevRoomRoutingOn(state.config), goal: channelMode === "goal", botName: bot?.name ?? "",
            setupHint: group ? null : setupRequestPlaceholder(bot, threadId), startsThread: Boolean(onSendGroup), welcome,
          })}
          aria-label={t("composer.placeholder.bot", { name: group ? groupDisplayName(group) : (bot?.name ?? "") })}
            className={cn(
              "block w-full resize-none overflow-y-auto bg-transparent placeholder:text-ink-tertiary focus:outline-none",
              !stacked && "max-h-[9rem]",
              !simpleDock && cn(stacked ? "px-2" : "px-1", "text-[15px]"),
              simpleDock ? "min-h-7 px-0.5 py-1 text-[14px] leading-5" : "min-h-6 py-1 leading-6",
            )}
          />
          {stacked && (
            <ComposerAdvancedTools profile={profile} bot={modeBot} task={composerTask} locked={switching} remoteClient={remoteClient}
              onAttach={() => fileInput.current?.click()} goal={goal} approval={approvalChoice} showAndTellBotId={showAndTellBotId}
              callBotId={callShown && bot && !group && !placed ? bot.id : undefined}
              onPin={pinPlace} />
          )}
          {stacked && attachmentPending && <span role="status" className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
            <LoaderCircle size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />{t("composer.adding")}
          </span>}
          <div data-composer-actions style={composerOrderStyle(composerLayout.order)} className={cn("flex items-center", simpleDock ? "gap-2" : "gap-1", stacked && "ms-auto")}>
          {stacked && <span role="status" className="sr-only">{stopping && stoppable ? t("composer.stopping") : ""}</span>}
          {stoppable && !switching && (
          <button
            onClick={() => { tapHaptic(); interruptTurn(); }} data-composer-end="stop"
            disabled={stopping || deciding} aria-busy={stopping || undefined}
            aria-label={t(pendingCount ? "chat.stopAndContinueQueue" : "chat.stopTurn")}
            data-composer-stop={simpleDock ? (stopInSlot ? "slot" : "beside") : undefined}
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full",
              !simpleDock ? "size-8 text-ink-secondary hover:bg-raised hover:text-ink"
                : stopInSlot ? cn("size-7", slot.button.className)
                : SIMPLE_CONTROL,
            )}
            style={stopInSlot ? slot.button.style : undefined}
            title={t(pendingCount ? "chat.stopAndContinueQueue" : "chat.stop")}
          >
            {stopping ? <LoaderCircle size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Square size={simpleDock ? 10 : 14} className="fill-current" />}
          </button>
        )}
        {advanced && !locked && <ComposerContextMenu bot={bot} group={group} members={members} handle={contextMenu} className="size-8 text-ink-secondary hover:bg-raised hover:text-ink" />}
        {micShown && (
          <button
            onClick={toggleMic} data-composer-end="mic"
            aria-label={recording ? t("composer.dictation.stop") : t("composer.dictation.start")}
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full",
              simpleDock ? "size-7" : "size-8",
              recording
                ? "animate-pulse motion-reduce:animate-none bg-danger/20 text-danger"
                : advanced || singleRow ? "text-ink-secondary hover:bg-raised hover:text-ink" : SIMPLE_CONTROL,
            )}
            title={recording ? t("composer.dictation.stopHint") : t("composer.dictation.hintKey", { keys: isMacPlatform() ? "⌘D" : "Ctrl+D" })}
          >
            <Mic size={16} className="[&_rect]:fill-current" />
          </button>
        )}
        {callShown && bot && !group && !placed && <CallButton bot={bot} placement="composer" fill={advanced || singleRow ? undefined : slot.fill} ink={slot.ink} inverse={singleRow} modeMenu={!stacked} />}
        {callShown && group && !advanced && <GroupCallButton group={group} members={members ?? []} placement="composer" fill={slot.fill} ink={slot.ink} />}
        {sendable && !locked && (
          <ComposerSendButton compact={simpleDock} waits={!fork.command && !side.command && busy && !steersNow} label={sendNames.label} title={sendNames.title} look={slot.button}
            disabledTitle={opening ? t("composer.switching") : stacked && attachmentPending ? t("composer.sendAfterUpload") : undefined}
            disabled={opening || attachmentPending || blocking} onSend={(alternate) => send(followUpFor(alternate))} onChoose={send}
            menu={!fork.command && !side.command && !group && followUpFor(false) ? { choices: followUpChoices(followUpDefault, canSteer), name: busyName, sendKey: sendLabel, alternateKey: alternateSendLabel(sendKey) } : undefined} />
          )}
          </div>
        </div>
        </div>
        </div>
        </div>
      </div>
      <div className="pointer-events-auto">{approvalDialogs}</div>{threadCommandDialog}{devsEmail.dialog}{scheduleOpen && group && createPortal(<Suspense fallback={null}><RoomMessageSchedule group={group} members={members ?? []} bots={bots} description={typedScheduleText ?? ""} mentions={picks.ids(typedScheduleText ?? "")} onClose={() => setScheduleOpen(false)} onSaved={() => { editText(""); picks.clear(); setScheduleOpen(false); }} /></Suspense>, document.body)}
    </div>
  );
}
