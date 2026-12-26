package com.openmausbot.companion.ui

import android.os.SystemClock
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import com.openmausbot.companion.core.AttachmentPolicy
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.ExternalAgentToolCall
import com.openmausbot.companion.core.ExternalSubagent
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.TranscriptBlock
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.dictation.SpeechDictation
import com.openmausbot.companion.ui.spaces.SpacesSnapshot
import com.openmausbot.companion.ui.spaces.SpacesTabScreen
import com.openmausbot.companion.ui.spaces.loadFullFile
import com.openmausbot.companion.ui.spaces.loadWorkspaceFilePreview
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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
private fun ScreenHeader(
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
private fun CenteredStatus(failure: String?) {
    Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        if (failure == null) CircularProgressIndicator(modifier = Modifier.size(28.dp), strokeWidth = 3.dp)
        else Text(failure, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun InlineError(message: String, onDismiss: (() -> Unit)? = null) {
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
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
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
    var uploadNotice by remember(agentId) { mutableStateOf<String?>(null) }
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
    var uploadingFile by remember(agentId) { mutableStateOf(false) }
    var previewItem by remember { mutableStateOf<FilePreviewItem?>(null) }
    var loadingPreview by remember { mutableStateOf(false) }
    var confirmCtrlC by remember(agentId) { mutableStateOf(false) }
    var keysOpen by remember(agentId) { mutableStateOf(false) }
    var listingSubagents by remember(agentId) { mutableStateOf(false) }
    var openSubagent by remember(agentId) { mutableStateOf<ExternalSubagent?>(null) }
    val pollWake = remember(agentId) { Channel<Unit>(Channel.CONFLATED) }

    LaunchedEffect(liveRepoAgent?.attention, liveRepoAgent?.turn, liveRepoAgent?.updatedAt) {
        if (liveRepoAgent != null) pollWake.trySend(Unit)
    }

    val isLive = status is Session.Status.Live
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
                    wokeEarly = withTimeoutOrNull(Spaces.detailPollMs(feed.detail?.agent)) {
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
                uploadNotice = null
            }
            busy = false
        }
    }

    val current = feed.detail
    val agent = Spaces.sessionAgent(current, liveRepoAgent)
    val screenMode = showScreen ?: (agent?.attention == "blocked" || current?.steps.isNullOrEmpty())

    fun openToolCallFile(toolCall: ExternalAgentToolCall) {
        val path = toolCall.filePath?.takeIf { it.isNotBlank() } ?: return
        if (loadingPreview) return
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
                    failure = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件")
                }
            } finally {
                loadingPreview = false
            }
        }
    }

    fun openImage(file: DownloadedFile) {
        previewItem = FilePreviewItem(file = null, filename = file.filename, contentType = file.contentType, data = file.data)
    }

    fun openMarkdownLink(url: String) {
        when (val resolved = LocalMessageLink.resolve(url)) {
            is LocalMessageLink.Web -> runCatching { uriHandler.openUri(resolved.url) }
            is LocalMessageLink.DesktopFile -> {
                if (loadingPreview) return
                loadingPreview = true
                scope.launch {
                    try {
                        loadWorkspaceFilePreview(
                            session = session,
                            path = resolved.path,
                            cwd = agent?.cwd,
                            machine = agent?.machine,
                        ).onSuccess { item ->
                            previewItem = item
                        }.onFailure { err ->
                            failure = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件")
                        }
                    } finally {
                        loadingPreview = false
                    }
                }
            }
            null -> Unit
        }
    }

    val pickUploadFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            uploadingFile = true
            uploadNotice = null
            try {
                val read = withContext(Dispatchers.IO) {
                    val resolver = context.contentResolver
                    val name = runCatching {
                        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                            if (c.moveToFirst()) c.getString(0) else null
                        }
                    }.getOrNull()?.takeIf { it.isNotBlank() }
                        ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
                        ?: "file"
                    val mime = resolver.getType(uri)?.takeIf { AttachmentPolicy.validMime(it) }
                        ?: "application/octet-stream"
                    val limit = AttachmentPolicy.MAXIMUM_FILE_BYTES
                    resolver.openInputStream(uri)?.use { input ->
                        val out = ByteArrayOutputStream()
                        val buf = ByteArray(8_192)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            if (out.size() + n > limit) return@withContext Triple(null as ByteArray?, name, mime)
                            out.write(buf, 0, n)
                        }
                        Triple(out.toByteArray(), name, mime)
                    } ?: Triple(null, "", mime)
                }
                val bytes = read.first
                val name = read.second
                val mime = read.third
                if (bytes == null) {
                    failure = if (name.isEmpty()) {
                        lang.pick(en = "Couldn't read that file.", zh = "无法读取该文件。")
                    } else {
                        lang.pick(en = "$name is larger than 25 MB.", zh = "$name 超过 25 MB 限制。")
                    }
                    return@launch
                }
                session.withExternalAgents { uploadFile(bytes, name, mime) }
                    .onSuccess { uploaded ->
                        val draft = composer.text
                        composer.onTypedChange(if (draft.isBlank()) uploaded.path else "${draft.trimEnd()}\n${uploaded.path}")
                        uploadNotice = lang.pick(
                            en = "Uploaded ${uploaded.name} -> ${uploaded.path}",
                            zh = "已上传 ${uploaded.name} -> ${uploaded.path}",
                        )
                        failure = null
                    }
                    .onFailure { err ->
                        failure = err.message ?: lang.pick(en = "Couldn't upload file.", zh = "文件上传失败。")
                    }
            } finally {
                uploadingFile = false
            }
        }
    }

    Column(modifier = Modifier.fillMaxSize().imePadding()) {
        val program = agent?.program?.takeIf { it.isNotBlank() }?.let(Spaces::programLabel)
        ConversationHeader(showBackButton, onBack, name = {
            ConversationName(agent?.let(Spaces::title).orEmpty()) {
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
            val spaceCwd = agent?.cwd?.takeIf { it.isNotBlank() }
            if (onOpenSpace != null && spaceCwd != null) {
                val matchingSpace = remember(repoSnapshot.spaces, agent) {
                    Spaces.spaceFor(agent, repoSnapshot.spaces)
                }
                TextButton(
                    onClick = {
                        onOpenSpace(
                            Destination.SpaceDetail(
                                spaceId = matchingSpace?.id ?: agent.space ?: spaceCwd,
                                spaceName = matchingSpace?.name?.ifBlank { null } ?: Spaces.leafName(spaceCwd),
                                machine = matchingSpace?.machine?.ifBlank { agent.machine } ?: agent.machine,
                                cwd = matchingSpace?.cwd?.ifBlank { spaceCwd } ?: spaceCwd,
                            ),
                        )
                    },
                ) {
                    Text(lang.pick(en = "Space", zh = "空间"))
                }
            }
        }
        if (current == null || agent == null) {
            CenteredStatus(failure)
            return@Column
        }
        failure?.let { InlineError(it) { failure = null } }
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
        if (current.subagents.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button) {
                        if (current.subagents.size == 1) openSubagent = current.subagents.single() else listingSubagents = true
                    }
                    .heightIn(min = MIN_TOUCH_TARGET)
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    Spaces.subagentLine(current.subagents, lang),
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.weight(1f),
                )
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
            }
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
                    )
                }
            }
        }
        val keysNeeded = agent.attention == "blocked" && current.choices.isEmpty()
        if (agent.canKeys && screenMode && !keysNeeded) {
            TextButton(onClick = { keysOpen = !keysOpen }, modifier = Modifier.padding(start = 4.dp)) {
                Text(if (keysOpen) lang.pick(en = "Hide keys", zh = "收起按键") else lang.pick(en = "Keys", zh = "按键"))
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
        val interrupt = if (!busy && agent.canInterrupt && agent.attention == "working") {
            { act({ interruptExternal(agentId) }) }
        } else null
        val willForce = forcesExternalSend(agent.attention) || current.choices.isNotEmpty()
        uploadNotice?.let { notice ->
            Text(
                text = notice,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
            )
        }
        val canSend = canSendDraft(composer.text, busy, agent.canSend, uploadingFile)
        val roundActionChangedMs = remember(canSend, busy) { SystemClock.elapsedRealtime() }
        if (uploadingFile) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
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
                name = Spaces.title(agent),
                lang = lang,
                draftValue = composer.value,
                onDraftValueChange = composer::onValueChange,
                enabled = agent.canSend,
                shiftEnterOnly = sendOnlyWithShiftEnter,
                placeholder = if (agent.attention == "working") {
                    lang.pick(en = "Interrupt & send message…", zh = "插话或发送指令…")
                } else if (willForce) {
                    lang.pick(en = "Answer the prompt…", zh = "回答当前提示…")
                } else {
                    lang.pick(en = "Message", zh = "发消息")
                },
                plusEnabled = !busy && !uploadingFile && agent.canSend,
                plusLabel = lang.pick(en = "Attach file", zh = "上传文件"),
                onTogglePlus = {
                    dictation.stop()
                    pickUploadFile.launch(arrayOf("*/*"))
                },
                dictationListening = listening,
                dictationLocked = listening || starting,
                onToggleDictation = { dictation.toggle(capturing = composer.text) },
                canSend = canSend,
                onSend = {
                    if (!canSend) return@ConversationComposer
                    dictation.stop()
                    val sent = composer.text
                    act({ sendToExternal(agentId, sent.trim(), force = willForce) }, sent)
                },
                // Stop takes the place of Send, so the second tap of a double tap must not stop the terminal.
                onInterrupt = if (canSend) null else interrupt?.let { stop ->
                    { if (SystemClock.elapsedRealtime() - roundActionChangedMs >= STOP_AFTER_SEND_MS) stop() }
                },
            )
        }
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
                program = agent?.program?.let(Spaces::programLabel),
                live = isLive,
                lang = lang,
                onBack = { openSubagent = null },
                onOpenImage = ::openImage,
                onOpenToolFile = ::openToolCallFile,
                onOpenLink = ::openMarkdownLink,
            )
        }
    }

    previewItem?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = {
                previewItem = null
                scope.launch(Dispatchers.IO) { filePreviews.dismiss(item) }
            },
            filePreviews = filePreviews,
            onLoadFullBytes = session::loadFullFile,
            onOpenComputerLink = { target ->
                val resolvedPath = if (target.startsWith("/") || target.startsWith("\\") || (target.length > 2 && target[1] == ':')) {
                    target
                } else {
                    val baseDir = item.subtitlePath?.replace('\\', '/')?.substringBeforeLast('/', "")
                    if (baseDir.isNullOrEmpty()) target else "$baseDir/$target"
                }
                if (!loadingPreview) {
                    loadingPreview = true
                    scope.launch {
                        try {
                            loadWorkspaceFilePreview(
                                session = session,
                                path = resolvedPath,
                                cwd = agent?.cwd,
                                machine = agent?.machine,
                            ).onSuccess { previewItem = it }
                                .onFailure { err -> failure = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件") }
                        } finally {
                            loadingPreview = false
                        }
                    }
                }
            },
        )
    }
}

private const val POLL_WAKE_MIN_INTERVAL_MS = 1_200L
private const val STOP_AFTER_SEND_MS = 1_000L

internal data class ExternalChatRow(val key: String, val block: TranscriptBlock, val separator: Double?) {
    val firstStep: Int
        get() = when (block) {
            is TranscriptBlock.User -> block.index
            is TranscriptBlock.Assistant -> block.index
            is TranscriptBlock.ActivityGroup -> block.startIndex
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

internal fun externalChatRows(steps: List<ExternalAgentStep>, lang: UiLanguage): List<ExternalChatRow> {
    var previous: Double? = null
    val seen = HashMap<String, Int>()
    return Spaces.buildTranscriptBlocks(steps, lang).map { block ->
        val baseKey = when (block) {
            is TranscriptBlock.User -> "u-${block.index}"
            is TranscriptBlock.Assistant -> "a-${block.index}"
            is TranscriptBlock.ActivityGroup -> "g-${block.startIndex}"
        }
        val dupCount = seen.getOrDefault(baseKey, 0)
        seen[baseKey] = dupCount + 1
        val uniqueKey = if (dupCount == 0) baseKey else "$baseKey#$dupCount"
        val timestamp = when (block) {
            is TranscriptBlock.User -> block.timestamp
            is TranscriptBlock.Assistant -> block.timestamp
            is TranscriptBlock.ActivityGroup -> null
        }
        val at = timestamp?.let {
            try {
                Instant.parse(it).toEpochMilli().toDouble()
            } catch (_: DateTimeParseException) {
                null
            }
        }
        val last = previous
        if (at != null) previous = at
        ExternalChatRow(uniqueKey, block, at?.takeIf { last == null || it - last > TranscriptLayout.GAP_MILLIS })
    }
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
) {
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    val steps = feed.detail?.steps.orEmpty()
    val blocks = remember(steps, lang) { externalChatRows(steps, lang) }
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
            val row = externalChatRows(feed.detail?.steps.orEmpty(), lang).indexOfLast { it.firstStep <= step }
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

    val lastGroupCount = (blocks.lastOrNull()?.block as? TranscriptBlock.ActivityGroup)?.totalCount
    LaunchedEffect(blocks.size, lastGroupCount, working) {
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
        derivedStateOf { listState.canScrollForward && !autoFollow }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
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
                    }
                },
            ) { idx ->
                val (blockKey, block, separator) = blocks[idx]
                if (separator != null) ConversationTime(separator, nowMs, lang)
                when (block) {
                    is TranscriptBlock.User -> ConversationBubble(mine = true) {
                        if (block.text.isNotEmpty()) SelectionContainer { UserBubbleText(block.text) }
                        if (block.images.isNotEmpty()) StepImageRow(block.images, images, lang, mine = true, single = true)
                    }
                    is TranscriptBlock.Assistant -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        ProviderBadge(program, size = 22.dp)
                        ConversationBubble(mine = false) {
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
                        onOpenToolFile = onOpenToolFile,
                    )
                }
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

@Composable
private fun ActivityGroupRow(
    blockKey: String,
    block: TranscriptBlock.ActivityGroup,
    images: StepImages,
    lang: UiLanguage,
    live: Boolean,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    var thinkingExpanded by remember(blockKey) { mutableStateOf(false) }
    ActivityGroupChip(blockKey, block.totalCount, live, images = block.items.sumOf { it.images.size }) {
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
                                .clickable(role = Role.Button) { thinkingExpanded = !thinkingExpanded }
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
                            Text(
                                text = if (thinkingExpanded) {
                                    lang.pick(en = "Hide", zh = "收起")
                                } else {
                                    lang.pick(en = "Show", zh = "展开")
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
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
                    failure?.let { InlineError(it) }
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

internal fun canSendDraft(draft: String, busy: Boolean, canSend: Boolean, uploadingFile: Boolean) =
    !busy && !uploadingFile && canSend && draft.isNotBlank()

internal fun shouldClearDraft(sent: String?, current: String, result: Result<Unit>) =
    result.isSuccess && sent == current
