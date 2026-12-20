package com.openmausbot.companion.ui

import android.view.KeyCharacterMap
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.RoomThreadSpeaker
import com.openmausbot.companion.core.RoomThreadSummary
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.localizedTitle
import kotlinx.coroutines.launch

/**
 * PC-aligned thread feed view for rooms (including "Everyone" / "全員").
 *
 * Merges `room.tasks` with `GET /api/groups/:id/threads/summary`, sorts threads
 * ascending by opener timestamp (newest at bottom above the composer), and opens
 * individual threads on tap.
 */
@Composable
internal fun RoomFeedView(
    room: Room,
    bots: List<Bot>,
    summaries: List<RoomThreadSummary>,
    loading: Boolean,
    onOpenThread: (String) -> Unit,
    onCreateThreadAndSend: suspend (String) -> Boolean,
    modifier: Modifier = Modifier,
) {
    val strings = LocalAppStrings.current
    val lang = strings.lang
    val botsById = remember(bots) { bots.associateBy { it.id } }
    val summaryById = remember(summaries) { summaries.associateBy { it.threadId } }

    val entries = remember(room.tasks, summaryById) {
        val tasks = room.tasks.orEmpty()
        val taskById = tasks.associateBy { it.threadId }
        val allIds = (tasks.map { it.threadId } + summaryById.keys).distinct()
        allIds.mapNotNull { tid ->
            val task = taskById[tid]
            val summary = summaryById[tid]
            if (task == null && summary != null && summary.first == null && tasks.size > 1) return@mapNotNull null
            RoomFeedItem(
                threadId = tid,
                task = task,
                summary = summary,
                sortAt = summary?.first?.at?.takeIf { it > 0.0 } ?: task?.createdAt ?: 0.0,
            )
        }.sortedBy { it.sortAt }
    }

    val listState = rememberLazyListState()
    var settled by remember(room.id) { mutableStateOf(false) }
    var autoFollow by remember(room.id) { mutableStateOf(true) }
    var programmaticScroll by remember(room.id) { mutableStateOf(false) }
    var scrollToBottomTrigger by remember(room.id) { mutableIntStateOf(0) }

    LaunchedEffect(room.id, entries.size) {
        if (entries.isEmpty()) return@LaunchedEffect
        if (!settled) {
            programmaticScroll = true
            try {
                listState.scrollToItem(entries.lastIndex)
            } finally {
                programmaticScroll = false
            }
            settled = true
            autoFollow = true
        } else if (ScrollFollowPolicy.shouldScrollOnUpdate(settled, autoFollow, entries.size)) {
            programmaticScroll = true
            try {
                listState.scrollToItem(entries.lastIndex)
            } finally {
                programmaticScroll = false
            }
        }
    }

    LaunchedEffect(room.id, settled) {
        if (!settled) return@LaunchedEffect
        snapshotFlow { (listState.isScrollInProgress && !programmaticScroll) to listState.canScrollForward }
            .collect { (userScrolling, canScrollForward) ->
                autoFollow = ScrollFollowPolicy.followAfterScroll(userScrolling, canScrollForward, autoFollow)
            }
    }

    LaunchedEffect(room.id, scrollToBottomTrigger) {
        if (scrollToBottomTrigger <= 0 || entries.isEmpty()) return@LaunchedEffect
        programmaticScroll = true
        try {
            listState.animateScrollToItem(entries.lastIndex)
        } finally {
            programmaticScroll = false
        }
    }

    var draftValue by remember(room.id) { mutableStateOf(TextFieldValue("")) }
    val mentionCandidates = remember(room, bots) { MentionRules.mentionableBots(room, bots) }
    val activeMention = remember(draftValue, mentionCandidates) {
        if (mentionCandidates.isEmpty() || !draftValue.selection.collapsed) null
        else MentionRules.activeQuery(draftValue.text, draftValue.selection.start)
    }
    val matchingMentions = remember(activeMention, mentionCandidates) {
        activeMention?.let { MentionRules.filterBots(mentionCandidates, it.query) }.orEmpty()
    }
    val sendOnlyWithShiftEnter by LocalCompanion.current.chatPreferences.sendOnlyWithShiftEnter.collectAsState()
    val scope = rememberCoroutineScope()
    var starting by remember(room.id) { mutableStateOf(false) }
    val submitDraft = {
        val text = draftValue.text.trim()
        if (text.isNotEmpty() && !starting) {
            starting = true
            scope.launch {
                try {
                    // The words stay in the field until the thread has taken them.
                    if (onCreateThreadAndSend(text) && draftValue.text.trim() == text) draftValue = TextFieldValue("")
                } finally {
                    starting = false
                }
            }
        }
    }

    Column(modifier = modifier.fillMaxSize()) {
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when {
                loading && entries.isEmpty() -> {
                    CircularProgressIndicator(
                        modifier = Modifier.size(28.dp).align(Alignment.Center),
                        strokeWidth = 2.5.dp,
                    )
                }
                entries.isEmpty() -> {
                    Column(
                        modifier = Modifier.align(Alignment.Center).padding(horizontal = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = lang.pick(en = "No threads yet", zh = "暂无对话"),
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = lang.pick(
                                en = "Start a new thread from the composer below.",
                                zh = "可以在下方输入框新建对话。",
                            ),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                else -> {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(top = 68.dp, bottom = 12.dp, start = 12.dp, end = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(entries, key = { it.threadId }) { entry ->
                            RoomFeedThreadCard(
                                item = entry,
                                botsById = botsById,
                                lang = lang,
                                onClick = { onOpenThread(entry.threadId) },
                            )
                        }
                    }
                }
            }
            if (ScrollFollowPolicy.shouldShowJumpToBottom(
                    settled = settled,
                    autoFollow = autoFollow,
                    canScrollForward = listState.canScrollForward,
                )
            ) {
                ChromeButton(
                    icon = Icons.Filled.KeyboardArrowDown,
                    contentDescription = lang.pick(en = "Jump to latest", zh = "跳到最新"),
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

        if (activeMention != null && matchingMentions.isNotEmpty()) {
            MentionPickerHud(
                bots = matchingMentions,
                onSelect = { selectedBot ->
                    val name = selectedBot.name.ifBlank { selectedBot.id }
                    draftValue = MentionRules.insertMention(draftValue, activeMention, name)
                },
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }

        HorizontalDivider(color = AppColors.hairline)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.background)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(22.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                    .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(22.dp))
                    .padding(horizontal = 16.dp, vertical = 11.dp),
            ) {
                if (draftValue.text.isEmpty()) {
                    Text(
                        text = lang.pick(en = "Start a new thread…", zh = "新建对话…"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = draftValue,
                    onValueChange = { draftValue = it },
                    textStyle = MaterialTheme.typography.bodyMedium.copy(
                        color = MaterialTheme.colorScheme.onSurface,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    maxLines = 4,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onPreviewKeyEvent { event ->
                            val sends = ComposerReturn.sends(
                                isReturnKey = event.key == Key.Enter || event.key == Key.NumPadEnter,
                                keyDown = event.type == KeyEventType.KeyDown,
                                shift = event.isShiftPressed,
                                fromSoftwareKeyboard =
                                    event.nativeKeyEvent.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD,
                                shiftEnterOnly = sendOnlyWithShiftEnter,
                            )
                            if (sends) submitDraft()
                            sends
                        },
                )
            }
            val canSend = draftValue.text.trim().isNotEmpty() && !starting
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(
                        if (canSend) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.surfaceContainerHighest,
                    )
                    .clickable(enabled = canSend) { submitDraft() },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.Send,
                    contentDescription = lang.pick(en = "Send", zh = "发送"),
                    tint = if (canSend) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

internal data class RoomFeedItem(
    val threadId: String,
    val task: BotTask?,
    val summary: RoomThreadSummary?,
    val sortAt: Double,
)

@Composable
internal fun RoomFeedThreadCard(
    item: RoomFeedItem,
    botsById: Map<String, Bot>,
    lang: UiLanguage,
    onClick: () -> Unit,
) {
    val first = item.summary?.first
    val speaker = first?.speaker
    val openerBot = speaker?.botId?.let { botsById[it] }
    val openerName = when {
        openerBot != null -> openerBot.name
        !speaker?.person?.name.isNullOrBlank() -> speaker?.person?.name.orEmpty()
        else -> lang.pick(en = "You", zh = "你")
    }
    val openerColor = openerBot?.let { Color(MausPalette.argb(it.color)) }
        ?: MaterialTheme.colorScheme.onSurfaceVariant
    val isWorking = item.task?.busy == true || item.task?.activity == "working"
    val isWaiting = item.task?.activity == "waiting-on-you"
    val isUnread = item.task?.unread == true
    val replies = item.summary?.replies ?: 0
    val manualTitle = item.task?.title?.takeIf {
        it.isNotBlank() && it != first?.text?.lineSequence()?.firstOrNull()?.trim()
    }
    val bodyText = first?.text?.trim().orEmpty().ifEmpty {
        item.task?.localizedTitle(lang)?.takeIf { it.isNotBlank() }
            ?: lang.pick(en = "Attachment", zh = "附件")
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .semantics {
                when {
                    isWaiting -> stateDescription = lang.pick(en = "Waiting on you", zh = "等你回复")
                    isUnread -> stateDescription = lang.pick(en = "Unread", zh = "未读")
                }
            }
            .padding(horizontal = 12.dp, vertical = 11.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (openerBot != null) {
            BotAvatar(bot = openerBot, size = 32.dp, animated = false)
        } else {
            ProfileAvatar(name = openerName, size = 32.dp)
        }

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = openerName,
                        style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                        color = openerColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    val timestamp = formatFeedRelativeTime(item.sortAt, lang)
                    if (timestamp.isNotEmpty()) {
                        Text(
                            text = timestamp,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                        )
                    }
                }
                if (isWaiting || isUnread) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(
                                if (isWaiting) AppColors.status.warning else MaterialTheme.colorScheme.tertiary,
                            ),
                    )
                }
            }

            if (manualTitle != null) {
                Text(
                    text = manualTitle,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Text(
                text = bodyText,
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.5.sp, lineHeight = 21.sp),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 5,
                overflow = TextOverflow.Ellipsis,
            )

            Spacer(Modifier.height(2.dp))

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                when {
                    isWorking -> {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(AppColors.status.success),
                        )
                        Text(
                            text = lang.pick(en = "Working…", zh = "工作中…"),
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp),
                            color = AppColors.status.success,
                        )
                    }
                    replies > 0 -> {
                        val uniqueRepliers = remember(item.summary?.repliers) {
                            item.summary?.repliers.orEmpty()
                                .distinctBy { it.botId ?: it.person?.id ?: it.person?.name ?: "" }
                                .take(3)
                        }
                        if (uniqueRepliers.isNotEmpty()) {
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                uniqueRepliers.forEach { replier ->
                                    SpeakerMiniAvatar(speaker = replier, botsById = botsById, size = 18.dp)
                                }
                            }
                        }
                        Text(
                            text = when (lang) {
                                UiLanguage.EN -> if (replies == 1) "1 reply" else "$replies replies"
                                UiLanguage.ZH -> "${replies} 条回复"
                            },
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, fontWeight = FontWeight.Medium),
                            color = MaterialTheme.colorScheme.tertiary,
                        )
                        val lastAt = item.summary?.lastReplyAt?.let { formatFeedRelativeTime(it, lang) }.orEmpty()
                        if (lastAt.isNotEmpty()) {
                            Text(
                                text = lang.pick(en = "Last reply $lastAt", zh = "最后回复 ${lastAt}"),
                                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.5.sp),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    else -> {
                        Text(
                            text = lang.pick(en = "No replies", zh = "暂无回复"),
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SpeakerMiniAvatar(
    speaker: RoomThreadSpeaker,
    botsById: Map<String, Bot>,
    size: Dp,
) {
    val bot = speaker.botId?.let { botsById[it] }
    if (bot != null) {
        BotAvatar(bot = bot, size = size, animated = false)
    } else {
        ProfileAvatar(name = speaker.person?.name ?: "U", size = size)
    }
}

private fun formatFeedRelativeTime(epochMs: Double, lang: UiLanguage): String {
    if (epochMs <= 0.0) return ""
    val diffSec = ((System.currentTimeMillis() - epochMs.toLong()) / 1000L).coerceAtLeast(0L)
    return when {
        diffSec < 60L -> lang.pick(en = "now", zh = "刚刚")
        diffSec < 3600L -> {
            val m = diffSec / 60L
            lang.pick(en = "${m}m", zh = "${m}分钟前")
        }
        diffSec < 86400L -> {
            val h = diffSec / 3600L
            lang.pick(en = "${h}h", zh = "${h}小时前")
        }
        else -> {
            val d = diffSec / 86400L
            lang.pick(en = "${d}d", zh = "${d}天前")
        }
    }
}
