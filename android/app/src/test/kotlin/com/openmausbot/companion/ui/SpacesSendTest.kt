package com.openmausbot.companion.ui

import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SpacesSendTest {
    @Test
    fun sendSuccessKeepsNewDraft() {
        val success = Result.success(Unit)
        val sent = " run "
        assertFalse(shouldClearDraft(sent, "next", success))
        assertFalse(shouldClearDraft(sent, "run", success))
        assertTrue(shouldClearDraft(sent, sent, success))
        assertFalse(shouldClearDraft(sent, sent, Result.failure(IllegalStateException())))
        assertFalse(shouldClearDraft(null, sent, success))
    }

    @Test
    fun typedTextIsAnAnswerOnlyToAQuestionInView() {
        fun detail(attention: String, choices: List<String> = emptyList(), screen: String? = "Trust this folder?") =
            ExternalAgentDetail(ExternalAgent("a", attention = attention), screenText = screen, choices = choices)
        assertTrue(answersPrompt(detail("blocked", listOf("Yes", "No")), "blocked", screenShown = false))
        assertTrue(answersPrompt(detail("blocked"), "blocked", screenShown = true))

        assertFalse(answersPrompt(detail("blocked"), "blocked", screenShown = false), "the conversation hides the question")
        assertFalse(answersPrompt(detail("blocked", screen = null), "blocked", screenShown = true), "the screen was not read")
        assertFalse(answersPrompt(detail("working"), "blocked", screenShown = true), "it just began to wait, and its question is not here yet")
        assertFalse(answersPrompt(detail("working"), "working", screenShown = true))
        assertFalse(answersPrompt(detail("idle", listOf("Opus", "Sonnet")), "idle", screenShown = false), "a menu left open")
        assertFalse(answersPrompt(null, null, screenShown = true))
    }

    @Test
    fun aRuleAsWideAsTheTerminalFitsOneLine() {
        assertEquals("─".repeat(40) + "\n│ a ─── b │", shortenRules("─".repeat(200) + "\n│ a ─── b │"))
    }
}
