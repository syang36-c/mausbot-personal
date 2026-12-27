package com.openmausbot.companion.ui

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.core.ActivityItem
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentCommand
import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.ExternalAgentToolCall
import com.openmausbot.companion.core.ExternalSubagent
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.PendingMessageAttachment
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.TranscriptBlock
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.dictation.SpeechDictation
import com.openmausbot.companion.ui.spaces.FolderPage
import com.openmausbot.companion.ui.spaces.LinkedFolder
import com.openmausbot.companion.ui.spaces.RenameTerminalDialog
import com.openmausbot.companion.ui.spaces.SpacesSnapshot
import com.openmausbot.companion.ui.spaces.SpacesTabScreen
import com.openmausbot.companion.ui.spaces.cannotOpen
import com.openmausbot.companion.ui.spaces.folder
import com.openmausbot.companion.ui.spaces.loadFullFile
import com.openmausbot.companion.ui.spaces.loadWorkspaceFilePreview
import com.openmausbot.companion.ui.spaces.pathNotFound
import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Full-screen route wrapper around [SpacesTabScreen] when pushed directly via [Destination.Spaces].
 */
@Composable
fun SpacesScreen(
    onBack: () -> Unit,
    onOpenSession: (String) -> Unit,
    embedded: Boolean = false,
    query: String = "",
    onOpenSpace: (Destination.SpaceDetail) -> Unit = {},
) {
    val lang = LocalAppStrings.current.lang
    Column(modifier = Modifier.fillMaxSize()) {
        if (!embedded) {
            ScreenHeader(title = lang.pick(en = "Spaces", zh = "空间"), onBack = onBack)
        }
        SpacesTabScreen(
            query = query,
            onOpenSpace = onOpenSpace,
            onOpenSession = onOpenSession,
            modifier = Modifier.weight(1f).fillMaxWidth(),
        )
    }
}

@Composable
internal fun ScreenHeader(
    title: String,
    onBack: () -> Unit,
    showBackButton: Boolean = true,
    trailing: @Composable () -> Unit = {},
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showBackButton) {
            HeaderBackButton(onBack)
        }
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        trailing()
    }
    HorizontalDivider()
}

@Composable
internal fun CenteredStatus(failure: String?) {
    Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        if (failure == null) CircularProgressIndicator(modifier = Modifier.size(28.dp), strokeWidth = 3.dp)
        else Text(failure, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun InlineError(message: String, onDismiss: (() -> Unit)? = null) {
    Surface(
        color = MaterialTheme.colorScheme.errorContainer,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                message,
                color = MaterialTheme.colorScheme.onErrorContainer,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f),
            )
            if (onDismiss != null) {
                IconButton(onClick = onDismiss, modifier = Modifier.size(24.dp)) {
                    Icon(Icons.Filled.Close, contentDescription = null, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

private val TERMINAL_KEYS = listOf(
    "Esc" to "\u001b",
    "Tab" to "\t",
    "Ctrl+C" to "\u0003",
    "↑" to "\u001b[A",
    "↓" to "\u001b[B",
    "Enter" to "\r",
)

/**
 * Upgraded live view for one external CLI or desktop session:
 * non-destructive polling, SSE status overlay, auto-follow scroll, force send while busy/blocked,
 * collapsible thinking, clickable tool-call file refs, and Termius quick keys.
 */
@Composable
fun ExternalSessionScreen(
    agentId: String,
    onBack: () -> Unit,
    showBackButton: Boolean = true,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val connection by session.connection.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    val lang = LocalAppStrings.current.lang
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val filePreviews = remember(context) { FilePreviews(context) }
    val scope = rememberCoroutineScope()

    val repoSnapshotFlow = environment.spacesRepository?.snapshot
    val repoSnapshot = if (repoSnapshotFlow != null) {
        repoSnapshotFlow.collectAsStateWithLifecycle().value
    } else {
        SpacesSnapshot()
    }
    val liveRepoAgent = remember(repoSnapshot.agents, agentId) {
        repoSnapshot.agents.firstOrNull { it.id == agentId }
    }

    val feed = remember(agentId, connection?.id) {
        StepFeed(session, agentId, cached = environment.spacesRepository?.cachedDetail(connection?.id, agentId))
    }
    var lastPollCompletedMs by remember(agentId, connection?.id) { mutableLongStateOf(0L) }
    var answeredMs by remember(agentId, connection?.id) { mutableLongStateOf(0L) }
    var seenTurn by remember(agentId, connection?.id) { mutableStateOf<Int?>(null) }
    var failure by remember(agentId) { mutableStateOf<String?>(null) }
    /** Why a tapped path did not open; apart from [failure], which the next poll clears. */
    var linkError by remember(agentId) { mutableStateOf<String?>(null) }
    var showScreen by rememberSaveable(agentId) { mutableStateOf<Boolean?>(null) }
    val drafts = environment.chatDrafts
    val composer = rememberSaveable(agentId, saver = ChatComposerDraft.saver(agentId, drafts)) {
        drafts.composer(agentId)
    }
    val sendOnlyWithShiftEnter by environment.chatPreferences.sendOnlyWithShiftEnter.collectAsStateWithLifecycle()
    val dictation = environment.dictation
    val listening by dictation.isListening.collectAsStateWithLifecycle()
    val starting by dictation.isStarting.collectAsStateWithLifecycle()
    val dictationError by dictation.error.collectAsStateWithLifecycle()
    val focusManager = LocalFocusManager.current
    ConversationDictation(agentId, composer::onDictation)
    LaunchedEffect(listening) {
        if (listening) focusManager.clearFocus()
    }
    var busy by remember(agentId) { mutableStateOf(false) }
    val attachments = drafts.attachments(agentId)
    val pickers = rememberAttachmentPickers(attachments)
    var plusOpen by remember(agentId) { mutableStateOf(false) }
    var openFolder by remember(agentId) { mutableStateOf<LinkedFolder?>(null) }
    var previewItem by remember { mutableStateOf<FilePreviewItem?>(null) }
    var loadingPreview by remember { mutableStateOf(false) }
    var confirmCtrlC by remember(agentId) { mutableStateOf(false) }
    var keysOpen by remember(agentId) { mutableStateOf(false) }
    var renaming by remember(agentId) { mutableStateOf(false) }
    var listingSubagents by remember(agentId) { mutableStateOf(false) }
    var openSubagent by remember(agentId) { mutableStateOf<ExternalSubagent?>(null) }
    val pollWake = remember(agentId) { Channel<Unit>(Channel.CONFLATED) }
    var commands by remember(agentId, connection?.id) { mutableStateOf(emptyList<ExternalAgentCommand>()) }
    /** The draft the command list was opened on; null while it is closed. */
    var commandsOn by remember(agentId) { mutableStateOf<String?>(null) }
    var asking by remember(agentId) { mutableStateOf<ExternalAgentCommand?>(null) }
    var printWatch by remember(agentId) { mutableStateOf<PrintWatch?>(null) }
    val composerFocus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current

    LaunchedEffect(liveRepoAgent?.attention, liveRepoAgent?.turn, liveRepoAgent?.updatedAt) {
        if (liveRepoAgent != null) pollWake.trySend(Unit)
    }

    val isLive = status is Session.Status.Live
    LaunchedEffect(agentId, connection?.id, isLive) {
        if (isLive) session.withExternalAgents { externalCommands(agentId) }.onSuccess { commands = it }
    }
    LaunchedEffect(agentId, connection?.id, isLive, lifecycleOwner) {
        if (!isLive) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            var wokeEarly = false
            while (true) {
                var wait = true
                if (wokeEarly && lastPollCompletedMs > 0L) {
                    val remaining = POLL_WAKE_MIN_INTERVAL_MS - (SystemClock.elapsedRealtime() - lastPollCompletedMs)
                    if (remaining > 0L) delay(remaining)
                }
                wokeEarly = false
                pollWake.tryReceive()
                try {
                    feed.poll()
                        .onSuccess { settled ->
                            wait = settled
                            lastPollCompletedMs = SystemClock.elapsedRealtime()
                            failure = null
                            val loaded = feed.detail ?: return@onSuccess
                            environment.spacesRepository?.rememberDetail(connection?.id, agentId, loaded)
                            printWatch?.printed(loaded)?.let { printed ->
                                printWatch = null
                                if (printed) showScreen = true
                            }
                            val agent = loaded.agent
                            if ((agent.unreadDone || agent.attention == "done") && agent.turn != seenTurn) {
                                seenTurn = agent.turn
                                session.withExternalAgents { markExternalSeen(agentId, agent.turn) }
                            }
                        }
                        .onFailure { err ->
                            if (err is CancellationException) throw err
                            lastPollCompletedMs = SystemClock.elapsedRealtime()
                            failure = err.message ?: err.toString()
                        }
                } catch (e: CancellationException) {
                    throw e
                }
                if (wait) {
                    wokeEarly = withTimeoutOrNull(if (printWatch != null) POLL_WAKE_MIN_INTERVAL_MS else Spaces.detailPollMs(feed.detail?.agent)) {
                        pollWake.receive()
                        true
                    } ?: false
                }
            }
        }
    }

    fun act(call: suspend com.openmausbot.companion.core.CompanionClient.() -> Unit, sent: String? = null) {
        if (busy) return
        busy = true
        scope.launch {
            val result = session.withExternalAgents(call)
                .onSuccess {
                    failure = null
                    pollWake.trySend(Unit)
                }
                .onFailure { err ->
                    failure = err.message ?: err.toString()
                }
            if (shouldClearDraft(sent, composer.text, result)) {
                composer.onSend()
            }
            busy = false
        }
    }

    val current = feed.detail
    val agent = Spaces.sessionAgent(current, liveRepoAgent)
    val screenMode = showScreen ?: (agent?.attention == "blocked" || current?.steps.isNullOrEmpty())

    val working = agent?.attention == "working"
    val willForce = forcesExternalSend(agent?.attention) || current?.choices.orEmpty().isNotEmpty()
    val commandsUsable = agent != null && agent.canKeys && agent.canSend && agent.attention != "blocked" &&
        commands.isNotEmpty() && current?.choices.isNullOrEmpty()
    val recentCommands = remember(commandsOn != null, agent?.program) {
        environment.chatPreferences.recentCommands(agent?.program.orEmpty())
    }
    val query = commandsOn?.let { Spaces.commandQuery(it, composer.text) }
    val commandRows = remember(commandsUsable, commands, recentCommands, query) {
        if (commandsUsable && query != null) Spaces.narrowCommands(commands, recentCommands, query) else emptyList()
    }
    BackHandler(enabled = commandRows.isNotEmpty()) { commandsOn = null }
    BackHandler(enabled = plusOpen) { plusOpen = false }

    fun isCommandName(text: String) =
        (text.startsWith("/") || (agent?.program == "codex" && text.startsWith("$"))) && Spaces.commandQuery("", text) != null

    fun send(text: String, draft: String? = null, files: List<PendingMessageAttachment> = emptyList()) {
        val command = commands.firstOrNull { it.text == text.split(' ', '\n').first() }
        if (command != null) environment.chatPreferences.rememberCommand(agent?.program.orEmpty(), command.text)
        val before = current?.screenText
        act({
            val paths = files.map { stageForExternal(agentId, it.data, it.name, it.mime) }
            sendToExternal(agentId, (listOf(text) + paths).filter(String::isNotEmpty).joinToString("\n"), force = willForce)
            attachments.items.removeAll(files)
            printWatch = if (command?.tap == "send") PrintWatch(before) else null
        }, draft)
    }

    fun pick(command: ExternalAgentCommand) {
        if (busy && command.tap == "send") return
        dictation.stop()
        val kept = commandsOn.orEmpty()
        commandsOn = null
        composer.onTypedChange(if (command.tap == "fill") "${command.text} $kept" else kept)
        when (command.tap) {
            "fill" -> {
                composerFocus.requestFocus()
                keyboard?.show()
            }
            "send" -> {
                focusManager.clearFocus()
                send(command.text)
            }
            else -> asking = command
        }
    }

    fun openToolCallFile(toolCall: ExternalAgentToolCall) {
        val path = toolCall.filePath?.takeIf { it.isNotBlank() } ?: return
        if (loadingPreview) return
        linkError = null
        loadingPreview = true
        scope.launch {
            try {
                loadWorkspaceFilePreview(
                    session = session,
                    path = path,
                    cwd = agent?.cwd,
                    machine = agent?.machine,
                    highlightLine = toolCall.startLine,
                ).onSuccess { item ->
                    previewItem = item
                }.onFailure { err ->
                    linkError = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件")
                }
            } finally {
                loadingPreview = false
            }
        }
    }

    fun openImage(file: DownloadedFile) {
        previewItem = FilePreviewItem(file = null, filename = file.filename, contentType = file.contentType, data = file.data)
    }

    suspend fun openPath(path: String) {
        val named = session.withExternalAgents { fsResolve(path, agent?.cwd, agent?.machine) }.getOrElse {
            linkError = cannotOpen(path, it, lang)
            return
        }
        when {
            named.isDir || (named.hostPath == null && !named.found && path.endsWith('/')) -> openFolder = named.folder()
            !named.found && named.hostPath != null -> linkError = pathNotFound(path, lang)
            else -> loadWorkspaceFilePreview(session, named.absolutePath, agent?.cwd, named.machine, named.line)
                .onSuccess { previewItem = it }
                .onFailure { linkError = cannotOpen(path, it, lang) }
        }
    }

    fun openMarkdownLink(url: String) {
        when (val resolved = LocalMessageLink.resolve(url)) {
            is LocalMessageLink.Web -> runCatching { uriHandler.openUri(resolved.url) }
            is LocalMessageLink.DesktopFile -> {
                if (loadingPreview) return
                loadingPreview = true
                linkError = null
                scope.launch {
                    try {
                        openPath(resolved.path)
                    } finally {
                        loadingPreview = false
                    }
                }
            }
            null -> Unit
        }
    }

    Box(modifier = Modifier.fillMaxSize().imePadding()) {
        Column(modifier = Modifier.fillMaxSize()) {
            val program = agent?.program?.takeIf { it.isNotBlank() }?.let { Spaces.programLabel(it, lang) }
            ConversationHeader(showBackButton, onBack, name = {
                ConversationName(
                    displayName = agent?.let { Spaces.title(it, lang) }.orEmpty(),
                    onOpen = { renaming = true }.takeIf { agent != null },
                    onOpenLabel = lang.pick(en = "Rename", zh = "改名"),
                ) {
                    ProviderBadge(program, size = 22.dp)
                }
            }) {
                if (loadingPreview) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                }
                if (current != null && current.steps.isNotEmpty()) {
                    FilterChip(
                        selected = screenMode,
                        onClick = { showScreen = !screenMode },
                        label = { Text(lang.pick(en = "Screen", zh = "屏幕")) },
                        modifier = Modifier.padding(start = 8.dp),
                    )
                }
            }
            ConnectionStatusBanner()
            if (current == null || agent == null) {
                if (isLive) CenteredStatus(failure)
                return@Column
            }
            failure?.let { InlineError(it) { failure = null } }
            linkError?.let { InlineError(it) { linkError = null } }
            if ((agent.attention == "blocked" || agent.attention == "error") && !agent.statusMessage.isNullOrBlank()) {
                Surface(
                    color = if (agent.attention == "blocked") {
                        AppColors.status.warningContainer.copy(alpha = 0.72f)
                    } else {
                        MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.72f)
                    },
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                ) {
                    Text(
                        text = agent.statusMessage.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (agent.attention == "blocked") {
                            AppColors.status.onWarningContainer
                        } else {
                            MaterialTheme.colorScheme.onErrorContainer
                        },
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
                HorizontalDivider()
            }
            if (current.model != null || current.contextLeft != null || current.subagents.isNotEmpty()) {
                fun tap(text: String, then: (ExternalAgentCommand) -> Unit) =
                    commands.firstOrNull { it.text == text && commandsUsable && !working && !busy }?.let { { then(it) } }
                TerminalStatusLine(
                    model = current.model,
                    contextLeft = current.contextLeft,
                    subagents = current.subagents,
                    lang = lang,
                    onModel = tap("/model") { send(it.text) },
                    onContext = tap("/compact") { asking = it },
                    onSubagents = {
                        if (current.subagents.size == 1) openSubagent = current.subagents.single() else listingSubagents = true
                    },
                )
            }
            if (current.choices.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                ) {
                    current.choices.forEach { choice ->
                        OutlinedButton(
                            onClick = {
                                act({
                                    sendToExternal(agentId, choice, force = true)
                                    answeredMs = SystemClock.elapsedRealtime()
                                })
                            },
                            enabled = !busy && lastPollCompletedMs > answeredMs,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(choice, modifier = Modifier.fillMaxWidth())
                        }
                    }
                    if (agent.canKeys) {
                        TextButton(
                            onClick = {
                                act({
                                    sendExternalKeys(agentId, listOf("\u001b"))
                                    answeredMs = SystemClock.elapsedRealtime()
                                })
                            },
                            enabled = !busy && lastPollCompletedMs > answeredMs,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(lang.pick(en = "Cancel", zh = "取消"))
                        }
                    }
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                    if (screenMode) {
                        ScreenText(current.screenText.orEmpty())
                    } else {
                        key(agentId) {
                            StepList(
                                feed = feed,
                                images = StepImages(session, current.agent, subagent = null, ::openImage),
                                program = program,
                                lang = lang,
                                working = agent.attention == "working",
                                activity = agent.statusMessage.takeIf { agent.isCompacting },
                                onOpenToolFile = ::openToolCallFile,
                                onOpenLink = ::openMarkdownLink,
                                waiting = agent.attention == "blocked",
                                senderTitle = { address ->
                                    val machine = agent.terminalId?.substringBefore('/', "").orEmpty()
                                    val terminal = if ('/' in address || machine.isEmpty()) address else "$machine/$address"
                                    repoSnapshot.agents.firstOrNull { it.terminalId == terminal }?.title
                                },
                            )
                        }
                    }
                }
                val keysNeeded = agent.attention == "blocked" && current.choices.isEmpty()
                Row(modifier = Modifier.padding(start = 4.dp)) {
                    if (agent.canKeys && screenMode && !keysNeeded) {
                        TextButton(onClick = {
                            keysOpen = !keysOpen
                            commandsOn = null
                        }) {
                            Text(if (keysOpen) lang.pick(en = "Hide keys", zh = "收起按键") else lang.pick(en = "Keys", zh = "按键"))
                        }
                    }
                    if (commandsUsable) {
                        TextButton(onClick = {
                            keysOpen = false
                            commandsOn = when {
                                commandRows.isNotEmpty() -> null
                                isCommandName(composer.text) -> ""
                                else -> composer.text
                            }
                        }) {
                            Text(if (commandRows.isEmpty()) lang.pick(en = "/ Commands", zh = "/ 命令") else lang.pick(en = "Hide commands", zh = "收起命令"))
                        }
                    }
                }
                if (agent.canKeys && screenMode && (keysNeeded || keysOpen)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        TERMINAL_KEYS.forEach { (label, key) ->
                            OutlinedButton(
                                onClick = {
                                    if (key == "\u0003") {
                                        confirmCtrlC = true
                                    } else {
                                        act({ sendExternalKeys(agentId, listOf(key)) })
                                    }
                                },
                                enabled = !busy,
                                modifier = Modifier.weight(1f),
                                contentPadding = PaddingValues(4.dp),
                            ) {
                                Text(label, fontFamily = FontFamily.Monospace, fontSize = 12.sp, maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }
                if (commandRows.isNotEmpty()) {
                    TerminalCommandList(
                        commands = commandRows,
                        working = working,
                        lang = lang,
                        onPick = ::pick,
                        modifier = Modifier.padding(horizontal = 12.dp).heightIn(max = 240.dp),
                    )
                }
            }
            val interrupt = if (!busy && agent.canInterrupt && working) {
                { act({ interruptExternal(agentId) }) }
            } else null
            var preparing by attachments.preparing
            var attachmentError by attachments.error
            val canSend = agent.canSend && !busy && AttachmentImportRules.canSend(composer.text, attachments.items.size, preparing, sending = false)
            val roundActionChangedMs = remember(canSend, busy) { SystemClock.elapsedRealtime() }
            attachmentError?.let { InlineError(it) { attachmentError = null } }
            if (preparing || (busy && attachments.items.isNotEmpty())) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            if (attachments.items.isNotEmpty()) {
                Box(Modifier.padding(start = 12.dp, end = 12.dp, top = 6.dp)) {
                    PendingAttachmentRow(
                        attachments.items,
                        enabled = !busy,
                        onRemove = { attachments.items.remove(it) },
                        onPreview = { previewItem = FilePreviewItem(file = null, filename = it.name, contentType = it.mime, data = it.data) },
                    )
                }
            }
            dictationError?.let {
                Text(SpeechDictation.localized(it, lang), color = MaterialTheme.colorScheme.error)
            }
            Row(
                Modifier.navigationBarsPadding().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 8.dp),
                verticalAlignment = Alignment.Bottom,
            ) {
                if (canSend && interrupt != null) {
                    IconButton(onClick = interrupt) {
                        Box(
                            Modifier.size(14.dp)
                                .background(MaterialTheme.colorScheme.onSurface, RoundedCornerShape(2.dp))
                                .semantics { contentDescription = lang.pick(en = "Interrupt", zh = "中断") },
                        )
                    }
                }
                ConversationComposer(
                    name = Spaces.title(agent, lang),
                    lang = lang,
                    draftValue = composer.value,
                    onDraftValueChange = { next ->
                        val was = composer.text
                        composer.onValueChange(next)
                        val now = next.text
                        val kept = commandsOn
                        val entering = isCommandName(now)
                        val previous = isCommandName(was)
                        when {
                            now == was -> Unit
                            entering && !previous -> {
                                commandsOn = ""
                                keysOpen = false
                            }
                            previous && !entering -> commandsOn = null
                            kept != null && Spaces.commandQuery(kept, now) == null -> commandsOn = null
                        }
                    },
                    enabled = agent.canSend,
                    shiftEnterOnly = sendOnlyWithShiftEnter,
                    placeholder = if (working) {
                        lang.pick(en = "It's busy; this will queue", zh = "它正在忙，发了会排队")
                    } else if (willForce) {
                        lang.pick(en = "Answer the prompt…", zh = "回答当前提示…")
                    } else {
                        lang.pick(en = "Message", zh = "发消息")
                    },
                    plusOpen = plusOpen,
                    plusEnabled = !busy && agent.canSend,
                    onTogglePlus = {
                        dictation.stop()
                        commandsOn = null
                        if (!plusOpen) focusManager.clearFocus()
                        plusOpen = !plusOpen
                    },
                    dictationListening = listening,
                    dictationLocked = listening || starting,
                    onToggleDictation = { dictation.toggle(capturing = composer.text) },
                    canSend = canSend,
                    onSend = {
                        if (!canSend) return@ConversationComposer
                        dictation.stop()
                        val sent = composer.text
                        commandsOn = null
                        send(sent.trim(), sent, attachments.items.toList())
                    },
                    // Stop takes the place of Send, so the second tap of a double tap must not stop the terminal.
                    onInterrupt = if (canSend) null else interrupt?.let { stop ->
                        { if (SystemClock.elapsedRealtime() - roundActionChangedMs >= STOP_AFTER_SEND_MS) stop() }
                    },
                    focus = composerFocus,
                )
            }
        }
        PlusSheet(
            open = plusOpen,
            actions = ChatActions.attachments(
                AttachmentImportRules.canAdd(attachments.items.size, attachments.preparing.value, sending = busy),
                LocalAppStrings.current,
            ),
            onDismiss = { plusOpen = false },
            onAction = {
                plusOpen = false
                if (it == ChatActionId.PHOTOS) pickers.photos() else pickers.files()
            },
        )
    }

    if (renaming && agent != null) {
        RenameTerminalDialog(
            title = Spaces.title(agent, lang),
            onDismiss = { renaming = false },
            onRename = { act({ labelExternalAgent(agentId, it) }) },
        )
    }

    asking?.let { command ->
        val clears = command.tap == "confirm"
        AlertDialog(
            onDismissRequest = { asking = null },
            title = {
                Text(if (clears) lang.pick(en = "Clear this conversation?", zh = "清空这个对话？") else lang.pick(en = "Compact this conversation?", zh = "压缩对话？"))
            },
            text = {
                Text(
                    if (clears) {
                        lang.pick(en = "It won't remember anything said so far.", zh = "之前聊的它就不记得了。")
                    } else {
                        lang.pick(en = "It keeps a summary of what was said, to free up space.", zh = "之前聊的会缩成一段摘要，腾出空间。")
                    },
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        asking = null
                        send(command.text)
                    },
                    enabled = !busy,
                ) {
                    Text(if (clears) lang.pick(en = "Clear", zh = "清空") else lang.pick(en = "Compact", zh = "压缩"))
                }
            },
            dismissButton = {
                TextButton(onClick = { asking = null }) {
                    Text(lang.pick(en = "Cancel", zh = "取消"))
                }
            },
        )
    }

    if (confirmCtrlC) {
        AlertDialog(
            onDismissRequest = { confirmCtrlC = false },
            title = { Text(lang.pick(en = "Send Ctrl+C?", zh = "确认发送按键 Ctrl+C？")) },
            text = {
                Text(
                    lang.pick(
                        en = "This sends Ctrl+C (SIGINT) to interrupt the running command.",
                        zh = "将向终端发送 Ctrl+C 以中断当前运行的命令。",
                    ),
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        confirmCtrlC = false
                        act({ sendExternalKeys(agentId, listOf("\u0003")) })
                    },
                ) {
                    Text(lang.pick(en = "Confirm", zh = "确认"))
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmCtrlC = false }) {
                    Text(lang.pick(en = "Cancel", zh = "取消"))
                }
            },
        )
    }

    if (listingSubagents && current != null) {
        SubagentSheet(
            subagents = current.subagents,
            lang = lang,
            onOpen = {
                listingSubagents = false
                openSubagent = it
            },
            onDismiss = { listingSubagents = false },
        )
    }
    openSubagent?.let { opened ->
        val subagent = current?.subagents?.firstOrNull { it.id == opened.id } ?: opened.copy(state = "done")
        key(agentId, opened.id) {
            SubagentPage(
                agentId = agentId,
                subagent = subagent,
                program = agent?.program?.let { Spaces.programLabel(it, lang) },
                live = isLive,
                lang = lang,
                linkError = linkError,
                onBack = {
                    openSubagent = null
                    linkError = null
                },
                onOpenImage = ::openImage,
                onOpenToolFile = ::openToolCallFile,
                onOpenLink = ::openMarkdownLink,
            )
        }
    }

    openFolder?.let { FolderPage(it, onBack = { openFolder = null }, onPreview = { item -> previewItem = item }) }

    previewItem?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = {
                previewItem = null
                scope.launch(Dispatchers.IO) { filePreviews.dismiss(item) }
            },
            filePreviews = filePreviews,
            onLoadFullBytes = session::loadFullFile,
            onOpenComputerLink = { path ->
                previewItem = loadWorkspaceFilePreview(session, path, agent?.cwd, agent?.machine).getOrThrow()
            },
        )
    }
}

private const val POLL_WAKE_MIN_INTERVAL_MS = 1_200L
private const val STOP_AFTER_SEND_MS = 1_000L

internal data class ExternalChatRow(val key: String, val block: TranscriptBlock, val separator: Double?, val inRun: Boolean = false) {
    val firstStep: Int
        get() = when (block) {
            is TranscriptBlock.User -> block.index
            is TranscriptBlock.Assistant -> block.index
            is TranscriptBlock.ActivityGroup -> block.startIndex
            is TranscriptBlock.Letter -> block.index
            is TranscriptBlock.AutoRun -> block.index
        }
}

/** How the pictures of one session's steps are fetched and opened; [subagent] names the subagent they belong to. */
private class StepImages(
    private val session: Session,
    private val agent: ExternalAgent,
    private val subagent: String?,
    val open: (DownloadedFile) -> Unit,
) {
    fun source(ref: String): Any = listOf(agent.id, agent.sessionId, subagent, ref)
    suspend fun load(ref: String) = session.externalImage(agent, ref, subagent)
}

/** One picture fills the bubble; several share a row that scrolls sideways. */
@Composable
private fun StepImageRow(refs: List<String>, images: StepImages, lang: UiLanguage, mine: Boolean = false, single: Boolean = false) {
    val cell: @Composable (String, Modifier) -> Unit = { ref, size ->
        RemoteImage(
            source = images.source(ref),
            name = lang.pick(en = "Image ${refs.indexOf(ref) + 1}", zh = "图片 ${refs.indexOf(ref) + 1}"),
            foreground = if (mine) BubbleColor.mineText else MaterialTheme.colorScheme.onSurface,
            load = { images.load(ref) },
            onOpen = images.open,
            modifier = size,
        )
    }
    if (single && refs.size == 1) cell(refs.single(), Modifier.widthIn(max = 360.dp)) else ImageStrip(refs, cell)
}

/** [toggled] holds the automatic turns the reader opened or closed, by their first step; [openAlone] opens the others when the person never spoke. */
internal fun externalChatRows(
    steps: List<ExternalAgentStep>,
    lang: UiLanguage,
    toggled: Map<Int, Boolean> = emptyMap(),
    openAlone: Boolean = false,
): List<ExternalChatRow> {
    var previous: Double? = null
    val seen = HashMap<String, Int>()
    val rows = ArrayList<ExternalChatRow>()
    val blocks = Spaces.buildTranscriptBlocks(steps, lang)
    val openByDefault = openAlone && blocks.none { it is TranscriptBlock.User }
    fun add(block: TranscriptBlock, inRun: Boolean) {
        val (baseKey, timestamp) = when (block) {
            is TranscriptBlock.User -> "u-${block.index}" to block.timestamp
            is TranscriptBlock.Assistant -> "a-${block.index}" to block.timestamp
            is TranscriptBlock.ActivityGroup -> "g-${block.startIndex}" to null
            is TranscriptBlock.Letter -> "l-${block.index}" to block.timestamp
            is TranscriptBlock.AutoRun -> "r-${block.index}" to block.blocks.firstNotNullOfOrNull { (it as? TranscriptBlock.Letter)?.timestamp }
        }
        val dupCount = seen.getOrDefault(baseKey, 0)
        seen[baseKey] = dupCount + 1
        val uniqueKey = if (dupCount == 0) baseKey else "$baseKey#$dupCount"
        val at = timestamp?.let {
            try {
                Instant.parse(it).toEpochMilli().toDouble()
            } catch (_: DateTimeParseException) {
                null
            }
        }
        val last = previous
        if (at != null) previous = at
        rows += ExternalChatRow(uniqueKey, block, at?.takeIf { last == null || it - last > TranscriptLayout.GAP_MILLIS }, inRun)
        if (block is TranscriptBlock.AutoRun && toggled[block.index] ?: openByDefault) block.blocks.forEach { add(it, inRun = true) }
    }
    blocks.forEach { add(it, inRun = false) }
    return rows
}

@Composable
private fun StepList(
    feed: StepFeed,
    images: StepImages,
    program: String?,
    lang: UiLanguage,
    working: Boolean,
    activity: String?,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
    onOpenLink: ((String) -> Unit)? = null,
    waiting: Boolean = false,
    senderTitle: (String) -> String? = { null },
) {
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    val steps = feed.detail?.steps.orEmpty()
    var toggled by remember { mutableStateOf(emptyMap<Int, Boolean>()) }
    fun rowsOf(steps: List<ExternalAgentStep>) = externalChatRows(steps, lang, toggled, openAlone = feed.complete)
    val blocks = remember(steps, lang, toggled, feed.complete) { rowsOf(steps) }
    val shown by rememberUpdatedState(blocks)
    val nowMs = remember(blocks.size) { System.currentTimeMillis() }
    val header = if (feed.hasOlder) 1 else 0
    val bottom = header + if (working) blocks.size else blocks.lastIndex

    fun loadOlder() {
        if (feed.loadingOlder) return
        scope.launch {
            val headerBefore = if (feed.hasOlder) 1 else 0
            feed.loadOlder()
            // Hold the first row the reader sees at the same spot, whatever the older steps merged into it.
            val anchor = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key != OLDER_KEY } ?: return@launch
            val step = shown.getOrNull(anchor.index - headerBefore)?.firstStep ?: return@launch
            if (autoFollow) return@launch
            val rows = rowsOf(feed.detail?.steps.orEmpty())
            val row = rows.indexOfFirst { it.key == anchor.key }.takeIf { it >= 0 } ?: rows.indexOfLast { it.firstStep <= step }
            if (row >= 0) listState.requestScrollToItem(row + if (feed.hasOlder) 1 else 0, -anchor.offset)
        }
    }

    val atTop by remember {
        derivedStateOf {
            listState.layoutInfo.totalItemsCount > 0 && listState.firstVisibleItemIndex == 0 &&
                (!autoFollow || !listState.canScrollForward)
        }
    }
    LaunchedEffect(atTop, steps.size) {
        if (!atTop) return@LaunchedEffect
        withFrameNanos { }
        if (atTop && feed.hasOlder && !feed.olderFailed) loadOlder()
    }

    LaunchedEffect(Unit) {
        snapshotFlow { (listState.isScrollInProgress && !programmatic) to listState.canScrollForward }
            .collect { (userScrolling, canScrollForward) ->
                autoFollow = ScrollFollowPolicy.followAfterScroll(userScrolling, canScrollForward, autoFollow)
            }
    }

    // Opening or closing a row is reading: what arrives next must not scroll it away.
    fun onToggle() {
        autoFollow = false
        scope.launch {
            repeat(2) { withFrameNanos { } }
            autoFollow = !listState.canScrollForward
        }
    }

    LaunchedEffect(blocks.size, blocks.lastOrNull()?.block, working) {
        if (bottom >= 0 && autoFollow) {
            programmatic = true
            try {
                listState.scrollToItem(bottom)
            } finally {
                programmatic = false
            }
        }
    }

    val showJump by remember {
        derivedStateOf { listState.canScrollForward && !autoFollow && listState.lastScrolledForward }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (header == 1) item(key = OLDER_KEY) {
                OlderHistoryRow(feed.loadingOlder, error = if (feed.olderFailed) "" else null, onRetry = ::loadOlder)
            }
            items(
                count = blocks.size,
                key = { idx -> blocks[idx].key },
                contentType = { idx ->
                    when (blocks[idx].block) {
                        is TranscriptBlock.User -> "user"
                        is TranscriptBlock.Assistant -> "assistant"
                        is TranscriptBlock.ActivityGroup -> "activity"
                        is TranscriptBlock.Letter -> "letter"
                        is TranscriptBlock.AutoRun -> "run"
                    }
                },
            ) { idx ->
                val (blockKey, block, separator, inRun) = blocks[idx]
                if (separator != null) ConversationTime(separator, nowMs, lang)
                Box(Modifier.padding(start = if (inRun) 16.dp else 0.dp)) { when (block) {
                    is TranscriptBlock.User -> Box(Modifier.padding(vertical = 4.dp)) {
                        ConversationBubble(mine = true) {
                            if (block.text.isNotEmpty()) SelectionContainer { UserBubbleText(block.text) }
                            if (block.images.isNotEmpty()) StepImageRow(block.images, images, lang, mine = true, single = true)
                        }
                    }
                    is TranscriptBlock.Assistant -> Box(Modifier.padding(vertical = 4.dp)) {
                        ConversationBubble(mine = false, bubble = false) {
                            if (block.text.isNotEmpty()) SelectionContainer { MarkdownText(source = block.text, openLink = onOpenLink) }
                            if (block.images.isNotEmpty()) StepImageRow(block.images, images, lang, single = true)
                        }
                    }
                    is TranscriptBlock.ActivityGroup -> ActivityGroupRow(
                        blockKey = blockKey,
                        block = block,
                        images = images,
                        lang = lang,
                        live = working && idx == blocks.lastIndex,
                        onToggle = ::onToggle,
                        onOpenToolFile = onOpenToolFile,
                    )
                    is TranscriptBlock.Letter -> LetterRow(blockKey, block, senderTitle, lang, ::onToggle)
                    is TranscriptBlock.AutoRun -> {
                        val open = blocks.getOrNull(idx + 1)?.inRun == true
                        AutoRunRow(block, open, newest = blocks.none { !it.inRun && it.firstStep > block.index }, working = working, waiting = waiting, lang = lang) {
                            onToggle()
                            toggled = toggled + (block.index to !open)
                        }
                    }
                } }
            }
            if (working) item(key = "working") {
                WorkingBubble(
                    name = program.orEmpty(),
                    color = "blue",
                    activity = activity,
                    avatar = { ProviderBadge(program, size = 30.dp) },
                )
            }
        }
        if (showJump && blocks.isNotEmpty()) {
            SmallFloatingActionButton(
                onClick = {
                    autoFollow = true
                    scope.launch {
                        programmatic = true
                        try {
                            listState.animateScrollToItem(bottom)
                        } finally {
                            programmatic = false
                        }
                    }
                },
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(14.dp),
            ) {
                Icon(
                    imageVector = Icons.Filled.KeyboardArrowDown,
                    contentDescription = lang.pick(en = "Jump to bottom", zh = "回到底部"),
                )
            }
        }
    }
}

/** The turns the person did not start, on one row with the start of the last reply. */
@Composable
private fun AutoRunRow(
    block: TranscriptBlock.AutoRun,
    open: Boolean,
    newest: Boolean,
    working: Boolean,
    waiting: Boolean,
    lang: UiLanguage,
    onClick: () -> Unit,
) {
    val live = newest && working
    val needsYou = newest && waiting
    val reply = block.blocks.lastOrNull { it is TranscriptBlock.Assistant } as? TranscriptBlock.Assistant
    Surface(
        color = if (needsYou) AppColors.status.warningContainer else Color.Transparent,
        contentColor = if (needsYou) AppColors.status.onWarningContainer else secondaryTint,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { stateDescription = if (open) lang.pick(en = "Expanded", zh = "已展开") else lang.pick(en = "Collapsed", zh = "已收起") }
                .heightIn(min = MIN_TOUCH_TARGET)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (live) CircularProgressIndicator(modifier = Modifier.size(13.dp), strokeWidth = 1.5.dp)
                    Text(
                        if (live) lang.pick(en = "Handling message ${block.count}", zh = "正在处理第 ${block.count} 条消息")
                        else lang.pick(en = "Messages handled: ${block.count}", zh = "自动处理了 ${block.count} 条消息"),
                        style = MaterialTheme.typography.labelLarge,
                    )
                }
                if (reply != null && !open) {
                    Text(
                        Spaces.stripMarkdown(reply.text.take(600)),
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = if (needsYou) 4 else if (newest) 2 else 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Icon(
                imageVector = if (open) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

/** A message that did not come from the person. */
@Composable
private fun LetterRow(
    blockKey: String,
    block: TranscriptBlock.Letter,
    senderTitle: (String) -> String?,
    lang: UiLanguage,
    onToggle: () -> Unit,
) {
    var expanded by remember(blockKey) { mutableStateOf(false) }
    val address = block.from.substringBefore(' ')
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, AppColors.hairline),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column(
            modifier = Modifier
                .clickable(role = Role.Button) {
                    expanded = !expanded
                    onToggle()
                }
                .semantics { stateDescription = if (expanded) lang.pick(en = "Expanded", zh = "已展开") else lang.pick(en = "Collapsed", zh = "已收起") }
                .heightIn(min = MIN_TOUCH_TARGET)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                senderTitle(address) ?: block.from.substringAfter(' ', address),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                block.text,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = if (expanded) Int.MAX_VALUE else 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun ActivityGroupRow(
    blockKey: String,
    block: TranscriptBlock.ActivityGroup,
    images: StepImages,
    lang: UiLanguage,
    live: Boolean,
    onToggle: () -> Unit,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    var thinkingExpanded by remember(blockKey) { mutableStateOf(false) }
    ActivityGroupChip(blockKey, block.totalCount, live, images = block.items.sumOf { it.images.size }, onToggle = onToggle) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, AppColors.hairline),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                block.items.forEach { item ->
                    ActivityItemRow(item = item, lang = lang, onOpenToolFile = onOpenToolFile)
                    if (item.images.isNotEmpty()) StepImageRow(item.images, images, lang)
                }
                if (block.thinkingEntries.isNotEmpty()) {
                    val combinedThinking = remember(block.thinkingEntries) {
                        block.thinkingEntries.joinToString("\n\n")
                    }
                    if (block.items.isEmpty()) {
                        SelectionContainer {
                            Text(
                                text = combinedThinking,
                                style = MaterialTheme.typography.bodySmall,
                                color = secondaryTint,
                            )
                        }
                    } else {
                        HorizontalDivider(color = AppColors.hairline)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) {
                                    thinkingExpanded = !thinkingExpanded
                                    onToggle()
                                }
                                .heightIn(min = MIN_TOUCH_TARGET)
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = lang.pick(en = "Thinking", zh = "思考过程"),
                                style = MaterialTheme.typography.labelMedium,
                                color = secondaryTint,
                                modifier = Modifier.weight(1f),
                            )
                            Icon(
                                imageVector = if (thinkingExpanded) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                                contentDescription = null,
                                tint = secondaryTint,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                        if (thinkingExpanded) {
                            SelectionContainer {
                                Text(
                                    text = combinedThinking,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = secondaryTint,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ActivityItemRow(
    item: ActivityItem,
    lang: UiLanguage,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    val hasFile = !item.filePath.isNullOrBlank()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .then(
                if (hasFile) {
                    Modifier.clickable(role = Role.Button) {
                        onOpenToolFile(
                            ExternalAgentToolCall(
                                name = item.rawToolName,
                                detail = item.detail.ifBlank { null },
                                filePath = item.filePath,
                                startLine = item.startLine,
                                endLine = item.endLine,
                            ),
                        )
                    }
                } else {
                    Modifier
                },
            )
            .padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
            shape = RoundedCornerShape(6.dp),
        ) {
            Text(
                text = item.label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }
        Text(
            text = item.detail.ifBlank { lang.pick(en = "Done", zh = "已完成") },
            style = MaterialTheme.typography.bodySmall,
            fontFamily = if (hasFile) FontFamily.Monospace else FontFamily.Default,
            color = if (hasFile) MaterialTheme.colorScheme.onSurface else secondaryTint,
            maxLines = if (hasFile) 1 else 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (hasFile) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = secondaryTint,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

/** The latest batch of subagents, the ones still running first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SubagentSheet(
    subagents: List<ExternalSubagent>,
    lang: UiLanguage,
    onOpen: (ExternalSubagent) -> Unit,
    onDismiss: () -> Unit,
) {
    val nowMs by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(30_000)
            value = System.currentTimeMillis()
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(contentPadding = PaddingValues(bottom = 16.dp)) {
            items(Spaces.runningFirst(subagents), key = { it.id }) { subagent ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { onOpen(subagent) }
                        .padding(horizontal = 20.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            subagent.title,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            Spaces.subagentState(subagent, nowMs, lang),
                            style = MaterialTheme.typography.bodySmall,
                            color = when (subagent.state) {
                                "running" -> MaterialTheme.colorScheme.primary
                                "failed" -> MaterialTheme.colorScheme.error
                                else -> secondaryTint
                            },
                        )
                    }
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
                }
            }
        }
    }
}

/** One subagent's own conversation, read only. A window over the session, so Back finds the session where it was. */
@Composable
private fun SubagentPage(
    agentId: String,
    subagent: ExternalSubagent,
    program: String?,
    live: Boolean,
    lang: UiLanguage,
    linkError: String?,
    onBack: () -> Unit,
    onOpenImage: (DownloadedFile) -> Unit,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
    onOpenLink: (String) -> Unit,
) {
    val session = LocalCompanion.current.session
    val lifecycleOwner = LocalLifecycleOwner.current
    val feed = remember { StepFeed(session, agentId, subagent.id) }
    val running = subagent.state == "running"
    var failure by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(live, running, lifecycleOwner) {
        if (!live) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                val settled = feed.poll()
                    .onSuccess { failure = null }
                    .onFailure { failure = it.message ?: it.toString() }
                    .getOrNull()
                if (settled == true && !running) break
                if (settled != false) delay(SUBAGENT_POLL_MS)
            }
        }
    }
    Dialog(
        onDismissRequest = onBack,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
                ScreenHeader(title = subagent.title, onBack = onBack)
                val detail = feed.detail
                if (detail == null) {
                    CenteredStatus(failure)
                } else {
                    (linkError ?: failure)?.let { InlineError(it) }
                    StepList(
                        feed = feed,
                        images = StepImages(session, detail.agent, subagent.id, onOpenImage),
                        program = program,
                        lang = lang,
                        working = running,
                        activity = null,
                        onOpenToolFile = onOpenToolFile,
                        onOpenLink = onOpenLink,
                    )
                }
            }
        }
    }
}

private const val OLDER_KEY = "older"
private const val SUBAGENT_POLL_MS = 3_000L

@Composable
private fun ScreenText(text: String) {
    val vertical = rememberScrollState()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        snapshotFlow { (vertical.isScrollInProgress && !programmatic) to vertical.canScrollForward }
            .collect { (userScrolling, canScrollForward) ->
                autoFollow = ScrollFollowPolicy.followAfterScroll(userScrolling, canScrollForward, autoFollow)
            }
    }

    LaunchedEffect(text, vertical.maxValue) {
        if (autoFollow) {
            programmatic = true
            try {
                vertical.scrollTo(vertical.maxValue)
            } finally {
                programmatic = false
            }
        }
    }
    SelectionContainer(
        modifier = Modifier.fillMaxSize().verticalScroll(vertical).padding(12.dp),
    ) {
        Text(shortenRules(text), fontFamily = FontFamily.Monospace, fontSize = 11.sp, lineHeight = 14.sp)
    }
}

/** A terminal draws its rules as wide as itself, which here would wrap into several lines each. */
internal fun shortenRules(screen: String) = screen.replace(Regex("([─━═])\\1{40,}")) { it.value.take(40) }

/** A blocked terminal rejects an unforced send, and the typed text is the answer the prompt waits for. */
internal fun forcesExternalSend(attention: String?) = attention == "working" || attention == "blocked"

internal fun shouldClearDraft(sent: String?, current: String, result: Result<Unit>) =
    result.isSuccess && sent == current
