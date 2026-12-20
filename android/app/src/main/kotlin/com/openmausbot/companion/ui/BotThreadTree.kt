package com.openmausbot.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.BotThreadGroup
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatSummary
import com.openmausbot.companion.core.ThreadGroupKind
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.threadGroups

/** Local search includes desktop folder names and every visible conversation title. */
internal fun rosterThreadRows(
    summaries: List<ChatSummary>,
    query: String,
    queuedThreadIds: Set<String> = emptySet(),
): List<ChatSummary> {
    val matching = RosterLayout.rows(summaries, query).mapTo(mutableSetOf()) { it.id }
    return summaries.filter { summary ->
        summary.id in matching || (summary.chat as? Chat.BotChat)?.bot
            ?.threadGroups(matching = query, queuedThreadIds = queuedThreadIds)?.isNotEmpty() == true
    }
}

/** The threads a search matched by title or folder, so a card can open the match itself rather than the bot's remembered thread. */
internal fun matchingThreads(bot: Bot, query: String, queuedThreadIds: Set<String> = emptySet()): List<BotTask> =
    if (query.isBlank()) emptyList() else bot.threadGroups(matching = query, queuedThreadIds = queuedThreadIds).flatMap { it.tasks }

@Composable
internal fun BotThreadTree(
    bot: Bot,
    query: String,
    expanded: Boolean,
    collapsedFolders: Set<String>,
    creating: Boolean,
    onToggle: () -> Unit,
    onToggleFolder: (String) -> Unit,
    onCreate: () -> Unit,
    onManage: () -> Unit,
    onOpen: (Chat) -> Unit,
    queuedThreadIds: Set<String> = emptySet(),
) {
    val lang = LocalAppStrings.current.lang
    val searching = query.isNotBlank()
    val isExpanded = searching || expanded
    val now = rememberSnoozeNow(bot.tasks.orEmpty())
    val groups = bot.threadGroups(
        matching = if (bot.name.contains(query, ignoreCase = true)) "" else query,
        now = now,
        queuedThreadIds = queuedThreadIds,
    )
    val count = bot.threadGroups(queuedThreadIds = queuedThreadIds).sumOf { it.tasks.size }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 88.dp, end = 18.dp, bottom = if (isExpanded) 12.dp else 0.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .testTag("threads-toggle.${bot.id}")
                    .semantics(mergeDescendants = true) {
                        contentDescription = lang.pick(en = "${bot.name}'s threads", zh = "${bot.name}的对话")
                        stateDescription = lang.pick(
                            en = "${if (isExpanded) "Expanded" else "Collapsed"}, $count threads",
                            zh = "${if (isExpanded) "已展开" else "已折叠"}，$count 个对话",
                        )
                    }
                    .clickable(enabled = !searching, role = Role.Button, onClick = onToggle)
                    .heightIn(min = 48.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                DisclosureIcon(isExpanded)
                Text(lang.pick(en = "Threads", zh = "对话"), style = MaterialTheme.typography.labelLarge, color = secondaryTint)
                Text(count.toString(), style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
            }
            if (isExpanded) {
                TouchTarget(
                    onClick = onCreate,
                    enabled = !creating,
                    size = 48.dp,
                    contentDescription = lang.pick(en = "New thread with ${bot.name}", zh = "与${bot.name}新建对话"),
                ) {
                    Icon(Icons.Filled.Add, contentDescription = null, tint = secondaryTint)
                }
                TouchTarget(
                    onClick = onManage,
                    size = 48.dp,
                    contentDescription = lang.pick(en = "Manage ${bot.name}'s threads", zh = "管理${bot.name}的对话"),
                ) {
                    Icon(Icons.Filled.MoreVert, contentDescription = null, tint = secondaryTint)
                }
            }
        }
        if (isExpanded) {
            groups.forEach { group ->
                val folder = group.project
                if (group.kind == ThreadGroupKind.HELPER || group.kind == ThreadGroupKind.ARCHIVED) {
                    CollapsedThreadGroup(group, searching, bot, now, queuedThreadIds, lang, onOpen)
                } else if (folder == null) {
                    ThreadLinks(group.tasks, bot, now, queuedThreadIds, lang, onOpen)
                } else {
                    val key = "${bot.id}:${folder.id}"
                    val folderExpanded = searching || key !in collapsedFolders
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("thread-folder.$key")
                            .semantics(mergeDescendants = true) {
                                contentDescription = lang.pick(en = "${folder.name} folder", zh = "${folder.name} 文件夹")
                                stateDescription = lang.pick(
                                    en = if (folderExpanded) "Expanded" else "Collapsed",
                                    zh = if (folderExpanded) "已展开" else "已折叠",
                                )
                            }
                            .clickable(enabled = !searching, role = Role.Button) { onToggleFolder(key) }
                            .heightIn(min = 48.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        DisclosureIcon(folderExpanded)
                        Text(folder.emoji?.takeIf { it.isNotBlank() } ?: "📁", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            folder.name,
                            style = MaterialTheme.typography.labelLarge,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (folderExpanded) {
                        Column(Modifier.padding(start = 8.dp)) { ThreadLinks(group.tasks, bot, now, queuedThreadIds, lang, onOpen) }
                    }
                }
            }
        }
    }
}

/** Helper and archived groups start closed. Search shows their matches in the normal list. */
@Composable
private fun CollapsedThreadGroup(
    group: BotThreadGroup,
    searching: Boolean,
    bot: Bot,
    now: Long,
    queuedThreadIds: Set<String>,
    lang: UiLanguage,
    onOpen: (Chat) -> Unit,
) {
    var opened by remember(group.id) { mutableStateOf(false) }
    val shown = searching || opened
    val label = when (group.kind) {
        ThreadGroupKind.HELPER -> lang.pick(en = "Helpers", zh = "协助对话")
        else -> lang.pick(en = "Archived", zh = "已归档")
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .testTag("thread-group.${group.id}")
            .semantics(mergeDescendants = true) {
                contentDescription = label
                stateDescription = lang.pick(en = if (shown) "Expanded" else "Collapsed", zh = if (shown) "已展开" else "已折叠")
            }
            .clickable(enabled = !searching, role = Role.Button) { opened = !opened }
            .heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DisclosureIcon(shown)
        Text(label, style = MaterialTheme.typography.labelLarge, color = secondaryTint)
        Text(group.tasks.size.toString(), style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
    }
    if (shown) {
        Column(Modifier.padding(start = 8.dp)) {
            ThreadLinks(group.tasks, bot, now, queuedThreadIds, lang, onOpen)
        }
    }
}

@Composable
private fun ThreadLinks(
    tasks: List<BotTask>,
    bot: Bot,
    now: Long,
    queuedThreadIds: Set<String>,
    lang: UiLanguage,
    onOpen: (Chat) -> Unit,
) {
    tasks.forEach { task ->
        val projected = bot.forTask(task.threadId)
        if (projected != null) {
            BotThreadRow(
                task,
                now = now,
                queued = task.threadId in queuedThreadIds,
                lang = lang,
                modifier = Modifier
                    .testTag("thread.${task.threadId}")
                    .clickable(role = Role.Button) { onOpen(Chat.BotChat(projected)) }
                    .heightIn(min = 48.dp)
                    .padding(vertical = 8.dp),
            )
        }
    }
}

@Composable
private fun DisclosureIcon(expanded: Boolean) {
    Icon(
        if (expanded) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
        contentDescription = null,
        tint = secondaryTint,
        modifier = Modifier.size(16.dp),
    )
}
