package com.openmausbot.companion.ui

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Room

data class MentionQuery(
    val start: Int,
    val end: Int,
    val query: String,
)

/**
 * Pure rules for `@mention` detection, member filtering, and insertion in group chats.
 */
object MentionRules {
    /**
     * Detects an active `@query` token immediately before [cursor] when `@` is at
     * index 0 or preceded by whitespace, and `query` contains no whitespace.
     */
    fun activeQuery(text: String, cursor: Int): MentionQuery? {
        if (cursor <= 0 || cursor > text.length) return null
        for (i in (cursor - 1) downTo 0) {
            val ch = text[i]
            if (ch.isWhitespace()) return null
            if (ch == '@') {
                val validBoundary = i == 0 || text[i - 1].isWhitespace()
                if (!validBoundary) return null
                return MentionQuery(
                    start = i,
                    end = cursor,
                    query = text.substring(i + 1, cursor),
                )
            }
        }
        return null
    }

    /**
     * Returns the bots eligible to be mentioned in [room].
     * For the Everyone room with an empty [Room.memberIds], all non-hidden bots are returned.
     */
    fun mentionableBots(room: Room, bots: List<Bot>): List<Bot> =
        if (room.isEveryoneRoom() && room.memberIds.isEmpty()) {
            bots.filter { it.hidden != true }
        } else {
            room.memberIds.mapNotNull { id -> bots.firstOrNull { it.id == id } }
        }

    /**
     * Case-insensitive prefix-first, then substring match on `bot.name` or `bot.id`.
     */
    fun filterBots(candidates: List<Bot>, query: String): List<Bot> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return candidates
        val prefix = mutableListOf<Bot>()
        val substring = mutableListOf<Bot>()
        for (bot in candidates) {
            val name = bot.name.lowercase()
            val id = bot.id.lowercase()
            when {
                name.startsWith(q) || id.startsWith(q) -> prefix += bot
                name.contains(q) || id.contains(q) -> substring += bot
            }
        }
        return prefix + substring
    }

    /**
     * Replaces the `@query` range in [value] with `"@$botName "` and moves the
     * selection cursor immediately after the trailing space.
     */
    fun insertMention(value: TextFieldValue, query: MentionQuery, botName: String): TextFieldValue {
        val start = query.start.coerceIn(0, value.text.length)
        val end = query.end.coerceIn(start, value.text.length)
        val insertion = "@$botName "
        val nextText = value.text.replaceRange(start, end, insertion)
        return TextFieldValue(
            text = nextText,
            selection = TextRange(start + insertion.length),
        )
    }
}
