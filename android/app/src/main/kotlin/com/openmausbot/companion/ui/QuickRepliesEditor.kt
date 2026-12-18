package com.openmausbot.companion.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.QuickReply
import com.openmausbot.companion.storage.ChatPreferences

/**
 * The editor behind Settings → Chat → Quick replies.
 *
 * Material dialogs do not have iOS's built-in list edit mode, so ordering is
 * explicit with Move up/down controls. It is equally available to keyboard and
 * TalkBack users and, unlike a drag-only list, works on a narrow handset.
 */
@Composable
fun QuickRepliesEditor(
    preferences: ChatPreferences,
    onDismiss: () -> Unit,
) {
    val replies by preferences.quickReplies.collectAsState()
    val lang = preferences.language.collectAsState().value.ui
    val strings = LocalAppStrings.current
    var editing by remember { mutableStateOf<QuickReply?>(null) }
    var adding by remember { mutableStateOf(false) }
    var confirmReset by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(strings.quickReplies) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    if (replies.isEmpty()) {
                        lang.pick(en = "The chip row is hidden while this list is empty.", zh = "列表为空时，输入框上方的快捷回复栏会隐藏。")
                    } else {
                        lang.pick(en = "Edit, reorder, or remove the prompts shown above an empty composer.", zh = "可以编辑、排序或删除显示在空输入框上方的快捷回复。")
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                )
                replies.forEachIndexed { index, reply ->
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Row(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(reply.title, fontWeight = FontWeight.Medium, maxLines = 1)
                                Text(
                                    reply.prompt,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = secondaryTint,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            TextButton(onClick = { editing = reply }) {
                                Text(lang.pick(en = "Edit", zh = "编辑"))
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(
                                enabled = index > 0,
                                onClick = { preferences.setQuickReplies(replies.move(index, index - 1)) },
                            ) { Text(lang.pick(en = "Move up", zh = "上移")) }
                            TextButton(
                                enabled = index < replies.lastIndex,
                                onClick = { preferences.setQuickReplies(replies.move(index, index + 1)) },
                            ) { Text(lang.pick(en = "Move down", zh = "下移")) }
                            TextButton(
                                onClick = { preferences.setQuickReplies(replies.filterNot { it.id == reply.id }) },
                            ) { Text(strings.delete) }
                        }
                        HorizontalDivider()
                    }
                }
            }
        },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { adding = true }) { Text(lang.pick(en = "Add", zh = "添加")) }
                // Discards the list the user built: `Button(role: .destructive)`
                // in `ios/App/QuickRepliesEditor.swift:97`.
                TextButton(
                    onClick = { confirmReset = true },
                    colors = ButtonDefaults.textButtonColors(
                        contentColor = MaterialTheme.colorScheme.error,
                    ),
                ) { Text(lang.pick(en = "Reset", zh = "重置")) }
                TextButton(onClick = onDismiss) { Text(strings.doneTab) }
            }
        },
        dismissButton = {},
    )

    editing?.let { reply ->
        QuickReplyForm(
            initial = reply,
            onDismiss = { editing = null },
            onSave = { updated ->
                preferences.setQuickReplies(replies.map { if (it.id == updated.id) updated else it })
                editing = null
            },
        )
    }
    if (adding) {
        QuickReplyForm(
            initial = remember { QuickReply(title = "", prompt = "", icon = QuickReply.ICON_CHOICES.first()) },
            onDismiss = { adding = false },
            onSave = { created ->
                preferences.setQuickReplies(replies + created)
                adding = false
            },
        )
    }
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text(lang.pick(en = "Reset quick replies?", zh = "要重置快捷回复吗？")) },
            text = {
                Text(
                    lang.pick(en = "This restores the four chips the app came with and discards your own.", zh = "将恢复为应用自带的 4 条快捷回复，并删除你自己添加的。"),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        preferences.resetQuickReplies()
                        confirmReset = false
                    },
                    colors = ButtonDefaults.textButtonColors(
                        contentColor = MaterialTheme.colorScheme.error,
                    ),
                ) { Text(lang.pick(en = "Reset", zh = "重置")) }
            },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text(strings.cancel) } },
        )
    }
}

@Composable
private fun QuickReplyForm(
    initial: QuickReply,
    onDismiss: () -> Unit,
    onSave: (QuickReply) -> Unit,
) {
    var title by remember(initial.id) { mutableStateOf(initial.title) }
    var prompt by remember(initial.id) { mutableStateOf(initial.prompt) }
    var icon by remember(initial.id) { mutableStateOf(initial.icon) }
    val haptics = rememberHaptics()
    val strings = LocalAppStrings.current
    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
    val cleanTitle = title.trim()
    val cleanPrompt = prompt.trim()

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                if (initial.title.isBlank()) {
                    lang.pick(en = "New quick reply", zh = "新建快捷回复")
                } else {
                    lang.pick(en = "Edit quick reply", zh = "编辑快捷回复")
                },
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text(lang.pick(en = "Label", zh = "标签")) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = prompt,
                    onValueChange = { prompt = it },
                    label = { Text(lang.pick(en = "Prompt", zh = "消息")) },
                    minLines = 2,
                    maxLines = 5,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(lang.pick(en = "Icon", zh = "图标"), style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    QuickReply.ICON_CHOICES.forEach { choice ->
                        FilterChip(
                            selected = choice == icon,
                            onClick = {
                                icon = choice
                                haptics.play(TactileAction.CHOOSE_QUICK_REPLY_ICON)
                            },
                            // The composer's own table, so the mark chosen here is
                            // the mark that turns up above the composer.
                            label = { Text(quickReplyGlyph(choice), style = MaterialTheme.typography.bodyMedium) },
                            // The glyph is a mark, not a word: the id is what a
                            // screen reader can say, as iOS's `accessibilityLabel(icon)` does.
                            modifier = Modifier.semantics { contentDescription = choice },
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = cleanTitle.isNotEmpty() && cleanPrompt.isNotEmpty(),
                onClick = { onSave(initial.copy(title = cleanTitle, prompt = cleanPrompt, icon = icon)) },
            ) { Text(strings.save) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(strings.cancel) } },
    )
}

private fun <T> List<T>.move(from: Int, to: Int): List<T> {
    if (from !in indices || to !in indices || from == to) return this
    return toMutableList().also { items -> items.add(to, items.removeAt(from)) }
}
