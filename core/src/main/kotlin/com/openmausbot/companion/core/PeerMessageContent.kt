package com.openmausbot.companion.core

/**
 * Which peer action put a `role == "user"` line in the transcript. The names are
 * the desktop's own `SH` map / `ask_bot` family, so the wire strings stay
 * recognisable; [PeerMessageContent.actionLabel] turns them into the header
 * suffix the reader sees.
 */
enum class PeerDelivery(val wire: String) {
    ASK_BOT("ask_bot"),
    DELEGATE_BOT("delegate_bot"),
    START_THREAD("start_thread"),
    COORDINATE_BOTS("coordinate_bots"),
}

/**
 * Display projection of a peer-ask / incident-report message — the port of
 * `ni()`, `Uv()`, `tx()` and the action-label table in desktop PC 0.1.206.
 *
 * The computer stores these lines as `role: "user"`, `kind: "text"`, either with
 * a `peerAsk` envelope (incident reports always are) or with a bracketed
 * `@bot` header on the text. They are NOT the person's own words, so the app
 * must never render them as the right-aligned "mine" bubble or let them enter
 * user edit branches. Stored prompts keep their model-facing trust boundaries;
 * this is a projection only.
 *
 * Spoof prevention mirrors the desktop exactly: without [Message.peerAsk] the
 * only trusted signal is [PEER_HEADER] — the `@bot` forms — so a hand-typed
 * `[From OpenMausBot · incident report …]` stays the person's own message.
 */
data class PeerMessageContent(
    val botId: String,
    val name: String,
    val delivery: PeerDelivery,
    val body: String,
    val unattended: Boolean = false,
) {
    companion object {
        /** Desktop PC 0.1.206 `PEER_HEADER`. Anchored at the start of the text. */
        val PEER_HEADER: Regex = Regex(
            """^\[(?:From @([^·\]]+?) \(bot\) · (message|assignment) · |(Message from|Delegated by|Thread opened by) @([^,\]]+), another bot in this OpenMausBot workspace)[^\]]*\]\s*""",
        )

        /** Desktop `Ga`: the untrusted `[From …]` lead-in stripped from a preview. */
        private val FROM_LEAD = Regex("""^\[From [^\]\n]*\]?\s*""")

        /** Desktop `tx`'s retry check, against the original trimmed body. */
        private val RETRY_LEAD = Regex("""^\[From [^·]*· retry ·""")

        private val WHITESPACE_RUN = Regex("""\s+""")

        /** `AH` in the desktop bundles: longer than this is compact by default. */
        const val COMPACT_LENGTH: Int = 160

        /** `TH`: more lines than this is compact by default. */
        const val COMPACT_LINES: Int = 3

        /** `VA`: the one-line preview never exceeds this many characters. */
        const val PREVIEW_LENGTH: Int = 240

        private const val RETRY_JA = "前回の実行が停止したため再試行しました"
        private const val RETRY_EN = "Tried again after the last run stopped"
        private const val RETRY_ZH = "上次运行中断，已重试"

        /**
         * The desktop's `ni(e)`, applied to a message already known to be
         * `role == USER && kind == TEXT` (see [Message.peerAskContent]).
         *
         * Returns null when neither [Message.peerAsk] nor the header names a
         * sender — such a line is ordinary user text.
         */
        fun parse(message: Message): PeerMessageContent? {
            val text = message.text.orEmpty()
            val header = PEER_HEADER.find(text)
            val ask = message.peerAsk
            // PC: `e.peerAsk?.name ?? (n?.[1] ?? n?.[4])?.trim()`.
            val name = ask?.name ?: headerName(header)
            if (name.isNullOrBlank()) return null
            val delivery = if (header != null) {
                deliveryFor(header.groupValues[2].ifEmpty { header.groupValues[3] })
            } else {
                PeerDelivery.ASK_BOT
            }
            return PeerMessageContent(
                botId = ask?.botId.orEmpty(),
                name = name,
                delivery = delivery,
                // Header matched: the remainder after it. Not matched (an incident report
                // carried by peerAsk): the raw text, lead-in included.
                body = if (header != null) text.substring(header.value.length) else text,
                unattended = ask?.unattended == true,
            )
        }

        private fun headerName(header: MatchResult?): String? {
            if (header == null) return null
            val captured = header.groupValues[1].ifEmpty { header.groupValues[4] }
            return captured.trim().takeIf { it.isNotEmpty() }
        }

        private fun deliveryFor(key: String): PeerDelivery = when (key) {
            "assignment", "Delegated by" -> PeerDelivery.DELEGATE_BOT
            "Thread opened by" -> PeerDelivery.START_THREAD
            else -> PeerDelivery.ASK_BOT
        }

        /** Desktop `Uv`: the body collapses by default past 160 chars or 3 lines. */
        fun isCompactDefault(body: String): Boolean {
            val trimmed = body.trim()
            return trimmed.length > COMPACT_LENGTH || trimmed.lines().size > COMPACT_LINES
        }

        /**
         * Desktop `tx` + `Oh`: strip the `[From …]` lead-in, fall back to the
         * retry wording for a stopped retry or an empty remainder, collapse all
         * whitespace into single spaces, and cut at 240 characters with `…`.
         */
        fun compactPreview(body: String, lang: UiLanguage): String {
            val trimmed = body.trim()
            val isRetry = RETRY_LEAD.containsMatchIn(trimmed)
            val stripped = if (FROM_LEAD.containsMatchIn(trimmed)) {
                FROM_LEAD.replace(trimmed, "").trim()
            } else {
                trimmed
            }
            if (isRetry || stripped.isEmpty()) return lang.pick(en = RETRY_EN, ja = RETRY_JA, zh = RETRY_ZH)
            val collapsed = WHITESPACE_RUN.replace(stripped, " ")
            return if (collapsed.length > PREVIEW_LENGTH) {
                collapsed.take(PREVIEW_LENGTH).trimEnd() + "…"
            } else {
                collapsed
            }
        }

        /** The sender-header suffix after the bot name (`· <label>`). */
        fun actionLabel(delivery: PeerDelivery, lang: UiLanguage): String = when (delivery) {
            PeerDelivery.ASK_BOT -> lang.pick(en = "asked", ja = "質問しました", zh = "提了一个问题")
            PeerDelivery.DELEGATE_BOT -> lang.pick(en = "handed on a task", ja = "タスクを任せました", zh = "转交了一项任务")
            PeerDelivery.START_THREAD -> lang.pick(en = "opened this thread", ja = "このスレッドを開きました", zh = "开启了这个对话")
            PeerDelivery.COORDINATE_BOTS -> lang.pick(en = "sent a request", ja = "リクエストを送りました", zh = "发来了一个请求")
        }
    }
}

/**
 * The peer projection of this message, or null when it is not a peer message.
 * Only a user-authored text line can be one, exactly like the desktop's
 * `ni()` guard (`e.role !== "user"` → null).
 */
val Message.peerAskContent: PeerMessageContent?
    get() = if (role == Message.Role.USER && kind == Message.Kind.TEXT) {
        PeerMessageContent.parse(this)
    } else {
        null
    }

/**
 * True when the person actually wrote this line: a user message that is not a
 * peer-ask / incident-report projection. Alignment, bubble colour, edit
 * branches and the edit/retry action all key off this rather than
 * `role == USER`.
 */
val Message.isUserAuthored: Boolean
    get() = role == Message.Role.USER && peerAskContent == null
