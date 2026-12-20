package com.openmausbot.companion.ui

import android.os.SystemClock
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.ActivityItem
import com.openmausbot.companion.core.AttachmentPolicy
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.ExternalAgentToolCall
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.TranscriptBlock
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.spaces.SpacesSnapshot
import com.openmausbot.companion.ui.spaces.SpacesTabScreen
import com.openmausbot.companion.ui.spaces.loadWorkspaceFilePreview
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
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

private val BLOCKED_CHOICE_KEYS = listOf(
    "1" to "1",
    "2" to "2",
    "3" to "3",
)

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
private sealed interface PendingExternalConfirm {
    data class Key(val label: String, val key: String) : PendingExternalConfirm
    data object Interrupt : PendingExternalConfirm
}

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

    val cachedDetail = environment.spacesRepository?.cachedDetail(connection?.id, agentId)
    var detail by remember(agentId, connection?.id) { mutableStateOf(cachedDetail) }
    var heldSteps by remember(agentId, connection?.id) { mutableStateOf(cachedDetail?.steps.orEmpty()) }
    var needsFull by remember(agentId, connection?.id) { mutableStateOf(heldSteps.isEmpty()) }
    var lastPollCompletedMs by remember(agentId, connection?.id) { mutableLongStateOf(0L) }
    var seenTurn by remember(agentId, connection?.id) { mutableStateOf<Int?>(null) }
    var failure by remember(agentId) { mutableStateOf<String?>(null) }
    var uploadNotice by remember(agentId) { mutableStateOf<String?>(null) }
    var showScreen by rememberSaveable(agentId) { mutableStateOf<Boolean?>(null) }
    var draft by rememberSaveable(agentId) { mutableStateOf("") }
    var busy by remember(agentId) { mutableStateOf(false) }
    var uploadingFile by remember(agentId) { mutableStateOf(false) }
    var previewItem by remember { mutableStateOf<FilePreviewItem?>(null) }
    var loadingPreview by remember { mutableStateOf(false) }
    var pendingConfirm by remember(agentId) { mutableStateOf<PendingExternalConfirm?>(null) }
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
                    if (remaining > 0L) kotlinx.coroutines.delay(remaining)
                }
                wokeEarly = false
                pollWake.tryReceive()
                try {
                    // First open: newest 40 steps paint fast, the next poll fetches everything.
                    val quick = heldSteps.isEmpty() && needsFull
                    session.withExternalAgents {
                        externalScreen(agentId, if (needsFull) null else heldSteps.lastOrNull()?.index, if (quick) 40 else null)
                    }
                        .onSuccess { fresh ->
                            val steps = if (needsFull) fresh.steps else Spaces.mergeSteps(heldSteps, fresh.steps)
                            if (!quick || fresh.steps.isEmpty()) needsFull = false else wait = false
                            if (steps == null) {
                                heldSteps = emptyList()
                                wait = false
                                return@onSuccess
                            }
                            heldSteps = steps
                            lastPollCompletedMs = SystemClock.elapsedRealtime()
                            val loaded = fresh.copy(steps = steps)
                            if (detail != loaded) {
                                detail = loaded
                            }
                            environment.spacesRepository?.rememberDetail(connection?.id, agentId, loaded)
                            failure = null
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
                    wokeEarly = withTimeoutOrNull(Spaces.detailPollMs(detail?.agent)) {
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
            if (shouldClearDraft(sent, draft, result)) {
                draft = ""
                uploadNotice = null
            }
            busy = false
        }
    }

    val current = detail
    val agent: ExternalAgent? = liveRepoAgent ?: current?.agent
    val screenMode = showScreen ?: current?.steps.isNullOrEmpty()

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
                        draft = if (draft.isBlank()) uploaded.path else "${draft.trimEnd()}\n${uploaded.path}"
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
        ScreenHeader(
            title = agent?.let(Spaces::title) ?: "",
            onBack = onBack,
            showBackButton = showBackButton,
        ) {
            if (loadingPreview) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            }
            val spaceCwd = agent?.cwd?.takeIf { it.isNotBlank() }
            if (onOpenSpace != null && spaceCwd != null) {
                val matchingSpace = remember(repoSnapshot.spaces, agent) {
                    Spaces.spaceFor(agent, repoSnapshot.spaces)
                }
                IconButton(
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
                    Icon(
                        painter = painterResource(R.drawable.ic_display),
                        contentDescription = lang.pick(en = "Open workspace", zh = "打开工作空间"),
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
            if (current != null && current.steps.isNotEmpty()) {
                FilterChip(
                    selected = screenMode,
                    onClick = { showScreen = !screenMode },
                    label = { Text(lang.pick(en = "Screen", zh = "屏幕")) },
                )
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
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (screenMode) {
                ScreenText(current.screenText.orEmpty())
            } else {
                key(agentId) {
                    StepList(
                        steps = current.steps,
                        lang = lang,
                        isWorking = agent.attention == "working",
                        onOpenToolFile = ::openToolCallFile,
                        onOpenLink = ::openMarkdownLink,
                    )
                }
            }
        }
        HorizontalDivider()
        if (agent.canKeys) {
            val shownKeys = remember(agent.attention) {
                if (agent.attention == "blocked") BLOCKED_CHOICE_KEYS + TERMINAL_KEYS else TERMINAL_KEYS
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                shownKeys.forEach { (label, key) ->
                    val needsConfirm = key == "\u0003" || (agent.attention == "blocked" && label in listOf("1", "2", "3"))
                    OutlinedButton(
                        onClick = {
                            if (needsConfirm) {
                                pendingConfirm = PendingExternalConfirm.Key(label, key)
                            } else {
                                act({ sendExternalKeys(agentId, listOf(key)) })
                            }
                        },
                        enabled = !busy,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(label, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
            }
        }
        val canStop = (agent.attention == "working" || agent.attention == "blocked") && agent.canInterrupt
        val willForce = agent.attention == "working"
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
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            IconButton(
                onClick = { pickUploadFile.launch(arrayOf("*/*")) },
                enabled = !busy && !uploadingFile && agent.canSend,
            ) {
                if (uploadingFile) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Icon(
                        painter = painterResource(R.drawable.ic_attach_file),
                        contentDescription = lang.pick(en = "Attach file", zh = "上传文件"),
                    )
                }
            }
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                enabled = agent.canSend,
                placeholder = {
                    Text(
                        if (willForce) {
                            lang.pick(en = "Interrupt & send message…", zh = "插话或发送指令…")
                        } else {
                            lang.pick(en = "Message", zh = "发消息")
                        },
                    )
                },
                maxLines = 5,
                modifier = Modifier.weight(1f),
            )
            if (canStop) {
                IconButton(
                    onClick = { pendingConfirm = PendingExternalConfirm.Interrupt },
                    enabled = !busy,
                ) {
                    Icon(Icons.Filled.Close, contentDescription = lang.pick(en = "Stop", zh = "停止"))
                }
            }
            IconButton(
                onClick = {
                    val sent = draft
                    act({ sendToExternal(agentId, sent.trim(), force = willForce) }, sent)
                },
                enabled = canSendDraft(draft, busy, agent.canSend, uploadingFile),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = lang.pick(en = "Send", zh = "发送"))
            }
        }
    }

    pendingConfirm?.let { confirm ->
        AlertDialog(
            onDismissRequest = { pendingConfirm = null },
            title = {
                Text(
                    when (confirm) {
                        is PendingExternalConfirm.Key -> lang.pick(
                            en = "Send ${confirm.label}?",
                            zh = "确认发送按键 ${confirm.label}？",
                        )
                        PendingExternalConfirm.Interrupt -> lang.pick(
                            en = "Stop active session?",
                            zh = "确认停止当前执行？",
                        )
                    },
                )
            },
            text = {
                Text(
                    when (confirm) {
                        is PendingExternalConfirm.Key -> if (confirm.key == "\u0003") {
                            lang.pick(
                                en = "This sends Ctrl+C (SIGINT) to interrupt the running command.",
                                zh = "将向终端发送 Ctrl+C 以中断当前运行的命令。",
                            )
                        } else {
                            lang.pick(
                                en = "This sends choice \"${confirm.label}\" to the waiting prompt.",
                                zh = "将向当前等待确认的提示发送选项「${confirm.label}」。",
                            )
                        }
                        PendingExternalConfirm.Interrupt -> lang.pick(
                            en = "This interrupts the running agent task.",
                            zh = "将立即中断当前正在运行的代理任务。",
                        )
                    },
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        pendingConfirm = null
                        when (confirm) {
                            is PendingExternalConfirm.Key -> act({ sendExternalKeys(agentId, listOf(confirm.key)) })
                            PendingExternalConfirm.Interrupt -> act({ interruptExternal(agentId) })
                        }
                    },
                ) {
                    Text(lang.pick(en = "Confirm", zh = "确认"))
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingConfirm = null }) {
                    Text(lang.pick(en = "Cancel", zh = "取消"))
                }
            },
        )
    }

    previewItem?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = {
                previewItem = null
                scope.launch(Dispatchers.IO) { filePreviews.dismiss(item) }
            },
            onShare = { filePreviews.share(item, lang) },
            onOpen = { filePreviews.openWithSystem(item, lang) },
            onLoadFullBytes = item.subtitlePath?.takeIf { item.truncatedRemote }?.let { relTarget ->
                {
                    session.withExternalAgents {
                        fsRaw(path = relTarget, cwd = agent?.cwd, machine = agent?.machine)
                    }.getOrNull()?.data
                }
            },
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

@Composable
private fun StepList(
    steps: List<ExternalAgentStep>,
    lang: UiLanguage,
    isWorking: Boolean,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
    onOpenLink: ((String) -> Unit)? = null,
) {
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    val blocks = remember(steps, lang) { Spaces.buildTranscriptBlocks(steps, lang) }
    val keyedBlocks = remember(blocks) {
        val seen = HashMap<String, Int>()
        blocks.map { block ->
            val baseKey = when (block) {
                is TranscriptBlock.User -> "u-${block.index}"
                is TranscriptBlock.Assistant -> "a-${block.index}"
                is TranscriptBlock.ActivityGroup -> "g-${block.startIndex}"
            }
            val dupCount = seen.getOrDefault(baseKey, 0)
            seen[baseKey] = dupCount + 1
            val uniqueKey = if (dupCount == 0) baseKey else "$baseKey#$dupCount"
            uniqueKey to block
        }
    }

    LaunchedEffect(Unit) {
        snapshotFlow { (listState.isScrollInProgress && !programmatic) to listState.canScrollForward }
            .collect { (userScrolling, canScrollForward) ->
                autoFollow = ScrollFollowPolicy.followAfterScroll(userScrolling, canScrollForward, autoFollow)
            }
    }

    val lastGroupCount = (blocks.lastOrNull() as? TranscriptBlock.ActivityGroup)?.totalCount
    LaunchedEffect(blocks.size, lastGroupCount) {
        if (blocks.isNotEmpty() && autoFollow) {
            programmatic = true
            try {
                listState.scrollToItem(blocks.lastIndex)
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
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(
                count = keyedBlocks.size,
                key = { idx -> keyedBlocks[idx].first },
                contentType = { idx ->
                    when (keyedBlocks[idx].second) {
                        is TranscriptBlock.User -> "user"
                        is TranscriptBlock.Assistant -> "assistant"
                        is TranscriptBlock.ActivityGroup -> "activity"
                    }
                },
            ) { idx ->
                val (blockKey, block) = keyedBlocks[idx]
                when (block) {
                    is TranscriptBlock.User -> Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                        SelectionContainer {
                            Text(
                                text = block.text,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier
                                    .widthIn(max = 320.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(MaterialTheme.colorScheme.surfaceVariant)
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }
                    }

                    is TranscriptBlock.Assistant -> SelectionContainer {
                        MarkdownText(source = block.text, openLink = onOpenLink)
                    }

                    is TranscriptBlock.ActivityGroup -> ActivityGroupRow(
                        blockKey = blockKey,
                        block = block,
                        lang = lang,
                        live = isWorking && idx == keyedBlocks.lastIndex,
                        onOpenToolFile = onOpenToolFile,
                    )
                }
            }
        }
        if (showJump && blocks.isNotEmpty()) {
            SmallFloatingActionButton(
                onClick = {
                    autoFollow = true
                    scope.launch {
                        programmatic = true
                        try {
                            listState.animateScrollToItem(blocks.lastIndex)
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
    lang: UiLanguage,
    live: Boolean,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    var expanded by remember(blockKey) { mutableStateOf(false) }
    var thinkingExpanded by remember(blockKey) { mutableStateOf(false) }

    val summaryLabel = if (block.items.isNotEmpty()) {
        val base = lang.pick(
            en = "${block.totalCount} ${if (block.totalCount == 1) "step" else "steps"}",
            zh = "已执行 ${block.totalCount} 步",
        )
        if (block.toolsLabel.isNotEmpty()) "$base · ${block.toolsLabel}" else base
    } else {
        lang.pick(en = "Thinking", zh = "思考过程")
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Surface(
            color = if (live) {
                MaterialTheme.colorScheme.primary.copy(alpha = 0.06f)
            } else {
                MaterialTheme.colorScheme.surfaceContainerLow
            },
            shape = RoundedCornerShape(999.dp),
            border = BorderStroke(
                width = 1.dp,
                color = if (live) MaterialTheme.colorScheme.primary.copy(alpha = 0.25f) else AppColors.hairline,
            ),
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable(role = Role.Button) { expanded = !expanded },
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (live) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(AppColors.status.success),
                    )
                }
                Icon(
                    imageVector = if (expanded) {
                        Icons.Filled.KeyboardArrowDown
                    } else {
                        Icons.AutoMirrored.Filled.KeyboardArrowRight
                    },
                    contentDescription = null,
                    tint = secondaryTint,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = summaryLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = secondaryTint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
            }
        }

        if (expanded) {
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
            maxLines = 1,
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

@Composable
private fun ScreenText(text: String) {
    val vertical = rememberScrollState()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        androidx.compose.runtime.snapshotFlow {
            Triple(vertical.value, vertical.maxValue, vertical.canScrollForward)
        }.collect { (_, maxVal, canForward) ->
            if (!programmatic) {
                autoFollow = maxVal == 0 || !canForward
            }
        }
    }

    LaunchedEffect(text) {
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
        modifier = Modifier.fillMaxSize().verticalScroll(vertical).horizontalScroll(rememberScrollState()).padding(12.dp),
    ) {
        Text(text, fontFamily = FontFamily.Monospace, fontSize = 11.sp, lineHeight = 14.sp, softWrap = false)
    }
}

internal fun canSendDraft(draft: String, busy: Boolean, canSend: Boolean, uploadingFile: Boolean) =
    !busy && !uploadingFile && canSend && draft.isNotBlank()

internal fun shouldClearDraft(sent: String?, current: String, result: Result<Unit>) =
    result.isSuccess && sent == current
