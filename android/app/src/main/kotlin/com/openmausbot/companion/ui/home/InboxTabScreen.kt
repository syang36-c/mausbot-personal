package com.openmausbot.companion.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.InboxRow
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.ApprovalAnswers
import com.openmausbot.companion.ui.ApprovalChoices
import com.openmausbot.companion.ui.ChatAvatar
import com.openmausbot.companion.ui.ChatUpdate
import com.openmausbot.companion.ui.ConnectionStatusBanner
import com.openmausbot.companion.ui.EmptyState
import com.openmausbot.companion.ui.HapticCue
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MausPalette
import com.openmausbot.companion.ui.MausState
import com.openmausbot.companion.ui.OptionEmphasis
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.QuestionCardRules
import com.openmausbot.companion.ui.TactileAction
import com.openmausbot.companion.ui.UpdateKind
import com.openmausbot.companion.ui.forChat
import com.openmausbot.companion.ui.play
import com.openmausbot.companion.ui.rememberHaptics
import com.openmausbot.companion.ui.secondaryTint
import com.openmausbot.companion.ui.updates
import kotlinx.coroutines.launch

internal enum class InboxSegment { NEEDS_YOU, ACTIVITY }

internal fun countInboxNeedsYou(
    updates: List<ChatUpdate>,
    inboxView: InboxView?,
    externalAgents: List<ExternalAgent>,
    markedReadIds: Set<String> = emptySet(),
    state: CompanionState? = null,
): Int {
    val activeUpdates = updates.filter { it.kind == UpdateKind.NEEDS_YOU }
    val seenKeys = activeUpdates.map {
        if (state != null) it.chat.conversationId else it.chat.threadId
    }.toMutableSet()
    val extraServerRows = inboxView?.rows.orEmpty().count { row ->
        if (row.done == true) return@count false
        if (row.tab != "needs-you" && !(row.tab == "info" && row.kind != "result")) return@count false
        if (state != null) {
            val chat = resolveChatForInboxRow(state, row) ?: return@count false
            seenKeys.add(chat.conversationId)
        } else {
            val key = row.threadId ?: row.id
            key !in markedReadIds && seenKeys.add(key)
        }
    }
    val blockedAgents = externalAgents.count { it.attention == "blocked" || it.attention == "error" }
    return activeUpdates.size + extraServerRows + blockedAgents
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InboxTabScreen(
    externalAgents: List<ExternalAgent> = emptyList(),
    query: String = "",
    inboxView: InboxView? = null,
    markedReadIds: Set<String> = emptySet(),
    onMarkedRead: (Set<String>) -> Unit = {},
    onClearMarkedRead: () -> Unit = {},
    onInboxViewUpdated: (InboxView) -> Unit = {},
    onOpenChat: (Chat) -> Unit,
    onOpenExternalSession: (String) -> Unit,
    onRefreshExternal: suspend () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsStateWithLifecycle()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val strings = LocalAppStrings.current
    val scope = rememberCoroutineScope()

    var segment by rememberSaveable { mutableStateOf(InboxSegment.NEEDS_YOU) }
    var localInboxView by remember { mutableStateOf<InboxView?>(inboxView) }
    var refreshing by remember { mutableStateOf(false) }
    var markingAll by remember { mutableStateOf(false) }
    var localMarkedReadIds by remember { mutableStateOf(emptySet<String>()) }
    val effectiveMarkedReadIds = markedReadIds + localMarkedReadIds
    var refreshNonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(inboxView) {
        if (inboxView != null) localInboxView = inboxView
    }
    LaunchedEffect(refreshNonce) {
        session.fetchInbox()?.let { fetched ->
            localInboxView = fetched
            onInboxViewUpdated(fetched)
        }
    }

    val effectiveInbox = inboxView ?: localInboxView
    val approvals = remember(state) { state.pendingApprovals }
    val updates = remember(state, approvals, lang) { state.updates(approvals, lang) }
    val q = query.trim().lowercase()

    val rowIdByConv = remember(effectiveInbox, state.bots, state.rooms) {
        effectiveInbox?.rows.orEmpty().mapNotNull { row ->
            val chat = resolveChatForInboxRow(state, row) ?: return@mapNotNull null
            chat.conversationId to row.id
        }.toMap()
    }

    val needsYouChats = remember(updates, effectiveInbox, state.bots, state.rooms, q, lang) {
        val local = updates.filter { it.kind == UpdateKind.NEEDS_YOU }
        val seen = local.map { it.chat.conversationId }.toMutableSet()
        val serverRows = effectiveInbox?.rows.orEmpty()
            .filter { row ->
                row.done != true &&
                    (row.tab == "needs-you" || (row.tab == "info" && row.kind != "result"))
            }
            .sortedByDescending { it.at }
            .mapNotNull { row ->
                val chat = resolveChatForInboxRow(state, row) ?: return@mapNotNull null
                if (!seen.add(chat.conversationId)) return@mapNotNull null
                ChatUpdate(
                    chat = chat,
                    kind = UpdateKind.NEEDS_YOU,
                    line = row.text?.takeIf { it.isNotBlank() }
                        ?: row.title?.takeIf { it.isNotBlank() }
                        ?: lang.pick(en = "Needs your input", zh = "需要你处理"),
                )
            }
        (local + serverRows).filter { matchesQuery(it, q, lang) }
    }

    val blockedAgents = remember(externalAgents, q) {
        externalAgents.filter { agent ->
            (agent.attention == "blocked" || agent.attention == "error") &&
                (q.isEmpty() || Spaces.title(agent).lowercase().contains(q) || agent.statusMessage.orEmpty().lowercase().contains(q))
        }
    }

    val needsYouIds = remember(needsYouChats) { needsYouChats.map { it.chat.conversationId }.toSet() }
    val activityChats = remember(updates, effectiveInbox, state.bots, state.rooms, needsYouIds, effectiveMarkedReadIds, q, lang) {
        val local = updates.filter {
            it.chat.conversationId !in needsYouIds &&
                it.chat.conversationId !in effectiveMarkedReadIds &&
                (it.kind == UpdateKind.WORKING || it.kind == UpdateKind.TO_REVIEW || it.chat.busy || it.chat.unread)
        }
        val seen = local.map { it.chat.conversationId }.toMutableSet()
        val serverRows = effectiveInbox?.rows.orEmpty()
            .filter { row -> row.done != true && row.tab == "info" && row.kind == "result" }
            .sortedByDescending { it.at }
            .mapNotNull { row ->
                val chat = resolveChatForInboxRow(state, row) ?: return@mapNotNull null
                if (chat.conversationId in needsYouIds || chat.conversationId in effectiveMarkedReadIds || !seen.add(chat.conversationId)) {
                    return@mapNotNull null
                }
                ChatUpdate(
                    chat = chat,
                    kind = UpdateKind.TO_REVIEW,
                    line = row.text?.takeIf { it.isNotBlank() }
                        ?: row.title?.takeIf { it.isNotBlank() }
                        ?: lang.pick(en = "Activity", zh = "动态"),
                )
            }
        (local + serverRows).filter { matchesQuery(it, q, lang) }
    }

    val unreadExternalDone = remember(externalAgents, blockedAgents, q) {
        val blockedIds = blockedAgents.mapTo(mutableSetOf()) { it.id }
        externalAgents.filter { agent ->
            agent.id !in blockedIds &&
                (agent.unreadDone || agent.attention == "working") &&
                (q.isEmpty() || Spaces.title(agent).lowercase().contains(q) || agent.statusMessage.orEmpty().lowercase().contains(q))
        }
    }

    val faces = remember(state, needsYouChats, activityChats) {
        (needsYouChats + activityChats).associate { it.id to MausState.forChat(it.chat, state) }
    }

    val needsCount = needsYouChats.size + blockedAgents.size
    val activityCount = activityChats.size + unreadExternalDone.size

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                localMarkedReadIds = emptySet()
                onClearMarkedRead()
                onRefreshExternal()
                session.fetchInbox()?.let { fetched ->
                    localInboxView = fetched
                    onInboxViewUpdated(fetched)
                }
                refreshing = false
            }
        },
        modifier = modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 4.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            item(key = "status", contentType = "status") {
                ConnectionStatusBanner()
            }

            item(key = "inbox-header", contentType = "header") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                            .padding(3.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        SegmentPill(
                            title = if (needsCount > 0) {
                                lang.pick(en = "Needs you ($needsCount)", zh = "待处理 ($needsCount)")
                            } else {
                                lang.pick(en = "Needs you", zh = "待处理")
                            },
                            selected = segment == InboxSegment.NEEDS_YOU,
                            onClick = { segment = InboxSegment.NEEDS_YOU },
                            modifier = Modifier.weight(1f),
                        )
                        SegmentPill(
                            title = if (activityCount > 0) {
                                lang.pick(en = "Activity ($activityCount)", zh = "动态 ($activityCount)")
                            } else {
                                lang.pick(en = "Activity", zh = "动态")
                            },
                            selected = segment == InboxSegment.ACTIVITY,
                            onClick = { segment = InboxSegment.ACTIVITY },
                            modifier = Modifier.weight(1f),
                        )
                    }
                    TextButton(
                        enabled = !markingAll && activityChats.isNotEmpty(),
                        onClick = {
                            markingAll = true
                            val allConvIds = activityChats
                                .filter { it.card?.isPending != true }
                                .map { it.chat.conversationId }
                                .toSet()
                            localMarkedReadIds = localMarkedReadIds + allConvIds
                            onMarkedRead(allConvIds)
                            scope.launch {
                                session.markAllInboxRead()?.let { updated ->
                                    localInboxView = updated
                                    onInboxViewUpdated(updated)
                                }
                                markingAll = false
                            }
                        },
                    ) {
                        Text(
                            text = lang.pick(en = "Mark all read", zh = "全部已读"),
                            style = MaterialTheme.typography.labelLarge,
                        )
                    }
                }
            }

            if (segment == InboxSegment.NEEDS_YOU) {
                if (blockedAgents.isEmpty() && needsYouChats.isEmpty()) {
                    item(key = "empty-needs", contentType = "empty") {
                        if (effectiveInbox == null && session.connection.value != null) {
                            EmptyState(
                                title = lang.pick(en = "Loading inbox…", zh = "正在加载收件箱…"),
                                description = "",
                                modifier = Modifier.padding(top = 48.dp),
                            )
                        } else {
                            EmptyState(
                                title = lang.pick(en = "Nothing waiting on you", zh = "暂无待处理事项"),
                                description = strings.nothingNeedsYouLabel,
                                modifier = Modifier.padding(top = 48.dp),
                            )
                        }
                    }
                } else {
                    items(blockedAgents, key = { "ext-blocked-${it.id}" }, contentType = { "external" }) { agent ->
                        ExternalAgentInboxRow(
                            agent = agent,
                            lang = lang,
                            onClick = { onOpenExternalSession(agent.id) },
                        )
                    }
                    items(needsYouChats, key = { "need-${it.id}" }, contentType = { "chat-update" }) { update ->
                        val canMarkRead = update.card?.isPending != true
                        InboxChatUpdateRow(
                            update = update,
                            face = faces[update.id] ?: MausState.IDLE,
                            lang = lang,
                            onOpen = { onOpenChat(update.chat) },
                            onMarkRead = if (canMarkRead) {
                                {
                                    val ids = setOf(update.chat.conversationId)
                                    localMarkedReadIds = localMarkedReadIds + ids
                                    onMarkedRead(ids)
                                    scope.launch {
                                        session.markRead(update.chat)
                                        rowIdByConv[update.chat.conversationId]?.let { rid ->
                                            session.markInboxDone(rid)?.let { updated ->
                                                localInboxView = updated
                                                onInboxViewUpdated(updated)
                                            }
                                        }
                                    }
                                }
                            } else null,
                        )
                    }
                }
            } else {
                if (activityChats.isEmpty() && unreadExternalDone.isEmpty()) {
                    item(key = "empty-activity", contentType = "empty") {
                        if (effectiveInbox == null && session.connection.value != null) {
                            EmptyState(
                                title = lang.pick(en = "Loading inbox…", zh = "正在加载动态…"),
                                description = "",
                                modifier = Modifier.padding(top = 48.dp),
                            )
                        } else {
                            EmptyState(
                                title = strings.allQuietLabel,
                                description = lang.pick(
                                    en = "Running threads and unread replies appear here.",
                                    zh = "进行中的对话和未读回复会显示在这里。",
                                ),
                                modifier = Modifier.padding(top = 48.dp),
                            )
                        }
                    }
                } else {
                    items(unreadExternalDone, key = { "ext-act-${it.id}" }, contentType = { "external" }) { agent ->
                        ExternalAgentInboxRow(
                            agent = agent,
                            lang = lang,
                            onClick = { onOpenExternalSession(agent.id) },
                        )
                    }
                    items(activityChats, key = { "act-${it.id}" }, contentType = { "chat-update" }) { update ->
                        InboxChatUpdateRow(
                            update = update,
                            face = faces[update.id] ?: MausState.IDLE,
                            lang = lang,
                            onOpen = { onOpenChat(update.chat) },
                            onMarkRead = {
                                val ids = setOf(update.chat.conversationId)
                                localMarkedReadIds = localMarkedReadIds + ids
                                onMarkedRead(ids)
                                scope.launch {
                                    session.markRead(update.chat)
                                    rowIdByConv[update.chat.conversationId]?.let { rid ->
                                        session.markInboxDone(rid)?.let { updated ->
                                            localInboxView = updated
                                            onInboxViewUpdated(updated)
                                        }
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }
    }
}

private fun matchesQuery(update: ChatUpdate, query: String, lang: UiLanguage): Boolean {
    if (query.isEmpty()) return true
    return update.chat.name.lowercase().contains(query) ||
        update.chat.threadTitle(lang).lowercase().contains(query) ||
        update.line.lowercase().contains(query)
}

private fun resolveChatForInboxRow(state: CompanionState, row: InboxRow): Chat? =
    row.botId?.let { bid ->
        val bot = state.bots.firstOrNull { it.id == bid } ?: return@let null
        val tid = row.threadId
        Chat.BotChat(if (tid != null) bot.forTask(tid) ?: bot else bot)
    } ?: row.threadId?.let { tid ->
        state.bots.firstOrNull { b -> b.threadId == tid || b.tasks.orEmpty().any { it.threadId == tid } }
            ?.let { b -> Chat.BotChat(b.forTask(tid) ?: b) }
            ?: state.rooms.firstOrNull { r -> r.threadId == tid || r.tasks.orEmpty().any { it.threadId == tid } }
                ?.let { r -> state.chat(ChatTarget.Room(r.id, tid)) ?: Chat.RoomChat(r) }
    }

@Composable
private fun SegmentPill(
    title: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .heightIn(min = 36.dp)
            .clip(RoundedCornerShape(9.dp))
            .background(if (selected) MaterialTheme.colorScheme.surfaceBright else Color.Transparent)
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            color = if (selected) MaterialTheme.colorScheme.onSurface else secondaryTint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ExternalAgentInboxRow(
    agent: ExternalAgent,
    lang: UiLanguage,
    onClick: () -> Unit,
) {
    val isBlocked = agent.attention == "blocked"
    val isError = agent.attention == "error"
    val isWorking = agent.attention == "working"
    val statusText = when {
        isBlocked -> lang.pick(en = "Waiting for input", zh = "等待确认或输入")
        isError -> lang.pick(en = "Error", zh = "异常中断")
        isWorking -> lang.pick(en = "Working…", zh = "执行中…")
        else -> lang.pick(en = "Finished", zh = "已完成")
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                width = 1.dp,
                color = if (isBlocked) AppColors.status.warning.copy(alpha = 0.45f)
                else if (isError) MaterialTheme.colorScheme.error.copy(alpha = 0.45f)
                else MaterialTheme.colorScheme.outlineVariant,
                shape = RoundedCornerShape(14.dp),
            )
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ProviderBadge(agent.program, size = 24.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = Spaces.title(agent),
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                agent.space?.takeIf { it.isNotBlank() && !Spaces.isRawHash(it) }?.let { spaceName ->
                    Text(
                        text = spaceName,
                        style = MaterialTheme.typography.labelSmall,
                        color = secondaryTint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Text(
                text = Spaces.subtitle(agent) ?: statusText,
                style = MaterialTheme.typography.bodySmall,
                color = when {
                    isBlocked -> AppColors.status.warning
                    isError -> MaterialTheme.colorScheme.error
                    else -> secondaryTint
                },
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (isWorking) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .background(AppColors.status.success, CircleShape),
            )
        } else {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = secondaryTint,
                modifier = Modifier.size(18.dp),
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
    onMarkRead: (() -> Unit)? = null,
) {
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    var answering by remember(update.id) { mutableStateOf(false) }
    var pendingConfirmOption by remember(update.id) { mutableStateOf<String?>(null) }
    val card = update.card

    if (card != null) {
        pendingConfirmOption?.let { option ->
            val detail = buildString {
                if (card.title.isNotBlank()) append(card.title.trim())
                val body = card.subtitle.takeIf { it.isNotBlank() } ?: update.line
                if (body.isNotBlank()) {
                    if (isNotEmpty()) append("\n\n")
                    append(body.trim())
                }
            }.ifBlank { option }
            AlertDialog(
                onDismissRequest = { pendingConfirmOption = null },
                title = { Text(lang.pick(en = "Confirm action", zh = "确认执行操作")) },
                text = { Text(detail) },
                confirmButton = {
                    Button(
                        onClick = {
                            pendingConfirmOption = null
                            haptics.play(TactileAction.CHOOSE_APPROVAL)
                            answering = true
                            scope.launch {
                                ApprovalAnswers.choose(
                                    session = session,
                                    chat = update.chat,
                                    card = card,
                                    choice = option,
                                    messageId = update.message?.id,
                                )
                                answering = false
                            }
                        },
                    ) {
                        Text(option)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { pendingConfirmOption = null }) {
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
            size = 40.dp,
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
                maxLines = if (update.kind == UpdateKind.NEEDS_YOU) 3 else 1,
                overflow = TextOverflow.Ellipsis,
            )

            if (update.kind == UpdateKind.NEEDS_YOU && card != null && card.isPending) {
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
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(top = 6.dp),
                    ) {
                        card.options.forEach { option ->
                            val refusal = ApprovalChoices.emphasis(option) == OptionEmphasis.SECONDARY
                            Button(
                                onClick = {
                                    if (refusal) {
                                        haptics.play(TactileAction.CHOOSE_APPROVAL)
                                        answering = true
                                        scope.launch {
                                            ApprovalAnswers.choose(
                                                session = session,
                                                chat = update.chat,
                                                card = card,
                                                choice = option,
                                                messageId = update.message?.id,
                                            )
                                            answering = false
                                        }
                                    } else {
                                        pendingConfirmOption = option
                                    }
                                },
                                enabled = !answering,
                                colors = if (refusal) {
                                    ButtonDefaults.filledTonalButtonColors()
                                } else {
                                    ButtonDefaults.buttonColors()
                                },
                            ) {
                                Text(option, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
            if (onMarkRead != null) {
                TextButton(
                    onClick = onMarkRead,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                ) {
                    Text(
                        text = lang.pick(en = "Mark read", zh = "标为已读"),
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
            }
        }

        when (update.kind) {
            UpdateKind.NEEDS_YOU -> Unit
            UpdateKind.WORKING -> Box(
                modifier = Modifier
                    .padding(top = 12.dp)
                    .size(8.dp)
                    .background(AppColors.status.success, CircleShape),
            )
            UpdateKind.TO_REVIEW -> Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(top = 10.dp),
            ) {
                Box(
                    Modifier
                        .size(10.dp)
                        .background(Color(MausPalette.argb(update.chat.color)), CircleShape),
                )
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = secondaryTint.copy(alpha = 0.5f),
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}
