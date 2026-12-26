package com.openmausbot.companion.core

import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString

/** How much of a bot's working activity the transcript shows. */
enum class ActivityDetail(val wireValue: String, val label: String, val caption: String) {
    FULL("full", "Full", "Every step a bot takes."),
    REDUCED("reduced", "Reduced", "Steps fold into one line. Failures always show."),
    HIDDEN("hidden", "Hidden", "No activity, only messages."),
    ;

    companion object {
        fun fromWire(value: String?): ActivityDetail =
            entries.firstOrNull { it.wireValue == value } ?: FULL
    }
}

/** One user-editable chip on the composer's quick-reply row. */
@Serializable
data class QuickReply(
    val id: String = UUID.randomUUID().toString(),
    val title: String,
    val prompt: String,
    val icon: String,
) {
    companion object {
        val DEFAULTS: List<QuickReply> = listOf(
            QuickReply("default.next", "Continue", "Please continue", "next"),
            QuickReply("default.summary", "Summarize", "Summarize what we have so far", "explain"),
        )

        val ICON_CHOICES: List<String> = listOf(
            "next", "diff", "tests", "explain", "build", "bug", "document", "terminal",
            "send", "search", "history", "list",
        )

        fun encode(replies: List<QuickReply>): String =
            runCatching { CompanionJson.encodeToString(replies) }.getOrDefault("")

        /**
         * An empty or corrupt store falls back to defaults. An encoded empty list is a deliberate
         * choice and remains empty.
         */
        fun decode(json: String): List<QuickReply> {
            if (json.isEmpty()) return DEFAULTS
            val decoded = runCatching {
                CompanionJson.decodeFromString<List<QuickReply>>(json)
            }.getOrElse { return DEFAULTS }
            val ids = decoded.map { it.id.trim() }
            if (ids.any(String::isEmpty) || ids.toSet().size != ids.size) return DEFAULTS
            return decoded
        }
    }
}

/** A transcript item: one message, consecutive activity, or completed narration. */
sealed interface TranscriptRow {
    val head: Message
    val id: String
    val at: Double get() = head.at
    val endAt: Double
    val role: Message.Role get() = head.role
    val kind: Message.Kind get() = head.kind
    val senderName: String? get() = head.from?.name

    /** Search and pagination anchors can land inside a folded row. */
    fun containsMessage(messageId: String): Boolean = when (this) {
        is Single -> message.id == messageId
        is ActivityRun -> items.any { it.id == messageId }
        is AssistantTurn -> items.any { it.id == messageId }
    }

    data class Single(val message: Message) : TranscriptRow {
        override val head: Message get() = message
        override val id: String get() = message.id
        override val endAt: Double get() = message.at
    }

    data class ActivityRun(val items: List<Message>) : TranscriptRow {
        init {
            require(items.isNotEmpty()) { "An activity run must contain at least one message." }
        }

        override val head: Message get() = items.first()
        override val id: String get() = "run.${head.id}"
        override val endAt: Double get() = items.last().at
        val running: Boolean get() = items.any { it.tool?.ok == null }
    }

    data class AssistantTurn(val turnId: String, val items: List<Message>, val elapsed: Double) : TranscriptRow {
        init {
            require(items.isNotEmpty()) { "A turn fold must contain narration." }
        }

        override val head: Message get() = items.first()
        override val id: String get() = "turn.$turnId"
        override val endAt: Double get() = items.last().at
        val label: String get() = label(UiLanguage.EN)

        fun label(lang: UiLanguage): String {
            if (elapsed < 1_000) return lang.pick(en = "Worked", zh = "已完成")
            val seconds = (elapsed / 1_000).toLong()
            val duration = when (lang) {
                UiLanguage.ZH -> when {
                    seconds < 60 -> "${seconds} 秒"
                    seconds < 3_600 -> "${seconds / 60} 分 ${seconds % 60} 秒"
                    else -> "${seconds / 3_600} 小时 ${seconds % 3_600 / 60} 分 ${seconds % 60} 秒"
                }
                UiLanguage.EN -> when {
                    seconds < 60 -> "${seconds}s"
                    seconds < 3_600 -> "${seconds / 60}m ${(seconds % 60).toString().padStart(2, '0')}s"
                    else -> "${seconds / 3_600}h ${(seconds % 3_600 / 60).toString().padStart(2, '0')}m ${(seconds % 60).toString().padStart(2, '0')}s"
                }
            }
            return lang.pick(en = "Worked for $duration", zh = "耗时 $duration")
        }
    }
}

/**
 * The one line a roster row shows under a chat's name.
 *
 * Folded by the same rule as the transcript, and for the same reason: a reader who has turned
 * activity off has said they do not want to see tool calls, and the roster is where they see the
 * most of them — one per chat, on the screen they spend the most time on. Reading the preview off
 * the raw last message made "Hidden" mean "hidden in one place".
 */
fun rosterPreview(
    messages: List<Message>,
    detail: ActivityDetail,
    lang: UiLanguage = UiLanguage.EN,
): String =
    when (val last = transcriptRows(messages, detail).lastOrNull()) {
        null -> ""
        is TranscriptRow.Single -> previewText(last.message, lang)
        is TranscriptRow.ActivityRun -> stepCountLabel(last.items.size, last.running, lang)
        is TranscriptRow.AssistantTurn -> last.label(lang)
    }

/** What a fold of steps says while it is closed. */
fun stepCountLabel(count: Int, running: Boolean, lang: UiLanguage): String =
    if (running) lang.pick(en = "Running step $count", zh = "正在做第 $count 步") else lang.pick(en = "Ran $count steps", zh = "做了 $count 步")

/** What a single message reads as in a roster row. */
internal fun previewText(message: Message, lang: UiLanguage = UiLanguage.EN): String = when (message.kind) {
    Message.Kind.TEXT -> message.webhookContent?.task ?: message.text.orEmpty()
    // a pending card's question is the preview; the roster row already says
    // "waiting on you" beside it
    Message.Kind.OPTIONS -> {
        val card = message.card
        when {
            card == null -> ""
            card.isPending && card.requestId != null && card.subtitle.isNotEmpty() -> card.subtitle
            else -> card.title
        }
    }
    Message.Kind.ACTIVITY -> message.tool?.name.orEmpty()
    Message.Kind.SCREEN -> lang.pick(en = "Screenshot", zh = "屏幕截图")
    Message.Kind.DIGEST -> ""
    Message.Kind.COMPACTION -> message.compaction?.chipText ?: message.text.orEmpty()
    Message.Kind.WIDGET -> message.widget?.parsedRoot?.title?.takeIf { it.isNotBlank() }
        ?: message.text?.takeIf { it.isNotBlank() }
        ?: lang.pick(en = "Interactive card", zh = "交互卡片")
    Message.Kind.SECRET -> message.secret?.label?.takeIf { it.isNotBlank() }
        ?: message.text?.takeIf { it.isNotBlank() }
        ?: lang.pick(en = "Credential request", zh = "凭据请求")
    Message.Kind.SIGNIN, Message.Kind.CONNECTOR, Message.Kind.UNKNOWN -> message.text.orEmpty()
}

/**
 * The cause of a failed turn, which the server stores as an activity row named
 * "error: <cause>" (`packages/phone-protocol/src/failed-turn.ts`); null for any other row.
 */
val Message.failedTurnCause: String?
    get() = tool?.name?.takeIf { kind == Message.Kind.ACTIVITY && it.startsWith("error:") }?.removePrefix("error:")?.trim()

/**
 * Rows the harness writes about a turn rather than in it: tool chips and, since
 * Phase 0, the digest and compaction receipts. Hidden together, because a reader
 * who turned activity off does not want the summary of exactly those calls either.
 * Port of `isActivityReceipt` in `ChatPreferences.swift`.
 */
fun isActivityReceipt(message: Message): Boolean = when (message.kind) {
    Message.Kind.ACTIVITY -> message.failedTurnCause == null && !message.carriesFiles && !(message.tool?.ok == false && message.threadRef != null)
    Message.Kind.DIGEST, Message.Kind.COMPACTION -> true
    Message.Kind.OPTIONS -> message.card?.let { it.isPermission && !it.isPending } == true
    else -> false
}

/**
 * Fold a transcript to the selected activity detail. Failed steps are never folded in reduced
 * mode; hidden mode removes all activity except a failed turn, which is the reply's stand-in,
 * and a failure in another conversation, which opens that one.
 */
fun transcriptRows(messages: List<Message>, detail: ActivityDetail): List<TranscriptRow> {
    // Only a server completion marker makes narration foldable. Legacy and
    // unfinished turns stay visible, matching desktop and iOS.
    val narration = mutableMapOf<String, MutableList<Message>>()
    val startedAt = mutableMapOf<String, Double>()
    var lastUserAt: Double? = null
    val folds = mutableMapOf<String, TranscriptRow.AssistantTurn>()
    val hiddenIds = mutableSetOf<String>()
    for (message in messages) {
        if (message.role == Message.Role.USER) lastUserAt = message.at
        val turnId = message.turnId?.takeIf { it.isNotEmpty() } ?: continue
        if (message.role != Message.Role.BOT || message.kind != Message.Kind.TEXT) continue
        if (message.turnTerminal == true) {
            val items = narration.remove(turnId)?.takeIf { it.isNotEmpty() } ?: continue
            folds[items.first().id] = TranscriptRow.AssistantTurn(
                turnId, items.toList(), (message.at - (startedAt[turnId] ?: items.first().at)).coerceAtLeast(0.0),
            )
            hiddenIds.addAll(items.map { it.id })
        } else {
            if (turnId !in narration) startedAt[turnId] = lastUserAt ?: message.at
            narration.getOrPut(turnId) { mutableListOf() }.add(message)
        }
    }
    return buildList {
        val run = mutableListOf<Message>()
        fun flush() {
            when (run.size) {
                0 -> Unit
                1 -> add(TranscriptRow.Single(run.single()))
                else -> add(TranscriptRow.ActivityRun(run.toList()))
            }
            run.clear()
        }

        messages.forEach { message ->
            if (message.kind == Message.Kind.DIGEST || message.peerAsk?.incident != null) return@forEach
            val turn = folds[message.id]
            if (turn != null) {
                flush()
                add(turn)
            } else if (message.id in hiddenIds || (detail == ActivityDetail.HIDDEN && isActivityReceipt(message))) {
                // The reversible turn fold owns narration; Hidden owns tools.
            } else if (detail != ActivityDetail.REDUCED || message.kind != Message.Kind.ACTIVITY || message.carriesFiles) {
                flush()
                add(TranscriptRow.Single(message))
            } else if (message.tool?.ok == false) {
                flush()
                add(TranscriptRow.Single(message))
            } else {
                run += message
            }
        }
        flush()
    }
}

/**
 * What the person has not read: the messages after the last one that was on screen when they
 * read ([lastReadId]) or that they wrote, whichever is later. Empty when neither is in [messages].
 */
fun unreadMessages(messages: List<Message>, lastReadId: String?): List<Message> {
    val seen = maxOf(messages.indexOfLast { it.isUserAuthored }, messages.indexOfFirst { it.id == lastReadId })
    return if (seen < 0) emptyList() else messages.drop(seen + 1)
}
