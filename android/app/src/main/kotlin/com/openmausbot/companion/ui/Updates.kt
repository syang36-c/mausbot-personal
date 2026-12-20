package com.openmausbot.companion.ui

import androidx.compose.runtime.Immutable
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.PendingApproval
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.takeLastCharacters
import com.openmausbot.companion.core.visibleTasks

/**
 * What the Updates pill shows: only the chats doing something — the port of
 * `ios/App/Updates.swift`.
 *
 * Three kinds, in the order a person cares about them — a bot that has stopped
 * and needs an answer, a bot mid-turn, and a bot that finished with something you
 * have not read. A bot that is idle and read is not an update and never appears
 * here; that is what the roster below is for.
 */
internal enum class UpdateKind { NEEDS_YOU, WORKING, TO_REVIEW }

@Immutable
internal data class ChatUpdate(
    val chat: Chat,
    val kind: UpdateKind,
    /** One line under the name — the question, what it is doing, or what it said. */
    val line: String,
    /** The card to answer, when [kind] is [UpdateKind.NEEDS_YOU]. */
    val card: OptionCard? = null,
    /** The backing approval message, when [kind] is [UpdateKind.NEEDS_YOU]. */
    val message: Message? = null,
) {
    val id: String get() = chat.conversationId
}

internal val CompanionState.updates: List<ChatUpdate>
    get() = updates(pendingApprovals)

/**
 * The same derivation for a caller that already holds the pending approvals.
 * [CompanionState.pendingApprovals] walks every thread's visible transcript, and
 * the roster reads it for its own rows on the frame it draws the pill.
 */
internal fun CompanionState.updates(pending: List<PendingApproval>, lang: UiLanguage = UiLanguage.EN): List<ChatUpdate> {
    val out = mutableListOf<ChatUpdate>()
    val seen = mutableSetOf<String>()

    // Newest approval first, one per conversation: the pill headlines the most recent
    // thing that stopped, and the sheet lists the rest.
    for (approval in pending) {
        val chat = ThreadResolution.chatOrNull(this, approval.threadId) ?: continue
        if (!seen.add(chat.conversationId)) continue
        val card = approval.message.card
        // iOS writes `card?.subtitle ?? card?.title ?? ""`, where `subtitle` is
        // not optional — so the title arm is reachable only for a null card, and
        // an empty subtitle stays empty rather than falling back to the title.
        out += ChatUpdate(chat, UpdateKind.NEEDS_YOU, card?.subtitle.orEmpty(), card, approval.message)
    }

    for (bot in bots) {
        if (bot.hidden == true) continue
        // Old desktops expose only the selected conversation. New desktops
        // expose each task's own runtime flags, including active siblings.
        val conversations = if (bot.tasks == null) listOf(bot)
            else bot.visibleTasks.mapNotNull { bot.forTask(it.threadId) }
        for (conversation in conversations) {
            val chat = Chat.BotChat(conversation)
            if (!seen.add(chat.conversationId)) continue
            val held = pendingQueued[conversation.threadId]?.size ?: 0
            when {
                conversation.activity == "waiting-on-you" ->
                    out += ChatUpdate(chat, UpdateKind.NEEDS_YOU, lang.pick(en = "Waiting on you", zh = "等你回复"))
                held > 0 ->
                    out += ChatUpdate(
                        chat, UpdateKind.WORKING,
                        queuedLine(held, lang),
                    )
                conversation.busy == true ->
                    out += ChatUpdate(chat, UpdateKind.WORKING, workingLine(chat.threadId, lang))
                conversation.unread ->
                    out += ChatUpdate(chat, UpdateKind.TO_REVIEW, lastLine(chat.threadId, lang))
            }
        }
    }

        for (room in rooms) {
            val chat = Chat.RoomChat(room)
            if (chat.conversationId in seen) continue
            val held = pendingQueued[room.threadId]?.size ?: 0
            when {
                held > 0 -> {
                    seen += chat.conversationId
                    out += ChatUpdate(
                        chat, UpdateKind.WORKING,
                        queuedLine(held, lang),
                    )
                }
                room.busyBotId != null -> {
                seen += chat.conversationId
                out += ChatUpdate(chat, UpdateKind.WORKING, workingLine(room.threadId, lang))
            }
            room.unread -> {
                seen += chat.conversationId
                out += ChatUpdate(chat, UpdateKind.TO_REVIEW, lastLine(room.threadId, lang))
            }
        }
    }

    // Stable, so what each pass appended survives the grouping: approvals newest
    // first, then bots and rooms in fleet order.
    return out.sortedBy(ChatUpdate::kind)
}

private fun queuedLine(held: Int, lang: UiLanguage): String =
    if (held == 1) {
        lang.pick(en = "Queued — waiting for an available slot", zh = "已排队，等待空闲名额")
    } else {
        lang.pick(en = "$held messages queued", zh = "$held 条消息已排队")
    }

private fun CompanionState.workingLine(threadId: String, lang: UiLanguage): String {
    val live = streaming[threadId]
    if (!live.isNullOrEmpty()) return live.takeLastCharacters(STREAM_TAIL).replace('\n', ' ')
    val last = visibleTranscript(threadId).lastOrNull()
    if (last?.kind == Message.Kind.ACTIVITY) last.tool?.let { return it.name }
    return lang.pick(en = "Working…", zh = "工作中…")
}

private fun CompanionState.lastLine(threadId: String, lang: UiLanguage): String {
    val last = visibleTranscript(threadId).lastOrNull() ?: return ""
    return when (last.kind) {
        Message.Kind.TEXT, Message.Kind.SIGNIN, Message.Kind.CONNECTOR, Message.Kind.UNKNOWN -> last.text.orEmpty()
        Message.Kind.OPTIONS -> last.card?.title.orEmpty()
        Message.Kind.ACTIVITY -> last.tool?.name.orEmpty()
        Message.Kind.SCREEN -> lang.pick(en = "Screenshot", zh = "截图")
        Message.Kind.DIGEST -> ""
        Message.Kind.COMPACTION -> last.compaction?.chipText ?: last.text.orEmpty()
        Message.Kind.WIDGET -> last.text?.takeIf { it.isNotBlank() }
            ?: last.widget?.settled?.label?.takeIf { it.isNotBlank() }
            ?: lang.pick(en = "Interactive card", zh = "交互卡片")
        Message.Kind.SECRET -> last.secret?.label?.takeIf { it.isNotBlank() }
            ?: last.text.orEmpty()
    }
}

/** How much of a streaming turn the working line carries. */
private const val STREAM_TAIL = 120

/**
 * The words the pill and the sheet put around a derivation, kept out of the
 * composables so they can be pinned without a device.
 */
internal object UpdatesSummary {
    /** At most this many faces stack in the pill. */
    const val MASCOTS = 3

    const val EMPTY_TITLE = "Nothing needs you"
    const val EMPTY_DESCRIPTION =
        "When a bot stops for an answer, is mid-task, or finishes something, it shows up here."

    /** The pill's first line: who, and what they are doing about it. */
    fun headline(updates: List<ChatUpdate>, lang: UiLanguage = UiLanguage.EN): String {
        val first = updates.firstOrNull() ?: return lang.pick(en = "All quiet", zh = "暂无新动态")
        return when (first.kind) {
            UpdateKind.NEEDS_YOU -> lang.pick(en = "${first.chat.name} needs you", zh = "${first.chat.name} 需要你处理")
            UpdateKind.WORKING -> lang.pick(en = "${first.chat.name} is working", zh = "${first.chat.name} 工作中")
            UpdateKind.TO_REVIEW -> lang.pick(en = "${first.chat.name} has an update", zh = "${first.chat.name} 有新更新")
        }
    }

    /**
     * The pill's second line: the one update's own line while it is alone, and
     * how many others there are once it is not.
     */
    fun subline(updates: List<ChatUpdate>, lang: UiLanguage = UiLanguage.EN): String {
        val first = updates.firstOrNull() ?: return lang.pick(en = "Nothing needs you", zh = "没有需要你处理的事项")
        val rest = updates.size - 1
        if (rest == 0) return first.line.ifEmpty { " " }
        return lang.pick(
            en = if (rest == 1) "1 more update" else "$rest more updates",
            zh = "另有 ${rest} 条更新",
        )
    }

    /** The sheet's header, beside the title. */
    fun count(updates: List<ChatUpdate>, lang: UiLanguage = UiLanguage.EN): String =
        if (updates.isEmpty()) {
            lang.pick(en = "All quiet", zh = "暂无新动态")
        } else {
            lang.pick(en = "${updates.size} active", zh = "${updates.size} 个运行中")
        }

    fun section(kind: UpdateKind, lang: UiLanguage = UiLanguage.EN): String = when (kind) {
        UpdateKind.NEEDS_YOU -> lang.pick(en = "Needs you", zh = "待你处理")
        UpdateKind.WORKING -> lang.pick(en = "Working", zh = "工作中")
        UpdateKind.TO_REVIEW -> lang.pick(en = "To review", zh = "待查看")
    }

    /**
     * The heading as the sheet draws it. Uppercased by the invariant rules, which
     * is what Swift's `uppercased()` does — a reader in `tr-TR` must still read
     * WORKING and not WORKİNG.
     */
    fun sectionLabel(kind: UpdateKind): String = section(kind).uppercase()
}
