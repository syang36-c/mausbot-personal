package com.openmausbot.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Session
import kotlinx.coroutines.launch
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.target
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.BotThreadGroup
import com.openmausbot.companion.core.isSnoozed
import com.openmausbot.companion.core.threadGroups
import com.openmausbot.companion.core.isArchived

/**
 * Separate contexts for an agent or channel — the port of
 * `ios/App/TaskManagerView.swift`.
 *
 * A compact dialog rather than a screen, because tasks are conversation
 * navigation, not host configuration.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskSheet(
    chat: Chat,
    onDismiss: () -> Unit,
    onSelectTask: (ChatTarget) -> Unit,
    onDeletedCurrent: () -> Unit = {},
    onScreen: Boolean = true,
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    val lang = LocalAppStrings.current.lang
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val state by session.state.collectAsState()

    // The live record, so busy and the task list stay current as frames land.
    val current = remember(state, chat) {
        when (chat) {
            is Chat.BotChat -> state.bots.firstOrNull { it.id == chat.id }?.let {
                Chat.BotChat(it.forTask(chat.threadId) ?: it)
            }
            is Chat.RoomChat -> state.rooms.firstOrNull { it.id == chat.id }?.let(Chat::RoomChat)
        }
    }
    if (current == null) {
        // Deleted while the sheet was open.
        LaunchedEffect(chat.id) { onDismiss() }
        return
    }

    var renaming by remember { mutableStateOf<BotTask?>(null) }
    var title by remember { mutableStateOf("") }
    var pendingDelete by remember { mutableStateOf<BotTask?>(null) }
    // The thread, not the snapshot the bell was tapped on: resolved live
    // below, so a task that started working over SSE still gates the dialog.
    var pendingSnooze by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun failed() {
        error = session.actionError ?: lang.pick(en = "Couldn't update this thread. Try again.", zh = "无法更新这个对话，请重试。")
        session.actionError = null
    }

    // The person's own filing folds to the sheet's tail, out of the folders:
    // an archived thread that starts demanding attention is back above.
    val (groups, archived) = when (current) {
        is Chat.BotChat -> {
            val all = current.bot.threadGroups(
                includingClosed = true,
                queuedThreadIds = state.queuedThreadIds,
            )
            val folded = all.flatMap { it.tasks }.filter {
                it.pinned != true &&
                    it.isArchived &&
                    !TaskRules.demandsAttention(it, queued = it.threadId in state.queuedThreadIds) &&
                    !TaskRules.isCurrent(it, current)
            }
            val foldedIds = folded.map { it.threadId }.toSet()
            all.mapNotNull { group ->
                group.copy(tasks = group.tasks.filter { it.threadId !in foldedIds })
                    .takeIf { it.tasks.isNotEmpty() }
            } to folded
        }
        is Chat.RoomChat -> listOf(BotThreadGroup(null, TaskRules.tasks(current))) to emptyList()
    }

    val pinHandler: (BotTask) -> Unit = { task ->
        saving = true
        error = null
        scope.launch {
            val ok = pinTask(session, task, current, task.pinned != true)
            saving = false
            if (!ok) failed()
        }
    }

    val archiveHandler: (BotTask) -> Unit = { task ->
        saving = true
        error = null
        scope.launch {
            // A null clears the stamp — the server treats it as unarchive.
            val stamped = if (task.isArchived) null else System.currentTimeMillis().toDouble()
            val ok = archiveTask(session, task, current, stamped)
            saving = false
            if (!ok) failed()
        }
    }

    // A timed snooze can end while the sheet is open; the rows and the Stop
    // snoozing offer must notice without waiting for the next snapshot.
    val now = rememberSnoozeNow(groups.flatMap { it.tasks })

    BasicAlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = true),
    ) {
        Surface(
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 6.dp,
        ) {
            Column(modifier = Modifier.padding(vertical = 16.dp)) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = lang.pick(en = "${current.name}'s threads", zh = "${current.name}的对话"),
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.weight(1f),
                    )
                    Icon(
                        imageVector = Icons.Filled.Add,
                        contentDescription = lang.pick(en = "New thread", zh = "新建对话"),
                        tint = if (TaskRules.canCreate(current)) {
                            MaterialTheme.colorScheme.onSurface
                        } else {
                            secondaryTint.copy(alpha = 0.4f)
                        },
                        modifier = Modifier
                            .size(48.dp)
                            .clickable(enabled = !saving && TaskRules.canCreate(current)) {
                                saving = true
                                error = null
                                scope.launch {
                                    val created = createTask(session, current, null)
                                    saving = false
                                    if (created == null) failed() else {
                                        onSelectTask(created.target)
                                        onDismiss()
                                    }
                                }
                            }
                            .padding(12.dp),
                    )
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ChatAvatar(chat = current, size = 48.dp, state = MausState.IDLE, animated = false)
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(current.name, style = MaterialTheme.typography.titleMedium)
                        Text(TaskRules.subtitle(current, lang), style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
                    }
                }
                Text(
                    text = TaskRules.contextFooter(lang),
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 2.dp),
                )
                error?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                }

                LazyColumn(modifier = Modifier.heightIn(max = 360.dp)) {
                    groups.forEach { group ->
                        group.project?.let { project ->
                            item(key = group.id) {
                                Text(
                                    "${project.emoji ?: "📁"} ${project.name}", color = secondaryTint,
                                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                                )
                            }
                        }
                        items(group.tasks, key = { it.threadId }) { task ->
                            TaskRow(
                                task = task,
                                chat = current,
                                onScreen = onScreen,
                                enabled = !saving,
                                now = now,
                                queued = task.threadId in state.queuedThreadIds,
                                onSwitch = {
                                    saving = true
                                    error = null
                                    scope.launch {
                                        val selected = switchTask(session, task, current)
                                        saving = false
                                        if (selected == null) failed() else {
                                            onSelectTask(selected.target)
                                            onDismiss()
                                        }
                                    }
                                },
                                onRename = {
                                    title = task.title
                                    error = null
                                    renaming = task
                                },
                                onSnooze = if (current is Chat.BotChat) {
                                    { error = null; pendingSnooze = task.threadId }
                                } else {
                                    null
                                },
                                onDelete = { error = null; pendingDelete = task },
                                onArchive = (current as? Chat.BotChat)?.let { archiveHandler },
                                onPin = pinHandler,
                            )
                        }
                    }
                    if (archived.isNotEmpty()) {
                        item(key = "archived") {
                            Text(
                                lang.pick(en = "Archived", zh = "已归档"),
                                style = MaterialTheme.typography.labelLarge,
                                color = secondaryTint,
                                modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                            )
                        }
                        items(archived, key = { it.threadId }) { task ->
                            TaskRow(
                                task = task,
                                chat = current,
                                onScreen = onScreen,
                                enabled = !saving,
                                now = now,
                                queued = task.threadId in state.queuedThreadIds,
                                onSwitch = {
                                    saving = true
                                    error = null
                                    scope.launch {
                                        val selected = switchTask(session, task, current)
                                        saving = false
                                        if (selected == null) failed() else {
                                            onSelectTask(selected.target)
                                            onDismiss()
                                        }
                                    }
                                },
                                onRename = {
                                    title = task.title
                                    error = null
                                    renaming = task
                                },
                                onSnooze = null,
                                onDelete = { error = null; pendingDelete = task },
                                onArchive = (current as? Chat.BotChat)?.let { archiveHandler },
                                onPin = pinHandler,
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp),
                    horizontalArrangement = Arrangement.End,
                ) {
                    TextButton(onClick = onDismiss, enabled = !saving) { Text(lang.pick(en = "Done", zh = "完成")) }
                }
            }
        }
    }

    renaming?.let { task ->
        TaskTitleDialog(
            heading = lang.pick(en = "Rename thread", zh = "重命名对话"),
            label = lang.pick(en = "Title", zh = "标题"),
            title = title,
            onTitleChange = { title = it },
            confirmText = LocalAppStrings.current.save,
            // An empty rename is allowed: the server labels it the untitled task,
            // and iOS submits the field as typed.
            confirmEnabled = !saving && TaskDialogRules.renameEnabled(current, title),
            error = error,
            onConfirm = {
                val requested = TaskDialogRules.renameTitle(title)
                saving = true
                error = null
                scope.launch {
                    val renamed = renameTask(session, task, current, requested)
                    saving = false
                    if (renamed) renaming = null else failed()
                }
            },
            onCancel = { if (!saving) { renaming = null; error = null } },
        )
    }
    pendingDelete?.let { task ->
        AlertDialog(
            onDismissRequest = { if (!saving) pendingDelete = null },
            title = { Text(lang.pick(en = "Delete ${TaskRules.title(task, lang)}?", zh = "要删除“${TaskRules.title(task, lang)}”吗？")) },
            text = { Text(error ?: lang.pick(en = "This conversation will be deleted. Generated files are kept.", zh = "这个对话将被删除，已生成的文件会保留。")) },
            confirmButton = {
                TextButton(enabled = !saving && TaskRules.canDelete(task, current), onClick = {
                    if (!TaskRules.canDelete(task, current)) return@TextButton
                    saving = true
                    error = null
                    scope.launch {
                        val updated = deleteTask(session, task, current)
                        saving = false
                        if (updated == null) failed() else {
                            pendingDelete = null
                            if (task.threadId == chat.threadId) {
                                onDismiss()
                                if (chat is Chat.BotChat) onDeletedCurrent() else onSelectTask(updated.target)
                            }
                        }
                    }
                }) { Text(LocalAppStrings.current.delete, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(enabled = !saving, onClick = { pendingDelete = null; error = null }) { Text(LocalAppStrings.current.cancel) } },
        )
    }

    pendingSnooze?.let { threadId ->
        // Resolved from the live record, never the tapped snapshot: a task
        // that started working over SSE disables the actions, and one deleted
        // underneath closes the dialog.
        val task = snoozeTarget((current as? Chat.BotChat)?.bot, threadId) ?: return@let
        val working = TaskRules.isWorking(task)
        AlertDialog(
            onDismissRequest = { if (!saving) pendingSnooze = null },
            title = { Text(lang.pick(en = "Snooze ${TaskRules.title(task, lang)}", zh = "稍后提醒“${TaskRules.title(task, lang)}”")) },
            text = {
                Column {
                    error?.let {
                        Text(it, color = MaterialTheme.colorScheme.error)
                    }
                    if (working) {
                        Text(lang.pick(en = "Stop this thread before snoozing it.", zh = "设置稍后提醒前，请先停止这个对话。"), color = secondaryTint)
                    } else {
                        SnoozeRules.presets.forEach { preset ->
                            TextButton(
                                enabled = !saving,
                                onClick = {
                                    val bot = (current as? Chat.BotChat)?.bot ?: return@TextButton
                                    // Re-resolved at click time — the composition can be a frame
                                    // behind the update that started this thread working, and the
                                    // PATCH has no server-side working check to catch it.
                                    val live = snoozeTarget(bot, threadId) ?: return@TextButton
                                    if (TaskRules.isWorking(live)) return@TextButton
                                    saving = true
                                    error = null
                                    val until = preset.until(nowMillis())
                                    scope.launch {
                                        val snoozed = session.snoozeTask(live, bot, until)
                                        saving = false
                                        if (snoozed) pendingSnooze = null else failed()
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text(preset.label(lang)) }
                        }
                        if (task.isSnoozed(now)) {
                            TextButton(
                                enabled = !saving,
                                onClick = {
                                    val bot = (current as? Chat.BotChat)?.bot ?: return@TextButton
                                    val live = snoozeTarget(bot, threadId) ?: return@TextButton
                                    if (TaskRules.isWorking(live)) return@TextButton
                                    saving = true
                                    error = null
                                    scope.launch {
                                        val woken = session.snoozeTask(live, bot, null)
                                        saving = false
                                        if (woken) pendingSnooze = null else failed()
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text(lang.pick(en = SnoozeRules.STOP_SNOOZING, zh = "取消稍后提醒")) }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(enabled = !saving, onClick = { pendingSnooze = null; error = null }) {
                    Text(LocalAppStrings.current.cancel)
                }
            },
        )
    }
}

/**
 * The live task behind an open snooze dialog, resolved from the bot's current
 * task list rather than the snapshot the bell was tapped on. A deleted thread
 * resolves to nothing and closes the dialog; a routine run was never a row.
 */
internal fun snoozeTarget(bot: Bot?, threadId: String): BotTask? =
    bot?.tasks.orEmpty().firstOrNull { it.threadId == threadId && it.routineRunId == null }

@Composable
private fun TaskRow(
    task: BotTask,
    chat: Chat,
    onScreen: Boolean,
    enabled: Boolean,
    now: Long,
    queued: Boolean,
    onSwitch: () -> Unit,
    onRename: () -> Unit,
    onSnooze: (() -> Unit)?,
    onDelete: () -> Unit,
    onArchive: ((BotTask) -> Unit)? = null,
    onPin: (BotTask) -> Unit,
) {
    val lang = LocalAppStrings.current.lang
    val current = TaskRules.isCurrent(task, chat)
    val canSwitch = enabled && TaskRules.canSwitch(task, chat, onScreen)
    val canDelete = enabled && TaskRules.canDelete(task, chat)
    val canArchive = enabled && TaskRules.canArchive(task, chat)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = canSwitch, onClick = onSwitch)
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        BotThreadRow(task, selected = current, modifier = Modifier.weight(1f), now = now, queued = queued, lang = lang)

        val pinLabel = if (task.pinned == true) LocalAppStrings.current.unpin else LocalAppStrings.current.pin
        Text(
            text = pinLabel,
            style = MaterialTheme.typography.labelMedium,
            color = if (enabled) secondaryTint else secondaryTint.copy(alpha = 0.4f),
            modifier = Modifier
                .clickable(enabled = enabled) { onPin(task) }
                .semantics { contentDescription = "$pinLabel ${TaskRules.title(task, lang)}" }
                .padding(horizontal = 8.dp),
        )

        if (onArchive != null) {
            val label = if (task.isArchived) lang.pick(en = "Unarchive", zh = "取消归档") else LocalAppStrings.current.archive
            Text(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                color = if (canArchive) secondaryTint else secondaryTint.copy(alpha = 0.4f),
                modifier = Modifier
                    .clickable(enabled = canArchive) { onArchive(task) }
                    .semantics { contentDescription = "$label ${TaskRules.title(task, lang)}" }
                    .padding(horizontal = 8.dp),
            )
        }

        Icon(
            imageVector = Icons.Filled.Edit,
            contentDescription = lang.pick(en = "Rename ${TaskRules.title(task, lang)}", zh = "重命名${TaskRules.title(task, lang)}"),
            tint = secondaryTint,
            modifier = Modifier
                .size(48.dp)
                .clickable(enabled = enabled && TaskRules.canRename(chat), onClick = onRename)
                .padding(14.dp),
        )

        if (onSnooze != null) {
            Icon(
                imageVector = Icons.Filled.Notifications,
                contentDescription = lang.pick(en = "Snooze ${TaskRules.title(task, lang)}", zh = "稍后提醒${TaskRules.title(task, lang)}"),
                tint = if (enabled && !TaskRules.isWorking(task)) secondaryTint
                else secondaryTint.copy(alpha = 0.4f),
                modifier = Modifier
                    .size(48.dp)
                    .clickable(enabled = enabled && !TaskRules.isWorking(task), onClick = onSnooze)
                    .padding(14.dp),
            )
        }

        Icon(
            imageVector = Icons.Filled.Delete,
            contentDescription = lang.pick(en = "Delete ${TaskRules.title(task, lang)}", zh = "删除${TaskRules.title(task, lang)}"),
            tint = if (canDelete) MaterialTheme.colorScheme.error else secondaryTint.copy(alpha = 0.4f),
            modifier = Modifier
                .size(48.dp)
                .clickable(enabled = canDelete, onClick = onDelete)
                .padding(14.dp),
        )
    }
}

private suspend fun createTask(session: Session, chat: Chat, title: String?): Chat? =
    when (chat) {
        is Chat.BotChat -> session.createTask(chat.bot, title)?.let(Chat::BotChat)
        is Chat.RoomChat -> session.createTask(chat.room, title)?.let(Chat::RoomChat)
    }

private suspend fun switchTask(session: Session, task: BotTask, chat: Chat): Chat? =
    when (chat) {
        is Chat.BotChat -> session.state.value.bots.firstOrNull { it.id == chat.id }
            ?.forTask(task.threadId)?.let(Chat::BotChat)
        is Chat.RoomChat -> session.switchTask(task, chat.room)?.let(Chat::RoomChat)
    }

private suspend fun renameTask(
    session: Session,
    task: BotTask,
    chat: Chat,
    title: String,
): Boolean =
    when (chat) {
        is Chat.BotChat -> session.renameTask(task, chat.bot, title)
        is Chat.RoomChat -> session.renameTask(task, chat.room, title)
    }

private suspend fun deleteTask(session: Session, task: BotTask, chat: Chat): Chat? =
    when (chat) {
        is Chat.BotChat -> session.deleteTask(task, chat.bot)?.let(Chat::BotChat)
        is Chat.RoomChat -> session.deleteTask(task, chat.room)?.let(Chat::RoomChat)
    }

private suspend fun pinTask(session: Session, task: BotTask, chat: Chat, pinned: Boolean): Boolean =
    session.pinTask(task, chat, pinned)

private suspend fun archiveTask(session: Session, task: BotTask, chat: Chat, archivedAt: Double?): Boolean =
    when (chat) {
        is Chat.BotChat -> session.archiveTask(task, chat.bot, archivedAt)
        is Chat.RoomChat -> false
    }

@Composable
private fun TaskTitleDialog(
    heading: String,
    label: String,
    title: String,
    onTitleChange: (String) -> Unit,
    confirmText: String,
    confirmEnabled: Boolean,
    error: String? = null,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text(heading) },
        text = {
            Column {
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                OutlinedTextField(
                value = title,
                onValueChange = onTitleChange,
                label = { Text(label) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = confirmEnabled) { Text(confirmText) }
        },
        dismissButton = { TextButton(onClick = onCancel) { Text(LocalAppStrings.current.cancel) } },
    )
}
