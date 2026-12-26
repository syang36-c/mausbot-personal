package com.openmausbot.companion.ui

import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.UiLanguage
import android.view.KeyCharacterMap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.AttachmentPolicy
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Dictation
import com.openmausbot.companion.dictation.SpeechDictation
import com.openmausbot.companion.core.DisplayedMessageAttachment
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.EngineLimit
import com.openmausbot.companion.core.Instance
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.PendingMessageAttachment
import com.openmausbot.companion.core.QueuedSend
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.ThreadRef
import com.openmausbot.companion.core.TranscriptRow
import com.openmausbot.companion.core.canonicalMainThreadId
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.localizedTitle
import com.openmausbot.companion.core.sidebarTabs
import com.openmausbot.companion.core.target
import com.openmausbot.companion.core.transcriptRows
import com.openmausbot.companion.core.visibleTasks
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * One conversation: the transcript, the approval cards, and the composer — the
 * port of `ios/App/ChatView.swift`.
 *
 * The transcript is whatever the harness folded — settled text, tool chips,
 * option cards, screenshots. This renders those and nothing else; it does not
 * re-derive anything from provider events, because the server already did that
 * and having two folds is how two clients start disagreeing.
 *
 * The chrome floats: back and the bot's computer on a strip that fades into the
 * transcript, the bot's face and name over it, and the composer below. Everything
 * else scrolls underneath, which is what makes the conversation the screen.
 */
@Composable
fun ChatScreen(
    destination: Destination.Conversation,
    onResolved: (ChatTarget) -> Unit,
    onBack: () -> Unit,
    onOpenComputer: (String) -> Unit,
    onOpenOverview: (String) -> Unit,
    onOpenConnectedApps: () -> Unit = {},
    onOpenRoutines: () -> Unit = {},
    /**
     * True while this conversation is still on the navigator stack (including
     * under Computer). Used on dispose to keep the in-memory draft across a
     * push and drop it after a pop that removed the chat.
     */
    retainsDraft: (chatId: String) -> Boolean = { false },
    /** An "Opened thread" chip pointing at another bot pushes that chat. */
    onOpenChat: (Chat) -> Unit = {},
    /**
     * True when the roster sits beside this chat pane. The header then drops
     * its back button: the roster is already the way to every other chat.
     */
    twoPane: Boolean = false,
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
) {
    val session = LocalCompanion.current.session
    val state by session.state.collectAsStateWithLifecycle()
    val showBackButton = ChatHeaderPolicy.shouldShowBackButton(twoPane = twoPane)

    // A notification tap at a cold start arrives before the fleet is hydrated,
    // and so does a navigation stack restored after the process was killed: wait
    // for it rather than concluding the chat is gone and bouncing back to the
    // roster, which would make the tap open nothing.
    val resolution = remember(state.bots, state.rooms, state.activeLeafIds, ThreadResolution.hydrated(state), destination) {
        ThreadResolution.resolve(state, destination)
    }
    when (resolution) {
        ThreadResolution.Result.Waiting -> OpeningThread(onBack, showBackButton)
        ThreadResolution.Result.Gone -> LaunchedEffect(destination) { onBack() }
        // The live chat record, so busy/unread stay current as frames land.
        is ThreadResolution.Result.Open -> {
            // Resolve the owner without changing the task named by the destination.
            val resolved = (destination as? Destination.Thread)?.let { resolution.chat.target }
            LaunchedEffect(resolved) { if (resolved != null) onResolved(resolved) }
            LoadedChat(
                chat = resolution.chat,
                state = state,
                onBack = onBack,
                onOpenComputer = onOpenComputer,
                onOpenOverview = onOpenOverview,
                onOpenConnectedApps = onOpenConnectedApps,
                onOpenRoutines = onOpenRoutines,
                retainsDraft = retainsDraft,
                onSelectTask = onResolved,
                onOpenChat = onOpenChat,
                showBackButton = showBackButton,
                onOpenSpace = onOpenSpace,
            )
        }
    }
}

/** The transcript is on its way. Leaving is still possible while it is. */
@Composable
private fun OpeningThread(onBack: () -> Unit, showBackButton: Boolean) {
    Column(modifier = Modifier.fillMaxSize()) {
        if (showBackButton) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BackPill(unreadElsewhere = 0, onBack = onBack)
            }
        }
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
        }
    }
}

@Composable
private fun LoadedChat(
    chat: Chat,
    state: CompanionState,
    onBack: () -> Unit,
    onOpenComputer: (String) -> Unit,
    onOpenOverview: (String) -> Unit,
    onOpenConnectedApps: () -> Unit,
    onOpenRoutines: () -> Unit,
    retainsDraft: (chatId: String) -> Boolean,
    onSelectTask: (ChatTarget) -> Unit,
    onOpenChat: (Chat) -> Unit,
    showBackButton: Boolean,
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
) {
    // This screen's selected task, independent of the desktop's selection.
    val threadId = chat.threadId
    val chatId = chat.id
    val draftKey = chat.threadId
    val environment = LocalCompanion.current
    val session = environment.session
    val dictation = environment.dictation
    val chatDrafts = environment.chatDrafts
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    var threadOpenJob by remember { mutableStateOf<Job?>(null) }
    DisposableEffect(threadId) {
        onDispose {
            threadOpenJob?.cancel()
            session.leaveThread(threadId)
        }
    }
    val roomChat = chat as? Chat.RoomChat
    val roomMembers = remember(roomChat?.room?.memberIds, state.bots) {
        roomChat?.room?.let { RosterLayout.memberBots(state, it) }.orEmpty()
    }
    val isDmRoom = roomChat?.room?.dm == true
    // DMs are one conversation, not a channel: no thread feed, no summary call.
    // `supportsTasks` is the same gate the slash commands and task sheet use.
    val supportsRoomTasks = roomChat?.let(RoomFeedPolicy::usesThreadFeed) == true
    var roomFeedOpen by rememberSaveable(roomChat?.room?.id ?: "") { mutableStateOf(supportsRoomTasks) }
    var startedThread by remember(roomChat?.room?.id) { mutableStateOf<Room?>(null) }
    var roomSummaries by remember(roomChat?.room?.id) { mutableStateOf<List<com.openmausbot.companion.core.RoomThreadSummary>?>(null) }
    var roomSummariesLoading by remember(roomChat?.room?.id) { mutableStateOf(supportsRoomTasks) }
    LaunchedEffect(roomChat?.room?.id, roomChat?.room?.tasks?.size, roomFeedOpen, supportsRoomTasks) {
        val currentRoom = roomChat?.room ?: return@LaunchedEffect
        if (!supportsRoomTasks || !roomFeedOpen) return@LaunchedEffect
        roomSummariesLoading = true
        val fetched = session.fetchRoomThreadsSummary(currentRoom.id)
        if (fetched != null) {
            roomSummaries = fetched
        }
        roomSummariesLoading = false
    }
    val showRoomFeed = supportsRoomTasks && roomFeedOpen &&
        (roomSummaries != null || roomSummariesLoading)
    // Words this computer is holding until the running turn settles.
    val queuedSends = state.pendingQueued[threadId].orEmpty()
    val steeringInstanceIds by session.steeringInstanceIds.collectAsStateWithLifecycle()
    // Whether this bot's engine can take a message INTO the running turn.
    // Unknown reads as false, which is the promise that is always safe to
    // make: the message will be sent, just not necessarily right now.
    val steerTarget = (chat as? Chat.BotChat)?.bot
    val engineCanSteer = steerTarget?.modelSelection?.instanceId
        ?.let { it in steeringInstanceIds }
        ?: false
    // A Steer is in flight. Cleared when the queue drains or the turn ends,
    // whichever the engine gets to first — and after twenty seconds even if
    // neither frame ever arrives, because a control that spins for ever is
    // worse than one that admits it does not know.
    var steering by remember(threadId) { mutableStateOf(false) }
    LaunchedEffect(queuedSends.size, chat.busy) {
        if (queuedSends.isEmpty() || !chat.busy) steering = false
    }
    LaunchedEffect(steering) {
        if (steering) {
            delay(20_000)
            steering = false
        }
    }
    val steerQueuedNow: (QueuedSend) -> Unit = { queued ->
        haptics.play(HapticCue.SELECT)
        dictation.stop()
        steering = true
        scope.launch {
            session.steerQueued(queued, chat)
            steering = false
        }
    }
    var showingTasks by remember { mutableStateOf(false) }
    var tabOverviewOpen by remember { mutableStateOf(false) }
    var creatingThread by remember(chatId) { mutableStateOf(false) }
    // ✕ on a tab asks first, like the thread sheet's delete.
    var pendingCloseTab by remember(chatId) { mutableStateOf<BotTask?>(null) }
    var closingTab by remember(chatId) { mutableStateOf(false) }
    var closeTabError by remember(chatId) { mutableStateOf<String?>(null) }
    // Saveable: the profile form is a form, and a rotation must not throw away
    // what was typed into it — the sheet has to come back for that to matter.
    var showingProfile by rememberSaveable { mutableStateOf(false) }
    var pickingModelSheet by remember(threadId) { mutableStateOf(false) }
    var showingPlus by remember(threadId) { mutableStateOf(false) }
    // Inline selection and the reply chip belong to this thread only.
    var selectingMessageId by remember(threadId) { mutableStateOf<String?>(null) }
    var replyTarget by remember(threadId) { mutableStateOf<ReplyTarget?>(null) }
    // The bot on the line. Not saveable: a call does not survive a rotation's
    // teardown of the audio session any better than a phone call would.
    val callController = LocalCallController.current
    val showingCall = callController?.activeBot != null
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val strings = LocalAppStrings.current
    val focusManager = LocalFocusManager.current
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current

    val attachmentDraft = remember(draftKey, chatDrafts) {
        chatDrafts.register(chatId, draftKey)
        chatDrafts.attachments(draftKey)
    }
    val attachments = attachmentDraft.items
    // Leaving the chat for good frees its unsent attachments (up to 50 MB of bytes each);
    // pushing Computer or another screen over it keeps them. The typed text stays in preferences.
    DisposableEffect(chatId, chatDrafts) {
        onDispose { if (!retainsDraft(chatId)) chatDrafts.clearOwner(chatId) }
    }
    var preparingAttachments by attachmentDraft.preparing
    var sendingMessage by attachmentDraft.sending
    var attachmentError by attachmentDraft.error
    // A notification can change owners while the system picker is open.
    // Its result still belongs to the draft that launched it.
    var pickerDraft by remember { mutableStateOf(attachmentDraft) }
    // A bot-linked file on its way from the computer, and where it landed.
    var openingFileName by remember(threadId) { mutableStateOf<String?>(null) }
    var fileOpenError by remember(threadId) { mutableStateOf<String?>(null) }
    /** The linked file [fileOpenError] refused for being outside the chat's folder, to open after all. */
    var outsideFile by remember(threadId) { mutableStateOf<Pair<String, Message>?>(null) }
    var filePreview by remember(threadId) { mutableStateOf<FilePreviewItem?>(null) }
    var fileDownloadJob by remember(threadId) { mutableStateOf<Job?>(null) }
    val filePreviews = remember(context) { FilePreviews(context) }
    DisposableEffect(filePreviews, threadId) {
        onDispose {
            // LoadedChat follows the bot when its task changes. Invalidate the
            // old request and its published preview as one lifecycle step; a
            // late completion can no longer write into the next task's UI.
            filePreviews.invalidateCurrent()
            fileDownloadJob?.cancel()
        }
    }
    val canAddAttachment = AttachmentImportRules.canAdd(attachments.size, preparingAttachments, sendingMessage)

    suspend fun importInto(target: ChatDraftHolder.Attachments, count: Int, read: suspend (Int, Int) -> PendingMessageAttachment) {
        if (target.preparing.value || target.sending.value) return
        val existing = target.items.toList()
        if (count > AttachmentPolicy.MAXIMUM_ITEMS - existing.size) {
            target.error.value = AttachmentImportRules.tooMany(lang)
            return
        }
        target.preparing.value = true
        target.error.value = null
        try {
            val imported = mutableListOf<PendingMessageAttachment>()
            for (index in 0 until count) {
                val remaining = AttachmentImportRules.remainingBytes(existing + imported)
                val candidate = withContext(Dispatchers.IO) { read(index, remaining) }
                AttachmentPolicy.validate(existing + imported + candidate)
                imported += candidate
            }
            target.items += imported
            haptics.play(HapticCue.SELECT)
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            target.error.value = error.message ?: lang.pick(en = "Couldn't add that attachment.", zh = "无法添加该附件。")
        } finally {
            target.preparing.value = false
        }
    }

    val pickPhotos = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(AttachmentPolicy.MAXIMUM_ITEMS),
    ) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        val target = pickerDraft
        scope.launch {
            importInto(target, uris.size) { index, remaining ->
                AttachmentImport.readPhoto(context.contentResolver, uris[index], index, uris.size, remaining, lang)
            }
        }
    }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        val target = pickerDraft
        scope.launch {
            importInto(target, uris.size) { index, remaining ->
                AttachmentImport.readDocument(context.contentResolver, uris[index], remaining, lang)
            }
        }
    }

    /** Every computer-local attachment takes the authenticated message-file route. */
    fun openFile(
        path: String,
        message: Message,
        prepared: DownloadedFile? = null,
        preferredName: String? = null,
        cacheResult: Boolean = false,
        allowOutside: Boolean = false,
    ) {
        val requestGeneration = filePreviews.beginRequest()
        val requestedThreadId = threadId
        fileDownloadJob?.cancel()
        fileOpenError = null
        outsideFile = null
        openingFileName = preferredName ?: prepared?.filename ?: FilePreviewRules.nameForOpening(path)
        fileDownloadJob = scope.launch {
            val result = prepared?.let { Result.success(it) } ?: session.downloadFile(
                requestedThreadId,
                message.id,
                path,
                cacheResult = cacheResult,
                allowOutside = allowOutside,
            )
            if (!filePreviews.isCurrent(requestGeneration)) return@launch
            openingFileName = null
            val fetched = result.getOrElse { error ->
                if ((error as? APIError.Status)?.canOpenOutside == true) {
                    outsideFile = path to message
                    fileOpenError = lang.pick(en = "This file is outside this chat's folder.", zh = "这个文件不在对话文件夹里。")
                } else {
                    fileOpenError = (error as? APIError)?.message(lang)
                        ?: lang.pick(en = "Couldn't open that file. Try again.", zh = "无法打开该文件，请重试。")
                }
                return@launch
            }
            val item = try {
                // The tag's display name labels the card only. Materialising
                // and sharing must use the canonical Content-Disposition name
                // returned by the scoped download route.
                withContext(Dispatchers.IO) { filePreviews.store(fetched, requestGeneration) }
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (_: Throwable) {
                if (!filePreviews.isCurrent(requestGeneration)) return@launch
                fileOpenError = lang.pick(en = "The downloaded file couldn't be previewed.", zh = "无法预览已下载的文件。")
                return@launch
            } ?: return@launch
            if (!filePreviews.isCurrent(requestGeneration)) return@launch
            filePreview = item
        }
    }

    // A tapped link in a bot reply: the web goes to the system, a desktop path
    // comes back through the computer, anything else is refused out loud.
    fun openLink(url: String, message: Message) {
        when (val target = LocalMessageLink.resolve(url)) {
            is LocalMessageLink.Web -> runCatching { uriHandler.openUri(target.url) }
                .onFailure { fileOpenError = lang.pick(en = "This link can't be opened on this phone.", zh = "无法在此手机上打开该链接。") }
            is LocalMessageLink.DesktopFile -> openFile(target.path, message)
            null -> fileOpenError = lang.pick(en = "This link can't be opened securely.", zh = "无法安全打开该链接。")
        }
    }

    fun openAttachment(
        attachment: DisplayedMessageAttachment,
        message: Message,
        downloaded: DownloadedFile?,
    ) = openFile(
        attachment.path,
        message,
        downloaded,
        preferredName = attachment.name,
        cacheResult = true,
    )

    // A chip that opened a thread on this bot switches this screen in place,
    // the way a thread row does; one that opened a thread on a teammate pushes
    // that chat.
    fun openThread(ref: ThreadRef) {
        threadOpenJob?.cancel()
        threadOpenJob = scope.launch {
            val bot = session.openThread(ref) ?: return@launch
            if (bot.id == chatId) onSelectTask(ChatTarget.Bot(bot.id, bot.threadId)) else onOpenChat(Chat.BotChat(bot))
        }
    }
    val focusedMessageId by session.focusedMessageId.collectAsStateWithLifecycle()

    val dictationListening by dictation.isListening.collectAsStateWithLifecycle()
    val dictationStarting by dictation.isStarting.collectAsStateWithLifecycle()
    val dictationError by dictation.error.collectAsStateWithLifecycle()
    val dictationLocked = dictationListening || dictationStarting

    val rawTranscript = remember(state.transcriptInputs, threadId) { state.visibleTranscript(threadId) }
    val activityDetail by environment.chatPreferences.activityDetail.collectAsStateWithLifecycle()
    val quickReplies by environment.chatPreferences.quickReplies.collectAsStateWithLifecycle()
    val sendOnlyWithShiftEnter by environment.chatPreferences.sendOnlyWithShiftEnter.collectAsStateWithLifecycle()
    // The source transcript stays intact for approvals, mascot state and
    // pagination. Only the rendered rows fold activity according to the local
    // preference, so changing the choice never mutates server state.
    val transcript = remember(rawTranscript, activityDetail) {
        transcriptRows(rawTranscript, activityDetail)
    }
    val distinctBotSenders = remember(transcript, chat) {
        transcript.mapNotNull { row ->
            val m = (row as? TranscriptRow.Single)?.message ?: return@mapNotNull null
            if (m.role != Message.Role.BOT) return@mapNotNull null
            if (m.kind == Message.Kind.ACTIVITY || (m.kind == Message.Kind.DIGEST && m.text.isNullOrBlank())) {
                return@mapNotNull null
            }
            m.from?.botId ?: (chat as? Chat.BotChat)?.bot?.id
        }.toSet()
    }
    val isMultiSpeaker = chat is Chat.RoomChat || distinctBotSenders.size > 1
    var expandedTurns by remember(threadId) { mutableStateOf(emptySet<String>()) }
    var revealedTurnMessageId by remember(threadId) { mutableStateOf<String?>(null) }
    var serverQuickActions by remember(steerTarget?.id, threadId) { mutableStateOf<List<String>>(emptyList()) }
    var compacting by remember(threadId) { mutableStateOf(false) }
    var blockedLimit by remember(steerTarget?.id, steerTarget?.modelSelection?.instanceId) {
        mutableStateOf<EngineLimit?>(null)
    }
    var schedulingLimitContinue by remember(threadId) { mutableStateOf(false) }
    var limitContinueScheduled by remember(threadId) { mutableStateOf(false) }

    val streaming = state.streaming[threadId]
    val reasoning = state.reasoning[threadId]
    // Stream, then reasoning, then the bare fact of being busy — the order in
    // `ChatView.swift`, and the reason it is a rule rather than three `if`s here.
    val tail = LiveTail.of(streaming = streaming, reasoning = reasoning, busy = chat.busy, detail = activityDetail)
    val liveText = streaming?.takeIf { tail == TranscriptTail.STREAM }
    val liveReasoning = reasoning?.takeIf { tail == TranscriptTail.REASONING }
    val hasMore = state.hasMore[threadId] == true
    var loadingOlder by remember(threadId) { mutableStateOf(false) }
    var olderError by remember(threadId) { mutableStateOf<String?>(null) }
    // What stops the predictive chips from covering the one question on screen
    // that only a person can answer.
    val pendingApproval = remember(rawTranscript) {
        ComposerAccessories.hasPendingApproval(rawTranscript)
    }

    LaunchedEffect(steerTarget?.id, threadId, chat.busy, pendingApproval) {
        val targetBot = steerTarget ?: return@LaunchedEffect
        if (chat.busy || pendingApproval) return@LaunchedEffect
        val first = session.fetchQuickActions(targetBot.id)
        if (first != null) {
            if (first.actions.isNotEmpty()) serverQuickActions = first.actions
            if (first.pending) {
                delay(2_500)
                val retry = session.fetchQuickActions(targetBot.id)
                if (retry != null && retry.actions.isNotEmpty()) {
                    serverQuickActions = retry.actions
                }
            }
        }
    }
    LaunchedEffect(steerTarget?.id, steerTarget?.modelSelection?.instanceId, chat.busy) {
        val engineId = steerTarget?.modelSelection?.instanceId ?: run {
            blockedLimit = null
            return@LaunchedEffect
        }
        val report = session.fetchLimitResets(refresh = false)
        blockedLimit = report?.engines?.firstOrNull { it.engine == engineId && it.blocked }
    }
    val predictiveChips = remember(quickReplies, serverQuickActions) {
        val fromServer = serverQuickActions
            .distinct()
            .map { action -> PredictiveChip(title = action, prompt = action) }
        val local = quickReplies.map { PredictiveChip(title = it.title, prompt = it.prompt, icon = it.icon) }
        fromServer + local.filter { c -> fromServer.none { it.prompt == c.prompt } }
    }

    // One live composer per thread, including when an upload finishes after
    // switching away and back. Only typed text enters saved instance state;
    // dictation and attachments remain memory-only. Back clears this owner's
    // drafts, while a Computer push retains them.
    val chatPreferences = environment.chatPreferences
    val heldOnEntry = remember(draftKey, chatDrafts) { chatDrafts.get(draftKey) }
    val initialSaveable = remember(draftKey, chatDrafts, chatPreferences) {
        heldOnEntry?.typedSnapshot ?: chatPreferences.threadDraft(draftKey)
    }
    // Hoist the saver: building it inline in rememberSaveable reallocates the
    // Saver + both lambdas on every LoadedChat recomposition (partials included).
    val composerSaver = remember(draftKey, chatDrafts, chatPreferences) {
        ChatComposerDraft.saver(draftKey, chatDrafts) { typed ->
            chatPreferences.saveThreadDraft(draftKey, typed)
        }
    }
    val composer = rememberSaveable(draftKey, chatDrafts, saver = composerSaver) {
        chatDrafts.composer(
            draftKey,
            initialSaveable = initialSaveable,
            onTypedSnapshotChanged = { typed ->
                chatPreferences.saveThreadDraft(draftKey, typed)
            },
        )
    }
    val draft = composer.text
    // The command HUD opens from the button *or* from a draft that starts with a
    // slash — and typing anything else closes it again. iOS drives that from
    // `onChange(of: draft)`, which fires however the draft moved, so the rule
    // lives in the one funnel every draft change goes through rather than in the
    // text field's callback alone.
    //
    // Seeded from the restored draft rather than from `false`: coming back from
    // Computer, or from a process death, is a mount and not an edit, so nothing
    // would ever re-apply the rule to a `/dif` that is already in the field.
    // Closing the HUD by hand still sticks — the seed runs once per mount, and
    // `remember` does not re-run it.
    var hudOpen by remember(draftKey, chatDrafts) {
        mutableStateOf(SlashCommands.openOnEntry(composer.text))
    }
    val listState = rememberLazyListState()
    var scrollToBottomTrigger by remember(threadId) { mutableIntStateOf(0) }

    // Older history loads automatically near the top (firstVisibleItemIndex <= 3).
    // Single-flight per thread: the loadingOlder flag also suppresses duplicate
    // fetches while UpdatesSheet-driven state updates recompose this screen.
    fun triggerLoadOlder() {
        if (!hasMore || loadingOlder) return
        // Hold the first row the reader can see, at the same spot on screen.
        val rowIds = transcript.mapTo(HashSet()) { it.id }
        val anchor = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key in rowIds }
        val anchorId = anchor?.key as String?
        val anchorOffset = -(anchor?.offset ?: 0)
        val jumpsAtStart = scrollToBottomTrigger
        loadingOlder = true
        olderError = null
        scope.launch {
            try {
                val result = session.loadOlder(threadId, reportError = false)
                val added = result.getOrNull()
                if (added == null) {
                    olderError = result.exceptionOrNull()?.message ?: lang.pick(en = "Failed to load", zh = "加载失败")
                    return@launch
                }
                // A Jump to latest or a send while the page loaded means the reader has left this spot.
                if (anchorId == null || scrollToBottomTrigger != jumpsAtStart) return@launch
                val freshRows = transcriptRows(
                    session.state.value.visibleTranscript(threadId),
                    activityDetail,
                )
                val index = freshRows.indexOfFirst { row ->
                    row.id == anchorId || row.containsMessage(anchorId)
                }
                if (index <= 0) return@launch
                val offset = if (session.state.value.hasMore[threadId] == true) 1 else 0
                listState.scrollToItem(offset + index, anchorOffset)
            } finally {
                loadingOlder = false
            }
        }
    }

    fun publishFrom(composerDraft: ChatComposerDraft) {
        hudOpen = SlashCommands.opensOnDraft(composerDraft.text)
    }

    ConversationDictation(threadId) { merged ->
        composer.onDictation(merged)
        publishFrom(composer)
    }
    LaunchedEffect(dictationListening) {
        if (dictationListening) focusManager.clearFocus()
    }
    // Stop when computer / tasks / profile / plus open — matching ChatView.swift.
    LaunchedEffect(showingPlus) { if (showingPlus) dictation.stop() }
    LaunchedEffect(showingTasks) { if (showingTasks) dictation.stop() }
    LaunchedEffect(showingProfile) { if (showingProfile) dictation.stop() }
    LaunchedEffect(showingCall) { if (showingCall) dictation.stop() }

    val connection by session.connection.collectAsStateWithLifecycle()
    LaunchedEffect(chatId, threadId, connection?.id) {
        environment.chatPreferences.rememberThread(chat, connection?.id)
    }

    // Opening a chat is what marks it read, exactly as on the desktop — and a
    // message can arrive while it is already on screen, so this keys on the bit
    // rather than running once.
    LaunchedEffect(threadId, chat.unread, showRoomFeed) {
        if (chat.unread && !showRoomFeed) session.markRead(chat)
    }
    // Opening a bot conversation, then the first key in it, lets the computer start its engine before the turn.
    var typedIn by remember(threadId) { mutableStateOf(false) }
    LaunchedEffect(threadId) {
        if (chat is Chat.BotChat) session.sawChat(threadId, typing = false)
    }
    // After a reconnect the session itself refills the open chat's newest page.
    var pageAttempt by remember(threadId) { mutableIntStateOf(0) }
    var pageFailed by remember(threadId) { mutableStateOf(false) }
    // Also re-keyed on the page being loaded: a reconnect drops it, and the refill that follows may fail unseen.
    val pageLoaded = state.hasLoadedPage(threadId)
    LaunchedEffect(threadId, pageAttempt, pageLoaded) {
        pageFailed = false
        session.loadThreadIfNeeded(threadId)
        pageFailed = !session.state.value.hasLoadedPage(threadId)
    }

    val headerCount = if (hasMore) 1 else 0
    // One slot at the bottom, whichever of the three is in it — iOS gives all of
    // them the same `.id(Self.liveBubbleId)` for the same reason: they replace
    // one another, they do not stack.
    val liveCount = if (tail == TranscriptTail.NONE) 0 else 1
    val showDmEmptyHint = isDmRoom && !hasMore && transcript.isEmpty() && liveCount == 0 && pageLoaded
    val showGenericEmptyHint = !isDmRoom && !hasMore && transcript.isEmpty() && liveCount == 0 && state.hasLoadedPage(threadId)
    // Until the first page lands the list would be blank: say it is loading, or offer a retry.
    val showFirstPageLoad = liveCount == 0 && FirstPagePolicy.showsRow(transcript.isEmpty(), pageLoaded, pageFailed)
    val itemCount = headerCount + transcript.size + liveCount +
        (if (showDmEmptyHint || showGenericEmptyHint || showFirstPageLoad) 1 else 0) + 1

    // A conversation grows from the bottom: opening a chat starts on the newest
    // message rather than the oldest.
    var settled by remember(threadId) { mutableStateOf(false) }
    var autoFollow by remember(threadId) { mutableStateOf(true) }
    var programmaticScroll by remember(threadId) { mutableStateOf(false) }

    LaunchedEffect(threadId, itemCount) {
        if (settled || itemCount == 0) return@LaunchedEffect
        programmaticScroll = true
        try {
            listState.scrollToItem(itemCount - 1)
        } finally {
            programmaticScroll = false
        }
        settled = true
        autoFollow = true
    }
    LaunchedEffect(threadId, settled) {
        if (!settled) return@LaunchedEffect
        snapshotFlow { (listState.isScrollInProgress && !programmaticScroll) to listState.canScrollForward }
            .collect { (userScrolling, canScrollForward) ->
                autoFollow = ScrollFollowPolicy.followAfterScroll(userScrolling, canScrollForward, autoFollow)
            }
    }
    LaunchedEffect(threadId, scrollToBottomTrigger) {
        if (scrollToBottomTrigger <= 0 || itemCount == 0) return@LaunchedEffect
        programmaticScroll = true
        try {
            listState.animateScrollToItem(itemCount - 1)
        } finally {
            programmaticScroll = false
        }
    }
    LaunchedEffect(threadId, transcript.lastOrNull()?.id) {
        if (!ScrollFollowPolicy.shouldScrollOnUpdate(settled, autoFollow, itemCount)) return@LaunchedEffect
        programmaticScroll = true
        try {
            listState.animateScrollToItem(itemCount - 1)
        } finally {
            programmaticScroll = false
        }
    }
    // Auto-load older history when scrolled near the top. Gated on settled so
    // the initial scroll-to-bottom on open does not trigger a spurious fetch.
    LaunchedEffect(threadId, hasMore, settled) {
        if (!settled) return@LaunchedEffect
        snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }
            .collect { (index, _) ->
                if (hasMore && settled && index <= 8) triggerLoadOlder()
            }
    }
    // Follow the live row: its arrival, its change of kind, and the text inside
    // it. Keyed on length rather than the string so this fires once per delta
    // batch, and without animation — animating every token turns a smooth stream
    // into a stutter. [tail] is a key of its own because the working row appears
    // with no text at all, and a row nobody scrolls to is a row nobody is told
    // about.
    LaunchedEffect(threadId, tail, liveText?.length ?: 0) {
        if (liveCount == 0 || !ScrollFollowPolicy.shouldScrollOnUpdate(settled, autoFollow && !listState.isScrollInProgress, itemCount)) return@LaunchedEffect
        programmaticScroll = true
        try {
            listState.scrollToItem(itemCount - 1)
        } finally {
            programmaticScroll = false
        }
    }
    // Jumping to a search hit or notification in a room opens the thread directly.
    LaunchedEffect(focusedMessageId) {
        if (focusedMessageId != null) roomFeedOpen = false
    }
    // A search hit lands on its message.
    LaunchedEffect(focusedMessageId, transcript.size) {
        val target = focusedMessageId ?: return@LaunchedEffect
        val index = transcript.indexOfFirst { row ->
            row.id == target || row.containsMessage(target)
        }
        if (index < 0) return@LaunchedEffect
        val turn = transcript[index] as? TranscriptRow.AssistantTurn
        if (turn != null) expandedTurns = expandedTurns + turn.turnId
        listState.scrollToItem(headerCount + index)
        if (turn != null) {
            // The fold can span several screens. Its child brings the actual
            // search hit into view before retiring the pending focus.
            revealedTurnMessageId = target
        } else {
            session.consumeFocus(target)
        }
        settled = true
    }

    val bot = (chat as? Chat.BotChat)?.bot
    // The computer is bot-only; a non-DM room exposes task navigation when the
    // paired desktop supplied a task list.
    val commands = remember(chat, lang) { SlashCommands.forChat(chat, lang) }
    // One handler for the one door. The name pill stopped being the second when
    // it became the way into a bot's profile, so the + now carries every action
    // there is — including both export formats.
    val onAction: (ChatActionId) -> Unit = { action ->
        when (action) {
            ChatActionId.PHOTOS -> {
                pickerDraft = attachmentDraft
                pickPhotos.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                )
            }
            ChatActionId.FILES -> {
                pickerDraft = attachmentDraft
                pickFiles.launch(arrayOf("*/*"))
            }
            ChatActionId.NEW_TASK -> if (!creatingThread && TaskRules.canCreate(chat)) {
                creatingThread = true
                scope.launch {
                    try {
                        val created = when (chat) {
                            is Chat.BotChat -> session.createTask(chat.bot, null)?.let(Chat::BotChat)
                            is Chat.RoomChat -> if (chat.supportsTasks) session.createTask(chat.room, null)
                                ?.let(Chat::RoomChat) else null
                        }
                        if (created == null) {
                            attachmentError = session.actionError ?: lang.pick(en = "Couldn't create this thread. Try again.", zh = "无法创建该对话，请重试。")
                            session.actionError = null
                        } else onSelectTask(created.target)
                    } finally {
                        creatingThread = false
                    }
                }
            }
            ChatActionId.TASKS -> showingTasks = true
            ChatActionId.WATCH_COMPUTER -> {
                // iOS stops on showingComputer; Android leaves ChatScreen when
                // Computer is pushed, but stop here too so capture ends before
                // the navigation frame, not only on dispose.
                dictation.stop()
                if (bot != null) onOpenComputer(bot.id)
            }
            ChatActionId.SETTINGS -> if (bot != null) showingProfile = true
            ChatActionId.SHARE_MARKDOWN -> share(scope, environment, threadId, ShareFormat.MARKDOWN)
            ChatActionId.SHARE_JSON -> share(scope, environment, threadId, ShareFormat.JSON)
            ChatActionId.INTERRUPT -> when {
                bot != null -> scope.launch { session.interrupt(bot) }
                roomChat != null -> scope.launch { session.interruptRoom(roomChat.room) }
            }
        }
        Unit
    }

    // A slash command that navigates clears the draft the way emptying the
    // field does — including its provenance, so a spoken word cannot outlive it.
    fun clearDraft() {
        composer.onTypedChange("")
        publishFrom(composer)
    }

    /**
     * The port of iOS `submit(_ explicitText:)`. A command or a chip sends its
     * own prompt and still clears the composer, exactly as the Swift does: the
     * `/dif` you had half-typed is what you were asking for, and leaving it
     * behind would send it again on the next tap of the send button.
     */
    fun beginReply(message: Message) {
        val text = MessageActions.copyableText(message) ?: return
        replyTarget = ReplyTarget(message.id, ReplyQuote.snippet(text))
    }

    fun submit(explicitText: String? = null) {
        // Cancels an in-flight permission prompt before it can open the
        // microphone after the message has already been sent.
        dictation.stop()
        val typed = (explicitText ?: draft).trim()
        val snippet = replyTarget?.snippet.orEmpty()
        val quotedTarget = replyTarget
        // An attachment-only send stays a file send: an empty body is not quoted.
        fun outgoingText(body: String): String =
            if (body.isEmpty()) body else ReplyQuote.outgoing(snippet, body)
        fun clearReplyIfSame() {
            if (replyTarget == quotedTarget) replyTarget = null
        }
        // With attachments waiting, the message is the attachments plus
        // whatever was typed; the draft is cleared only once they are sent.
        if (attachments.isNotEmpty()) {
            if (preparingAttachments || sendingMessage) return
            val outgoing = attachments.toList()
            val draftAtSend = draft
            val payload = outgoingText(typed)
            sendingMessage = true
            attachmentError = null
            showingPlus = false
            scope.launch {
                val sent = try {
                    session.send(payload, outgoing, chat)
                } finally {
                    sendingMessage = false
                }
                if (!sent) {
                    attachmentError = session.actionError ?: lang.pick(en = "Couldn't send this message. Try again.", zh = "无法发送这条消息，请重试。")
                    session.actionError = null
                    return@launch
                }
                clearReplyIfSame()
                // Compare with what was in the field at tap time, so a newer
                // edit made while uploading survives the clear.
                if (composer.text == draftAtSend) {
                    composer.onSend()
                    publishFrom(composer)
                }
                if (attachments.map { it.id } == outgoing.map { it.id }) attachments.clear()
                haptics.play(HapticCue.SEND)
            }
            return
        }
        if (typed.isEmpty() || sendingMessage) return
        val rawBeforeSend = draft
        val provenanceBeforeSend = composer.provenance
        val payload = outgoingText(typed)
        autoFollow = true
        scrollToBottomTrigger++
        composer.onSend()
        // Clearing the draft closes the HUD through the rule above, which is
        // how iOS's `showCommandHUD = false` on submit happens as well.
        publishFrom(composer)
        // Where iOS plays `SoundEffects.playSent()` and a medium impact. The
        // motor only: the sound there is an Apple system id with no counterpart
        // here, and the keyboard already owns that job on this platform.
        haptics.play(HapticCue.SEND)
        // Held until the send returns so a second tap (or a second Return)
        // cannot send the same words twice; the draft is already clear, and
        // this closes the race behind it.
        sendingMessage = true
        scope.launch {
            try {
                if (session.send(payload, chat)) {
                    clearReplyIfSame()
                } else {
                    composer.restoreAfterFailedSend(rawBeforeSend, provenanceBeforeSend)
                    publishFrom(composer)
                    attachmentError = session.actionError ?: lang.pick(
                        en = "Couldn't send this message. Try again.",
                        zh = "无法发送这条消息，请重试。",
                    )
                    session.actionError = null
                }
            } catch (cancelled: CancellationException) {
                // Leaving the chat cancels the request, and the draft was already cleared:
                // keep the typed words where the next open of this chat finds them.
                chatPreferences.saveThreadDraft(
                    draftKey,
                    ComposerDraftPolicy.provenanceAfterFailedSend(provenanceBeforeSend, composer.provenance).typedSnapshot,
                )
                throw cancelled
            } finally {
                sendingMessage = false
            }
        }
    }

    fun selectCommand(command: SlashCommand) {
        // Null for a command that sends: `submit` below plays the send cue, and
        // two effects back to back on one gesture are one muddled buzz.
        CompanionHaptics.forCommand(command.effect)?.let { haptics.play(it) }
        when (val effect = command.effect) {
            SlashEffect.OpenComputer -> {
                // Stop before clearing, not after: a partial still in flight
                // would land on the draft this just emptied. iOS stops on
                // `showingComputer`; Android leaves ChatScreen when Computer is
                // pushed, so stop here too — before the navigation frame, not
                // only on dispose.
                dictation.stop()
                clearDraft()
                if (bot != null) onOpenComputer(bot.id)
            }

            SlashEffect.OpenTasks -> {
                dictation.stop()
                clearDraft()
                showingTasks = true
            }

            is SlashEffect.Send -> submit(effect.prompt)
        }
        hudOpen = false
    }

    /**
     * Closing takes back the `/` that opened the HUD and nothing else. Routed
     * around [publishFrom] when the draft did not change, because re-applying
     * the open rule to an unchanged `/dif` would reopen what was just closed.
     */
    fun closeHud() {
        val next = SlashCommands.draftAfterClose(draft)
        if (next != draft) {
            composer.onTypedChange(next)
            publishFrom(composer)
        }
        hudOpen = false
    }

    // Selection closes before the thread does. Drafts stay put either way.
    fun goBack() {
        if (selectingMessageId != null) {
            selectingMessageId = null
            return
        }
        if (supportsRoomTasks && !roomFeedOpen && roomSummaries != null) {
            roomFeedOpen = true
        } else {
            onBack()
        }
    }

    BackHandler(enabled = tabOverviewOpen) { tabOverviewOpen = false }
    BackHandler(enabled = !tabOverviewOpen && showingPlus) { showingPlus = false }
    // Back dismisses an open panel before it leaves the screen — the platform's
    // own gesture, applied to the HUD the way it already was to the + sheet.
    // Text selection is next, inside [goBack], still ahead of leaving the chat.
    BackHandler(enabled = !tabOverviewOpen && !showingPlus && hudOpen) { closeHud() }
    BackHandler(enabled = !tabOverviewOpen && !showingPlus && !hudOpen) { goBack() }

    val botTabs: List<BotTask> = remember(bot, threadId, state.queuedThreadIds) {
        if (bot == null) emptyList()
        else {
            val listed = bot.sidebarTabs(queuedThreadIds = state.queuedThreadIds)
            // A delegation run opens directly (from a notification) but never
            // lists: keep the open thread tabbed so the strip still names it.
            val withCurrent = if (listed.any { it.threadId == threadId }) listed
            else bot.tasks?.firstOrNull { it.threadId == threadId }?.let { listed + it } ?: listed
            withCurrent.ifEmpty {
                listOf(
                    BotTask(
                        threadId = bot.threadId,
                        title = strings.mainLabel,
                        createdAt = bot.createdAt,
                        busy = bot.busy,
                        unread = bot.unread,
                    ),
                )
            }
        }
    }

    fun switchToTab(targetThreadId: String) {
        if (bot == null || targetThreadId == threadId) return
        dictation.stop()
        val targetBot = bot.forTask(targetThreadId) ?: bot
        onSelectTask(Chat.BotChat(targetBot).target)
    }

    fun createNewTab() {
        if (bot == null || creatingThread) return
        creatingThread = true
        scope.launch {
            try {
                val updatedBot = session.createTask(bot, title = null)
                if (updatedBot != null) {
                    val newest = updatedBot.visibleTasks.maxByOrNull { it.createdAt }
                    val targetBot = newest?.let { updatedBot.forTask(it.threadId) } ?: updatedBot
                    onSelectTask(Chat.BotChat(targetBot).target)
                }
            } finally {
                creatingThread = false
            }
        }
    }

    fun requestCloseTab(tab: BotTask) {
        if (bot == null || tab.threadId == bot.canonicalMainThreadId() || !TaskRules.canDelete(tab, bot)) return
        closeTabError = null
        pendingCloseTab = tab
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val contentMaxWidth = ChatLayoutPolicy.contentMaxWidth(maxWidth, maxHeight)
        CompositionLocalProvider(LocalChatContentMaxWidth provides contentMaxWidth) {
        Box(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .then(if (tabOverviewOpen) Modifier.blur(18.dp) else Modifier),
        ) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    // Tapping the transcript puts the keyboard away, the way
                    // it does on iOS. `detectTapGestures` and not `clickable`:
                    // the transcript is not a button, so it should not answer
                    // to TalkBack as one, and a tap a row has already taken —
                    // a link, a card button — never reaches this far.
                    .pointerInput(Unit) {
                        detectTapGestures { focusManager.clearFocus() }
                    },
            ) {
                if (showRoomFeed && roomChat != null) {
                    RoomFeedView(
                        room = roomChat.room,
                        bots = state.bots,
                        summaries = roomSummaries.orEmpty(),
                        loading = roomSummariesLoading,
                        onOpenThread = { tid ->
                            scope.launch {
                                // A refused switch leaves the room on its current thread, so the feed stays for another try.
                                val task = roomChat.room.tasks?.firstOrNull { it.threadId == tid }
                                if (task != null && session.switchTask(task, roomChat.room) != null) {
                                    onSelectTask(ChatTarget.Room(roomChat.room.id, tid))
                                    roomFeedOpen = false
                                }
                            }
                        },
                        onCreateThreadAndSend = { text ->
                            // A post that failed after its thread was made retries into that thread, not a second one.
                            val room = startedThread ?: run {
                                val previousIds = roomChat.room.tasks.orEmpty().map { it.threadId }.toSet()
                                val updatedRoom = session.createTask(roomChat.room, null)
                                val newTid = updatedRoom?.tasks.orEmpty()
                                    .firstOrNull { it.threadId !in previousIds }?.threadId
                                    ?: updatedRoom?.tasks.orEmpty().maxByOrNull { it.createdAt }?.threadId
                                    ?: updatedRoom?.threadId
                                if (updatedRoom != null && newTid != null) updatedRoom.copy(threadId = newTid).also { startedThread = it } else null
                            }
                            val sent = room != null && session.send(text, Chat.RoomChat(room))
                            if (sent && room != null) {
                                startedThread = null
                                onSelectTask(ChatTarget.Room(room.id, room.threadId))
                                roomFeedOpen = false
                            }
                            sent
                        },
                        modifier = Modifier
                            .align(Alignment.Center)
                            .widthIn(max = contentMaxWidth)
                            .fillMaxSize(),
                    )
                } else {
                val showSenderHeaderByIndex = remember(transcript, chat, isMultiSpeaker) {
                    var lastSpeakerId: String? = null
                    List(transcript.size) { idx ->
                        val row = transcript[idx]
                        if (row !is TranscriptRow.Single) return@List false
                        val m = row.message
                        val visibleNonActivity = m.kind != Message.Kind.ACTIVITY &&
                            !(m.kind == Message.Kind.DIGEST && m.text.isNullOrBlank())
                        if (!visibleNonActivity) return@List false
                        val speakerId = if (m.role == Message.Role.BOT) {
                            m.from?.botId ?: (chat as? Chat.BotChat)?.bot?.id
                        } else null
                        val otherBot = chat is Chat.BotChat && m.from != null && m.from?.botId != chat.bot.id
                        val show = m.role == Message.Role.BOT &&
                            (otherBot || isMultiSpeaker) &&
                            speakerId != lastSpeakerId
                        lastSpeakerId = speakerId
                        show
                    }
                }
                val nowMs = remember(transcript.size) { System.currentTimeMillis() }

                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .widthIn(max = contentMaxWidth)
                        .fillMaxSize()
                        .testTag("chat-transcript"),
                    contentPadding = PaddingValues(
                        start = 12.dp,
                        end = 12.dp,
                        // Room for the floating face + browser tab strip when scrolled to the top.
                        top = if (bot != null) TAB_HEADER_CLEARANCE else HEADER_CLEARANCE,
                        bottom = 12.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (hasMore) {
                        item(key = LOAD_EARLIER_KEY) {
                            OlderHistoryRow(
                                loading = loadingOlder,
                                error = olderError,
                                onRetry = { triggerLoadOlder() },
                            )
                        }
                    }

                    if (showDmEmptyHint) {
                        item(key = DM_EMPTY_KEY) {
                            DmRoomEmptyHint(
                                name = chat.displayName(lang),
                                members = roomMembers,
                                lang = lang,
                            )
                        }
                    } else if (showGenericEmptyHint) {
                        item(key = GENERIC_EMPTY_KEY) {
                            EmptyChatHint(chat = chat, lang = lang)
                        }
                    } else if (showFirstPageLoad) {
                        item(key = FIRST_PAGE_KEY) {
                            OlderHistoryRow(
                                loading = !pageFailed,
                                error = if (pageFailed) "" else null,
                                onRetry = { pageAttempt++ },
                            )
                        }
                    }

                    itemsIndexedKeyed(transcript) { index, message ->
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            // A gap in time is worth marking; a timestamp on every
                            // message is just noise.
                            if (TranscriptLayout.startsNewRowStretch(transcript, index)) {
                                ConversationTime(message.at, nowMs, lang)
                            }
                            when (message) {
                                is TranscriptRow.Single -> {
                                    val msg = message.message
                                    val showSenderHeader = showSenderHeaderByIndex.getOrElse(index) { false }
                                    MessageRow(
                                        chat = chat,
                                        message = msg,
                                        // One tail per run of bubbles from the same author,
                                        // not one per bubble.
                                        endsRun = TranscriptLayout.endsRowRun(transcript, index),
                                        showSenderHeader = showSenderHeader,
                                        openLink = ::openLink,
                                        openAttachment = ::openAttachment,
                                        openThread = ::openThread,
                                        selectingMessageId = selectingMessageId,
                                        onStartSelecting = { selectingMessageId = it },
                                        onEndSelecting = { selectingMessageId = null },
                                        onReply = ::beginReply,
                                    )
                                }
                                is TranscriptRow.ActivityRun -> ActivityRunChip(message.items, chat.threadId, ::openThread)
                                is TranscriptRow.AssistantTurn -> AssistantTurnChip(
                                    turn = message,
                                    chat = chat,
                                    expanded = message.turnId in expandedTurns,
                                    revealMessageId = revealedTurnMessageId,
                                    onRevealed = { target ->
                                        session.consumeFocus(target)
                                        if (revealedTurnMessageId == target) revealedTurnMessageId = null
                                    },
                                    onToggle = {
                                        expandedTurns = if (message.turnId in expandedTurns) expandedTurns - message.turnId
                                            else expandedTurns + message.turnId
                                    },
                                    openLink = ::openLink,
                                    openAttachment = ::openAttachment,
                                    openThread = ::openThread,
                                    selectingMessageId = selectingMessageId,
                                    onStartSelecting = { selectingMessageId = it },
                                    onEndSelecting = { selectingMessageId = null },
                                    onReply = ::beginReply,
                                )
                            }
                        }
                    }

                    if (liveCount == 1) {
                        item(key = LIVE_BUBBLE_KEY) {
                            if (tail == TranscriptTail.WORKING) {
                                val activeBot = (chat as? Chat.BotChat)?.bot
                                val activeTaskTitle = activeBot?.tasks?.firstOrNull { it.threadId == chat.threadId }?.localizedTitle(lang)
                                WorkingBubble(
                                    name = chat.name,
                                    color = chat.color,
                                    chat = chat,
                                    activity = activeBot?.activity,
                                    waitingOnTeammate = activeBot?.waitingOnTeammate == true,
                                    runtimeStatus = state.threadStatuses[chat.threadId],
                                    threadTitle = activeTaskTitle,
                                    rawTranscript = rawTranscript,
                                )
                            } else {
                                StreamingBubble(text = liveText, reasoning = liveReasoning)
                            }
                        }
                    }
                    item(key = "bottom-anchor") {
                        Spacer(Modifier.height(1.dp))
                    }
                }
                }

                ChatHeader(
                    chat = chat,
                    face = remember(chat, rawTranscript) {
                        MausState.forChat(chat, rawTranscript.lastOrNull())
                    },
                    unreadElsewhere = remember(state, chat) {
                        (state.unreadCount - if (chat.unread) 1 else 0).coerceAtLeast(0)
                    },
                    onBack = { goBack() },
                    onOpenModelPicker = {
                        if (bot != null) {
                            dictation.stop()
                            focusManager.clearFocus()
                            pickingModelSheet = true
                        }
                    },
                    // A bot's face and its name pill are both the door to its
                    // profile; a room has no profile, so its pill opens the same
                    // sheet the + does.
                    onOpenProfile = {
                        if (bot != null) {
                            showingProfile = true
                        } else {
                            dictation.stop()
                            focusManager.clearFocus()
                            showingPlus = true
                        }
                    },
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .widthIn(max = contentMaxWidth)
                        .testTag("chat-header"),
                    showBackButton = showBackButton,
                    roomMembers = roomMembers,
                )

                // Quiet while the stream is healthy; one tap to reconnect when
                // it is not. Sits under the floating header, over the transcript.
                Column(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(
                            top = if (bot != null && botTabs.isNotEmpty()) 106.dp else 58.dp,
                            start = 12.dp,
                            end = 12.dp,
                        )
                        .widthIn(max = contentMaxWidth)
                        .zIndex(2f),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    ConnectionStatusBanner()

                    val limit = blockedLimit
                    if (bot != null && limit != null && !chat.busy && !limitContinueScheduled) {
                        Surface(
                            color = AppColors.status.warningContainer,
                            shape = RoundedCornerShape(14.dp),
                            tonalElevation = 2.dp,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = lang.pick(
                                        en = "${limit.name.ifBlank { limit.engine }} usage limit reached",
                                        zh = "${limit.name.ifBlank { limit.engine }} 用量已达上限",
                                    ),
                                    style = MaterialTheme.typography.labelLarge,
                                    color = AppColors.status.onWarningContainer,
                                )
                                Text(
                                    text = lang.pick(
                                        en = "Schedule automatic continuation after limit reset.",
                                        zh = "可在限额重置后自动继续当前对话。",
                                    ),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = AppColors.status.onWarningContainer.copy(alpha = 0.85f),
                                )
                            }
                            TextButton(
                                enabled = !schedulingLimitContinue,
                                onClick = {
                                    schedulingLimitContinue = true
                                    scope.launch {
                                        val ok = session.continueAfterLimitReset(bot)
                                        schedulingLimitContinue = false
                                        if (ok) limitContinueScheduled = true
                                    }
                                },
                            ) {
                                Text(
                                    text = lang.pick(en = "Continue on reset", zh = "重置后继续"),
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                    }
                    }
                }

                if (bot != null && botTabs.isNotEmpty()) {
                    val mainThreadId = bot.canonicalMainThreadId()
                    BrowserTabStrip(
                        tabs = botTabs,
                        activeThreadId = threadId,
                        mainThreadId = mainThreadId,
                        creating = creatingThread,
                        onSelectTab = { switchToTab(it) },
                        onLongPressTab = { tabOverviewOpen = true },
                        canClose = { TaskRules.canDelete(it, bot) },
                        onCloseTab = ::requestCloseTab,
                        onNewTab = ::createNewTab,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .zIndex(2f)
                            .widthIn(max = contentMaxWidth)
                            .padding(top = 54.dp),
                    )
                }
                val canScrollForward by remember { derivedStateOf { listState.canScrollForward } }
                if (!showRoomFeed &&
                    ScrollFollowPolicy.shouldShowJumpToBottom(
                        settled = settled,
                        autoFollow = autoFollow,
                        canScrollForward = canScrollForward,
                    ) &&
                    !showingPlus &&
                    !tabOverviewOpen
                ) {
                    ChromeButton(
                        icon = Icons.Filled.KeyboardArrowDown,
                        contentDescription = strings.lang.pick(en = "Jump to latest", zh = "跳到最新"),
                        onClick = {
                            autoFollow = true
                            scrollToBottomTrigger++
                        },
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = 16.dp, bottom = 12.dp)
                            .zIndex(3f),
                    )
                }
            }

            if (!showRoomFeed) {
            // The stop behind the round action: the bot itself in a DM, the
            // room's whole turn in a room. Null where no turn can be stopped,
            // and the button keeps the send rules instead.
            val onInterruptAction: (() -> Unit)? = when {
                bot != null -> { { scope.launch { session.interrupt(bot) } } }
                roomChat != null -> { { scope.launch { session.interruptRoom(roomChat.room) } } }
                else -> null
            }
            Composer(
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .widthIn(max = contentMaxWidth)
                    .testTag("chat-composer"),
                name = chat.name,
                isDmRoom = isDmRoom,
                lang = lang,
                draftValue = composer.value,
                accessory = ComposerAccessories.accessory(
                    hudOpen = hudOpen,
                    draft = draft,
                    busy = chat.busy,
                    pendingApproval = pendingApproval,
                    hasQuickReplies = predictiveChips.isNotEmpty(),
                    hasAttachments = attachments.isNotEmpty(),
                ),
                commands = commands,
                chips = predictiveChips,
                plusOpen = showingPlus,
                dictationListening = dictationListening,
                dictationLocked = dictationLocked,
                dictationError = dictationError?.let { SpeechDictation.localized(it, lang) },
                attachments = attachments,
                sending = sendingMessage,
                preparing = preparingAttachments,
                busy = chat.busy,
                engineCanSteer = engineCanSteer,
                queuedSends = queuedSends,
                steerAllQueued = roomChat == null,
                steering = steering,
                onSteerQueued = steerQueuedNow,
                onCancelQueued = { queued ->
                    scope.launch { session.cancelQueued(queued, chat) }
                },
                onEditQueued = { queued ->
                    // The computer drops it from the queue first; only a
                    // confirmed removal hands the words back, so a send that
                    // already joined the turn is never resent. The composer is
                    // this conversation's cached draft, so a thread switch
                    // mid-request still lands the words in the right place.
                    val target = composer
                    scope.launch {
                        if (session.cancelQueued(queued, chat)) {
                            target.onTypedChange(queued.editDraft(keeping = target.text))
                            publishFrom(target)
                        }
                    }
                },
                openingFileName = openingFileName,
                attachmentError = fileOpenError ?: attachmentError,
                onRemoveAttachment = { attachment ->
                    if (!preparingAttachments && !sendingMessage) {
                        attachments.removeAll { it.id == attachment.id }
                        attachmentError = null
                    }
                },
                onPreviewAttachment = { attachment ->
                    filePreview = FilePreviewItem(
                        file = null,
                        filename = attachment.name,
                        contentType = attachment.mime,
                        data = attachment.data,
                    )
                },
                onOpenAnyway = outsideFile?.let { (path, message) -> { openFile(path, message, allowOutside = true) } },
                onDismissError = {
                    fileOpenError = null
                    outsideFile = null
                    attachmentError = null
                },
                onTogglePlus = {
                    // iOS drops the composer's focus before the sheet rises; a
                    // keyboard under it would leave the sheet nowhere to go.
                    dictation.stop()
                    if (!showingPlus) focusManager.clearFocus()
                    showingPlus = !showingPlus
                },
                onDraftValueChange = { next ->
                    if (dictationLocked) return@Composer
                    composer.onValueChange(next)
                    publishFrom(composer)
                    if (!typedIn && chat is Chat.BotChat && next.text.isNotEmpty()) {
                        typedIn = true
                        scope.launch { session.sawChat(threadId, typing = true) }
                    }
                },
                onToggleDictation = {
                    focusManager.clearFocus()
                    dictation.toggle(capturing = draft)
                },
                onSend = { submit() },
                onInterrupt = onInterruptAction,
                onVoice = if (bot != null) {
                    {
                        focusManager.clearFocus()
                        bot?.let { callController?.start(it) }
                    }
                } else {
                    null
                },
                onToggleHud = {
                    dictation.stop()
                    haptics.play(HapticCue.SELECT)
                    hudOpen = !hudOpen
                },
                // The button, not the back gesture — `closeHud` is also what the
                // BackHandler calls, and Android already gives back its own feel.
                onCloseHud = {
                    haptics.play(HapticCue.SELECT)
                    closeHud()
                },
                onSelectCommand = { selectCommand(it) },
                // A chip is the whole message, sent on the tap.
                onSelectChip = { submit(it.prompt) },
                shiftEnterOnly = sendOnlyWithShiftEnter,
                replyTarget = replyTarget,
                onDismissReply = { replyTarget = null },
                mentionCandidates = remember(roomChat, state.bots) {
                    roomChat?.let { MentionRules.mentionableBots(it.room, state.bots) }.orEmpty()
                },
            )
            }
        }

        val appStrings = LocalAppStrings.current
        PlusSheet(
            open = showingPlus,
            actions = remember(chat, pendingApproval, canAddAttachment, appStrings) {
                ChatActions.sheet(
                    chat = chat,
                    hasPendingApproval = pendingApproval,
                    canAddAttachment = canAddAttachment,
                    strings = appStrings,
                )
            },
            onDismiss = { showingPlus = false },
            onAction = {
                showingPlus = false
                onAction(it)
            },
            onCompact = if (bot != null && !chat.busy && !compacting) {
                {
                    showingPlus = false
                    compacting = true
                    scope.launch {
                        session.compact(bot)
                        compacting = false
                    }
                }
            } else null,
        )

        if (tabOverviewOpen && bot != null) {
            val mainThreadId = bot.canonicalMainThreadId()
            TabOverviewOverlay(
                tabs = botTabs,
                activeThreadId = threadId,
                mainThreadId = mainThreadId,
                state = state,
                creating = creatingThread,
                onSelectTab = { targetId ->
                    tabOverviewOpen = false
                    switchToTab(targetId)
                },
                canClose = { TaskRules.canDelete(it, bot) },
                onCloseTab = ::requestCloseTab,
                onNewTab = {
                    tabOverviewOpen = false
                    createNewTab()
                },
                onDismiss = { tabOverviewOpen = false },
            )
        }
        }
        }
    }

    pendingCloseTab?.let { tab ->
        val live = bot?.tasks.orEmpty().firstOrNull { it.threadId == tab.threadId } ?: tab
        AlertDialog(
            onDismissRequest = { if (!closingTab) pendingCloseTab = null },
            title = { Text(lang.pick(en = "Delete ${TaskRules.title(live, lang)}?", zh = "要删除“${TaskRules.title(live, lang)}”吗？")) },
            text = {
                Text(
                    closeTabError ?: lang.pick(
                        en = "This conversation will be deleted. Generated files are kept.",
                        zh = "这条对话将被删除，生成的文件会保留。",
                    ),
                )
            },
            confirmButton = {
                TextButton(enabled = !closingTab && bot != null && TaskRules.canDelete(live, bot), onClick = {
                    if (bot == null) return@TextButton
                    closingTab = true
                    closeTabError = null
                    scope.launch {
                        val updated = session.deleteTask(live, bot)
                        closingTab = false
                        if (updated == null) {
                            closeTabError = session.actionError ?: lang.pick(
                                en = "Couldn't delete this thread. Try again.",
                                zh = "无法删除该对话，请重试。",
                            )
                            session.actionError = null
                        } else {
                            pendingCloseTab = null
                            if (live.threadId == threadId) switchToTab(bot.canonicalMainThreadId())
                        }
                    }
                }) { Text(strings.delete, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(enabled = !closingTab, onClick = { pendingCloseTab = null }) { Text(strings.cancel) }
            },
        )
    }

    if (showingTasks) {
        if (chat.supportsTasks) TaskSheet(chat = chat, onDismiss = { showingTasks = false }, onSelectTask = onSelectTask, onDeletedCurrent = onBack)
    }

    if (showingProfile && bot != null) {
        AgentProfileSheet(
            bot = bot,
            onDismiss = { showingProfile = false },
            onOpenOverview = {
                onOpenOverview(it)
                showingProfile = false
            },
            onOpenComputer = {
                showingProfile = false
                onOpenComputer(it)
            },
            onOpenConnectedApps = {
                showingProfile = false
                onOpenConnectedApps()
            },
            onOpenRoutines = {
                showingProfile = false
                onOpenRoutines()
            },
            onShare = {
                share(scope, environment, threadId, ShareFormat.MARKDOWN)
            },
            onSelectThread = { target ->
                showingProfile = false
                onSelectTask(Chat.BotChat(target).target)
            },
            onOpenSpace = onOpenSpace,
        )
    }

    if (pickingModelSheet && bot != null) {
        ChatModelPickerSheet(
            bot = bot,
            onDismiss = { pickingModelSheet = false },
        )
    }

    filePreview?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = {
                filePreview = null
                scope.launch(Dispatchers.IO) { filePreviews.dismiss(item) }
            },
            filePreviews = filePreviews,
        )
    }
}

private fun share(
    scope: kotlinx.coroutines.CoroutineScope,
    environment: CompanionEnvironment,
    threadId: String,
    format: ShareFormat,
) {
    scope.launch {
        val session = environment.session
        val exported = session.export(threadId, format.wire) ?: return@launch
        environment.shareTranscript(exported, format)?.let { session.actionError = it }
    }
}

private const val LOAD_EARLIER_KEY = "companion.loadEarlier"
private const val LIVE_BUBBLE_KEY = "companion.live"
private const val DM_EMPTY_KEY = "companion.dmEmpty"
private const val GENERIC_EMPTY_KEY = "companion.genericEmpty"
private const val FIRST_PAGE_KEY = "companion.firstPage"

/**
 * Inline affordance for automatic older-history loading: a subtle spinner
 * while fetching, an inline retry on error, otherwise a quiet load trigger.
 */
@Composable
internal fun OlderHistoryRow(
    loading: Boolean,
    error: String?,
    onRetry: () -> Unit,
) {
    val lang = LocalAppStrings.current.lang
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        when {
            error != null -> {
                TextButton(onClick = onRetry) {
                    Text(
                        lang.pick(en = "Retry", zh = "重试"),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
            loading -> {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                    )
                    Text(
                        lang.pick(en = "Loading…", zh = "正在加载…"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = secondaryTint,
                    )
                }
            }
            else -> {
                TextButton(onClick = onRetry) {
                    Text(
                        lang.pick(en = "Load earlier messages", zh = "加载更早消息"),
                        style = MaterialTheme.typography.bodySmall,
                        color = secondaryTint,
                    )
                }
            }
        }
    }
}

@Composable
private fun EmptyChatHint(chat: Chat, lang: UiLanguage) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ChatAvatar(chat = chat, size = 48.dp, state = MausState.IDLE, animated = false)
        Text(
            text = chat.displayName(lang),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Text(
            text = lang.pick(
                en = "Send a message to start this conversation.",
                zh = "发送一条消息即可开始这段对话。",
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 360.dp),
        )
    }
}

/** The PC's empty DM room: member faces, the room's name, and how to reply. */
@Composable
private fun DmRoomEmptyHint(
    name: String,
    members: List<Bot>,
    lang: UiLanguage,
) {
    val preview = RoomHeaderPolicy.memberFacePreview(members)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (preview.shown.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                preview.shown.forEach { member ->
                    BotAvatar(bot = member, size = 44.dp, animated = false)
                }
            }
        }
        Text(
            text = name,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Text(
            text = RoomCopy.emptyHint(lang),
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 380.dp),
        )
    }
}

/**
 * The widest a chat column may grow for the current pane. 560dp in portrait,
 * the whole pane in landscape — the same value the chat header, transcript,
 * composer and bubbles read, so they all widen together.
 */
internal val LocalChatContentMaxWidth = staticCompositionLocalOf {
    ChatLayoutPolicy.PORTRAIT_CONTENT_MAX_WIDTH
}

/** `itemsIndexed` with the message id as the key — one call site, one helper. */
private fun androidx.compose.foundation.lazy.LazyListScope.itemsIndexedKeyed(
    messages: List<TranscriptRow>,
    content: @Composable (Int, TranscriptRow) -> Unit,
) {
    items(
        count = messages.size,
        key = { messages[it].id },
        itemContent = { index -> content(index, messages[index]) },
    )
}

// Clear of the floating row (6 dp + a 43 dp button + 15 dp), plus the tab strip
// under it in a bot chat. The page stays solid that far, so scrolled text never
// shows through the pills or between the tabs, then fades out over HEADER_FADE.
private val HEADER_CLEARANCE = 64.dp
private val TAB_HEADER_CLEARANCE = 110.dp
private val HEADER_FADE = 20.dp

/**
 * Floating header: a round back button, a pill with the bot's face, name and
 * thread, and a PC-style model selector pill on the right. All opaque, hairlined,
 * over the page; nothing blurs and nothing casts a shadow.
 */
@Composable
private fun ChatHeader(
    chat: Chat,
    face: MausState,
    unreadElsewhere: Int,
    onBack: () -> Unit,
    onOpenModelPicker: () -> Unit,
    onOpenProfile: () -> Unit,
    modifier: Modifier = Modifier,
    showBackButton: Boolean = true,
    roomMembers: List<Bot> = emptyList(),
) {
    val page = MaterialTheme.colorScheme.background
    val bot = (chat as? Chat.BotChat)?.bot
    val solid = if (bot != null) TAB_HEADER_CLEARANCE else HEADER_CLEARANCE
    Box(modifier = modifier.fillMaxWidth()) {
        Spacer(
            modifier = Modifier
                .fillMaxWidth()
                .height(solid + HEADER_FADE)
                .background(
                    Brush.verticalGradient(
                        0f to page,
                        solid / (solid + HEADER_FADE) to page,
                        1f to page.copy(alpha = 0f),
                    ),
                ),
        )
        ConversationHeader(showBackButton, onBack, unreadElsewhere, name = {
            NamePill(chat = chat, face = face, onOpen = onOpenProfile, members = roomMembers)
        }) {
            if (chat is Chat.RoomChat && roomMembers.isNotEmpty()) {
                Spacer(Modifier.width(4.dp))
                RoomMemberFaces(members = roomMembers)
            }
            if (bot != null) {
                Spacer(Modifier.width(4.dp))
                ModelPickerPill(bot = bot, onClick = onOpenModelPicker)
            }
        }
    }
}

@Composable
internal fun ConversationHeader(
    showBackButton: Boolean,
    onBack: () -> Unit,
    unreadElsewhere: Int = 0,
    name: @Composable () -> Unit,
    actions: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 10.dp, end = 10.dp, top = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showBackButton) {
            BackPill(unreadElsewhere = unreadElsewhere, onBack = onBack)
            Spacer(Modifier.width(4.dp))
        }
        Box(modifier = Modifier.weight(1f)) { name() }
        actions()
    }
}

@Composable
internal fun ConversationTime(at: Double, nowMs: Long, lang: UiLanguage) {
    Box(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = RelativeStamp.separator(
                at,
                nowMs,
                locale = Locale.getDefault(),
                lang = lang,
            ),
            style = MaterialTheme.typography.labelSmall,
            color = secondaryTint,
            modifier = Modifier
                .background(secondaryTint.copy(alpha = 0.08f), CircleShape)
                .padding(horizontal = 10.dp, vertical = 3.dp),
        )
    }
}

@Composable
internal fun ConversationDictation(threadId: String, onTranscript: (String) -> Unit) {
    val lifecycleOwner = LocalLifecycleOwner.current
    val dictation = LocalCompanion.current.dictation
    // A call listens through the same recognizer; its speech is not this composer's draft.
    val callActive by rememberUpdatedState(LocalCallController.current?.activeBot != null)
    // Bind dictation to this chat's lifecycle: leaving the screen (including
    // pushing Computer) and process background both stop capture.
    DisposableEffect(lifecycleOwner, threadId) {
        dictation.bind(lifecycleOwner)
        onDispose { dictation.unbind(lifecycleOwner) }
    }

    // Always join against the text frozen at capture start. A newer partial
    // then replaces the older partial instead of duplicating it. Skip the
    // first emission: StateFlow replays a sticky transcript from a prior
    // session, and applying that on open would clobber this chat's draft.
    LaunchedEffect(threadId, dictation) {
        var first = true
        dictation.transcript.collect { next ->
            if (first) {
                first = false
                return@collect
            }
            if (callActive) return@collect
            val merged = Dictation.draft(base = dictation.base, transcript = next)
            onTranscript(merged)
        }
    }
}

/** Who is in this room: the PC's stacked faces, with `+N` past the first three. */
@Composable
private fun RoomMemberFaces(members: List<Bot>) {
    val preview = RoomHeaderPolicy.memberFacePreview(members)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        modifier = Modifier.testTag("room-member-faces"),
    ) {
        preview.shown.forEach { member ->
            BotAvatar(bot = member, size = 20.dp, animated = false)
        }
        if (preview.overflow > 0) {
            Box(
                modifier = Modifier
                    .height(20.dp)
                    .defaultMinSize(minWidth = 20.dp)
                    .background(secondaryTint.copy(alpha = 0.12f), CircleShape)
                    .padding(horizontal = 4.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "+${preview.overflow}",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Medium,
                    ),
                    color = secondaryTint,
                )
            }
        }
    }
}

@Composable
internal fun ModelPickerPill(bot: Bot, onClick: () -> Unit) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val modelName = ModelRules.shortModelLabel(bot.modelSelection.model).ifBlank {
        lang.pick(en = "Model", zh = "模型")
    }
    EnginePill(modelName, "${bot.modelSelection.instanceId} ${bot.modelSelection.model}", onClick)
}

@Composable
internal fun EnginePill(modelName: String, provider: String, onClick: (() -> Unit)? = null) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    Row(
        modifier = Modifier
            .height(CHROME_BUTTON)
            .chromeCapsule()
            .then(if (onClick == null) Modifier else Modifier.pressable(
                onClick = onClick,
                onClickLabel = lang.pick(en = "Select model", zh = "选择模型"),
            ))
            .padding(start = 8.dp, end = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ProviderBadge(provider = provider, size = 16.dp)
        Text(
            text = modelName,
            style = MaterialTheme.typography.labelLarge.copy(
                fontWeight = FontWeight.Medium,
                fontSize = 12.sp,
            ),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 104.dp),
        )
        if (onClick != null) Icon(
            imageVector = Icons.Filled.KeyboardArrowDown,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun ChatModelPickerSheet(
    bot: Bot,
    onDismiss: () -> Unit,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val strings = LocalAppStrings.current

    val liveBot = state.bot(bot.id)?.forTask(bot.threadId) ?: bot
    val savedSelection = liveBot.modelSelection
    var instances by remember { mutableStateOf<List<Instance>>(emptyList()) }
    var modelsLoaded by remember { mutableStateOf(false) }

    LaunchedEffect(bot.id, bot.threadId) {
        instances = session.modelInstances()
        modelsLoaded = true
    }

    ModelPickerModalSheet(
        botBusy = liveBot.busy,
        savedSelection = savedSelection,
        instances = instances,
        modelsLoaded = modelsLoaded,
        lang = lang,
        strings = strings,
        onSelect = { nextSelection, closeSheet ->
            scope.launch {
                session.updateModel(nextSelection, forBot = liveBot)
                if (closeSheet) onDismiss()
            }
        },
        onDismiss = onDismiss,
    )
}

/** Leaving: a round button, with what is unread everywhere else as a badge. */
@Composable
private fun BackPill(unreadElsewhere: Int, onBack: () -> Unit) {
    Box {
        ChromeButton(
            icon = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
            contentDescription = LocalAppStrings.current.backLabel,
            onClick = onBack,
            size = CHROME_BUTTON,
            glyph = 26.dp,
        )
        if (unreadElsewhere > 0) {
            Text(
                text = "$unreadElsewhere",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onTertiary,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .background(MaterialTheme.colorScheme.tertiary, CircleShape)
                    .defaultMinSize(minWidth = 18.dp, minHeight = 18.dp)
                    .padding(horizontal = 5.dp, vertical = 1.dp),
            )
        }
    }
}

/**
 * Who this is and which thread: the face, the name, the thread title. Tapping it
 * switches thread (or, in a room, opens its options).
 */
@Composable
private fun NamePill(
    chat: Chat,
    face: MausState,
    onOpen: () -> Unit,
    members: List<Bot> = emptyList(),
) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val displayName = chat.displayName(lang)
    val activeThreadTitle = (chat as? Chat.BotChat)?.let { botChat ->
        if (botChat.threadId != botChat.bot.threadId) {
            botChat.bot.tasks.orEmpty()
                .firstOrNull { it.threadId == botChat.threadId }
                ?.takeIf { it.title.isNotBlank() }
                ?.localizedTitle(lang)
        } else {
            null
        }
    }
    ConversationName(displayName, activeThreadTitle, onOpen) {
        ChatAvatar(
            chat = chat,
            size = 22.dp,
            state = face,
            animated = false,
            members = members,
        )
    }
}

@Composable
internal fun ConversationName(
    displayName: String,
    activeThreadTitle: String? = null,
    onOpen: (() -> Unit)? = null,
    avatar: @Composable () -> Unit,
) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    Row(
        modifier = Modifier
            .height(CHROME_BUTTON)
            .chromeCapsule()
            .then(if (onOpen == null) Modifier else Modifier.pressable(
                onClick = onOpen,
                onClickLabel = lang.pick(en = "Open $displayName profile", zh = "打开 ${displayName} 的资料"),
            ))
            .padding(start = 6.dp, end = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        avatar()
        val scaledFontSize = when {
            displayName.length >= 9 -> 11.sp
            displayName.length >= 7 -> 12.sp
            else -> 13.5.sp
        }
        Column(modifier = Modifier.weight(1f, fill = false)) {
            Text(
                text = displayName,
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontWeight = FontWeight.Medium,
                    fontSize = scaledFontSize,
                ),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (activeThreadTitle != null) {
                Text(
                    text = activeThreadTitle,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
                    color = secondaryTint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private fun BotTask.browserTabTitle(mainThreadId: String, strings: AppStrings): String =
    if (title.isBlank()) {
        if (threadId == mainThreadId) strings.mainLabel else strings.untitledLabel
    } else {
        localizedTitle(strings.lang)
    }

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BrowserTabStrip(
    tabs: List<BotTask>,
    activeThreadId: String,
    mainThreadId: String,
    creating: Boolean,
    onSelectTab: (String) -> Unit,
    onLongPressTab: () -> Unit,
    canClose: (BotTask) -> Boolean,
    onCloseTab: (BotTask) -> Unit,
    onNewTab: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tabListState = rememberLazyListState()
    LaunchedEffect(activeThreadId, tabs) {
        val index = tabs.indexOfFirst { it.threadId == activeThreadId }
        if (index >= 0) {
            tabListState.animateScrollToItem(index)
        }
    }
    LazyRow(
        state = tabListState,
        modifier = modifier
            .fillMaxWidth()
            .height(MIN_TOUCH_TARGET)
            .padding(horizontal = PAGE_MARGIN),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items(tabs, key = { it.threadId }) { tab ->
            val isActive = tab.threadId == activeThreadId
            val closable = tab.threadId != mainThreadId && canClose(tab)
            val interactionSource = remember { MutableInteractionSource() }
            val pressed by interactionSource.collectIsPressedAsState()
            val scale by animateFloatAsState(
                targetValue = if (pressed) 1.08f else 1f,
                animationSpec = tween(140),
                label = "tab-scale",
            )
            // The cell is the 48 dp the ✕ is hit at; the tab inside is drawn at 34.
            Box(modifier = Modifier.height(MIN_TOUCH_TARGET)) {
                Row(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                        }
                        .height(34.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            if (isActive) MaterialTheme.colorScheme.surfaceContainerHigh
                            else MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = 0.85f),
                        )
                        .border(
                            width = if (isActive) 1.dp else androidx.compose.ui.unit.Dp.Hairline,
                            color = if (isActive) MaterialTheme.colorScheme.primary.copy(alpha = 0.55f) else AppColors.hairline,
                            shape = RoundedCornerShape(10.dp),
                        ),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        modifier = Modifier
                            .combinedClickable(
                                interactionSource = interactionSource,
                                indication = null,
                                role = Role.Tab,
                                onClick = { onSelectTab(tab.threadId) },
                                onLongClick = onLongPressTab,
                            )
                            .padding(
                                start = 10.dp,
                                end = if (closable) 0.dp else 10.dp,
                                top = 6.dp,
                                bottom = 6.dp,
                            ),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val tabStatus = botVisualStatus(
                            busy = tab.busy == true,
                            unread = tab.unread == true && !isActive,
                        )
                        if (tabStatus != BotVisualStatus.IDLE) {
                            BotStatusBadge(status = tabStatus, size = 7.dp)
                        }
                        Text(
                            text = tab.browserTabTitle(mainThreadId, LocalAppStrings.current),
                            style = MaterialTheme.typography.labelMedium.copy(
                                fontWeight = if (isActive) FontWeight.SemiBold else FontWeight.Normal,
                            ),
                            color = if (isActive) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.widthIn(max = 140.dp),
                        )
                    }
                    // Room for the ✕ target, which reaches 6 dp past the tab into the gap.
                    if (closable) Spacer(Modifier.width(MIN_TOUCH_TARGET - 6.dp))
                }
                if (closable) {
                    TouchTarget(
                        onClick = { onCloseTab(tab) },
                        modifier = Modifier.align(Alignment.CenterEnd).offset(x = 6.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = LocalAppStrings.current.lang.pick(en = "Close tab", zh = "关闭标签页"),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
            }
        }
        item(key = "new-tab") {
            TouchTarget(onClick = onNewTab, enabled = !creating) {
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = 0.85f))
                        .border(androidx.compose.ui.unit.Dp.Hairline, AppColors.hairline, RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (creating) {
                        CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                    } else {
                        Icon(
                            imageVector = Icons.Filled.Add,
                            contentDescription = LocalAppStrings.current.lang.pick(en = "New tab", zh = "新建标签页"),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TabOverviewOverlay(
    tabs: List<BotTask>,
    activeThreadId: String,
    mainThreadId: String,
    state: CompanionState,
    creating: Boolean,
    onSelectTab: (String) -> Unit,
    canClose: (BotTask) -> Boolean,
    onCloseTab: (BotTask) -> Unit,
    onNewTab: () -> Unit,
    onDismiss: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.48f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            )
            .systemBarsPadding()
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val lang = LocalAppStrings.current.lang
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = lang.pick(en = "Tabs (${tabs.size})", zh = "标签页（${tabs.size}）"),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = Color.White,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = onNewTab, enabled = !creating) {
                        Text(lang.pick(en = "+ New tab", zh = "+ 新建标签页"), color = Color.White)
                    }
                    TextButton(onClick = onDismiss) {
                        Text(lang.pick(en = "Close", zh = "关闭"), color = Color.White)
                    }
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                modifier = Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(tabs, key = { it.threadId }) { tab ->
                    val isActive = tab.threadId == activeThreadId
                    val preview = remember(state, tab.threadId) {
                        state.visibleTranscript(tab.threadId).lastOrNull()?.text.orEmpty()
                    }
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(128.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                            .border(
                                width = if (isActive) 2.dp else androidx.compose.ui.unit.Dp.Hairline,
                                color = if (isActive) MaterialTheme.colorScheme.primary else AppColors.hairline,
                                shape = RoundedCornerShape(16.dp),
                            )
                            .clickable { onSelectTab(tab.threadId) }
                            .padding(12.dp),
                        verticalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val cardStatus = botVisualStatus(
                                busy = tab.busy == true,
                                unread = tab.unread == true && !isActive,
                            )
                            if (cardStatus != BotVisualStatus.IDLE) {
                                BotStatusBadge(status = cardStatus, size = 8.dp)
                            }
                            Text(
                                text = tab.browserTabTitle(mainThreadId, LocalAppStrings.current),
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            if (tab.threadId != mainThreadId && canClose(tab)) {
                                TouchTarget(onClick = { onCloseTab(tab) }) {
                                    Icon(
                                        imageVector = Icons.Filled.Close,
                                        contentDescription = lang.pick(en = "Close tab", zh = "关闭标签页"),
                                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                        Text(
                            text = preview.ifBlank { lang.pick(en = "No messages", zh = "暂无消息") },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

/**
 * What the composer's + opens: the things you can do here, each with a line
 * saying what it does. Rises above the composer; tapping anywhere else, the back
 * gesture, or the × the + became, puts it away.
 */
@Composable
private fun BoxScope.PlusSheet(
    open: Boolean,
    actions: List<ChatAction>,
    onDismiss: () -> Unit,
    onAction: (ChatActionId) -> Unit,
    onCompact: (() -> Unit)? = null,
) {
    val closeLabel = LocalAppStrings.current.closeLabel
    val lang = LocalAppStrings.current.lang
    AnimatedVisibility(
        visible = open,
        enter = fadeIn(tween(PLUS_MILLIS)),
        exit = fadeOut(tween(PLUS_MILLIS)),
        modifier = Modifier.matchParentSize(),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.scrim.copy(alpha = 0.35f))
                // The scrim is a dismissal, not a control: no ripple, and the
                // back gesture does the same thing for anyone not using touch.
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClick = onDismiss,
                )
                .semantics { contentDescription = closeLabel },
        )
    }

    AnimatedVisibility(
        visible = open,
        enter = slideInVertically(tween(PLUS_MILLIS)) { it / 2 } + fadeIn(tween(PLUS_MILLIS)),
        exit = slideOutVertically(tween(PLUS_MILLIS)) { it / 2 } + fadeOut(tween(PLUS_MILLIS)),
        modifier = Modifier
            .align(Alignment.BottomStart)
            .padding(start = 12.dp, end = 44.dp, bottom = 70.dp),
    ) {
        Column(
            modifier = Modifier
                .chromeSheet()
                .clip(RoundedCornerShape(PLUS_SHEET_RADIUS))
                .verticalScroll(rememberScrollState())
                .padding(vertical = 10.dp),
        ) {
            actions.forEach { action ->
                val tint = if (action.destructive) {
                    MaterialTheme.colorScheme.error
                } else {
                    MaterialTheme.colorScheme.onSurface
                }
                val alpha = if (action.enabled) 1f else 0.45f
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 64.dp)
                        .clickable(
                            enabled = action.enabled,
                            role = Role.Button,
                            onClick = { onAction(action.id) },
                        )
                        .padding(horizontal = 18.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .background(
                                MaterialTheme.colorScheme.onSurface.copy(alpha = 0.10f * alpha),
                                CircleShape,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        ChatActionIcon(id = action.id, tint = tint.copy(alpha = alpha))
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = action.title,
                            style = MaterialTheme.typography.titleMedium,
                            color = tint.copy(alpha = alpha),
                        )
                        Text(
                            text = action.subtitle,
                            style = MaterialTheme.typography.bodyMedium,
                            color = secondaryTint.copy(alpha = alpha),
                        )
                    }
                }
            }
            if (onCompact != null) {
                HorizontalDivider(
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f),
                    modifier = Modifier.padding(horizontal = 18.dp, vertical = 4.dp),
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 58.dp)
                        .clickable(role = Role.Button, onClick = onCompact)
                        .padding(horizontal = 18.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.10f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_sparkles),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = lang.pick(en = "Compact context", zh = "压缩上下文"),
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = lang.pick(en = "Summarize earlier messages to free tokens", zh = "摘要较早对话以释放上下文额度"),
                            style = MaterialTheme.typography.bodyMedium,
                            color = secondaryTint,
                        )
                    }
                }
            }
        }
    }
}

private const val PLUS_MILLIS = 280
private val PLUS_SHEET_RADIUS = 28.dp

/** The + becomes an ×. */
private const val PLUS_TURN_DEGREES = 45f

/** The reply the next send will quote, sitting directly above the field. */
@Composable
private fun ReplyTargetChip(target: ReplyTarget, onDismiss: () -> Unit) {
    val lang = LocalAppStrings.current.lang
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .padding(start = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = lang.pick(en = "Reply", zh = "回复"),
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
            )
            Text(
                text = target.snippet,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        TouchTarget(onClick = onDismiss) {
            Icon(
                imageVector = Icons.Filled.Close,
                contentDescription = lang.pick(en = "Cancel reply", zh = "取消回复"),
                tint = secondaryTint,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** A quiet progress line above the field — `ProgressView` plus a caption on iOS. */
@Composable
private fun ComposerStatusLine(text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp)
            .semantics(mergeDescendants = true) { },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
        Text(text = text, style = MaterialTheme.typography.labelLarge, color = secondaryTint, maxLines = 1)
    }
}

/**
 * The glyph beside an action. Decorative: the row's own text is the label, and
 * TalkBack reading the icon too would say everything twice.
 */
@Composable
private fun ChatActionIcon(id: ChatActionId, tint: Color) {
    val modifier = Modifier.size(22.dp)
    when (id) {
        ChatActionId.PHOTOS ->
            Icon(painterResource(R.drawable.ic_photo), null, tint = tint, modifier = modifier)
        ChatActionId.FILES ->
            Icon(painterResource(R.drawable.ic_attach_file), null, tint = tint, modifier = modifier)
        ChatActionId.NEW_TASK ->
            Icon(Icons.Filled.Add, null, tint = tint, modifier = modifier)
        ChatActionId.TASKS ->
            Icon(Icons.AutoMirrored.Filled.List, null, tint = tint, modifier = modifier)
        ChatActionId.WATCH_COMPUTER ->
            Icon(painterResource(R.drawable.ic_display), null, tint = tint, modifier = modifier)
        ChatActionId.SETTINGS ->
            Icon(Icons.Filled.Settings, null, tint = tint, modifier = modifier)
        ChatActionId.SHARE_MARKDOWN, ChatActionId.SHARE_JSON ->
            Icon(Icons.Filled.Share, null, tint = tint, modifier = modifier)
        ChatActionId.INTERRUPT ->
            Icon(Icons.Filled.Close, null, tint = tint, modifier = modifier)
    }
}

/** A round + and a pill with the send button inside it. */
@Composable
private fun Composer(
    modifier: Modifier = Modifier,
    name: String,
    isDmRoom: Boolean = false,
    lang: UiLanguage = UiLanguage.EN,
    draftValue: TextFieldValue,
    accessory: ComposerAccessory,
    commands: List<SlashCommand>,
    plusOpen: Boolean,
    dictationListening: Boolean,
    dictationLocked: Boolean,
    dictationError: String?,
    onTogglePlus: () -> Unit,
    onDraftValueChange: (TextFieldValue) -> Unit,
    onToggleDictation: () -> Unit,
    onSend: () -> Unit,
    /** The voice button while the field is empty; null where the chat has no voice. */
    onVoice: (() -> Unit)?,
    onToggleHud: () -> Unit,
    onCloseHud: () -> Unit,
    onSelectCommand: (SlashCommand) -> Unit,
    chips: List<PredictiveChip>,
    onSelectChip: (PredictiveChip) -> Unit,
    attachments: List<PendingMessageAttachment>,
    sending: Boolean,
    preparing: Boolean,
    busy: Boolean,
    engineCanSteer: Boolean,
    queuedSends: List<QueuedSend>,
    steerAllQueued: Boolean,
    steering: Boolean,
    onSteerQueued: (QueuedSend) -> Unit,
    onCancelQueued: (QueuedSend) -> Unit,
    onEditQueued: (QueuedSend) -> Unit,
    openingFileName: String?,
    attachmentError: String?,
    onRemoveAttachment: (PendingMessageAttachment) -> Unit,
    onPreviewAttachment: (PendingMessageAttachment) -> Unit = {},
    onDismissError: () -> Unit,
    onOpenAnyway: (() -> Unit)? = null,
    shiftEnterOnly: Boolean,
    /** Stop the running turn. Null where no turn can be stopped: the round
     * action then keeps the send rules instead of becoming an interrupt. */
    onInterrupt: (() -> Unit)? = null,
    replyTarget: ReplyTarget? = null,
    onDismissReply: () -> Unit = {},
    mentionCandidates: List<Bot> = emptyList(),
) {
    val draft = draftValue.text
    val activeMention = remember(draftValue, mentionCandidates) {
        if (mentionCandidates.isEmpty() || !draftValue.selection.collapsed) null
        else MentionRules.activeQuery(draftValue.text, draftValue.selection.start)
    }
    val matchingMentions = remember(activeMention, mentionCandidates) {
        activeMention?.let { MentionRules.filterBots(mentionCandidates, it.query) }.orEmpty()
    }
    // Sendable input takes precedence over busy (steering or queuing on the
    // server); interrupt only shows when empty & busy & stoppable.
    val canSend = AttachmentImportRules.canSend(draft, attachments.size, preparing, sending)
    val interrupt = !canSend && busy && onInterrupt != null
    val inFlight = preparing || sending
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (dictationError != null) {
            Text(
                text = dictationError,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
        }
        // What is in flight, in the order iOS stacks them: the send or the
        // import, then a file on its way, then whatever went wrong.
        if (inFlight) {
            ComposerStatusLine(
                if (preparing) lang.pick(en = "Preparing attachments…", zh = "正在准备附件…")
                else lang.pick(en = "Sending…", zh = "正在发送…"),
            )
        }
        if (openingFileName != null) {
            ComposerStatusLine(lang.pick(en = "Opening $openingFileName…", zh = "正在打开 $openingFileName…"))
        }
        if (attachmentError != null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(AppColors.status.warningContainer, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 9.dp)
                    .semantics(mergeDescendants = true) { },
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Filled.Warning,
                    contentDescription = null,
                    tint = AppColors.status.onWarningContainer,
                    modifier = Modifier.size(18.dp),
                )
                Text(text = attachmentError, style = MaterialTheme.typography.bodyMedium, color = AppColors.status.onWarningContainer, modifier = Modifier.weight(1f))
                if (onOpenAnyway != null) {
                    Text(
                        text = openAnywayLabel(lang),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button, onClick = onOpenAnyway)
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                    )
                }
                Text(
                    text = lang.pick(en = "Dismiss", zh = "关闭"),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(role = Role.Button, onClick = onDismissError)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                )
            }
        }
        // Everything the computer is holding, stacked straight above the chat
        // bar in the order it was sent.
        queuedSends.forEachIndexed { index, queued ->
            QueuedSendRow(
                send = queued,
                onSteer = if (index == 0) ({ onSteerQueued(queued) }) else null,
                steerLabel = if (steerAllQueued) lang.pick(en = "Steer all queued", zh = "引导全部排队项")
                    else lang.pick(en = "Steer next batch", zh = "引导下一批"),
                steering = steering,
                onEdit = { onEditQueued(queued) },
                onCancel = { onCancelQueued(queued) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (attachments.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                attachments.forEach { attachment ->
                    PendingAttachmentChip(
                        attachment = attachment,
                        enabled = !inFlight,
                        onRemove = { onRemoveAttachment(attachment) },
                        onPreview = { onPreviewAttachment(attachment) },
                    )
                }
            }
        }
        if (activeMention != null && matchingMentions.isNotEmpty()) {
            MentionPickerHud(
                bots = matchingMentions,
                onSelect = { selectedBot ->
                    val botName = selectedBot.name.ifBlank { selectedBot.id }
                    onDraftValueChange(MentionRules.insertMention(draftValue, activeMention, botName))
                },
            )
        }
        // One or the other, never both: the HUD is what the composer is doing
        // right now, and a row of send-immediately chips under it would be a
        // second thing to tap by accident.
        when (accessory) {
            ComposerAccessory.HUD -> CommandSkillHud(
                commands = commands,
                draft = draft,
                onSelect = onSelectCommand,
                onClose = onCloseHud,
            )

            ComposerAccessory.CHIPS -> PredictiveChipsRow(chips = chips, onSelect = onSelectChip)

            ComposerAccessory.NONE -> Unit
        }
        replyTarget?.let { target ->
            ReplyTargetChip(target = target, onDismiss = onDismissReply)
        }
        val voice = !interrupt && !canSend && !sending && !preparing && draft.isBlank() && attachments.isEmpty() && onVoice != null
        ConversationComposer(
            name = name,
            lang = lang,
            draftValue = draftValue,
            onDraftValueChange = onDraftValueChange,
            placeholder = ComposerPromise.placeholder(name = name, busy = busy, engineCanSteer = engineCanSteer,
                sending = sending, listening = dictationListening, isDmRoom = isDmRoom, lang = lang),
            plusOpen = plusOpen,
            onTogglePlus = onTogglePlus,
            dictationListening = dictationListening,
            dictationLocked = dictationLocked,
            onToggleDictation = onToggleDictation,
            canSend = canSend,
            onSend = onSend,
            onInterrupt = if (interrupt) onInterrupt else null,
            onVoice = if (voice) onVoice else null,
            shiftEnterOnly = shiftEnterOnly,
        )
    }
}

@Composable
internal fun ConversationComposer(
    name: String,
    lang: UiLanguage,
    draftValue: TextFieldValue,
    onDraftValueChange: (TextFieldValue) -> Unit,
    placeholder: String,
    onTogglePlus: () -> Unit,
    dictationListening: Boolean,
    dictationLocked: Boolean,
    onToggleDictation: () -> Unit,
    canSend: Boolean,
    onSend: () -> Unit,
    onInterrupt: (() -> Unit)?,
    shiftEnterOnly: Boolean,
    enabled: Boolean = true,
    plusOpen: Boolean = false,
    plusEnabled: Boolean = true,
    plusLabel: String? = null,
    onVoice: (() -> Unit)? = null,
) {
    val draft = draftValue.text
    val voice = onVoice != null
    val interrupt = onInterrupt != null
    // Held as the state rather than unwrapped with `by`: read inside the layer
    // block, the turn is a new frame, not a new composition of the composer.
    val turn = animateFloatAsState(
        targetValue = if (plusOpen) PLUS_TURN_DEGREES else 0f,
        animationSpec = tween(PLUS_MILLIS),
        label = "plus",
    )
    // The reference's composer: one pill with everything inside it — a round
    // + on the raised grey, the field, the mic, and one white round action
    // that is voice while the field is empty and send once there is
    // something to send. Corners stay at half the one-line height as the
    // draft grows, so five lines do not become a giant pill.
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .chromeSheet(cornerRadius = COMPOSER_HEIGHT / 2)
            .heightIn(min = COMPOSER_HEIGHT)
            .padding(horizontal = 2.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        TouchTarget(
            onClick = onTogglePlus,
            enabled = plusEnabled,
            modifier = Modifier.focusProperties { canFocus = false },
            size = COMPOSER_HEIGHT,
            contentDescription = plusLabel ?: if (plusOpen) lang.pick(en = "Close", zh = "关闭") else lang.pick(en = "More", zh = "更多"),
        ) {
            Box(
                modifier = Modifier
                    .size(COMPOSER_GLYPH_TILE)
                    .background(
                        if (plusOpen) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.surfaceContainerHighest,
                        CircleShape,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Filled.Add,
                    contentDescription = null,
                    tint = if (plusOpen) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier
                        .size(19.dp)
                        .graphicsLayer { rotationZ = turn.value },
                )
            }
        }

        Box(
            modifier = Modifier
                .weight(1f)
                .padding(start = 2.dp, top = 12.dp, bottom = 12.dp),
        ) {
            if (draft.isEmpty()) {
                Text(
                    text = placeholder,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.outline,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            BasicTextField(
                value = draftValue,
                onValueChange = onDraftValueChange,
                // Partials rebuild from a frozen base; prevent competing
                // edits without dimming the text.
                enabled = enabled,
                readOnly = dictationLocked,
                maxLines = 5,
                textStyle = MaterialTheme.typography.bodyLarge.copy(
                    color = MaterialTheme.colorScheme.onSurface,
                ),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                // The software keyboard's Return breaks the line, like
                // Messages; the round action is the one send. A hardware
                // Return still sends and Shift+Return breaks the line. Some
                // soft keyboards deliver their Return as a key event too, so
                // the rule also asks where it came from.
                modifier = Modifier
                    .fillMaxWidth()
                    // Arrow keys move the cursor, never the focus: the +,
                    // mic and round action beside the field stay touchable
                    // (and TalkBack-reachable), but a DPAD Left/Right/Up/
                    // Down must not pull the cursor out of the draft.
                    // Tab still moves on — these only trap directions.
                    .focusProperties {
                        left = FocusRequester.Cancel
                        right = FocusRequester.Cancel
                        up = FocusRequester.Cancel
                        down = FocusRequester.Cancel
                    }
                    .onPreviewKeyEvent { event ->
                        val isReturnKey = event.key == Key.Enter || event.key == Key.NumPadEnter
                        val keyDown = event.type == KeyEventType.KeyDown
                        val shift = event.isShiftPressed
                        val sends = ComposerReturn.sends(
                            isReturnKey = isReturnKey,
                            keyDown = keyDown,
                            shift = shift,
                            fromSoftwareKeyboard =
                                event.nativeKeyEvent.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD,
                            shiftEnterOnly = shiftEnterOnly,
                        )
                        if (sends) {
                            onSend()
                            return@onPreviewKeyEvent true
                        }
                        if (ComposerReturn.insertsNewline(
                                isReturnKey = isReturnKey,
                                keyDown = keyDown,
                                shift = shift,
                                shiftEnterOnly = shiftEnterOnly,
                            )
                        ) {
                            val (updatedText, cursor) = ComposerReturn.insertNewline(
                                text = draftValue.text,
                                selectionStart = draftValue.selection.start,
                                selectionEnd = draftValue.selection.end,
                            )
                            onDraftValueChange(
                                draftValue.copy(
                                    text = updatedText,
                                    selection = TextRange(cursor),
                                ),
                            )
                            return@onPreviewKeyEvent true
                        }
                        false
                    },
            )
        }

        TouchTarget(
            onClick = onToggleDictation,
            enabled = enabled,
            modifier = Modifier.focusProperties { canFocus = false },
            size = COMPOSER_HEIGHT,
            contentDescription = if (dictationListening) {
                lang.pick(en = "Stop dictation", zh = "停止听写")
            } else {
                lang.pick(en = "Start dictation", zh = "开始听写")
            },
        ) {
            Box(
                modifier = Modifier
                    .size(COMPOSER_GLYPH_TILE)
                    .then(
                        if (dictationListening) {
                            Modifier.background(MaterialTheme.colorScheme.errorContainer, CircleShape)
                        } else {
                            Modifier
                        },
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_mic),
                    contentDescription = null,
                    tint = if (dictationListening) {
                        MaterialTheme.colorScheme.onErrorContainer
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                    modifier = Modifier.size(21.dp),
                )
            }
        }

        // The stop while a turn runs (where it can be stopped); otherwise
        // voice while there is nothing to send (where the chat has a
        // voice), send otherwise. Always the one white circle.
        TouchTarget(
            onClick = {
                when {
                    interrupt -> onInterrupt?.invoke()
                    voice -> onVoice?.invoke()
                    else -> onSend()
                }
            },
            modifier = Modifier.focusProperties { canFocus = false },
            enabled = interrupt || voice || canSend,
            size = COMPOSER_HEIGHT,
        ) {
            Box(
                modifier = Modifier
                    .size(COMPOSER_GLYPH_TILE)
                    .background(
                        if (interrupt || voice || canSend) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.onSurface.copy(alpha = 0.12f)
                        },
                        CircleShape,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                if (interrupt) {
                    // The stop square, drawn: the core icon set carries
                    // no stop glyph and `-extended` is deliberately
                    // unused, so this one box is the whole icon.
                    Box(
                        modifier = Modifier
                            .size(12.dp)
                            .clip(RoundedCornerShape(2.5.dp))
                            .background(MaterialTheme.colorScheme.onPrimary)
                            .semantics { contentDescription = lang.pick(en = "Interrupt", zh = "中断") },
                    )
                } else if (voice) {
                    Icon(
                        painter = painterResource(R.drawable.ic_voice_wave),
                        contentDescription = lang.pick(en = "Talk to $name", zh = "与 $name 语音通话"),
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.size(17.dp),
                    )
                } else {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = lang.pick(en = "Send", zh = "发送"),
                        tint = if (canSend) {
                            MaterialTheme.colorScheme.onPrimary
                        } else {
                            MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f)
                        },
                        modifier = Modifier.size(15.dp),
                    )
                }
            }
        }
    }
}

/** The pill is one 48 dp line; the round glyph tiles inside it are 31 dp. */
private val COMPOSER_HEIGHT = 48.dp
private val COMPOSER_GLYPH_TILE = 31.dp
