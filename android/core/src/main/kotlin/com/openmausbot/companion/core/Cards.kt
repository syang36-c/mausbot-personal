package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

/** What bots leave the person as cards, from `GET /api/cards`; mirrors `shared/cards.ts`. */
@Serializable
data class PendingCard(
    val id: String,
    /** act | learn | news */
    val kind: String,
    /** The automation or bot it is from, as the person knows it. */
    val from: String = "",
    val botId: String = "",
    /** The chat it was said in, and the message there. */
    val threadId: String = "",
    val messageId: String? = null,
    val title: String = "",
    val blocks: List<CardBlock> = emptyList(),
    /** Answers to pick from, when a pick is all it needs. */
    val choices: List<String> = emptyList(),
    val createdAt: Double = 0.0,
    /** The card's own conversation, from the first words said about it. */
    val talkThreadId: String? = null,
)

/** `kind`: heading | text | item | code | links */
@Serializable
data class CardBlock(val kind: String = "text", val parts: List<CardPart> = emptyList())

@Serializable
data class CardPart(val text: String = "", val strong: Boolean = false, val code: Boolean = false, val href: String? = null)

@Serializable
internal data class CardsView(val cards: List<PendingCard> = emptyList())

object Cards {
    private val OPEN_CHOICE_RE = Regex("""^.+?[<＜〈][^<>＜＞〈〉]*[>＞〉]$""")
    private val INLINE_MARK_RE = Regex("""[\\`*_\[\]~<]""")

    /** "Keep: <for what>" is an answer the person has to finish. */
    fun isOpenChoice(choice: String): Boolean = OPEN_CHOICE_RE.matches(choice)

    fun plain(blocks: List<CardBlock>): String =
        blocks.joinToString("\n") { block ->
            val text = block.parts.joinToString("") { it.text }
            if (block.kind == "item" && !Markdown.bringsOwnMark(text)) "• $text" else text
        }

    fun markdown(blocks: List<CardBlock>): String = blocks.joinToString("\n\n") { block ->
        when (block.kind) {
            "code" -> "~~~~\n${block.parts.joinToString("") { it.text }}\n~~~~"
            "heading" -> "### ${inline(block.parts).replace('\n', ' ')}"
            "item" -> "- ${inline(block.parts)}"
            else -> inline(block.parts)
        }
    }

    private fun inline(parts: List<CardPart>): String = parts.joinToString("") { part ->
        val text = if (part.code) "`${part.text}`" else part.text.replace(INLINE_MARK_RE) { "\\${it.value}" }
        val strong = if (part.strong && part.text.isNotBlank()) "**$text**" else text
        if (part.href != null) "[$strong](<${part.href}>)" else strong
    }
}

/** The to-do ring a reminder sounds for, as `POST /api/todos/ops` takes it in `target`. */
data class ReminderRef(val todoId: String, val ringId: String, val attempt: Int)

@Serializable
internal data class TodoOpsResponse(val results: List<TodoOpResult> = emptyList())

@Serializable
internal data class TodoOpResult(val status: String = "", val text: String? = null)
