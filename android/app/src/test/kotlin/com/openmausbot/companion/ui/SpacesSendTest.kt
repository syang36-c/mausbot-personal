package com.openmausbot.companion.ui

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
    fun aBlockedPromptTakesTheTypedAnswerWithForce() {
        assertTrue(forcesExternalSend("blocked"))
        assertTrue(forcesExternalSend("working"))
        assertFalse(forcesExternalSend("idle"))
        assertFalse(forcesExternalSend(null))
    }

    @Test
    fun aRuleAsWideAsTheTerminalFitsOneLine() {
        assertEquals("─".repeat(40) + "\n│ a ─── b │", shortenRules("─".repeat(200) + "\n│ a ─── b │"))
    }
}
