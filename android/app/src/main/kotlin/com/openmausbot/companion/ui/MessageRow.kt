package com.openmausbot.companion.ui

import android.content.ClipData
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.Spaces
import kotlinx.coroutines.delay
import android.util.Base64
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.openmausbot.companion.R
import com.openmausbot.companion.core.AttachedMessageContent
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.CardAction
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.DisplayedMessageAttachment
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.PeerMessageContent
import com.openmausbot.companion.core.ThreadRef
import com.openmausbot.companion.core.TranscriptCard
import com.openmausbot.companion.core.TranscriptCards
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.attachedFiles
import com.openmausbot.companion.core.failedTurnCause
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.generatedImages
import com.openmausbot.companion.core.isUserAuthored
import com.openmausbot.companion.core.peerAskContent
import com.openmausbot.companion.core.versionsOf
import com.openmausbot.companion.core.voiceNotes
import com.openmausbot.companion.core.webhookContent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the clipboard shows this came from. */
private const val MESSAGE_CLIP_LABEL = "OpenMausMobile message"

/** Either horizontal direction, past this distance, sets the reply target. */
private val REPLY_SWIPE_THRESHOLD = 72.dp

/** Other bubbles while one message is the selection target. */
private const val DIMMED_MESSAGE_ALPHA = 0.38f

/**
 * Horizontal drag that springs back. It never removes the row: releasing past
 * [REPLY_SWIPE_THRESHOLD] in either direction only calls [onTriggered].
 * Disabled while text selection owns the row, so the two gestures do not share a drag.
 */
@Composable
private fun Modifier.replySwipe(enabled: Boolean, onTriggered: () -> Unit): Modifier {
    // Pixel offset is applied on the drag event itself. A later spring only
    // returns it to zero, so the threshold sees the finger, not a queued snap.
    var offsetX by remember { mutableFloatStateOf(0f) }
    var settleJob by remember { mutableStateOf<Job?>(null) }
    val trigger = rememberUpdatedState(onTriggered)
    val scope = rememberCoroutineScope()
    fun settleBack() {
        settleJob?.cancel()
        val from = offsetX
        settleJob = scope.launch {
            Animatable(from).animateTo(0f, spring()) { offsetX = value }
        }
    }
    LaunchedEffect(enabled) {
        if (!enabled) {
            settleJob?.cancel()
            offsetX = 0f
        }
    }
    return this
        .graphicsLayer { translationX = if (enabled) offsetX else 0f }
        .pointerInput(enabled) {
            if (!enabled) return@pointerInput
            val threshold = REPLY_SWIPE_THRESHOLD.toPx()
            val maxOffsetPx = threshold * 1.35f
            detectHorizontalDragGestures(
                onDragStart = { settleJob?.cancel() },
                onDragEnd = {
                    val triggered = offsetX >= threshold
                    settleBack()
                    if (triggered) trigger.value()
                },
                onDragCancel = { settleBack() },
                onHorizontalDrag = { change, dragAmount ->
                    val next = (offsetX + dragAmount).coerceIn(0f, maxOffsetPx)
                    if (next != offsetX) {
                        change.consume()
                        offsetX = next
                    }
                },
            )
        }
}

private fun splitMineReplyQuote(raw: String): Pair<String?, String> {
    if (!raw.startsWith("> ")) return null to raw
    val splitIdx = raw.indexOf("\n\n")
    if (splitIdx <= 2) return null to raw
    val quoteBlock = raw.substring(0, splitIdx)
    val lines = quoteBlock.lines()
    if (lines.any { !it.startsWith("> ") && !it.startsWith(">") }) return null to raw
    val cleaned = lines.joinToString(" ") { it.removePrefix("> ").removePrefix(">").trim() }.trim()
    val body = raw.substring(splitIdx + 2)
    if (cleaned.isEmpty() || body.isEmpty()) return null to raw
    return cleaned to body
}

/**
 * One row of the transcript — the port of `MessageRow` in `ios/App/ChatView.swift`.
 *
 * [endsRun] is the last bubble of a run from the same side: the one that gets the
 * tail. [TranscriptLayout.endsRun] decides it, over the whole transcript, so a row
 * never has to look at its neighbours.
 */
@Composable
fun MessageRow(
    chat: Chat,
    message: Message,
    endsRun: Boolean = true,
    showSenderHeader: Boolean = false,
    /** Where a tapped link in a bot reply goes; null leaves it to the system. */
    openLink: ((String, Message) -> Unit)? = null,
    /** Open one exact user attachment through the authenticated computer route. */
    openAttachment: ((DisplayedMessageAttachment, Message, DownloadedFile?) -> Unit)? = null,
    /** Where an "Opened thread" chip goes; null leaves the chip a receipt. */
    openThread: ((ThreadRef) -> Unit)? = null,
    /** The one message whose body can be selected. Null means none. */
    selectingMessageId: String? = null,
    onStartSelecting: (String) -> Unit = {},
    onEndSelecting: () -> Unit = {},
    /** Long-press Reply and a horizontal swipe both call this. */
    onReply: (Message) -> Unit = {},
) {
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val live = session.state.collectAsStateWithLifecycle()
    val thread by remember(chat.threadId) { derivedStateOf { live.value.transcript(chat.threadId) } }
    val editPending by remember(chat.threadId) { derivedStateOf { live.value.pendingEdits[chat.threadId] } }
    val bots by remember { derivedStateOf { live.value.bots } }
    val lang = LocalAppStrings.current.lang
    val clipboard = LocalClipboard.current
    val focusManager = LocalFocusManager.current
    var menuOpen by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var editText by remember { mutableStateOf("") }
    val selectingThis = selectingMessageId == message.id
    val dimmed = selectingMessageId != null && !selectingThis
    val menuInteraction = remember { MutableInteractionSource() }
    val dimInteraction = remember { MutableInteractionSource() }
    // No swipe while a selection owns the gestures, or while a dialog is up.
    val canSwipe = selectingMessageId == null && !menuOpen && !editing &&
        MessageActions.copyableText(message) != null

    val bot = (chat as? Chat.BotChat)?.bot
    val versions = remember(thread, message) { thread.versionsOf(message) }
    val versionIndex = versions.indexOfFirst { it.id == message.id }
    // The stand-in for an edit the computer has not answered yet. It has no
    // server identity, so nothing may react to it or edit it again.
    val isPendingEdit = editPending?.placeholderId == message.id
    // A peer-ask / incident-report line arrives as role USER but is another bot's message:
    // it is never "mine" (right-aligned, user bubble, editable).
    val mine = message.isUserAuthored
    val peer = remember(message.id, message.role, message.kind, message.text, message.peerAsk) {
        message.peerAskContent
    }

    Box(modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .alpha(if (dimmed) DIMMED_MESSAGE_ALPHA else 1f)
                .then(
                    // Long-press is the context menu. While this message is the
                    // selection target the press belongs to the text handles,
                    // and a dimmed row is only a way out of that mode.
                    if (!selectingThis && !dimmed) {
                        Modifier.combinedClickable(
                            interactionSource = menuInteraction,
                            indication = null,
                            onLongClickLabel = lang.pick(en = "Message actions", zh = "消息操作"),
                            onLongClick = { menuOpen = true },
                            onClick = { focusManager.clearFocus() },
                        )
                    } else {
                        Modifier
                    },
                )
                .replySwipe(enabled = canSwipe) { onReply(message) },
            horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (peer != null) {
                // The peer header is always drawn (PC `Ya`), never gated by showSenderHeader.
                PeerSenderHeader(peer = peer, bots = bots)
            } else if (showSenderHeader && !mine) {
                val sender = message.from ?: bot?.let {
                    com.openmausbot.companion.core.Sender(it.id, it.name, it.color)
                }
                if (sender != null) {
                    val senderBot = remember(bots, sender.botId) {
                        bots.firstOrNull { it.id == sender.botId }
                    }
                    Row(
                        modifier = Modifier.padding(start = 2.dp, top = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (senderBot != null) {
                            BotAvatar(bot = senderBot, size = 20.dp, animated = false)
                        } else {
                            MausAvatar(color = sender.color, size = 20.dp, animated = false)
                        }
                        Text(
                            text = sender.name,
                            style = MaterialTheme.typography.labelLarge.copy(
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                            ),
                            color = Color(MausPalette.argb(sender.color)),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            MessageContent(
                chat = chat,
                message = message,
                endsRun = endsRun,
                haptics = haptics,
                openLink = openLink,
                openAttachment = openAttachment,
                openThread = openThread,
                textSelectable = selectingThis,
            )
            val linked = remember(message.role, message.kind, message.text) {
                if (message.role == Message.Role.BOT && message.kind == Message.Kind.TEXT) {
                    linkedImagePaths(message.text.orEmpty())
                } else {
                    emptyList()
                }
            }
            if (linked.isNotEmpty()) {
                val unsent = remember(linked, message, thread) { linkedImagesNotSent(linked, message, thread) }
                if (unsent.isNotEmpty()) ImageStrip(unsent) { image, size ->
                    SharedImageAttachment(chat.threadId, message, image, openAttachment, size, caption = null)
                }
            }
            if (selectingThis) {
                TextButton(onClick = onEndSelecting) {
                    Text(LocalAppStrings.current.lang.pick(en = "Done", zh = "完成"))
                }
            }

            message.comm?.let {
                Text(
                    text = lang.pick(en = "Messaged ${it.withName}", zh = "已向 ${it.withName} 发消息"),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
            }

            message.reactions?.takeIf { it.isNotEmpty() }?.let { reactions ->
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Reactions.group(reactions).forEach { group ->
                        val tint = if (group.mine) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            secondaryTint
                        }
                        Text(
                            text = "${group.emoji} ${group.count}",
                            style = MaterialTheme.typography.bodyMedium,
                            color = tint,
                            modifier = Modifier
                                .border(1.dp, tint.copy(alpha = 0.5f), CircleShape)
                                .clickable {
                                    haptics.play(TactileAction.TOGGLE_REACTION)
                                    scope.launch {
                                        session.react(message, chat.threadId, group.emoji)
                                    }
                                }
                                .padding(horizontal = 10.dp, vertical = 3.dp),
                        )
                    }
                }
            }

            // Versions are a bot idea: a room has no branch to switch (§12).
            if (versions.size > 1 && versionIndex >= 0 && bot != null) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val busy = bot.busy == true
                    TouchTarget(
                        onClick = {
                            scope.launch {
                                session.switchVersion(versions[versionIndex - 1], bot)
                            }
                        },
                        enabled = versionIndex > 0 && !busy,
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                            contentDescription = lang.pick(en = "Previous version", zh = "上一版本"),
                            tint = if (versionIndex == 0 || busy) {
                                secondaryTint.copy(alpha = 0.4f)
                            } else {
                                secondaryTint
                            },
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    Text(
                        text = lang.pick(
                            en = "${versionIndex + 1} of ${versions.size}",
                            zh = "${versionIndex + 1} / ${versions.size}",
                        ),
                        style = MaterialTheme.typography.labelMedium,
                        color = secondaryTint,
                    )
                    TouchTarget(
                        onClick = {
                            scope.launch {
                                session.switchVersion(versions[versionIndex + 1], bot)
                            }
                        },
                        enabled = versionIndex + 1 < versions.size && !busy,
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = lang.pick(en = "Next version", zh = "下一版本"),
                            tint = if (versionIndex + 1 >= versions.size || busy) {
                                secondaryTint.copy(alpha = 0.4f)
                            } else {
                                secondaryTint
                            },
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }
            }
        }

        if (dimmed) {
            val lang = LocalAppStrings.current.lang
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .clickable(
                        interactionSource = dimInteraction,
                        indication = null,
                        onClick = onEndSelecting,
                    )
                    .semantics {
                        contentDescription = lang.pick(en = "End selection", zh = "结束选择")
                    },
            )
        }

        if (menuOpen) {
            val lang = LocalAppStrings.current.lang
            val copyableText = MessageActions.copyableText(message)
            val editableText = MessageActions.editableText(message)
            val canShowEdit = editableText != null && bot != null && !isPendingEdit
            val hasActions = copyableText != null || canShowEdit

            Dialog(
                onDismissRequest = { menuOpen = false },
                properties = DialogProperties(
                    usePlatformDefaultWidth = false,
                    decorFitsSystemWindows = false,
                ),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.45f))
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                        ) { menuOpen = false }
                        .padding(horizontal = 20.dp, vertical = 32.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .widthIn(max = 420.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        if (!isPendingEdit && peer == null) {
                            Surface(
                                shape = CircleShape,
                                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                                shadowElevation = 8.dp,
                                modifier = Modifier.clickable(
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null,
                                ) {},
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Reactions.CHOICES.forEach { emoji ->
                                        Text(
                                            text = emoji,
                                            style = MaterialTheme.typography.titleLarge,
                                            modifier = Modifier
                                                .clip(CircleShape)
                                                .clickable {
                                                    menuOpen = false
                                                    haptics.play(TactileAction.TOGGLE_REACTION)
                                                    scope.launch { session.react(message, chat.threadId, emoji) }
                                                }
                                                .padding(8.dp),
                                        )
                                    }
                                }
                            }
                        }

                        Surface(
                            shape = RoundedCornerShape(20.dp),
                            color = MaterialTheme.colorScheme.surfaceContainerHighest,
                            shadowElevation = 8.dp,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 260.dp)
                                .clickable(
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null,
                                ) {},
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .verticalScroll(rememberScrollState())
                                    .padding(14.dp),
                                contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart,
                            ) {
                                MessageContent(
                                    chat = chat,
                                    message = message,
                                    endsRun = endsRun,
                                    haptics = haptics,
                                    openLink = null,
                                    openAttachment = null,
                                    openThread = null,
                                )
                            }
                        }

                        if (hasActions) {
                            Surface(
                                shape = RoundedCornerShape(20.dp),
                                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                                shadowElevation = 8.dp,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.fillMaxWidth()) {
                                    if (copyableText != null) {
                                        MessageOverlayActionRow(
                                            label = lang.pick(en = "Reply", zh = "回复"),
                                            leadingIcon = {
                                                Icon(
                                                    painter = painterResource(R.drawable.ic_reply),
                                                    contentDescription = null,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                            },
                                            onClick = {
                                                menuOpen = false
                                                onReply(message)
                                            },
                                        )
                                        HorizontalDivider(
                                            color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                                        )
                                        MessageOverlayActionRow(
                                            label = lang.pick(en = "Copy", zh = "复制"),
                                            leadingIcon = {
                                                Icon(
                                                    painter = painterResource(R.drawable.ic_content_copy),
                                                    contentDescription = null,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                            },
                                            onClick = {
                                                menuOpen = false
                                                scope.launch {
                                                    clipboard.setClipEntry(
                                                        ClipEntry(ClipData.newPlainText(MESSAGE_CLIP_LABEL, copyableText)),
                                                    )
                                                }
                                            },
                                        )
                                        HorizontalDivider(
                                            color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                                        )
                                        MessageOverlayActionRow(
                                            label = lang.pick(en = "Select text", zh = "选择文本"),
                                            leadingIcon = {
                                                Icon(
                                                    painter = painterResource(R.drawable.ic_select_all),
                                                    contentDescription = null,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                            },
                                            onClick = {
                                                menuOpen = false
                                                onStartSelecting(message.id)
                                            },
                                        )
                                    }
                                    if (canShowEdit) {
                                        if (copyableText != null) {
                                            HorizontalDivider(
                                                color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                                            )
                                        }
                                        val editEnabled = bot.busy != true && editPending == null
                                        MessageOverlayActionRow(
                                            label = lang.pick(en = "Edit and retry", zh = "编辑并重试"),
                                            enabled = editEnabled,
                                            leadingIcon = {
                                                Icon(
                                                    imageVector = Icons.Filled.Edit,
                                                    contentDescription = null,
                                                    modifier = Modifier.size(20.dp),
                                                )
                                            },
                                            onClick = {
                                                menuOpen = false
                                                editText = editableText
                                                editing = true
                                            },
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

    if (editing && bot != null) {
        AlertDialog(
            onDismissRequest = { editing = false },
            title = { Text(LocalAppStrings.current.lang.pick(en = "Edit and retry", zh = "编辑并重试")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(LocalAppStrings.current.lang.pick(en = "This creates a new version and continues from there.", zh = "这会创建一个新版本，并从这里继续。"), style = MaterialTheme.typography.bodyMedium)
                    OutlinedTextField(
                        value = editText,
                        onValueChange = { editText = it },
                        label = { Text(LocalAppStrings.current.lang.pick(en = "Message", zh = "消息")) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    // `bot` is re-read from the collected state on every frame,
                    // so a bot that starts running while this dialog is open
                    // disables Send rather than sending an edit the harness will
                    // refuse with 409.
                    enabled = bot.busy != true && editText.isNotBlank(),
                    onClick = {
                        val text = editText.trim()
                        editing = false
                        if (text.isEmpty()) return@TextButton
                        scope.launch { session.edit(message, bot, text) }
                    },
                ) { Text(LocalAppStrings.current.lang.pick(en = "Send", zh = "发送")) }
            },
            dismissButton = {
                TextButton(onClick = { editing = false }) { Text(LocalAppStrings.current.cancel) }
            },
        )
    }
}

/**
 * The sender header of a peer-ask / incident-report line, always shown: a 20 dp
 * face, the bot's name, and `· <action label>` (PC `Ya`). The bot is looked up
 * by `botId` (then by name) in the fleet; an unknown sender keeps the desktop's
 * `"blue"` mascot and the secondary name tint.
 */
@Composable
private fun PeerSenderHeader(peer: PeerMessageContent, bots: List<Bot>) {
    val lang = LocalAppStrings.current.lang
    val senderBot = remember(bots, peer.botId, peer.name) {
        bots.firstOrNull { it.id.isNotEmpty() && it.id == peer.botId }
            ?: bots.firstOrNull { it.name == peer.name }
    }
    val nameTint = senderBot?.let { Color(MausPalette.argb(it.color)) } ?: secondaryTint
    Row(
        modifier = Modifier.padding(start = 2.dp, top = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (senderBot != null) {
            BotAvatar(bot = senderBot, size = 20.dp, animated = false)
        } else {
            // PC falls back to the blue mascot when the sender is not in the fleet.
            MausAvatar(color = "blue", size = 20.dp, animated = false)
        }
        Text(
            text = "${peer.name} · ${PeerMessageContent.actionLabel(peer.delivery, lang)}",
            style = MaterialTheme.typography.labelLarge.copy(
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            ),
            color = nameTint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * A compact-by-default peer message: the desktop's rounded chip (`Ka`) with a
 * chevron and a one-line preview of the body. Tapping opens the full message.
 */
@Composable
private fun PeerCompactChip(peer: PeerMessageContent, lang: UiLanguage, onExpand: () -> Unit) {
    val showFullLabel = lang.pick(en = "Show full message", zh = "显示完整消息")
    val preview = remember(peer.body, lang) { PeerMessageContent.compactPreview(peer.body, lang) }
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .clickable(role = Role.Button, onClick = onExpand)
            .semantics { contentDescription = showFullLabel }
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(
            imageVector = Icons.Filled.KeyboardArrowDown,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
        Text(
            text = preview,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Body text is selectable only while this message is the selection target. */
@Composable
private fun SelectableBody(enabled: Boolean, content: @Composable () -> Unit) {
    if (enabled) SelectionContainer { content() } else content()
}

@Composable
private fun MessageOverlayActionRow(
    label: String,
    leadingIcon: @Composable () -> Unit,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.45f)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        leadingIcon()
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun MessageContent(
    chat: Chat,
    message: Message,
    endsRun: Boolean,
    haptics: Haptics,
    openLink: ((String, Message) -> Unit)?,
    openAttachment: ((DisplayedMessageAttachment, Message, DownloadedFile?) -> Unit)?,
    openThread: ((ThreadRef) -> Unit)?,
    /** True only for the message whose body may be selected in place. */
    textSelectable: Boolean = false,
) {
    // Bubbles and approval cards draw their own primary frame. Everything else
    // gets one here so the selection target is still obvious.
    val selfFramed = when (message.kind) {
        Message.Kind.TEXT, Message.Kind.UNKNOWN -> true
        Message.Kind.WIDGET -> message.widget == null
        Message.Kind.OPTIONS -> !QuestionCardRules.drawsQuestionCard(message)
        Message.Kind.SECRET -> !SecretCardPolicy.drawsSecretCard(message)
        Message.Kind.SIGNIN -> !RequestCardPolicy.drawsSignIn(message)
        Message.Kind.CONNECTOR -> !RequestCardPolicy.drawsConnector(message)
        else -> false
    }
    Box(
        modifier = if (textSelectable && !selfFramed) {
            Modifier.border(2.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(18.dp))
        } else {
            Modifier
        },
    ) {
    when (message.kind) {
        Message.Kind.TEXT -> TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
        // A structured ask draws its own card: its answers are the model's
        // questions, not an allow/deny a tap could stand for.
        Message.Kind.OPTIONS -> if (QuestionCardRules.drawsQuestionCard(message)) {
            QuestionCardView(chat, message, haptics, textSelectable)
        } else {
            CardView(chat, message, haptics, textSelectable)
        }
        Message.Kind.ACTIVITY -> {
            val cause = message.failedTurnCause
            if (cause != null) FailedTurnRow(cause, textSelectable) else ActivityChip(message, chat.threadId, openThread)
            (message.generatedImages + message.attachedFiles).forEach { SharedAttachmentView(chat.threadId, message, it, openAttachment) }
            // Claude Code too old for the model: offer the update on the
            // engine this bot's thread runs on. Rooms have no single engine.
            val claudeInstance = (chat as? Chat.BotChat)?.bot
                ?.let { it.forTask(chat.threadId) ?: it }
                ?.modelSelection?.instanceId
            if (message.tool?.claudeUpdate == true && claudeInstance != null) {
                ClaudeUpdateCard(messageId = message.id, instanceId = claudeInstance)
            }
        }
        Message.Kind.COMPACTION -> ReceiptChip(
            label = message.compaction?.chipText ?: message.text.orEmpty(),
            detail = message.compaction?.summary ?: message.text.orEmpty(),
            textSelectable = textSelectable,
        )
        Message.Kind.SCREEN -> ScreenShot(chat.threadId, message)
        // A server-authored interactive widget draws its own card. Taps that
        // carry a server action go through Session.submitWidgetAction; the
        // client-only ones (open_url / open_thread) run locally, reusing the
        // same openLink / openThread path the bubbles and chips use.
        Message.Kind.WIDGET -> {
            val widget = message.widget
            if (widget != null) {
                val session = LocalCompanion.current.session
                val offlineMsg = LocalAppStrings.current.lang.pick(en = "This computer is offline.", zh = "这台电脑已离线。")
                val botId = (chat as? Chat.BotChat)?.bot?.id
                WidgetCardView(
                    messageId = message.id,
                    widget = widget,
                    viewOnly = botId == null,
                    onAction = { ref, values, other ->
                        val target = botId
                            ?: return@WidgetCardView Result.failure(IllegalStateException(offlineMsg))
                        session.submitWidgetAction(target, chat.threadId, message.id, ref, widget.rev, values, other)
                    },
                    openLink = { url -> openLink?.invoke(url, message) },
                    openThread = { threadId ->
                        openThread?.invoke(ThreadRef(botId = botId.orEmpty(), threadId = threadId))
                    },
                )
            } else if (!message.text.isNullOrEmpty()) {
                TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
            }
        }
        // Turn-audit chip (tool list + reply preview). Desktop shows it only
        // behind a "show tool calls" setting Android doesn't have; hide it.
        Message.Kind.DIGEST -> {}
        Message.Kind.SECRET -> if (SecretCardPolicy.drawsSecretCard(message)) {
            SecretCardView(
                chat = chat,
                message = message,
                openLink = openLink,
                textSelectable = textSelectable,
            )
        } else if (!message.text.isNullOrEmpty()) {
            TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
        }
        Message.Kind.SIGNIN -> if (RequestCardPolicy.drawsSignIn(message)) {
            SignInCardView(chat, message, textSelectable)
        } else if (!message.text.isNullOrEmpty()) {
            TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
        }
        Message.Kind.CONNECTOR -> if (RequestCardPolicy.drawsConnector(message)) {
            ConnectorCardView(chat, message, textSelectable)
        } else if (!message.text.isNullOrEmpty()) {
            TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
        }
        // A message kind from a newer computer. Almost everything the harness
        // sends carries `text`, so showing it is usually the whole message and
        // always better than a gap in the transcript. When there is nothing to
        // show, show nothing — a placeholder saying "unsupported" is a worse gap
        // than the gap.
        Message.Kind.UNKNOWN -> if (!message.text.isNullOrEmpty()) {
            TextBubble(chat.threadId, message, endsRun, openLink, openAttachment, textSelectable)
        }
    }
    }
}

@Composable
private fun TextBubble(
    threadId: String,
    message: Message,
    endsRun: Boolean,
    openLink: ((String, Message) -> Unit)?,
    openAttachment: ((DisplayedMessageAttachment, Message, DownloadedFile?) -> Unit)?,
    textSelectable: Boolean,
) {
    // Peer-ask / incident-report lines arrive as role USER but render as another
    // bot's message: leading side, non-user surface, collapsible body.
    val mine = message.isUserAuthored
    val lang = LocalAppStrings.current.lang
    val isCancelled = message.aborted == true || message.cancelled == true
    // A bot line with no words, no attachments and nothing to mark as cancelled has nothing to put in a bubble.
    if (!mine && !isCancelled && message.text.isNullOrBlank() &&
        message.voiceNotes.isEmpty() && message.generatedImages.isEmpty() && message.attachedFiles.isEmpty()
    ) return
    val cancelledDecoration = if (isCancelled) TextDecoration.LineThrough else null
    val cancelledAlpha = if (isCancelled) 0.65f else 1f
    val tail = TranscriptLayout.tail(message, endsRun)
    val peer = remember(message.id, message.role, message.kind, message.text, message.peerAsk) {
        message.peerAskContent
    }
    var peerExpanded by remember(message.id, peer) { mutableStateOf(false) }
    val peerCompact = peer != null && PeerMessageContent.isCompactDefault(peer.body)
    // The compact chip supplies its own rounded surface; the bubble frame is for the full body.
    val peerChip = peer != null && peerCompact && !peerExpanded
    // A reply that is *entirely* a patch or a table is drawn as one. The gate is
    // in `:core` and it is strict: anything with a sentence in it stays a
    // paragraph, because a card around a paragraph hides the paragraph.
    val card = remember(message.id, message.role, message.text, peer) {
        if (peer != null) null else TranscriptCards.of(message)
    }
    // Shared attachments are protocol tags in stored user text. They are not
    // prose, and a server-controlled path must never be presented as a link.
    val attached = remember(message.id, message.text) { AttachedMessageContent.parse(message.text.orEmpty()) }
    val webhook = remember(message) { message.webhookContent }
    // A card brings its own surface, so it drops the bubble — and with it the
    // tail, which is a bubble's chin and not a card's.
    val bubble = card == null && !peerChip
    ConversationBubble(mine, bubble, textSelectable) {
        // Sender avatar + name are rendered above the bubble by MessageRow
        // when showSenderHeader is active (matching PC ChatView/GroupView).
        // Voice notes sit above the attachment gallery, as they do on the
        // desktop transcript: the note is the message, not an appendix to it.
        message.voiceNotes.forEach { note ->
            VoiceNoteAttachmentView(threadId, message, note)
        }
        message.generatedImages.forEach { attachment ->
            SharedAttachmentView(threadId, message, attachment, openAttachment)
        }
        // Bot-attached files (`attach_file`) render as file cards. User
        // lines carry their attachments in legacy `<attached-file>` tags
        // inside `attached` below, so only bots get the structured kind.
        if (!mine) {
            message.attachedFiles.forEach { attachment ->
                SharedAttachmentView(threadId, message, attachment, openAttachment)
            }
        }
        // Bots get markdown, you do not — the same split the desktop makes.
        // Markdown you did not intend is worse than markdown you did: a
        // message about `**` should show the asterisks.
        // The body is selectable only while this message is the selection
        // target. The live bubble below is deliberately left out: selecting
        // text that is still growing fights the reader.
        if (mine && message.steered == true) {
            Text(
                text = lang.pick(en = "Sent mid-turn", zh = "中途发送"),
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Medium,
                ),
                color = BubbleColor.mineText.copy(alpha = 0.9f),
                modifier = Modifier
                    .background(
                        BubbleColor.mineText.copy(alpha = 0.16f),
                        RoundedCornerShape(6.dp),
                    )
                    .padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }
        when (card) {
            is TranscriptCard.Diff -> DiffCard(card, lang = lang)
            is TranscriptCard.Table -> MarkdownTableBlock(
                headers = card.headers,
                rows = card.rows,
                muted = secondaryTint,
                openLink = openLink?.let { open -> { url -> open(url, message) } },
            )
            null -> if (peer != null) {
                if (peerChip) {
                    PeerCompactChip(
                        peer = peer,
                        lang = lang,
                        onExpand = { peerExpanded = true },
                    )
                } else {
                    // Full body on the non-user bubble surface, markdown like any bot reply.
                    SelectableBody(textSelectable) {
                        MarkdownText(
                            source = peer.body,
                            openLink = openLink?.let { open -> { url -> open(url, message) } },
                            textDecoration = cancelledDecoration,
                            modifier = Modifier.alpha(cancelledAlpha),
                        )
                    }
                }
            } else if (webhook != null) {
                WebhookMessageBody(webhook, selectable = textSelectable)
            } else if (mine) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    attached.attachments.forEach { attachment ->
                        SharedAttachmentView(
                            threadId = threadId,
                            message = message,
                            attachment = attachment,
                            onOpen = openAttachment,
                        )
                    }
                    if (attached.text.isNotEmpty()) {
                        val (quoteSnippet, bodyText) = remember(attached.text) { splitMineReplyQuote(attached.text) }
                        if (quoteSnippet != null) {
                            Row(
                                modifier = Modifier
                                    .height(IntrinsicSize.Min)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(BubbleColor.mineText.copy(alpha = 0.12f))
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .width(2.5.dp)
                                        .fillMaxHeight()
                                        .background(BubbleColor.mineText.copy(alpha = 0.55f), RoundedCornerShape(2.dp)),
                                )
                                Text(
                                    text = quoteSnippet,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = BubbleColor.mineText.copy(alpha = 0.85f * cancelledAlpha),
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                        if (bodyText.isNotEmpty()) {
                            SelectableBody(textSelectable) {
                                UserBubbleText(bodyText, cancelledDecoration, cancelledAlpha)
                            }
                        }
                    }
                }
            } else {
                // An attachment-only reply has no body to draw; skipping
                // the empty markdown column also drops its extra spacing.
                val attachmentOnly = message.text.orEmpty().isEmpty() && (
                    message.voiceNotes.isNotEmpty() ||
                        message.generatedImages.isNotEmpty() ||
                        message.attachedFiles.isNotEmpty()
                    )
                if (!attachmentOnly) {
                    SelectableBody(textSelectable) {
                        MarkdownText(
                            source = message.text.orEmpty(),
                            openLink = openLink?.let { open -> { url -> open(url, message) } },
                            textDecoration = cancelledDecoration,
                            modifier = Modifier.alpha(cancelledAlpha),
                        )
                    }
                }
            }
        }
        if (peer != null && peerCompact && !peerChip) {
            // Collapsible peer bodies offer the desktop's "Show less" way back to the chip.
            TextButton(onClick = { peerExpanded = false }) {
                Text(
                    text = lang.pick(en = "Show less", zh = "收起"),
                    style = MaterialTheme.typography.labelLarge,
                    color = secondaryTint,
                )
            }
        }
        if (isCancelled) {
            Text(
                text = lang.pick(en = "Cancelled", zh = "已取消"),
                style = MaterialTheme.typography.labelSmall,
                color = if (mine) BubbleColor.mineText.copy(alpha = 0.72f) else secondaryTint,
            )
        }
    }
}

@Composable
internal fun UserBubbleText(bodyText: String, cancelledDecoration: TextDecoration? = null, cancelledAlpha: Float = 1f) {
    val chatFontSize = LocalChatFontSize.current
    Text(
        text = bodyText,
        style = MaterialTheme.typography.bodyLarge.copy(
            fontSize = chatFontSize.fontSp.sp,
            lineHeight = chatFontSize.lineHeightSp.sp,
            textDecoration = cancelledDecoration,
        ),
        color = BubbleColor.mineText.copy(alpha = cancelledAlpha),
    )
}

@Composable
internal fun ConversationBubble(
    mine: Boolean,
    bubble: Boolean = true,
    textSelectable: Boolean = false,
    content: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Bottom,
    ) {
        // iOS spaces the far side with `Spacer(minLength:)`; a non-filling weight
        // lets the bubble shrink to its text while never crossing that gutter.
        if (mine) Spacer(Modifier.width(44.dp))
        Column(
            modifier = Modifier
                .weight(1f, fill = false)
                .widthIn(max = LocalChatContentMaxWidth.current)
                .testTag("message-bubble")
                // The frame sits outside the fill so it traces the bubble, not the padding.
                .then(
                    if (textSelectable) {
                        Modifier.border(2.dp, MaterialTheme.colorScheme.primary, MessageShape)
                    } else {
                        Modifier
                    },
                )
                // Room for the tail below, so the next row does not sit on it.
                .then(
                    if (bubble) {
                        Modifier
                            .background(
                                if (mine) BubbleColor.mine else BubbleColor.theirs,
                                MessageShape,
                            )
                            .padding(horizontal = 14.dp, vertical = 11.dp)
                    } else {
                        Modifier
                    },
                ),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            content = { content() },
        )
        if (!mine && bubble) Spacer(Modifier.width(12.dp))
    }
}

@Composable
private fun SharedAttachmentView(
    threadId: String,
    message: Message,
    attachment: DisplayedMessageAttachment,
    onOpen: ((DisplayedMessageAttachment, Message, DownloadedFile?) -> Unit)?,
) {
    if (attachment.kind == DisplayedMessageAttachment.Kind.IMAGE) {
        SharedImageAttachment(threadId, message, attachment, onOpen)
        return
    }
    val foreground = if (message.isUserAuthored) BubbleColor.mineText else MaterialTheme.colorScheme.onSurface
    val lang = LocalAppStrings.current.lang
    Row(
        modifier = Modifier
            .widthIn(max = 360.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(foreground.copy(alpha = 0.10f))
            .clickable(enabled = onOpen != null, role = Role.Button) {
                onOpen?.invoke(attachment, message, null)
            }
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .semantics {
                contentDescription = lang.pick(
                    en = "File attachment: ${attachment.name}. Tap to preview.",
                    zh = "文件附件：${attachment.name}。点按预览。",
                )
            },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(LocalAppStrings.current.lang.pick(en = "FILE", zh = "文件"), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = foreground.copy(alpha = 0.68f))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                attachment.name,
                style = MaterialTheme.typography.titleSmall,
                color = foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(LocalAppStrings.current.lang.pick(en = "Tap to preview", zh = "点按预览"), style = MaterialTheme.typography.bodySmall, color = foreground.copy(alpha = 0.68f))
        }
    }
}

private sealed interface RemoteImageState {
    data object Loading : RemoteImageState
    data class Ready(val file: DownloadedFile, val image: ImageBitmap) : RemoteImageState
    data class Failed(val canOpenOutside: Boolean) : RemoteImageState
}

@Composable
private fun SharedImageAttachment(
    threadId: String,
    message: Message,
    attachment: DisplayedMessageAttachment,
    onOpen: ((DisplayedMessageAttachment, Message, DownloadedFile?) -> Unit)?,
    modifier: Modifier = Modifier.widthIn(max = 360.dp),
    caption: String? = attachment.name,
) {
    val session = LocalCompanion.current.session
    RemoteImage(
        source = Triple(threadId, message.id, attachment.path),
        name = attachment.name,
        foreground = if (message.isUserAuthored) BubbleColor.mineText else MaterialTheme.colorScheme.onSurface,
        load = { allowOutside ->
            session.downloadFile(threadId, message.id, attachment.path, cacheResult = true, allowOutside = allowOutside)
        },
        onOpen = onOpen?.let { open -> { file -> open(attachment, message, file) } },
        modifier = modifier,
        caption = caption,
    )
}

/** Pictures side by side on one row that scrolls sideways; the ones off screen are not fetched. */
@Composable
internal fun <T : Any> ImageStrip(images: List<T>, cell: @Composable (T, Modifier) -> Unit) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.testTag("image-strip")) {
        items(images) { cell(it, Modifier.width(132.dp)) }
    }
}

/** One picture fetched from the computer. A new [source] starts the request over. */
@Composable
internal fun RemoteImage(
    source: Any,
    name: String,
    foreground: Color,
    load: suspend (allowOutside: Boolean) -> Result<DownloadedFile>,
    onOpen: ((DownloadedFile) -> Unit)?,
    modifier: Modifier = Modifier,
    caption: String? = null,
) {
    var attempt by remember(source) { mutableStateOf(0) }
    var allowOutside by remember(source) { mutableStateOf(false) }
    var state by remember(source) { mutableStateOf<RemoteImageState>(RemoteImageState.Loading) }
    LaunchedEffect(source, attempt) {
        state = RemoteImageState.Loading
        val loaded = load(allowOutside)
        val file = loaded.getOrNull()
        val bitmap = file?.let {
            withContext(Dispatchers.Default) { decodeAttachmentImage(it.data, AttachmentImageRules.THUMBNAIL_EDGE) }
        }
        if (bitmap == null) {
            state = RemoteImageState.Failed((loaded.exceptionOrNull() as? APIError.Status)?.canOpenOutside == true)
            return@LaunchedEffect
        }
        state = RemoteImageState.Ready(file, bitmap)
        if (allowOutside) onOpen?.invoke(file)
    }

    val ready = state as? RemoteImageState.Ready
    val lang = LocalAppStrings.current.lang
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(foreground.copy(alpha = 0.10f))
            .clickable(enabled = ready != null && onOpen != null, role = Role.Button) {
                ready?.let { onOpen?.invoke(it.file) }
            }
            .semantics {
                contentDescription = lang.pick(
                    en = "Image attachment: $name. Tap to preview.",
                    zh = "图片附件：$name。点按预览。",
                )
            },
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(4f / 3f),
            contentAlignment = Alignment.Center,
        ) {
            when (val current = state) {
                RemoteImageState.Loading ->
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), color = foreground, strokeWidth = 2.dp)
                is RemoteImageState.Failed -> if (current.canOpenOutside) {
                    AttachmentLoadFailure(
                        label = lang.pick(en = "Outside this chat's folder", zh = "不在对话文件夹里"),
                        action = openAnywayLabel(lang),
                        foreground = foreground,
                        onRetry = {
                            allowOutside = true
                            attempt += 1
                        },
                    )
                } else {
                    AttachmentLoadFailure(
                        label = lang.pick(en = "Image unavailable", zh = "图片不可用"),
                        foreground = foreground,
                        onRetry = { attempt += 1 },
                    )
                }
                is RemoteImageState.Ready -> Image(
                    bitmap = current.image,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxWidth().aspectRatio(4f / 3f),
                )
            }
        }
        if (caption != null) {
            Text(
                caption,
                style = MaterialTheme.typography.labelLarge,
                color = foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            )
        }
    }
}

/** The linked images a reader has not already been sent as pictures, by the same name, in this turn. */
internal fun linkedImagesNotSent(paths: List<String>, message: Message, thread: List<Message>): List<DisplayedMessageAttachment> {
    val sent = (thread.filter { message.turnId != null && it.turnId == message.turnId } + message)
        .flatMap { it.attachments.orEmpty() }
        .filter { it.kind == "image" }
        .flatMap { listOfNotNull(it.name, it.path?.let(Spaces::leafName)) }
        .map { it.lowercase() }
        .toSet()
    return paths.map { DisplayedMessageAttachment(DisplayedMessageAttachment.Kind.IMAGE, Spaces.leafName(it), it) }
        .filter { it.name.lowercase() !in sent }
}

internal fun openAnywayLabel(lang: UiLanguage): String = lang.pick(en = "Open anyway", zh = "仍然打开")

@Composable
private fun AttachmentLoadFailure(
    label: String,
    foreground: Color = BubbleColor.mineText,
    action: String = LocalAppStrings.current.retryLabel,
    onRetry: () -> Unit,
) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Icon(
            imageVector = Icons.Filled.Warning,
            contentDescription = null,
            tint = foreground.copy(alpha = 0.70f),
            modifier = Modifier.size(20.dp),
        )
        Text(label, style = MaterialTheme.typography.bodyMedium, color = foreground.copy(alpha = 0.80f))
        TextButton(onClick = onRetry) { Text(action, color = foreground) }
    }
}

/** Where the bubble's clip bytes are: fetched on first play, then kept for replay. */
private sealed interface VoiceNoteClipState {
    data object NotLoaded : VoiceNoteClipState
    data object Loading : VoiceNoteClipState
    data class Ready(val data: ByteArray) : VoiceNoteClipState
    data object Failed : VoiceNoteClipState
}

/** The desktop bubble's clock: m:ss, and 0:00 for anything not yet audible. */
private fun voiceNoteClock(ms: Long): String {
    if (ms <= 0) return "0:00"
    val wholeSeconds = ms / 1000
    return (wholeSeconds / 60).toString() + ":" + (wholeSeconds % 60).toString().padStart(2, '0')
}

/**
 * One voice note in the transcript, matching the desktop VoiceNoteBubble:
 * a play button, a scrub bar, and the clip's length. Playback is app-scoped
 * (CompanionEnvironment.voiceNotes), so a note keeps playing while its row
 * scrolls away, and the one-voice rule rides the same audio-focus gate the
 * TTS preview uses: starting a note (or a preview) pauses any other voice
 * rather than talking over it. The clip's bytes are fetched through the same
 * authenticated file route as image thumbnails, but only on first play — a
 * note nobody opens costs no request, and a replay never refetches.
 */
@Composable
private fun VoiceNoteAttachmentView(
    threadId: String,
    message: Message,
    note: DisplayedMessageAttachment,
) {
    val foreground = if (message.isUserAuthored) BubbleColor.mineText else MaterialTheme.colorScheme.onSurface
    val session = LocalCompanion.current.session
    val player = LocalCompanion.current.voiceNotes
    val scope = rememberCoroutineScope()
    val key = remember(message.id, note.path) { message.id + ":" + note.path }
    var clip by remember(message.id, note.path) { mutableStateOf<VoiceNoteClipState>(VoiceNoteClipState.NotLoaded) }
    // The scrub position while the slider is held; null when it tracks playback.
    var scrub by remember(key) { mutableStateOf<Float?>(null) }

    fun startPlayback(data: ByteArray) {
        if (player.play(key, data) != null) clip = VoiceNoteClipState.Failed
    }

    fun loadAndPlay() {
        clip = VoiceNoteClipState.Loading
        scope.launch {
            val downloaded = session.downloadFile(threadId, message.id, note.path, cacheResult = true).getOrNull()
            if (downloaded == null) {
                clip = VoiceNoteClipState.Failed
            } else {
                clip = VoiceNoteClipState.Ready(downloaded.data)
                startPlayback(downloaded.data)
            }
        }
    }

    val active = player.playback.collectAsStateWithLifecycle().value?.takeIf { it.key == key }
    val playing = active?.playing == true
    val lang = LocalAppStrings.current.lang

    // Late engine failures park the clip; the bubble's retry row is its UI.
    LaunchedEffect(key) {
        player.playbackErrors.collectLatest {
            if (it.key == key) clip = VoiceNoteClipState.Failed
        }
    }
    // Pull the engine's position while it plays; the clock reads it back.
    LaunchedEffect(key, playing) {
        while (playing) {
            player.refresh()
            delay(200)
        }
    }

    if (clip is VoiceNoteClipState.Failed) {
        AttachmentLoadFailure(
            label = lang.pick(en = "Voice note unavailable", zh = "语音消息不可用"),
            foreground = foreground,
            onRetry = ::loadAndPlay,
        )
        return
    }

    // The wire's estimate until the engine loads metadata, then the real length.
    val durationMs = active?.durationMs ?: note.durationMs?.toLong()?.takeIf { it > 0 }
    val durationSeconds = durationMs?.let { it / 1000f } ?: 0f
    val positionMs = scrub?.toLong() ?: (active?.positionMs ?: 0L)

    Row(
        modifier = Modifier
            .widthIn(max = 360.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(foreground.copy(alpha = 0.10f))
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The disc is 28 dp; the button around it is the 48 dp a thumb needs.
        Box(
            modifier = Modifier
                .size(MIN_TOUCH_TARGET)
                .clickable(role = Role.Button) {
                    when {
                        playing -> player.pause()
                        clip is VoiceNoteClipState.Loading -> Unit
                        active != null && player.resumable(key) ->
                            if (player.resume() != null) clip = VoiceNoteClipState.Failed
                        clip is VoiceNoteClipState.Ready ->
                            startPlayback((clip as VoiceNoteClipState.Ready).data)
                        else -> loadAndPlay()
                    }
                }
                .semantics {
                    contentDescription = if (playing) {
                        lang.pick(en = "Pause voice note", zh = "暂停语音消息")
                    } else {
                        lang.pick(en = "Play voice note", zh = "播放语音消息")
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) {
                when {
                    clip is VoiceNoteClipState.Loading && active == null ->
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary,
                        )
                    playing -> VoiceNotePauseGlyph(MaterialTheme.colorScheme.onPrimary)
                    else -> Icon(
                        imageVector = Icons.Filled.PlayArrow,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
        Slider(
            // The slider works in seconds; without an explicit range Compose clamps
            // it to 0f..1f and scrubs can only land inside the first second.
            value = if (durationSeconds > 0f) (positionMs / 1000f).coerceIn(0f, durationSeconds) else 0f,
            valueRange = if (durationSeconds > 0f) 0f..durationSeconds else 0f..1f,
            onValueChange = { scrub = it * 1000f },
            onValueChangeFinished = {
                val target = scrub
                scrub = null
                if (target != null && active != null) player.seek(key, target.toLong())
            },
            // Like the desktop range input: no scrubbing until the length is known.
            enabled = active != null && durationMs != null,
            modifier = Modifier
                .weight(1f)
                .semantics { contentDescription = lang.pick(en = "Seek voice note", zh = "拖动语音进度") },
        )
        Text(
            voiceNoteClock(positionMs) + " / " + (durationMs?.let(::voiceNoteClock) ?: "--:--"),
            style = MaterialTheme.typography.labelSmall,
            color = foreground.copy(alpha = 0.80f),
        )
    }
}

/** The pause glyph the core icon set does not carry, drawn at the button's scale. */
@Composable
private fun VoiceNotePauseGlyph(color: Color) {
    Canvas(modifier = Modifier.size(14.dp)) {
        val bar = size.width / 5f
        val gap = size.width / 5f
        drawRoundRect(
            color = color,
            topLeft = Offset.Zero,
            size = Size(bar, size.height),
            cornerRadius = CornerRadius(bar / 2f),
        )
        drawRoundRect(
            color = color,
            topLeft = Offset(bar + gap, 0f),
            size = Size(bar, size.height),
            cornerRadius = CornerRadius(bar / 2f),
        )
    }
}

/**
 * A tool the bot ran, and what became of it — the status half of
 * `ios/App/Cards/SkillExecutionReceiptView.swift`.
 *
 * Deliberately quiet: these are the bulk of a busy transcript and they are
 * context, not content. So the receipt is a dot and a name, and the badge word
 * appears only for the two states worth a glance ([ActivityReceipt.showsLabel]).
 * A row that failed keeps the warning glyph it already had, so failure is a
 * shape and not only a colour — and the whole row reads as one sentence to a
 * screen reader whichever state it is in.
 *
 * Tapping opens the step's input and output in [ToolDetailSheet], except a
 * chip that names a thread it opened, which is the link to that thread.
 */
@Composable
private fun ActivityChip(
    message: Message,
    threadId: String,
    openThread: ((ThreadRef) -> Unit)? = null,
) {
    val tool = message.tool ?: return
    val threadRef = message.threadRef
    var showingDetail by remember(message.id) { mutableStateOf(false) }
    val status = ActivityReceipt.status(tool.ok)
    val tint = when (status) {
        ActivityStatus.RUNNING -> MaterialTheme.colorScheme.tertiary
        ActivityStatus.SUCCESS -> secondaryTint
        ActivityStatus.ERROR -> MaterialTheme.colorScheme.error
    }
    val haptics = rememberHaptics()
    val linked = if (threadRef != null && openThread != null) {
        Modifier
            .heightIn(min = MIN_TOUCH_TARGET)
            .clickable(role = Role.Button) {
                haptics.play(TactileAction.OPEN_THREAD_CHIP)
                openThread(threadRef)
            }
    } else {
        Modifier
            .heightIn(min = MIN_TOUCH_TARGET)
            .clickable(role = Role.Button) { showingDetail = true }
    }
    if (showingDetail) ToolDetailSheet(threadId, message) { showingDetail = false }
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    Row(
        modifier = Modifier
            .padding(start = 4.dp)
            .then(linked)
            .semantics(mergeDescendants = true) {
                contentDescription = ActivityReceipt.announcement(tool.name, status, lang)
            },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (status == ActivityStatus.ERROR) {
            Icon(
                imageVector = Icons.Filled.Warning,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(14.dp),
            )
        } else {
            Box(
                modifier = Modifier
                    .size(ACTIVITY_DOT)
                    .background(tint, CircleShape),
            )
        }
        Text(
            text = tool.name,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = if (status == ActivityStatus.ERROR) tint else secondaryTint,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (ActivityReceipt.showsLabel(status)) {
            Text(
                text = ActivityReceipt.label(status, lang),
                style = MaterialTheme.typography.labelMedium,
                maxLines = 1,
                color = tint,
            )
        }
    }
}

/** A turn that ended without a reply: shown whole, in every activity mode, so the bot never just goes quiet. */
@Composable
private fun FailedTurnRow(cause: String, textSelectable: Boolean) {
    val lang = LocalAppStrings.current.lang
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.errorContainer, RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = Icons.Filled.Warning,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(top = 2.dp).size(16.dp),
        )
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = lang.pick(en = "This turn failed", zh = "这一轮没有完成"),
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.error,
            )
            val body: @Composable () -> Unit = {
                Text(cause, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onErrorContainer)
            }
            if (textSelectable) SelectionContainer { body() } else body()
        }
    }
}

/**
 * A quiet chip under a reply for the harness's receipts (the work digest, a
 * compaction record): one line, and the full text on tap. Port of
 * `ReceiptChip` in `ios/App/ChatView.swift`.
 */
@Composable
private fun ReceiptChip(label: String, detail: String, textSelectable: Boolean = false) {
    if (label.isEmpty()) return
    var expanded by remember(label) { mutableStateOf(false) }
    val haptics = rememberHaptics()
    Column(
        modifier = Modifier
            .padding(start = 4.dp)
            .heightIn(min = MIN_TOUCH_TARGET)
            .then(
                // Selection handles need the press. Expanding stays for the normal chip.
                if (textSelectable) {
                    Modifier
                } else {
                    Modifier.clickable(role = Role.Button) {
                        haptics.play(TactileAction.TOGGLE_ACTIVITY_RUN)
                        expanded = !expanded
                    }
                },
            )
            .semantics(mergeDescendants = !textSelectable) { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(ACTIVITY_DOT)
                    .background(secondaryTint, CircleShape),
            )
            SelectableBody(textSelectable) {
                Text(text = label, style = MaterialTheme.typography.bodyMedium, maxLines = 1, color = secondaryTint)
            }
        }
        if ((expanded || textSelectable) && detail.isNotEmpty() && detail != label) {
            SelectableBody(textSelectable) {
                Text(text = detail, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
            }
        }
    }
}

/** Several consecutive successful/running activity receipts, folded on demand. */
@Composable
fun ActivityRunChip(items: List<Message>, threadId: String, openThread: ((ThreadRef) -> Unit)? = null) {
    if (items.isEmpty()) return
    ActivityGroupChip(items.first().id, items.size, items.any { it.tool?.ok == null }) {
        items.forEach { item -> ActivityChip(item, threadId, openThread) }
    }
}

@Composable
internal fun ActivityGroupChip(id: String, count: Int, running: Boolean, images: Int = 0, content: @Composable () -> Unit) {
    val haptics = rememberHaptics()
    // Keyed on the run's identity — the same one the LazyColumn keys the row by
    // (`TranscriptRow.ActivityRun.id = "run.${head.id}"`). Keying on the last id
    // too would throw the reader's disclosure away on every receipt that lands
    // while the run is still going. iOS holds a `@State` with no key at all.
    var expanded by remember(id) { mutableStateOf(false) }
    val language by LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle()
    val lang = language.ui
    val summary = if (count == 0) {
        lang.pick(en = "Thinking", zh = "思考过程")
    } else if (running) {
        lang.pick(en = "Running $count steps", zh = "正在执行 $count 个步骤")
    } else {
        lang.pick(en = "Ran $count steps", zh = "已执行 $count 个步骤")
    } + if (images == 0) "" else lang.pick(en = " · $images images", zh = " · $images 张图")
    Column(
        modifier = Modifier.padding(start = 4.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        // The pill is ~30 dp tall; the target around it is MIN_TOUCH_TARGET, the
        // way TouchTarget does it for the round buttons. Not TouchTarget itself:
        // that helper is a square box, which would clip a capsule this wide.
        Box(
            modifier = Modifier
                .heightIn(min = MIN_TOUCH_TARGET)
                .clickable(role = Role.Button) {
                    expanded = !expanded
                    haptics.play(TactileAction.TOGGLE_ACTIVITY_RUN)
                }
                .semantics {
                    contentDescription = if (expanded) {
                        lang.pick(en = "$summary, expanded", zh = "$summary，已展开")
                    } else {
                        lang.pick(en = "$summary, collapsed", zh = "$summary，已收起")
                    }
                },
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(
                modifier = Modifier
                    .background(secondaryTint.copy(alpha = 0.10f), RoundedCornerShape(18.dp))
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (running) {
                    CircularProgressIndicator(modifier = Modifier.size(13.dp), strokeWidth = 1.5.dp)
                } else {
                    Icon(
                        imageVector = Icons.Filled.Check,
                        contentDescription = null,
                        tint = AppColors.status.success,
                        modifier = Modifier.size(14.dp),
                    )
                }
                Text(summary, style = MaterialTheme.typography.labelLarge)
                Text(
                    text = if (expanded) lang.pick(en = "Hide", zh = "收起") else lang.pick(en = "Show", zh = "展开"),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
            }
        }
        if (expanded) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                content()
            }
        }
    }
}

/** The receipt's status dot, sized to sit level with the 13 sp name beside it. */
private val ACTIVITY_DOT = 7.dp

/**
 * An option card. When it still has a request behind it, this is the screen the
 * companion exists for — a bot stopped, and only a person can let it continue.
 */
@Composable
private fun CardView(chat: Chat, message: Message, haptics: Haptics, textSelectable: Boolean = false) {
    val card = message.card ?: return
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    var answering by remember(chat.threadId, message.id, card) { mutableStateOf(false) }
    val skillRequest = card.skillRequest

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(secondaryTint.copy(alpha = 0.13f), RoundedCornerShape(22.dp))
            .then(
                if (textSelectable || card.isPending) {
                    Modifier.border(
                        if (textSelectable) 2.dp else 1.5.dp,
                        MaterialTheme.colorScheme.primary,
                        RoundedCornerShape(22.dp),
                    )
                } else {
                    Modifier
                },
            )
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val isStopped = card.stopped == true
        Text(
            card.title,
            style = MaterialTheme.typography.titleMedium.copy(
                textDecoration = if (isStopped) TextDecoration.LineThrough else null,
            ),
            color = if (isStopped) MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f) else Color.Unspecified,
        )
        // The detail of what is being approved is the thing worth copying,
        // once this card is the selection target.
        SelectableBody(textSelectable) {
            Text(
                ApprovalChoices.reviewDetails(card, LocalAppStrings.current.lang),
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
                modifier = if (card.outboundRequest != null) {
                    Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())
                } else Modifier,
            )
        }

        card.held?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = Color(MausPalette.argb("orange")))
        }

        skillRequest?.let { skill ->
            val cardLang = LocalAppStrings.current.lang
            val reviewed = skill.reviewedSha256
            if (reviewed != null) {
                Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            cardLang.pick(en = "Review the complete SKILL.md", zh = "请审阅完整的 SKILL.md"),
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            "sha256 ${reviewed.take(8)}",
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            color = secondaryTint,
                        )
                    }
                    SelectableBody(textSelectable) {
                        Text(
                            cardLang.pick(
                                en = "Source: ${skill.source ?: "Unknown"}",
                                zh = "来源：${skill.source ?: "未知"}",
                            ),
                            style = MaterialTheme.typography.labelSmall,
                            color = secondaryTint,
                        )
                    }
                    SelectableBody(textSelectable) {
                        Text(
                            skill.preview.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 220.dp)
                                .verticalScroll(rememberScrollState())
                                .background(
                                    secondaryTint.copy(alpha = 0.08f),
                                    RoundedCornerShape(10.dp),
                                )
                                .padding(10.dp),
                        )
                    }
                }
            } else {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Warning,
                        contentDescription = null,
                        tint = Color(MausPalette.argb("orange")),
                    )
                    Text(
                        cardLang.pick(
                            en = "This proposal was created by an older build and cannot be safely enabled. " +
                                "Deny it and ask the bot to create it again.",
                            zh = "此提案由旧版本创建，无法安全启用。请拒绝并让机器人重新创建。",
                        ),
                        style = MaterialTheme.typography.bodySmall,
                        color = Color(MausPalette.argb("orange")),
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        if (card.isPending) {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                card.choices.forEach { option ->
                    val refusal = ApprovalChoices.emphasis(option) == OptionEmphasis.SECONDARY
                    Button(
                        onClick = {
                            if (answering) return@Button
                            haptics.play(TactileAction.CHOOSE_APPROVAL)
                            answering = true
                            scope.launch {
                                session.answer(chat, card, option, messageId = message.id)
                                answering = false
                            }
                        },
                        enabled = !answering && option.action != CardAction.UNAVAILABLE,
                        colors = if (refusal) {
                            ButtonDefaults.filledTonalButtonColors()
                        } else {
                            ButtonDefaults.buttonColors()
                        },
                    ) {
                        Text(option.label)
                    }
                }
            }

            // The grant key comes from the card. The phone never derives its
            // own, so it cannot permit something subtly wider than the computer
            // would have. The same goes for the answer: it is one of the options
            // the card offered, never a string invented here. A question card
            // never offers a standing tool grant, even if one rode along.
            val alwaysAllow = ApprovalChoices.standingGrant(card, chat)
            var confirmingAlwaysAllow by remember(chat.threadId, message.id, card) { mutableStateOf(false) }
            if (alwaysAllow != null) {
                TextButton(
                    onClick = { confirmingAlwaysAllow = true },
                    enabled = !answering,
                ) {
                    Text(LocalAppStrings.current.lang.pick(en = "Always allow this tool", zh = "始终允许此工具"), style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (confirmingAlwaysAllow && alwaysAllow != null) {
                val cardLang = LocalAppStrings.current.lang
                val scopeKey = card.standingGrantKey
                AlertDialog(
                    onDismissRequest = { confirmingAlwaysAllow = false },
                    title = {
                        Text(
                            cardLang.pick(
                                en = "Always allow this tool?",
                                zh = "确认始终允许此工具？",
                            ),
                        )
                    },
                    text = {
                        Text(
                            cardLang.pick(
                                en = "Future requests matching \"$scopeKey\" in this bot will be approved automatically without asking.",
                                zh = "此后此机器人中匹配“$scopeKey”的同类请求将自动批准，不再逐次确认。",
                            ),
                        )
                    },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                if (answering || !confirmingAlwaysAllow) return@TextButton
                                confirmingAlwaysAllow = false
                                haptics.play(TactileAction.GRANT_APPROVAL)
                                answering = true
                                scope.launch {
                                    session.answer(chat, card, alwaysAllow, rememberingPermission = true)
                                    answering = false
                                }
                            },
                        ) {
                            Text(
                                cardLang.pick(en = "Always allow", zh = "始终允许"),
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { confirmingAlwaysAllow = false }) {
                            Text(cardLang.pick(en = "Cancel", zh = "取消"))
                        }
                    },
                )
            }
        } else {
            val lang = LocalAppStrings.current.lang
            // answeredText carries what the card was answered WITH. answered
            // alone only records the behavior ("answer") once the harness
            // settles a live ask, so a blank answeredText falls back to it.
            // expired / stopped / dismissed are terminal too: no answer can
            // come, so the card reads as settled, never pending.
            val settledText = when {
                !card.answeredText.isNullOrBlank() -> card.answeredText
                !card.answered.isNullOrBlank() -> card.answered
                card.expired == true -> lang.pick(en = "Expired", zh = "已过期")
                card.stopped == true -> lang.pick(en = "Stopped", zh = "已停止")
                card.dismissed == true -> lang.pick(en = "Declined", zh = "已拒绝")
                else -> null
            }
            settledText?.let { text ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Check,
                        contentDescription = null,
                        tint = secondaryTint,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        text,
                        style = MaterialTheme.typography.bodyMedium.copy(
                            textDecoration = if (card.stopped == true) TextDecoration.LineThrough else null,
                        ),
                        color = secondaryTint,
                    )
                }
            }
            // A fixed card lists the whole answer: no free-text reply exists,
            // so once it settles the options stay visible but inert, keeping
            // the settled choice in the context it was picked from.
            if (card.fixedOptions == true && card.options.isNotEmpty()) {
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    card.options.forEach { option ->
                        Button(onClick = {}, enabled = false) {
                            Text(option)
                        }
                    }
                }
            }
        }
    }
}

/**
 * A frame of the bot's computer. In the paged shape the pixels are not in the
 * transcript — they are fetched here, once, when the row appears.
 */
@Composable
private fun ScreenShot(threadId: String, message: Message) {
    val session = LocalCompanion.current.session
    var attempt by remember(message.id) { mutableStateOf(0) }
    var state by remember(message.id) { mutableStateOf<ScreenShotState>(ScreenShotState.Loading) }

    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val renderedWidthPixels = with(LocalDensity.current) { maxWidth.toPx().toInt().coerceAtLeast(1) }
        LaunchedEffect(threadId, message.id, attempt, renderedWidthPixels) {
            state = ScreenShotState.Loading
            val bytes = try {
                message.png?.let { encoded ->
                    withContext(Dispatchers.Default) {
                        runCatching { Base64.decode(encoded, Base64.DEFAULT) }.getOrNull()
                    }
                } ?: if (message.hasImage == true) session.image(threadId, message.id) else null
            } catch (error: CancellationException) {
                throw error
            } catch (_: Throwable) {
                null
            }
            val bitmap = bytes?.let {
                withContext(Dispatchers.Default) {
                    decodeScreenShotImage(it, renderedWidthPixels)
                }
            }
            state = bitmap?.let(ScreenShotState::Ready) ?: ScreenShotState.Failed
        }

        val aspectRatio = (state as? ScreenShotState.Ready)?.image?.let { image ->
            image.width.toFloat() / image.height.coerceAtLeast(1).toFloat()
        } ?: (16f / 10f)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(aspectRatio)
                .clip(RoundedCornerShape(16.dp))
                .background(secondaryTint.copy(alpha = 0.13f)),
            contentAlignment = Alignment.Center,
        ) {
            when (val current = state) {
                ScreenShotState.Loading ->
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                ScreenShotState.Failed -> Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Icon(
                        imageVector = Icons.Filled.Warning,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.error,
                        modifier = Modifier.size(20.dp),
                    )
                    Text(LocalAppStrings.current.lang.pick(en = "Screenshot unavailable", zh = "无法获取截屏"), style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
                    TextButton(onClick = { attempt += 1 }) { Text(LocalAppStrings.current.retryLabel) }
                }
                is ScreenShotState.Ready -> Image(
                    bitmap = current.image,
                    contentDescription = LocalAppStrings.current.lang.pick(en = "A frame of this bot's computer", zh = "此机器人的电脑画面"),
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
    }
}

private sealed interface ScreenShotState {
    data object Loading : ScreenShotState
    data class Ready(val image: ImageBitmap) : ScreenShotState
    data object Failed : ScreenShotState
}

/**
 * The reply as it is being typed, styled to match the settled bubble it is about
 * to become — the handover should be invisible, and any difference in padding or
 * corner radius reads as the message jumping on arrival.
 *
 * A caret rather than a spinner: a spinner says "something is happening
 * somewhere", which the reader already knows. A caret at the end of real text
 * says how far along it is.
 */
@Composable
fun StreamingBubble(text: String?, reasoning: String?) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        Column(
            modifier = Modifier
                .weight(1f, fill = false)
                .background(BubbleColor.theirs, MessageShape)
                .padding(horizontal = 14.dp, vertical = 11.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (!reasoning.isNullOrEmpty() && text.isNullOrEmpty()) {
                // Folded away by default, because reasoning is not the answer.
                // Tail-limited: it runs to thousands of words and the part worth
                // reading is always the end. Plain lines, unlike the answer: the
                // tail cut lands wherever it lands, and rendering markdown that
                // starts mid-syntax invents structure the model did not write.
                ThoughtChamber(reasoning = reasoning)
            }
            if (!text.isNullOrEmpty()) {
                // Same renderer as the settled bubble: a live reply showing
                // `**bold**` that snaps to bold on arrival is the message
                // jumping, just in a different dimension.
                MarkdownText(source = text, caret = true)
            }
        }
        Spacer(Modifier.width(12.dp))
    }
}

/**
 * The beat between "go" and the first token — the port of the `else if
 * current.busy` branch of `ChatView.swift` and of `TypingIndicatorView`.
 *
 * The reason this exists is the sentence in the semantics block, not the dots.
 * Busy already reaches a sighted reader twice over — the mascot wears a working
 * face and the composer offers an interrupt — and reached a TalkBack reader
 * through neither. The row is a polite live region, so it is spoken when it
 * appears, and it carries a name of its own, so it can also be found by swiping
 * to the end of the transcript.
 *
 * Drawn in the same bubble as the reply that will replace it, and in the bot's
 * own colour, so the handover is the text arriving rather than the shape
 * changing. Everything Apple about the original — the capsule, the secondary
 * fill, the `TimelineView`, the scale wave — is left where it was; see
 * [WorkingDots].
 */
@Composable
fun WorkingBubble(
    name: String,
    color: String,
    chat: Chat? = null,
    activity: String? = null,
    waitingOnTeammate: Boolean = false,
    runtimeStatus: com.openmausbot.companion.core.ThreadRuntimeStatus? = null,
    threadTitle: String? = null,
    rawTranscript: List<Message> = emptyList(),
    avatar: (@Composable () -> Unit)? = null,
) {
    val clock = remember { MausFrameClock() }
    val haptics = rememberHaptics()
    val language by LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle()
    val lang = language.ui
    var phraseIndex by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(5_000L)
            phraseIndex = (phraseIndex + 1) % 4
        }
    }
    // Android says "reduce motion" through the animator duration scale; read it
    // the way MausAvatar does, so turning it off mid-turn stops the shimmer on
    // the next frame. Still, the label simply sits at full strength.
    var moving by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(true) }
    val lifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        val durationScale = coroutineContext[MotionDurationScale]
        lifecycleOwner.lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            snapshotFlow { shown && (durationScale?.scaleFactor ?: 1f) > 0f }
                .collectLatest { live ->
                    moving = live
                    if (!live) return@collectLatest
                    while (true) {
                        withFrameNanos(clock.onFrame)
                        delay(MausFrameClock.FRAME_INTERVAL_MILLIS)
                    }
                }
        }
    }

    val label = remember(activity, waitingOnTeammate, runtimeStatus, threadTitle, phraseIndex, lang) {
        pcActivityLabel(
            activity = activity,
            waitingOnTeammate = waitingOnTeammate,
            lang = lang,
            runtimeStatus = runtimeStatus,
            threadTitle = threadTitle,
            phraseIndex = phraseIndex,
        )
    }
    val details = remember(rawTranscript, runtimeStatus, lang) {
        WorkingSteps.build(rawTranscript, runtimeStatus, lang = lang)
    }
    val hasDetails = details.steps.isNotEmpty() || details.tailLines.isNotEmpty()
    var expanded by remember(chat?.threadId ?: name) { mutableStateOf(false) }
    val chevronRotation by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        label = "workingChevron",
    )
    val bright = MaterialTheme.colorScheme.onSurface
    val dim = MaterialTheme.colorScheme.onSurfaceVariant
    // The reference's live line: the bot's face, then a line of status whose
    // light sweeps left to right — no bubble, nothing that becomes the reply.
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .onGloballyPositioned { shown = !it.boundsInWindow().isEmpty },
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .then(
                    if (hasDetails) {
                        Modifier.clickable(role = Role.Button) {
                            haptics.play(TactileAction.TOGGLE_ACTIVITY_RUN)
                            expanded = !expanded
                        }
                    } else {
                        Modifier
                    },
                )
                .padding(start = 4.dp, top = 4.dp, bottom = 4.dp)
                .semantics(mergeDescendants = true) {
                    contentDescription = LiveTail.workingLabel(name, lang)
                    liveRegion = LiveRegionMode.Polite
                },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (avatar != null) {
                avatar()
            } else if (chat != null) {
                ChatAvatar(chat = chat, size = 30.dp, state = MausState.WORKING)
            } else {
                MausAvatar(color = color, size = 30.dp, state = MausState.WORKING)
            }
            Row(
                modifier = Modifier.weight(1f, fill = false),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.bodyLarge,
                    color = bright,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .weight(1f, fill = false)
                        .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                        .drawWithContent {
                            drawContent()
                            // Read in the draw phase: each frame repaints the sweep without
                            // recomposing the row, let alone the transcript.
                            val band = size.width * SHIMMER_BAND
                            val travel = size.width + band * 2
                            val t = if (moving) (clock.nanos.longValue / 1_000_000L % SHIMMER_PERIOD_MS) / SHIMMER_PERIOD_MS.toFloat() else 1f
                            val x = -band + travel * t
                            drawRect(
                                brush = Brush.horizontalGradient(
                                    colors = listOf(dim, bright, dim),
                                    startX = x - band,
                                    endX = x + band,
                                ),
                                blendMode = BlendMode.SrcIn,
                            )
                        },
                )
                if (hasDetails) {
                    Icon(
                        imageVector = Icons.Filled.KeyboardArrowDown,
                        contentDescription = null,
                        tint = secondaryTint,
                        modifier = Modifier
                            .size(16.dp)
                            .rotate(chevronRotation),
                    )
                }
            }
        }
        if (hasDetails && expanded) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 42.dp, top = 4.dp, bottom = 4.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(14.dp))
                    .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(14.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                details.steps.forEach { step ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            modifier = Modifier.size(16.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            when (step.state) {
                                WorkingStepState.RUNNING -> CircularProgressIndicator(
                                    modifier = Modifier.size(11.dp),
                                    strokeWidth = 1.5.dp,
                                )
                                WorkingStepState.DONE -> Icon(
                                    imageVector = Icons.Filled.Check,
                                    contentDescription = null,
                                    tint = AppColors.status.success,
                                    modifier = Modifier.size(13.dp),
                                )
                                WorkingStepState.FAILED -> Icon(
                                    imageVector = Icons.Filled.Close,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.error,
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                        }
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(1.dp),
                        ) {
                            Text(
                                text = step.label,
                                style = MaterialTheme.typography.bodySmall.copy(
                                    fontSize = 13.sp,
                                    lineHeight = 17.sp,
                                ),
                                color = if (step.state == WorkingStepState.RUNNING) {
                                    MaterialTheme.colorScheme.onSurface
                                } else {
                                    secondaryTint
                                },
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            step.detail?.let { detail ->
                                Text(
                                    text = detail,
                                    style = MaterialTheme.typography.bodySmall.copy(
                                        fontSize = 11.5.sp,
                                        lineHeight = 15.sp,
                                    ),
                                    color = secondaryTint.copy(alpha = 0.8f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
                if (details.tailLines.isNotEmpty()) {
                    Text(
                        text = details.tailLines.joinToString("\n"),
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontSize = 12.sp,
                            lineHeight = 16.sp,
                            fontFamily = FontFamily.Monospace,
                        ),
                        color = secondaryTint,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.05f))
                            .padding(8.dp),
                    )
                }
            }
        }
    }
}

private fun pcActivityLabel(
    activity: String?,
    waitingOnTeammate: Boolean,
    lang: UiLanguage,
    runtimeStatus: com.openmausbot.companion.core.ThreadRuntimeStatus? = null,
    threadTitle: String? = null,
    phraseIndex: Int = 0,
): String {
    if (waitingOnTeammate) return lang.pick(en = "Checking in with the team", zh = "正在和团队沟通")

    val tailText = runtimeStatus?.tail?.trim()?.takeIf { it.isNotEmpty() }
    if (tailText != null && !tailText.startsWith("step:") && !tailText.startsWith("notice:")) {
        return tailText
    }

    val toolRaw = runtimeStatus?.tool?.trim().orEmpty()
    val toolLower = toolRaw.lowercase()
    if (toolLower.startsWith("mcp__")) {
        val parts = toolRaw.split("__")
        val server = parts.getOrNull(1)?.trim().orEmpty()
        val ignored = setOf("ogb", "agents", "omb", "openmausbot", "computer", "browser", "harness")
        if (server.isNotEmpty() && server.lowercase() !in ignored) {
            return lang.pick(en = "Working in $server", zh = "正在 ${server} 中处理")
        }
    }

    val fileRaw = runtimeStatus?.file?.trim()?.lowercase().orEmpty()
    if (("write" in toolLower || "edit" in toolLower) && fileRaw.isNotEmpty()) {
        if (fileRaw.endsWith(".html") || fileRaw.endsWith(".htm")) {
            return lang.pick(en = "Putting the page together", zh = "正在制作页面")
        }
        if (fileRaw.endsWith(".doc") || fileRaw.endsWith(".docx") || fileRaw.endsWith(".pdf") ||
            fileRaw.endsWith(".md") || fileRaw.endsWith(".txt") || fileRaw.endsWith(".rtf")
        ) {
            return lang.pick(en = "Writing it up", zh = "正在整理成文")
        }
    }

    val raw = runtimeStatus?.activity?.trim()?.takeIf { it.isNotEmpty() }
        ?: activity?.trim().orEmpty()
    val combined = "$raw $toolRaw".lowercase()
    val cleanTitle = threadTitle?.trim()?.takeIf {
        it.isNotEmpty() && it != "Main" && it != "主对话" && it != "Untitled" && it != "未命名对话"
    }

    return when {
        "reply" in combined || "typing" in combined -> lang.pick(en = "Typing…", zh = "正在输入…")
        "readfile" in combined || "searchweb" in combined || "readpage" in combined ||
            "searching" in combined || "web_search" in combined || "search_web" in combined ||
            "grep" in combined || "glob" in combined || "fetch" in combined || "read" in combined ->
            lang.pick(en = "Digging around", zh = "正在四处查找")
        "writefile" in combined || "editfile" in combined || "write" in combined || "edit" in combined || "patch" in combined ->
            if (cleanTitle != null) {
                lang.pick(en = "Working on \"$cleanTitle\"", zh = "正在处理“${cleanTitle}”")
            } else {
                lang.pick(en = "Writing some code", zh = "正在编写代码")
            }
        "runcommand" in combined || "bash" in combined || "shell" in combined || "command" in combined || "exec" in combined ->
            if (cleanTitle != null) {
                lang.pick(en = "Working on \"$cleanTitle\"", zh = "正在处理“${cleanTitle}”")
            } else {
                lang.pick(en = "Running a few commands", zh = "正在运行几条命令")
            }
        "screen" in combined || "computer" in combined || "openpage" in combined || "click" in combined ->
            lang.pick(en = "Clicking around", zh = "正在到处点击")
        "handoff" in combined || "team" in combined ->
            lang.pick(en = "Checking in with the team", zh = "正在和团队沟通")
        "summar" in combined || "compact" in combined ->
            lang.pick(en = "Summarizing earlier messages…", zh = "正在总结之前的消息…")
        else -> {
            val list = when (lang) {
                UiLanguage.EN -> listOf("Thinking it through", "Mulling it over", "Working on it", "Chipping away")
                UiLanguage.ZH -> listOf("正在仔细思考", "正在反复琢磨", "正在处理", "正在一点点推进")
            }
            list[phraseIndex % list.size]
        }
    }
}

/** One sweep of light across the status line, and how wide the light is. */
private const val SHIMMER_PERIOD_MS = 1_600L
private const val SHIMMER_BAND = 0.35f

/**
 * Credential / password input card (`kind == "secret"`), matching the desktop
 * card palette and frame of [CardView].
 */
@Composable
private fun SecretCardView(
    chat: Chat,
    message: Message,
    openLink: ((String, Message) -> Unit)?,
    textSelectable: Boolean = false,
) {
    val secret = message.secret ?: return
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val lang = LocalAppStrings.current.lang
    val targetBotId = SecretCardPolicy.targetBotId(chat, message)

    var secretValue by remember(message.id) { mutableStateOf("") }
    var emailAddress by remember(message.id) { mutableStateOf(secret.address.orEmpty()) }
    var revealed by remember(message.id) { mutableStateOf(false) }
    var submitting by remember(message.id) { mutableStateOf(false) }
    var submitError by remember(message.id) { mutableStateOf<String?>(null) }

    val needsEmailAddress = secret.isEmail && secret.address.isNullOrBlank()
    val canSubmit = SecretCardPolicy.canSubmitFromMobile(secret) && targetBotId != null
    val canDismiss = SecretCardPolicy.canDismiss(secret) && targetBotId != null
    val isStopped = secret.stopped == true

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(secondaryTint.copy(alpha = 0.13f), RoundedCornerShape(22.dp))
            .then(
                if (textSelectable || secret.isPending) {
                    Modifier.border(
                        if (textSelectable) 2.dp else 1.5.dp,
                        MaterialTheme.colorScheme.primary,
                        RoundedCornerShape(22.dp),
                    )
                } else {
                    Modifier
                },
            )
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = Icons.Filled.Lock,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = secret.label.ifBlank {
                    lang.pick(en = "Enter credential", zh = "输入凭据")
                },
                style = MaterialTheme.typography.titleMedium.copy(
                    textDecoration = if (isStopped) TextDecoration.LineThrough else null,
                ),
                color = if (isStopped) MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f) else Color.Unspecified,
            )
        }

        val bodyText = secret.description.ifBlank { message.text.orEmpty() }
        if (bodyText.isNotBlank()) {
            SelectableBody(textSelectable) {
                Text(bodyText, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
            }
        }

        val helpUrl = secret.helpUrl?.trim()?.takeIf { it.isNotEmpty() }
        if (helpUrl != null && openLink != null) {
            TextButton(
                onClick = { openLink(helpUrl, message) },
                modifier = Modifier.align(Alignment.Start),
            ) {
                Text(lang.pick(en = "Open instructions", zh = "打开获取方法"))
            }
        }

        when {
            secret.isSaved -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = Icons.Filled.Check,
                        contentDescription = null,
                        tint = Color(MausPalette.argb("green")),
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        text = lang.pick(en = "Saved", zh = "已保存"),
                        style = MaterialTheme.typography.labelLarge,
                        color = Color(MausPalette.argb("green")),
                    )
                }
            }
            secret.dismissed == true -> {
                Text(
                    text = lang.pick(en = "Skipped", zh = "已跳过"),
                    style = MaterialTheme.typography.labelLarge,
                    color = secondaryTint,
                )
            }
            secret.superseded == true -> {
                Text(
                    text = lang.pick(en = "Replaced by a newer request", zh = "已被更新的请求取代"),
                    style = MaterialTheme.typography.labelLarge,
                    color = secondaryTint,
                )
            }
            secret.stopped == true -> {
                Text(
                    text = lang.pick(en = "Stopped with its task", zh = "随任务停止而结束"),
                    style = MaterialTheme.typography.labelLarge,
                    color = secondaryTint,
                )
            }
            canSubmit -> {
                if (needsEmailAddress) {
                    OutlinedTextField(
                        value = emailAddress,
                        onValueChange = {
                            emailAddress = it
                            submitError = null
                        },
                        enabled = !submitting,
                        singleLine = true,
                        label = { Text(lang.pick(en = "Email address", zh = "邮箱地址")) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                OutlinedTextField(
                    value = secretValue,
                    onValueChange = {
                        secretValue = it
                        submitError = null
                    },
                    enabled = !submitting,
                    singleLine = true,
                    label = { Text(secret.label.ifBlank { lang.pick(en = "Value", zh = "值") }) },
                    placeholder = secret.placeholder?.takeIf { it.isNotBlank() }?.let { ph ->
                        { Text(ph) }
                    },
                    visualTransformation = if (revealed) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    trailingIcon = {
                        TextButton(onClick = { revealed = !revealed }) {
                            Text(
                                text = if (revealed) {
                                    lang.pick(en = "Hide", zh = "隐藏")
                                } else {
                                    lang.pick(en = "Show", zh = "显示")
                                },
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )

                val errorText = submitError ?: secret.error
                if (!errorText.isNullOrBlank()) {
                    Text(
                        text = errorText,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Button(
                        onClick = {
                            val botId = targetBotId ?: return@Button
                            submitting = true
                            submitError = null
                            val valueToSend = secretValue
                            val addrToSend = if (secret.isEmail) emailAddress else null
                            scope.launch {
                                val res = session.saveSecretCard(
                                    botId = botId,
                                    threadId = chat.threadId,
                                    messageId = message.id,
                                    value = valueToSend,
                                    address = addrToSend,
                                )
                                submitting = false
                                res.onSuccess {
                                    secretValue = ""
                                }.onFailure { err ->
                                    submitError = err.message ?: lang.pick(en = "Could not save", zh = "保存失败")
                                }
                            }
                        },
                        enabled = !submitting &&
                            secretValue.trim().isNotEmpty() &&
                            (!needsEmailAddress || emailAddress.trim().isNotEmpty()),
                    ) {
                        if (submitting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary,
                            )
                        } else {
                            Text(lang.pick(en = "Save", zh = "保存"))
                        }
                    }

                    if (canDismiss) {
                        OutlinedButton(
                            onClick = {
                                val botId = targetBotId ?: return@OutlinedButton
                                submitting = true
                                submitError = null
                                scope.launch {
                                    val res = session.dismissSecretCard(
                                        botId = botId,
                                        threadId = chat.threadId,
                                        messageId = message.id,
                                    )
                                    submitting = false
                                    res.onFailure { err ->
                                        submitError = err.message ?: lang.pick(en = "Could not skip", zh = "跳过失败")
                                    }
                                }
                            },
                            enabled = !submitting,
                        ) {
                            Text(lang.pick(en = "Skip", zh = "跳过"))
                        }
                    }
                }
            }
            else -> {
                Text(
                    text = lang.pick(
                        en = "Enter this credential in OpenMausBot on your computer.",
                        zh = "请在电脑版 OpenMausBot 中输入这项凭据。",
                    ),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
                if (canDismiss) {
                    OutlinedButton(
                        onClick = {
                            val botId = targetBotId ?: return@OutlinedButton
                            submitting = true
                            submitError = null
                            scope.launch {
                                val res = session.dismissSecretCard(
                                    botId = botId,
                                    threadId = chat.threadId,
                                    messageId = message.id,
                                )
                                submitting = false
                                res.onFailure { err ->
                                    submitError = err.message ?: lang.pick(en = "Could not skip", zh = "跳过失败")
                                }
                            }
                        },
                        enabled = !submitting,
                    ) {
                        Text(lang.pick(en = "Skip", zh = "跳过"))
                    }
                }
            }
        }
    }
}

@Composable
private fun RequestCardFrame(pending: Boolean, textSelectable: Boolean, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(secondaryTint.copy(alpha = 0.13f), RoundedCornerShape(22.dp))
            .then(
                if (textSelectable || pending) {
                    Modifier.border(
                        if (textSelectable) 2.dp else 1.5.dp,
                        MaterialTheme.colorScheme.primary,
                        RoundedCornerShape(22.dp),
                    )
                } else {
                    Modifier
                },
            )
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

/** The two buttons of a pending request card; the first is the one that moves the bot on. */
@Composable
private fun RequestCardActions(
    primary: String,
    secondary: String,
    primaryEnabled: Boolean,
    busy: Boolean,
    error: String?,
    onPrimary: () -> Unit,
    onSecondary: () -> Unit,
) {
    if (!error.isNullOrBlank()) {
        Text(error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Button(onClick = onPrimary, enabled = primaryEnabled && !busy) {
            if (busy) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp),
                    strokeWidth = 2.dp,
                    color = MaterialTheme.colorScheme.onPrimary,
                )
            } else {
                Text(primary)
            }
        }
        OutlinedButton(onClick = onSecondary, enabled = !busy) { Text(secondary) }
    }
}

@Composable
private fun SignInCardView(chat: Chat, message: Message, textSelectable: Boolean) {
    val card = message.signIn ?: return
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val lang = LocalAppStrings.current.lang
    val botId = RequestCardPolicy.targetBotId(chat, message)
    var busy by remember(message.id) { mutableStateOf(false) }
    var error by remember(message.id) { mutableStateOf<String?>(null) }
    fun settle(done: Boolean) {
        val target = botId ?: return
        busy = true
        error = null
        scope.launch {
            session.settleSignInCard(target, chat.threadId, message.id, done)
                .onFailure { error = it.message ?: lang.pick(en = "Could not send that", zh = "发送失败") }
            busy = false
        }
    }
    RequestCardFrame(card.isPending, textSelectable) {
        Text(
            text = if (card.isHandoff) lang.pick(en = "Needs you", zh = "需要你处理")
            else lang.pick(en = "Sign in to ${card.site}", zh = "登录 ${card.site}"),
            style = MaterialTheme.typography.titleMedium,
        )
        val body = card.instruction ?: card.reason ?: message.text
        if (!body.isNullOrBlank()) {
            SelectableBody(textSelectable) { Text(body, style = MaterialTheme.typography.bodyMedium, color = secondaryTint) }
        }
        val ended = when {
            card.done == true -> lang.pick(en = "Done", zh = "已完成")
            card.cancelled == true -> lang.pick(en = "Skipped", zh = "已跳过")
            card.expired == true -> lang.pick(en = "Expired", zh = "已过期")
            card.superseded == true -> lang.pick(en = "Replaced by a newer request", zh = "已被更新的请求取代")
            card.answeredInChat == true -> lang.pick(en = "Answered in the chat", zh = "已在对话中回复")
            card.stopped == true -> lang.pick(en = "Stopped with its task", zh = "随任务停止而结束")
            else -> null
        }
        if (ended != null) {
            Text(ended, style = MaterialTheme.typography.labelLarge, color = secondaryTint)
        } else {
            Text(
                lang.pick(en = "Do this on your computer, then tell the bot.", zh = "请在电脑上完成，然后告诉机器人。"),
                style = MaterialTheme.typography.bodySmall,
                color = secondaryTint,
            )
            RequestCardActions(
                primary = lang.pick(en = "Done", zh = "已完成"),
                secondary = if (card.isHandoff) lang.pick(en = "Skip", zh = "跳过") else lang.pick(en = "Cancel", zh = "取消"),
                primaryEnabled = botId != null,
                busy = busy,
                error = error ?: card.error,
                onPrimary = { settle(true) },
                onSecondary = { settle(false) },
            )
        }
    }
}

@Composable
private fun ConnectorCardView(chat: Chat, message: Message, textSelectable: Boolean) {
    val card = message.connector ?: return
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val lang = LocalAppStrings.current.lang
    val botId = RequestCardPolicy.targetBotId(chat, message)
    var busy by remember(message.id) { mutableStateOf(false) }
    var error by remember(message.id) { mutableStateOf<String?>(null) }
    fun act(action: String) {
        val target = botId ?: return
        busy = true
        error = null
        scope.launch {
            session.connectorCardAction(target, chat.threadId, message.id, action)
                .onFailure { error = it.message ?: lang.pick(en = "Could not send that", zh = "发送失败") }
            busy = false
        }
    }
    RequestCardFrame(card.isPending, textSelectable) {
        Text(
            text = card.label.ifBlank { lang.pick(en = "Connect an app", zh = "连接应用") } +
                (card.alias?.let { " · $it" } ?: ""),
            style = MaterialTheme.typography.titleMedium,
        )
        val body = card.description.ifBlank { message.text.orEmpty() }
        if (body.isNotBlank()) {
            SelectableBody(textSelectable) { Text(body, style = MaterialTheme.typography.bodyMedium, color = secondaryTint) }
        }
        val ended = when {
            card.resumed == true -> lang.pick(en = "Connected, the bot carried on", zh = "已连接，机器人已继续")
            card.dismissed == true -> lang.pick(en = "Dismissed", zh = "已忽略")
            card.superseded == true -> lang.pick(en = "Replaced by a newer request", zh = "已被更新的请求取代")
            card.stopped == true -> lang.pick(en = "Stopped with its task", zh = "随任务停止而结束")
            else -> null
        }
        if (ended != null) {
            Text(ended, style = MaterialTheme.typography.labelLarge, color = secondaryTint)
        } else {
            Text(
                text = if (card.isConnected) lang.pick(en = "Connected. Let the bot carry on.", zh = "已连接，可以让机器人继续。")
                else lang.pick(en = "Connect it in OpenMausBot on your computer.", zh = "请在电脑版 OpenMausBot 中连接。"),
                style = MaterialTheme.typography.bodySmall,
                color = secondaryTint,
            )
            RequestCardActions(
                primary = lang.pick(en = "Continue", zh = "继续"),
                secondary = lang.pick(en = "Dismiss", zh = "忽略"),
                primaryEnabled = botId != null && card.isConnected,
                busy = busy,
                error = error ?: card.error,
                onPrimary = { act("resume") },
                onSecondary = { act("dismiss") },
            )
        }
    }
}
