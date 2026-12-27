package com.openmausbot.companion.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.CardAction
import com.openmausbot.companion.core.CardChoice
import com.openmausbot.companion.core.Cards
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.CoordinatorTask
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.NotificationTarget
import com.openmausbot.companion.core.PendingCard
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.ApprovalChoices
import com.openmausbot.companion.ui.BotStatusBadge
import com.openmausbot.companion.ui.BotVisualStatus
import com.openmausbot.companion.ui.ChatAvatar
import com.openmausbot.companion.ui.ChatUpdate
import com.openmausbot.companion.ui.InboxApproval
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MausState
import com.openmausbot.companion.ui.OptionEmphasis
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.QuestionCardRules
import com.openmausbot.companion.ui.RelativeStamp
import com.openmausbot.companion.ui.TactileAction
import com.openmausbot.companion.ui.forChat
import com.openmausbot.companion.ui.play
import com.openmausbot.companion.ui.rememberHaptics
import com.openmausbot.companion.ui.secondaryTint
import com.openmausbot.companion.ui.spaces.AgentStateLines
import com.openmausbot.companion.ui.visualStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val UNDO_MS = 7_000L

/** A card just put away, for as long as it can be brought back. */
private data class PutAway(val cardId: String, val action: String)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InboxTabScreen(
    content: HomeInbox,
    inboxView: InboxView?,
    /** The computer's inbox was asked for and did not come. */
    unavailable: Boolean,
    query: String = "",
    onOpenChat: (Chat) -> Unit,
    onOpenExternalSession: (String) -> Unit,
    onRefresh: suspend () -> Unit,
    modifier: Modifier = Modifier,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsStateWithLifecycle()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val scope = rememberCoroutineScope()

    var refreshing by remember { mutableStateOf(false) }
    var markingAll by remember { mutableStateOf(false) }
    // Pressed and on its way to the computer: out of sight at once, back if it did not take.
    var pressed by remember { mutableStateOf(emptySet<String>()) }
    var putAway by remember { mutableStateOf<PutAway?>(null) }
    var openCard by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(putAway) {
        if (putAway != null) {
            delay(UNDO_MS)
            putAway = null
        }
    }

    val inbox = remember(content, query, lang) { content.matching(query, lang) }
    val toDo = inbox.toDo.filter { it.id !in pressed }
    val reading = inbox.reading.filter { it.id !in pressed }
    val now = System.currentTimeMillis()

    fun press(card: PendingCard, action: String) {
        pressed = pressed + card.id
        scope.launch {
            if (session.pressCard(card.id, action)) putAway = PutAway(card.id, action)
            pressed = pressed - card.id
        }
    }

    suspend fun chatOf(card: PendingCard, threadId: String): Chat? =
        NotificationTarget.from(card.botId, threadId)?.let { session.openNotification(it) }

    fun openCardChat(card: PendingCard, threadId: String = card.threadId) {
        scope.launch { chatOf(card, threadId)?.let(onOpenChat) }
    }

    fun choose(card: PendingCard, choice: String) {
        if (Cards.isOpenChoice(choice)) return openCardChat(card)
        pressed = pressed + card.id
        scope.launch {
            // The computer puts the card away when it reads one of its answers in that chat.
            val chat = chatOf(card, card.threadId)
            if (chat != null && session.send(choice, chat)) session.refreshCards()
            pressed = pressed - card.id
        }
    }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                onRefresh()
                refreshing = false
            }
        },
        modifier = modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 4.dp, bottom = 96.dp),
        ) {
            if (inbox.waitingAgents.isEmpty() && inbox.questions.isEmpty() && toDo.isEmpty()) {
                item(key = "nothing-waiting", contentType = "nothing") {
                    Text(
                        text = when {
                            query.isNotBlank() -> lang.pick(en = "Nothing waiting for you matches", zh = "等你的事里没有匹配的")
                            inboxView != null || session.connection.value == null -> lang.pick(en = "Nothing is waiting for you", zh = "没有等你的事")
                            unavailable -> lang.pick(en = "Can't load the inbox. It loads again once your computer is reachable.", zh = "收件箱没读到，连上电脑后会自动重新读取")
                            else -> lang.pick(en = "Loading inbox…", zh = "正在读取收件箱…")
                        },
                        style = MaterialTheme.typography.bodyLarge,
                        color = secondaryTint,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                    )
                }
            } else {
                item(key = "waiting", contentType = "heading") {
                    GroupHeading(lang.pick(en = "Waiting for you", zh = "等你"), inbox.waitingAgents.size + inbox.questions.size + toDo.size)
                }
                items(inbox.waitingAgents, key = { "agent-${it.id}" }, contentType = { "agent" }) { agent ->
                    AgentRow(agent, lang, now, inbox.asked[agent.id].orEmpty(), onClick = { onOpenExternalSession(agent.id) })
                }
                items(inbox.questions, key = { "chat-${it.id}" }, contentType = { "question" }) { update ->
                    val rowId = inboxView?.rows?.firstOrNull { it.tab == "needs-you" && resolveChatForInboxRow(state, it)?.conversationId == update.id }?.id
                    InboxChatUpdateRow(
                        update = update,
                        face = MausState.forChat(update.chat, state),
                        lang = lang,
                        onOpen = { onOpenChat(update.chat) },
                        onLetGo = if (update.card == null && rowId != null) {
                            { scope.launch { session.markInboxDone(rowId) } }
                        } else null,
                    )
                }
                items(toDo, key = { "card-${it.id}" }, contentType = { "card" }) { card ->
                    ToDoCard(
                        card = card,
                        lang = lang,
                        now = now,
                        onChoice = { choose(card, it) },
                        onDone = { press(card, "done") },
                        onTalk = { openCardChat(card, card.talkThreadId ?: card.threadId) },
                        onDrop = { press(card, "deleted") },
                        onOpenFile = { openCardChat(card) },
                    )
                }
            }

            if (inbox.finished > 0) {
                item(key = "finished", contentType = "heading") {
                    GroupHeading(lang.pick(en = "Finished, not seen", zh = "做完了，没看"), inbox.finished) {
                        TextButton(
                            enabled = !markingAll,
                            onClick = {
                                markingAll = true
                                scope.launch {
                                    inbox.finishedAgents.forEach { agent -> session.withExternalAgents { markExternalSeen(agent.id, agent.turn) } }
                                    inbox.finishedChats.forEach { session.markRead(it.chat) }
                                    session.markAllInboxRead()
                                    markingAll = false
                                }
                            },
                        ) {
                            Text(lang.pick(en = "Mark all read", zh = "全部已读"), style = MaterialTheme.typography.labelLarge)
                        }
                    }
                }
                items(inbox.finishedAgents, key = { "agent-${it.id}" }, contentType = { "agent" }) { agent ->
                    AgentRow(agent, lang, now, onClick = { onOpenExternalSession(agent.id) })
                }
                items(inbox.finishedChats, key = { "chat-${it.id}" }, contentType = { "chat" }) { update ->
                    ChatRow(update, BotVisualStatus.COMPLETED, state, lang, onOpen = { onOpenChat(update.chat) })
                }
            }

            if (inbox.running > 0) {
                item(key = "running", contentType = "heading") { GroupHeading(lang.pick(en = "Running", zh = "在跑"), inbox.running) }
                items(inbox.runningAgents, key = { "agent-${it.id}" }, contentType = { "agent" }) { agent ->
                    AgentRow(agent, lang, now, onClick = { onOpenExternalSession(agent.id) })
                }
                items(inbox.runningChats, key = { "chat-${it.id}" }, contentType = { "chat" }) { update ->
                    ChatRow(update, BotVisualStatus.WORKING, state, lang, onOpen = { onOpenChat(update.chat) })
                }
            }

            if (reading.isNotEmpty()) {
                item(key = "reading", contentType = "heading") { GroupHeading(lang.pick(en = "To read", zh = "看看"), reading.size) }
                items(reading, key = { "card-${it.id}" }, contentType = { "reading" }) { card ->
                    ReadingCard(
                        card = card,
                        open = openCard == card.id,
                        lang = lang,
                        onToggle = { openCard = card.id.takeIf { openCard != card.id } },
                        onClose = { press(card, "done") },
                        onOpenFile = { openCardChat(card) },
                    )
                }
            }
        }

        putAway?.let { undo ->
            Surface(
                color = MaterialTheme.colorScheme.inverseSurface,
                contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(16.dp)
                    .fillMaxWidth()
                    .semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                Row(Modifier.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (undo.action == "deleted") lang.pick(en = "Dropped", zh = "不办了") else lang.pick(en = "Put away", zh = "收起来了"),
                        Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = {
                            putAway = null
                            scope.launch { session.pressCard(undo.cardId, "reopen") }
                        },
                    ) {
                        Text(lang.pick(en = "Undo", zh = "撤销"), color = MaterialTheme.colorScheme.inversePrimary)
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupHeading(title: String, count: Int, trailing: @Composable () -> Unit = {}) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(start = 16.dp, end = 8.dp, top = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        Text("$count", style = MaterialTheme.typography.titleSmall, color = secondaryTint, modifier = Modifier.padding(start = 6.dp))
        Spacer(Modifier.weight(1f))
        trailing()
    }
}

/** The shape every one-tap line of the inbox takes: who, what state, when, and the mark. */
@Composable
private fun InboxRowFrame(
    status: BotVisualStatus,
    title: String,
    time: String,
    onClick: () -> Unit,
    icon: @Composable () -> Unit,
    lines: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { icon() }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (time.isNotEmpty()) {
                    Text(time, style = MaterialTheme.typography.labelMedium, color = secondaryTint, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
                }
            }
            lines()
        }
        BotStatusBadge(status = status, size = 10.dp)
    }
}

@Composable
private fun AgentRow(agent: ExternalAgent, lang: UiLanguage, now: Long, asked: List<CoordinatorTask> = emptyList(), onClick: () -> Unit) {
    val status = if (asked.isEmpty()) visualStatus(agent) else BotVisualStatus.NEEDS_ATTENTION
    InboxRowFrame(
        status = status,
        title = Spaces.title(agent, lang),
        time = RelativeStamp.list(Spaces.updatedMs(agent).toDouble(), now, lang = lang),
        onClick = onClick,
        icon = { ProviderBadge(agent.program, size = 26.dp) },
    ) {
        if (asked.isNotEmpty()) {
            Text(
                lang.pick(en = "${asked.size} needs you: ", zh = "${asked.size} 项等你定：") + asked.joinToString(" · ") { it.name },
                style = MaterialTheme.typography.bodyMedium,
                color = AppColors.status.warning,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (asked.isEmpty() || agent.attention == "blocked") AgentStateLines(agent, lang, withProject = true, MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun ChatRow(update: ChatUpdate, status: BotVisualStatus, state: CompanionState, lang: UiLanguage, onOpen: () -> Unit) {
    val face = MausState.forChat(update.chat, state)
    InboxRowFrame(
        status = status,
        title = "${update.chat.name} · ${update.chat.threadTitle(lang)}",
        time = "",
        onClick = onOpen,
        icon = { ChatAvatar(chat = update.chat, size = 36.dp, state = face, animated = face != MausState.IDLE) },
    ) {
        if (update.line.isNotBlank()) {
            Text(
                Spaces.stripMarkdown(update.line),
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun InboxChatUpdateRow(
    update: ChatUpdate,
    face: MausState,
    lang: UiLanguage,
    onOpen: () -> Unit,
    onLetGo: (() -> Unit)? = null,
) {
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val card = update.card
    val approval = remember(update.chat.threadId, update.message?.id, card) { InboxApproval(update) }

    fun submit(option: CardChoice) {
        if (card == null || !approval.begin(session.state.value, option)) return
        haptics.play(TactileAction.CHOOSE_APPROVAL)
        scope.launch {
            try {
                session.answer(update.chat, card, option, messageId = update.message?.id)
            } finally {
                approval.finish(option)
            }
        }
    }

    if (card != null) {
        approval.confirmation?.let { option ->
            val detail = listOfNotNull(card.title, ApprovalChoices.reviewDetails(card, lang), card.held)
                .filter { it.isNotBlank() }
                .joinToString("\n\n")
                .ifBlank { option.label }
            AlertDialog(
                onDismissRequest = { approval.dismiss() },
                title = { Text(lang.pick(en = "Confirm action", zh = "确认执行操作")) },
                text = { Text(detail, modifier = Modifier.verticalScroll(rememberScrollState())) },
                confirmButton = {
                    Button(onClick = { submit(option) }) {
                        Text(option.label)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { approval.dismiss() }) {
                        Text(lang.pick(en = "Cancel", zh = "取消"))
                    }
                },
            )
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        ChatAvatar(
            chat = update.chat,
            size = 36.dp,
            state = face,
            animated = face != MausState.IDLE,
        )

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(update.chat.name, style = MaterialTheme.typography.titleSmall)
            Text(
                text = update.chat.threadTitle(lang),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = update.line.ifEmpty { " " },
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )

            if (card != null && card.isPending) {
                val isQuestionCard = update.message?.let(QuestionCardRules::drawsQuestionCard) == true ||
                    card.questions.isNotEmpty()
                if (card.skillRequest != null) {
                    Text(
                        lang.pick(en = "Open chat to review SKILL.md", zh = "打开对话查看 SKILL.md"),
                        style = MaterialTheme.typography.labelMedium,
                        color = secondaryTint,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                } else if (isQuestionCard) {
                    Text(
                        lang.pick(en = "Open chat to answer", zh = "打开对话进行回答"),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                } else {
                    if (card.reviewCommand != null || card.tool == "shell") {
                        SelectionContainer {
                            Text(
                                ApprovalChoices.reviewDetails(card, lang),
                                style = MaterialTheme.typography.bodySmall,
                                color = secondaryTint,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(max = 160.dp)
                                    .verticalScroll(rememberScrollState())
                                    .padding(top = 6.dp),
                            )
                        }
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(top = 6.dp),
                    ) {
                        card.choices.forEach { option ->
                            val refusal = ApprovalChoices.emphasis(option) == OptionEmphasis.SECONDARY
                            Button(
                                onClick = {
                                    if (refusal) submit(option) else approval.select(option)
                                },
                                enabled = !approval.sending && option.action != CardAction.UNAVAILABLE,
                                colors = if (refusal) {
                                    ButtonDefaults.filledTonalButtonColors()
                                } else {
                                    ButtonDefaults.buttonColors()
                                },
                            ) {
                                Text(option.label, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
            if (onLetGo != null) {
                TextButton(onClick = onLetGo, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)) {
                    Text(lang.pick(en = "Let it go", zh = "不用管了"), style = MaterialTheme.typography.labelMedium)
                }
            }
        }

        BotStatusBadge(status = BotVisualStatus.NEEDS_ATTENTION, size = 10.dp, modifier = Modifier.padding(top = 6.dp))
    }
}
