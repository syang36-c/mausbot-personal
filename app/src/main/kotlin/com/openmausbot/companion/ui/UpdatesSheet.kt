package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.chatSummaries
import com.openmausbot.companion.core.forTask
import kotlinx.coroutines.launch

/**
 * The Updates pill and what it opens — the port of `UpdatesPill`/`MascotStack` in
 * `ios/App/ChatListView.swift:474-550` and of `ios/App/UpdatesSheet.swift`.
 *
 * Needs you first, with the answer right there — the phone exists so that a
 * stopped bot on the laptop can be un-stopped from wherever you are. Then what is
 * working, then what finished while you were not looking.
 */

/** The floating pill: who is doing what right now, at a glance. */
@Composable
internal fun UpdatesBar(updates: List<ChatUpdate>, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val first = updates.firstOrNull()
    val stack = remember(updates) { updates.take(UpdatesSummary.MASCOTS).map { it.chat } }
    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
    Row(
        modifier = modifier
            .chromeCapsule()
            .clip(CircleShape)
            .clickable(
                onClickLabel = lang.pick(en = "Open updates", ja = "更新を開く", zh = "打开更新"),
                role = Role.Button,
                onClick = onOpen,
            )
            .heightIn(min = 52.dp)
            .padding(start = if (first == null) 16.dp else 7.dp, end = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (first != null) {
            MascotStack(chats = stack)
        }

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (first?.kind == UpdateKind.NEEDS_YOU) {
                    Icon(
                        imageVector = Icons.Filled.Notifications,
                        contentDescription = null,
                        tint = Color(MausPalette.argb(first.chat.color)),
                        modifier = Modifier.size(13.dp),
                    )
                }
                Text(
                    text = UpdatesSummary.headline(updates, lang),
                    style = MaterialTheme.typography.titleSmall,
                    color = if (first == null) secondaryTint else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = UpdatesSummary.subline(updates, lang),
                style = MaterialTheme.typography.bodySmall,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        Icon(
            imageVector = Icons.Filled.KeyboardArrowUp,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
    }
}

/** Up to three mascots overlapping, the way a group of faces reads at a glance. */
@Composable
internal fun MascotStack(chats: List<Chat>, size: Dp = 28.dp, overlap: Dp = 12.dp) {
    Row(horizontalArrangement = Arrangement.spacedBy(-overlap)) {
        chats.forEach { chat ->
            Box(
                modifier = Modifier
                    .background(MaterialTheme.colorScheme.surface, CircleShape)
                    .padding(2.dp),
            ) {
                ChatAvatar(chat = chat, size = size, state = MausState.IDLE, animated = false)
            }
        }
    }
}

/** PC-style Inbox popup with 3 tabs: Inbox / Active threads / Done. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun UpdatesSheet(onOpen: (Chat) -> Unit, onDismiss: () -> Unit) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsState()
    val activityDetail by environment.chatPreferences.activityDetail.collectAsState()
    val language by environment.chatPreferences.language.collectAsState()
    val lang = language.ui
    val strings = LocalAppStrings.current
    var selectedTab by remember { mutableStateOf(0) }
    var inboxView by remember { mutableStateOf<InboxView?>(null) }
    var loadingInbox by remember { mutableStateOf(true) }
    var markedReadIds by remember { mutableStateOf(setOf<String>()) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        loadingInbox = true
        inboxView = session.fetchInbox()
        loadingInbox = false
    }

    fun resolveChatForRow(row: com.openmausbot.companion.core.InboxRow): Chat? =
        row.botId?.let { bid ->
            val bot = state.bots.firstOrNull { it.id == bid } ?: return@let null
            val tid = row.threadId
            Chat.BotChat(if (tid != null) bot.forTask(tid) ?: bot else bot)
        } ?: row.threadId?.let { tid ->
            state.bots.firstOrNull { b -> b.threadId == tid || b.tasks.orEmpty().any { it.threadId == tid } }
                ?.let { b -> Chat.BotChat(b.forTask(tid) ?: b) }
                ?: state.rooms.firstOrNull { it.threadId == tid }?.let { Chat.RoomChat(it) }
        }

    val updates = remember(state) { state.updates }
    val summaries = remember(state, activityDetail, lang) { state.chatSummaries(activityDetail, lang) }
    val rowIdByConv = remember(inboxView, state.bots, state.rooms) {
        inboxView?.rows.orEmpty().mapNotNull { row ->
            val chat = resolveChatForRow(row) ?: return@mapNotNull null
            chat.conversationId to row.id
        }.toMap()
    }

    // Tab 0: あなた宛て (For you) — approvals, questions, waiting-on-you, mentions/direct messages
    val forYouItems = remember(updates, inboxView, state.bots, state.rooms, markedReadIds, lang) {
        val localNeedsYou = updates.filter {
            it.kind == UpdateKind.NEEDS_YOU && it.chat.conversationId !in markedReadIds
        }
        val seen = localNeedsYou.map { it.chat.conversationId }.toMutableSet()
        val serverForYou = inboxView?.rows.orEmpty()
            .filter { row ->
                row.done != true &&
                    (row.tab == "needs-you" || (row.tab == "info" && row.kind != "result"))
            }
            .sortedByDescending { it.at }
            .mapNotNull { row ->
                val chat = resolveChatForRow(row) ?: return@mapNotNull null
                if (chat.conversationId in markedReadIds || !seen.add(chat.conversationId)) return@mapNotNull null
                ChatUpdate(
                    chat = chat,
                    kind = UpdateKind.NEEDS_YOU,
                    line = row.text?.takeIf { it.isNotBlank() }
                        ?: row.title?.takeIf { it.isNotBlank() }
                        ?: lang.pick(en = "For you", ja = "あなた宛て", zh = "与你相关"),
                )
            }
        localNeedsYou + serverForYou
    }

    val forYouIds = remember(forYouItems) { forYouItems.map { it.chat.conversationId }.toSet() }

    // Tab 1: アクティビティ (Activity) — working threads, unread replies/results
    val activityItems = remember(updates, inboxView, state.bots, state.rooms, forYouIds, markedReadIds, lang) {
        val localActivity = updates.filter {
            it.chat.conversationId !in forYouIds &&
                it.chat.conversationId !in markedReadIds &&
                (it.kind == UpdateKind.WORKING || it.kind == UpdateKind.TO_REVIEW || it.chat.busy || it.chat.unread)
        }
        val seen = localActivity.map { it.chat.conversationId }.toMutableSet()
        val serverActivity = inboxView?.rows.orEmpty()
            .filter { row -> row.done != true && row.tab == "info" && row.kind == "result" }
            .sortedByDescending { it.at }
            .mapNotNull { row ->
                val chat = resolveChatForRow(row) ?: return@mapNotNull null
                if (chat.conversationId in forYouIds || chat.conversationId in markedReadIds || !seen.add(chat.conversationId)) {
                    return@mapNotNull null
                }
                ChatUpdate(
                    chat = chat,
                    kind = UpdateKind.TO_REVIEW,
                    line = row.text?.takeIf { it.isNotBlank() }
                        ?: row.title?.takeIf { it.isNotBlank() }
                        ?: lang.pick(en = "Activity", ja = "アクティビティ", zh = "活动"),
                )
            }
        localActivity + serverActivity
    }

    // Tab 2: 既読 (Read) — done inbox rows, items marked read, and settled non-busy chats
    val readItems = remember(updates, summaries, inboxView, state.bots, state.rooms, markedReadIds, lang) {
        val readLabel = lang.pick(en = "Read", ja = "既読", zh = "已读")
        val seenIds = mutableSetOf<String>()
        val fromServerDone = inboxView?.rows.orEmpty()
            .filter { it.done == true || it.tab == "done" }
            .sortedByDescending { it.at }
            .mapNotNull { row ->
                val chat = resolveChatForRow(row) ?: return@mapNotNull null
                if (!seenIds.add(chat.conversationId)) return@mapNotNull null
                ChatUpdate(
                    chat = chat,
                    kind = UpdateKind.TO_REVIEW,
                    line = row.text?.takeIf { it.isNotBlank() }
                        ?: row.title?.takeIf { it.isNotBlank() }
                        ?: readLabel,
                )
            }
        val fromMarked = updates
            .filter { it.chat.conversationId in markedReadIds && seenIds.add(it.chat.conversationId) }
            .map { it.copy(kind = UpdateKind.TO_REVIEW) }
        val settledSummaries = summaries
            .filter { !it.chat.busy && (!it.chat.unread || it.chat.conversationId in markedReadIds) && seenIds.add(it.chat.conversationId) }
            .sortedByDescending { summary ->
                if (summary.lastActivity > 0) summary.lastActivity
                else when (val c = summary.chat) {
                    is Chat.BotChat -> c.bot.tasks.orEmpty()
                        .firstOrNull { it.threadId == c.threadId }
                        ?.let { it.updatedAt ?: it.createdAt }
                        ?: c.bot.createdAt
                    is Chat.RoomChat -> c.room.createdAt
                }
            }
            .map { summary ->
                ChatUpdate(
                    chat = summary.chat,
                    kind = UpdateKind.TO_REVIEW,
                    line = summary.preview.ifBlank { readLabel },
                )
            }
        fromServerDone + fromMarked + settledSummaries
    }

    val shown = when (selectedTab) {
        0 -> forYouItems
        1 -> activityItems
        else -> readItems
    }
    val faces = remember(state, shown) {
        shown.associate { it.id to MausState.forChat(it.chat, state) }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // 3-tab bar matching PC Inbox: あなた宛て / アクティビティ / 既読
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                val tabs = listOf(
                    Triple(0, lang.pick(en = "For you", ja = "あなた宛て", zh = "与你相关"), forYouItems.size),
                    Triple(1, lang.pick(en = "Activity", ja = "アクティビティ", zh = "活动"), activityItems.size),
                    Triple(2, lang.pick(en = "Read", ja = "既読", zh = "已读"), readItems.size),
                )
                tabs.forEach { (index, title, count) ->
                    val active = selectedTab == index
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(9.dp))
                            .background(if (active) MaterialTheme.colorScheme.surfaceContainerHigh else Color.Transparent)
                            .clickable { selectedTab = index }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = if (count > 0 && index < 2) "$title ($count)" else title,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            LazyColumn(
                modifier = Modifier.heightIn(min = 220.dp, max = 520.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 24.dp),
            ) {
                if (shown.isEmpty()) {
                    item(key = "empty-$selectedTab") {
                        EmptyState(
                            title = when (selectedTab) {
                                0 -> lang.pick(en = "For you", ja = "あなた宛て", zh = "与你相关")
                                1 -> lang.pick(en = "Activity", ja = "アクティビティ", zh = "活动")
                                else -> lang.pick(en = "Read", ja = "既読", zh = "已读")
                            },
                            description = when (selectedTab) {
                                0 -> strings.nothingNeedsYouLabel
                                1 -> lang.pick(en = "No recent activity.", ja = "アクティビティはまだありません。", zh = "最近没有活动。")
                                else -> lang.pick(en = "No read items.", ja = "既読の項目はありません。", zh = "没有已读项目。")
                            },
                            modifier = Modifier.padding(top = 24.dp),
                        )
                    }
                } else {
                    items(shown, key = { "${selectedTab}-${it.id}" }) { update ->
                        val canMarkRead = selectedTab < 2 && (update.card?.isPending != true)
                        UpdateRow(
                            update = update,
                            face = faces[update.id] ?: MausState.IDLE,
                            onOpen = { onOpen(update.chat) },
                            onMarkRead = if (canMarkRead) {
                                {
                                    markedReadIds = markedReadIds + update.chat.conversationId
                                    scope.launch {
                                        session.markRead(update.chat)
                                        rowIdByConv[update.chat.conversationId]?.let { rid ->
                                            session.markInboxDone(rid)?.let { updated -> inboxView = updated }
                                        }
                                    }
                                }
                            } else null,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun UpdateRow(
    update: ChatUpdate,
    face: MausState,
    onOpen: () -> Unit,
    onMarkRead: (() -> Unit)? = null,
) {
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    var answering by remember(update.id) { mutableStateOf(false) }
    val card = update.card

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(horizontal = 20.dp, vertical = 10.dp),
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
                text = update.chat.threadTitle(LocalAppStrings.current.lang),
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
                    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
                    Text(
                        lang.pick(en = "Open the chat to review SKILL.md", ja = "チャットを開いて SKILL.md を確認", zh = "打开对话查看 SKILL.md"),
                        style = MaterialTheme.typography.labelMedium,
                        color = secondaryTint,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                } else if (isQuestionCard) {
                    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
                    Text(
                        lang.pick(en = "Open chat to answer", ja = "チャットを開いて回答", zh = "打开对话进行回答"),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                } else {
                    // The answers are the card's own options, exactly as the chat
                    // screen draws them — never a choice invented here.
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(top = 6.dp),
                    ) {
                        card.options.forEach { option ->
                            val refusal = ApprovalChoices.emphasis(option) == OptionEmphasis.SECONDARY
                            Button(
                                onClick = {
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
                val lang = LocalAppStrings.current.lang
                androidx.compose.material3.TextButton(
                    onClick = onMarkRead,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                ) {
                    Text(
                        text = lang.pick(en = "Mark read", ja = "既読にする", zh = "标为已读"),
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
            }
        }

        when (update.kind) {
            UpdateKind.NEEDS_YOU -> Unit
            UpdateKind.WORKING -> CircularProgressIndicator(
                modifier = Modifier
                    .padding(top = 10.dp)
                    .size(16.dp),
                strokeWidth = 2.dp,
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
