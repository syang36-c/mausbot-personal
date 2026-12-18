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
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.MachineSection
import com.openmausbot.companion.core.SpaceGroup
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.produceIn
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The desktop sidebar's Spaces: each machine's herdr spaces and the agent sessions running in them. */
@Composable
fun SpacesScreen(onBack: () -> Unit, onOpenSession: (String) -> Unit) {
    val session = LocalCompanion.current.session
    val connection by session.connection.collectAsState()
    val lang = LocalAppStrings.current.lang
    var sections by remember(connection?.id) { mutableStateOf<List<MachineSection>?>(null) }
    var failure by remember(connection?.id) { mutableStateOf<String?>(null) }
    var collapsed by remember { mutableStateOf(emptySet<String>()) }
    var expanded by remember { mutableStateOf(emptySet<String>()) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }

    LaunchedEffect(connection?.id) {
        while (true) {
            session.withExternalAgents {
                coroutineScope {
                    val events = externalAgentEvents().produceIn(this)
                    val agents = async { externalAgents() }
                    val spaces = async { herdrSpaces() }
                    val machines = async { externalMachines() }
                    var list = agents.await()
                    var spaceList = spaces.await().spaces
                    val machineList = machines.await().machines
                    while (true) {
                        sections = Spaces.sections(list.agents, spaceList, machineList, list.herdrConnected)
                        failure = null
                        now = System.currentTimeMillis()
                        val received = events.receiveCatching()
                        received.exceptionOrNull()?.let { throw it }
                        val event = received.getOrNull() ?: break
                        list = list.copy(agents = Spaces.apply(list.agents, event))
                        if (event.docsChanged) spaceList = herdrSpaces().spaces
                    }
                    events.cancel()
                }
            }.onFailure { failure = it.message ?: it.toString() }
            delay(RECONNECT_MS)
        }
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            now = System.currentTimeMillis()
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        ScreenHeader(title = lang.pick(en = "Spaces", ja = "スペース", zh = "空间"), onBack = onBack)
        val current = sections
        if (current == null) {
            CenteredStatus(failure)
            return@Column
        }
        LazyColumn(modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
            failure?.let { message -> item(key = "failure") { InlineError(message) } }
            current.forEach { section ->
                item(key = "machine-${section.key}") { MachineRow(section, lang) }
                section.spaces.forEach { group ->
                    val id = group.space.id
                    val isCollapsed = id in collapsed
                    item(key = "space-$id") {
                        SpaceRow(group, isCollapsed) {
                            collapsed = if (isCollapsed) collapsed - id else collapsed + id
                        }
                    }
                    if (!isCollapsed) {
                        val shown = if (id in expanded) group.sessions else Spaces.visible(group.sessions)
                        items(shown, key = { "agent-${it.id}" }) { agent ->
                            SessionRow(agent, now) { onOpenSession(agent.id) }
                        }
                        val hidden = group.sessions.size - shown.size
                        if (hidden > 0) {
                            item(key = "more-$id") {
                                TextButton(onClick = { expanded = expanded + id }, modifier = Modifier.padding(start = 44.dp)) {
                                    Text(lang.pick(en = "Show $hidden more", ja = "残り $hidden 件を表示", zh = "再显示 ${hidden} 项"))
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
private fun ScreenHeader(title: String, onBack: () -> Unit, trailing: @Composable () -> Unit = {}) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HeaderBackButton(onBack)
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
private fun InlineError(message: String) {
    Text(
        message,
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
    )
}

@Composable
private fun MachineRow(section: MachineSection, lang: UiLanguage) {
    val name = when (section.key) {
        "win32" -> lang.pick(en = "This computer", ja = "このコンピューター", zh = "这台电脑")
        "wsl" -> "WSL"
        else -> section.key
    }
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(horizontal = 20.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Box(
            modifier = Modifier.size(8.dp).clip(CircleShape).background(
                if (section.connected) AppColors.status.success else MaterialTheme.colorScheme.outlineVariant,
            ),
        )
    }
}

private const val RECONNECT_MS = 3_000L

private val SPACE_COLORS = mapOf(
    "ansi6" to Color(0xFF22A99A),
    "ansi3" to Color(0xFFE3814F),
    "ansi4" to Color(0xFF5B8DEF),
    "ansi5" to Color(0xFF8B7CF6),
    "ansi2" to Color(0xFF3FAE6A),
    "ansi1" to Color(0xFFD9649A),
)

private fun spaceColor(raw: String): Color = SPACE_COLORS[raw]
    ?: raw.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16)?.let { Color(0xFF000000 or it) }
    ?: Color(0xFF5B8DEF)

@Composable
private fun SpaceRow(group: SpaceGroup, collapsed: Boolean, onToggle: () -> Unit) {
    val space = group.space
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clickable(enabled = group.sessions.isNotEmpty(), onClick = onToggle)
            .padding(start = 8.dp, end = 20.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(modifier = Modifier.size(16.dp), contentAlignment = Alignment.Center) {
            if (group.sessions.isNotEmpty()) {
                Icon(
                    imageVector = if (collapsed) Icons.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
        Box(
            modifier = Modifier.size(24.dp).clip(RoundedCornerShape(6.dp)).background(spaceColor(space.color)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                space.name.trim().take(1).uppercase().ifEmpty { "·" },
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                fontSize = 13.sp,
            )
        }
        Text(
            space.name,
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (collapsed && group.sessions.any(Spaces::needsLook)) StatusMark(group.sessions.sortedWith(Spaces.order).first())
    }
}

@Composable
private fun SessionRow(agent: ExternalAgent, now: Long, onClick: () -> Unit) {
    val emphasised = agent.unreadDone || agent.attention == "blocked"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clickable(onClick = onClick)
            .padding(start = 44.dp, end = 20.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ProviderBadge(agent.program, size = 16.dp)
        Text(
            Spaces.title(agent),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (emphasised) FontWeight.SemiBold else FontWeight.Normal,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        StatusMark(agent)
        Text(
            Spaces.relativeAge(agent.updatedAt, now),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Working spins, blocked is a warning ring, an unread finish is an accent dot. */
@Composable
private fun StatusMark(agent: ExternalAgent) {
    when {
        agent.attention == "working" -> CircularProgressIndicator(
            modifier = Modifier.size(12.dp),
            strokeWidth = 2.dp,
            color = AppColors.status.success,
        )
        agent.attention == "blocked" -> Box(
            modifier = Modifier.size(10.dp).clip(CircleShape).background(AppColors.status.warning),
        )
        agent.attention == "error" -> Box(
            modifier = Modifier.size(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.error),
        )
        agent.unreadDone || agent.attention == "done" -> Box(
            modifier = Modifier.size(7.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary),
        )
    }
}

private val QUICK_KEYS = listOf(
    "1" to "1",
    "2" to "2",
    "3" to "3",
    "Enter" to "\r",
    "Esc" to "\u001b",
    "↑" to "\u001b[A",
    "↓" to "\u001b[B",
)

/** One herdr session: its conversation steps (or raw screen), a composer, stop and the keys a prompt waits for. */
@Composable
fun ExternalSessionScreen(agentId: String, onBack: () -> Unit) {
    val session = LocalCompanion.current.session
    val connection by session.connection.collectAsState()
    val lang = LocalAppStrings.current.lang
    val scope = rememberCoroutineScope()
    var detail by remember(agentId) { mutableStateOf<ExternalAgentDetail?>(null) }
    var failure by remember(agentId) { mutableStateOf<String?>(null) }
    var showScreen by remember(agentId) { mutableStateOf<Boolean?>(null) }
    var draft by remember(agentId) { mutableStateOf("") }
    var busy by remember(agentId) { mutableStateOf(false) }
    var refresh by remember(agentId) { mutableIntStateOf(0) }

    LaunchedEffect(agentId, connection?.id, refresh) {
        var seenTurn: Int? = null
        var held = emptyList<ExternalAgentStep>()
        while (true) {
            var wait = true
            session.withExternalAgents { externalScreen(agentId, held.lastOrNull()?.index) }
                .onSuccess { fresh ->
                    val steps = Spaces.mergeSteps(held, fresh.steps)
                    held = steps.orEmpty()
                    if (steps == null) {
                        wait = false
                        return@onSuccess
                    }
                    val loaded = fresh.copy(steps = steps)
                    detail = loaded
                    failure = null
                    val agent = loaded.agent
                    if ((agent.unreadDone || agent.attention == "done") && agent.turn != seenTurn) {
                        seenTurn = agent.turn
                        session.withExternalAgents { markExternalSeen(agentId, agent.turn) }
                    }
                }
                .onFailure { failure = it.message ?: it.toString() }
            if (wait) delay(Spaces.detailPollMs(detail?.agent))
        }
    }

    fun act(call: suspend com.openmausbot.companion.core.CompanionClient.() -> Unit, onDone: () -> Unit = {}) {
        if (busy) return
        busy = true
        scope.launch {
            session.withExternalAgents(call)
                .onSuccess { onDone(); refresh++ }
                .onFailure { failure = it.message ?: it.toString() }
            busy = false
        }
    }

    val current = detail
    val agent = current?.agent
    val screenMode = showScreen ?: current?.steps.isNullOrEmpty()

    Column(modifier = Modifier.fillMaxSize().imePadding()) {
        ScreenHeader(title = agent?.let(Spaces::title) ?: "", onBack = onBack) {
            if (current != null && current.steps.isNotEmpty()) {
                FilterChip(
                    selected = screenMode,
                    onClick = { showScreen = !screenMode },
                    label = { Text(lang.pick(en = "Screen", ja = "画面", zh = "屏幕")) },
                )
            }
        }
        if (current == null || agent == null) {
            CenteredStatus(failure)
            return@Column
        }
        failure?.let { InlineError(it) }
        agent.statusMessage?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (screenMode) ScreenText(current.screenText.orEmpty()) else StepList(current.steps)
        }
        HorizontalDivider()
        if (agent.attention == "blocked" && agent.canKeys) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                QUICK_KEYS.forEach { (label, key) ->
                    OutlinedButton(onClick = { act({ sendExternalKeys(agentId, listOf(key)) }) }, enabled = !busy) {
                        Text(label)
                    }
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                enabled = agent.canSend,
                placeholder = { Text(lang.pick(en = "Message", ja = "メッセージ", zh = "发消息")) },
                maxLines = 5,
                modifier = Modifier.weight(1f),
            )
            if (agent.attention == "working" && agent.canInterrupt) {
                IconButton(onClick = { act({ interruptExternal(agentId) }) }, enabled = !busy) {
                    Icon(Icons.Filled.Close, contentDescription = lang.pick(en = "Stop", ja = "停止", zh = "停止"))
                }
            }
            IconButton(
                onClick = {
                    val text = draft.trim()
                    act({ sendToExternal(agentId, text) }) { draft = "" }
                },
                enabled = !busy && agent.canSend && draft.isNotBlank(),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = lang.pick(en = "Send", ja = "送信", zh = "发送"))
            }
        }
    }
}

@Composable
private fun StepList(steps: List<ExternalAgentStep>) {
    val listState = rememberLazyListState()
    LaunchedEffect(steps.size) { if (steps.isNotEmpty()) listState.scrollToItem(steps.lastIndex) }
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(steps, key = { it.index }) { step -> StepRow(step) }
    }
}

@Composable
private fun StepRow(step: ExternalAgentStep) {
    val text = step.content?.takeIf { it.isNotBlank() } ?: step.summary
    when (step.role) {
        "user" -> Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            SelectionContainer {
                Text(
                    text,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .widthIn(max = 320.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }
        "assistant" -> SelectionContainer { MarkdownText(source = text) }
        else -> Text(
            listOfNotNull(step.toolName, step.summary.ifBlank { null }).joinToString(" · ").ifEmpty { step.role },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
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
