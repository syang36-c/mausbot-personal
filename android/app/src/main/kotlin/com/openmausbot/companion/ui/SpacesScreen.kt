package com.openmausbot.companion.ui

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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.ExternalAgentToolCall
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.spaces.SpacesSnapshot
import com.openmausbot.companion.ui.spaces.SpacesTabScreen
import com.openmausbot.companion.ui.spaces.loadWorkspaceFilePreview
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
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
    val lang = LocalAppStrings.current.lang
    val context = LocalContext.current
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

    var detail by remember(agentId) { mutableStateOf<ExternalAgentDetail?>(null) }
    var failure by remember(agentId) { mutableStateOf<String?>(null) }
    var showScreen by rememberSaveable(agentId) { mutableStateOf<Boolean?>(null) }
    var draft by rememberSaveable(agentId) { mutableStateOf("") }
    var busy by remember(agentId) { mutableStateOf(false) }
    var previewItem by remember { mutableStateOf<FilePreviewItem?>(null) }
    var loadingPreview by remember { mutableStateOf(false) }
    val pollWake = remember(agentId) { Channel<Unit>(Channel.CONFLATED) }

    LaunchedEffect(agentId, connection?.id) {
        var seenTurn: Int? = null
        var held = emptyList<ExternalAgentStep>()
        while (true) {
            var wait = true
            try {
                session.withExternalAgents { externalScreen(agentId, held.lastOrNull()?.index) }
                    .onSuccess { fresh ->
                        val steps = Spaces.mergeSteps(held, fresh.steps)
                        if (steps == null) {
                            held = emptyList()
                            wait = false
                            return@onSuccess
                        }
                        held = steps
                        val loaded = fresh.copy(steps = steps)
                        detail = loaded
                        failure = null
                        val agent = loaded.agent
                        if ((agent.unreadDone || agent.attention == "done") && agent.turn != seenTurn) {
                            seenTurn = agent.turn
                            session.withExternalAgents { markExternalSeen(agentId, agent.turn) }
                        }
                    }
                    .onFailure { err ->
                        if (err is CancellationException) throw err
                        failure = err.message ?: err.toString()
                    }
            } catch (e: CancellationException) {
                throw e
            }
            if (wait) {
                withTimeoutOrNull(Spaces.detailPollMs(detail?.agent)) {
                    pollWake.receive()
                }
            }
        }
    }

    fun act(call: suspend com.openmausbot.companion.core.CompanionClient.() -> Unit, onDone: () -> Unit = {}) {
        if (busy) return
        busy = true
        scope.launch {
            session.withExternalAgents(call)
                .onSuccess {
                    failure = null
                    onDone()
                    pollWake.trySend(Unit)
                }
                .onFailure { err ->
                    failure = err.message ?: err.toString()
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
            loadingPreview = false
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
                                spaceName = matchingSpace?.name ?: agent.space ?: spaceCwd.substringAfterLast('/'),
                                machine = agent.machine,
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
        agent.statusMessage?.takeIf { it.isNotBlank() }?.let { statusMsg ->
            Text(
                text = statusMsg,
                style = MaterialTheme.typography.bodySmall,
                color = if (agent.attention == "blocked") AppColors.status.warning else MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 4.dp),
            )
        }
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (screenMode) {
                ScreenText(current.screenText.orEmpty())
            } else {
                StepList(
                    steps = current.steps,
                    lang = lang,
                    onOpenToolFile = ::openToolCallFile,
                )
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
                    OutlinedButton(
                        onClick = { act({ sendExternalKeys(agentId, listOf(key)) }) },
                        enabled = !busy,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text(label, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
            }
        }
        val canStop = (agent.attention == "working" || agent.attention == "blocked") && agent.canInterrupt
        val willForce = agent.attention == "working" || agent.attention == "blocked"
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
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
                IconButton(onClick = { act({ interruptExternal(agentId) }) }, enabled = !busy) {
                    Icon(Icons.Filled.Close, contentDescription = lang.pick(en = "Stop", zh = "停止"))
                }
            }
            IconButton(
                onClick = {
                    val text = draft.trim()
                    act({ sendToExternal(agentId, text, force = willForce) }) { draft = "" }
                },
                enabled = !busy && agent.canSend && draft.isNotBlank(),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = lang.pick(en = "Send", zh = "发送"))
            }
        }
    }

    previewItem?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = { previewItem = null },
            onShare = { filePreviews.share(item, lang) },
            onOpen = { filePreviews.openWithSystem(item, lang) },
        )
    }
}

@Composable
private fun StepList(
    steps: List<ExternalAgentStep>,
    lang: UiLanguage,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var autoFollow by remember { mutableStateOf(true) }
    var programmatic by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        snapshotFlow {
            Triple(
                listState.canScrollForward,
                listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index,
                listState.layoutInfo.totalItemsCount,
            )
        }.collect { (canScrollForward, lastVisible, total) ->
            if (!programmatic && total > 0) {
                autoFollow = ScrollFollowPolicy.shouldAutoFollowScroll(
                    canScrollForward = canScrollForward,
                    lastVisibleItemIndex = lastVisible,
                    totalItemsCount = total,
                )
            }
        }
    }

    LaunchedEffect(steps.size) {
        if (steps.isNotEmpty() && autoFollow) {
            programmatic = true
            try {
                listState.scrollToItem(steps.lastIndex)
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
            items(steps, key = { it.index }, contentType = { it.role }) { step ->
                StepRow(step = step, lang = lang, onOpenToolFile = onOpenToolFile)
            }
        }
        if (showJump && steps.isNotEmpty()) {
            SmallFloatingActionButton(
                onClick = {
                    autoFollow = true
                    scope.launch {
                        programmatic = true
                        try {
                            listState.animateScrollToItem(steps.lastIndex)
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
private fun StepRow(
    step: ExternalAgentStep,
    lang: UiLanguage,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    val text = step.content?.takeIf { it.isNotBlank() } ?: step.summary
    var thinkingExpanded by remember(step.index) { mutableStateOf(false) }

    when (step.role) {
        "user" -> Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            SelectionContainer {
                Text(
                    text = text,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .widthIn(max = 320.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }

        "assistant" -> Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            step.thinking?.takeIf { it.isNotBlank() }?.let { thinkingText ->
                Surface(
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(role = Role.Button) { thinkingExpanded = !thinkingExpanded },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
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
                                    text = thinkingText,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = secondaryTint,
                                )
                            }
                        }
                    }
                }
            }
            if (text.isNotBlank()) {
                SelectionContainer { MarkdownText(source = text) }
            }
            if (step.toolCalls.isNotEmpty()) {
                ToolCallList(step.toolCalls, onOpenToolFile)
            }
        }

        else -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (step.toolCalls.isNotEmpty()) {
                ToolCallList(step.toolCalls, onOpenToolFile)
            } else {
                Text(
                    text = listOfNotNull(step.toolName, step.summary.ifBlank { null }).joinToString(" · ").ifEmpty { step.role },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun ToolCallList(
    toolCalls: List<ExternalAgentToolCall>,
    onOpenToolFile: (ExternalAgentToolCall) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        toolCalls.forEach { tc ->
            val hasFile = !tc.filePath.isNullOrBlank()
            Surface(
                color = MaterialTheme.colorScheme.surfaceContainer,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .then(if (hasFile) Modifier.clickable(role = Role.Button) { onOpenToolFile(tc) } else Modifier),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = tc.name.ifBlank { "tool" },
                        style = MaterialTheme.typography.labelMedium,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    val subtitle = tc.filePath?.let { path ->
                        val leaf = path.substringAfterLast('/').substringAfterLast('\\')
                        if (tc.startLine != null) "$leaf:${tc.startLine}" else leaf
                    } ?: tc.detail
                    if (!subtitle.isNullOrBlank()) {
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = if (hasFile) FontFamily.Monospace else FontFamily.Default,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    } else {
                        Box(modifier = Modifier.weight(1f))
                    }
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
        }
    }
}

@Composable
private fun ScreenText(text: String) {
    val vertical = rememberScrollState()
    LaunchedEffect(text) { vertical.scrollTo(vertical.maxValue) }
    SelectionContainer(
        modifier = Modifier.fillMaxSize().verticalScroll(vertical).horizontalScroll(rememberScrollState()).padding(12.dp),
    ) {
        Text(text, fontFamily = FontFamily.Monospace, fontSize = 11.sp, lineHeight = 14.sp, softWrap = false)
    }
}
