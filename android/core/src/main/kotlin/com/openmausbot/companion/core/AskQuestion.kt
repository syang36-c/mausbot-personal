package com.openmausbot.companion.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

/**
 * Structured questions raised by a provider's own "ask the human" tool —
 * Claude's built-in `AskUserQuestion`.
 *
 * A port of `shared/ask-question.ts`, kept in step with
 * `ios/Sources/CompanionCore/AskQuestion.swift`. The desktop re-reads that
 * tool's input into these questions and puts them on the card; the phone
 * renders them and sends back the same answer text the desktop would, so a
 * question answered here is indistinguishable from one answered on the Mac.
 *
 * Every field but the question itself is optional. These payloads are
 * bot-authored and arrive inside a transcript: a question whose shape
 * surprises us must cost one card, never the whole conversation.
 */
@Serializable
data class AskQuestionOption(
    val label: String = "",
    /**
     * The model's one-line gloss under the label. Named `detail` because
     * `description` collides with nothing here but reads as a Kotlin
     * `toString` hook to anyone arriving from the Swift twin.
     */
    @SerialName("description") val detail: String? = null,
)

@Serializable
data class AskQuestion(
    val question: String = "",
    /** The short tab label the model gave this question ("Schedule", "Model"). */
    val header: String? = null,
    val multiSelect: Boolean? = null,
    /**
     * A question with no options is still answerable — the card always offers
     * free text — so a missing list is empty, not a failure.
     */
    val options: List<AskQuestionOption> = emptyList(),
    val custom: Boolean? = null,
    val optional: Boolean? = null,
) {
    val allowsMultiple: Boolean get() = multiSelect == true

    /**
     * What the tab shows. The model names most questions; a numbered fallback
     * keeps the tabs distinguishable when it does not.
     */
    fun tabLabel(position: Int): String = header?.takeIf { it.isNotEmpty() } ?: "Question $position"
}

@Serializable
data class QuestionRequestCardData(
    val version: Int = 1,
    val questions: List<AskQuestion> = emptyList(),
    /**
     * Where the ask came from: a tool call (null) or a block the harness parsed
     * out of model-authored output ("output"). Badge data only — it never
     * changes how a card is answered.
     */
    val origin: String? = null,
    val declinable: Boolean? = null,
)

/**
 * The answer text, byte-for-byte what `shared/ask-question.ts` produces.
 *
 * It reaches the model as the tool's own result, so it has to stand on its
 * own: name each question, then what was picked for it.
 */
object AskQuestionAnswer {
    /**
     * The lead-in exists for the model — the answer is delivered on the
     * permission contract's deny channel, so it has to say what it is. The
     * card strips it back off when it shows a person what they sent.
     */
    const val PREAMBLE = "The user answered your questions."

    private const val JSON_LEAD = "Answers (JSON):\n"

    fun format(questions: List<AskQuestion>, answers: List<List<String>>): String {
        val pairs = questions.mapIndexedNotNull { index, question ->
            val picked = answers.getOrElse(index) { emptyList() }
                .map { it.trim() }
                .filter { it.isNotEmpty() }
            if (picked.isEmpty()) null else question.question to picked.joinToString(", ")
        }
        if (pairs.isEmpty()) return ""
        // A newline inside a question or answer could read as the next Q:/A: header; JSON keeps it as text.
        if (pairs.any { (asked, answer) -> "\n" in asked + answer || "\r" in asked + answer }) {
            val json = JsonArray(pairs.map { (asked, answer) -> JsonArray(listOf(JsonPrimitive(asked), JsonPrimitive(answer))) })
            return "$PREAMBLE\n\n$JSON_LEAD$json"
        }
        return "$PREAMBLE\n\n${pairs.joinToString("\n\n") { (asked, answer) -> "Q: $asked\nA: $answer" }}"
    }

    /** The same answer without the model-facing lead-in, for a settled card. */
    fun withoutPreamble(answer: String): String {
        val lead = "$PREAMBLE\n\n"
        val body = if (answer.startsWith(lead)) answer.removePrefix(lead) else answer
        if (!body.startsWith(JSON_LEAD)) return body
        val pairs = runCatching { CompanionJson.parseToJsonElement(body.removePrefix(JSON_LEAD)).jsonArray }.getOrNull() ?: return body
        return pairs.joinToString("\n\n") { "Q: ${it.jsonArray[0].jsonPrimitive.content}\nA: ${it.jsonArray[1].jsonPrimitive.content}" }
    }
}
