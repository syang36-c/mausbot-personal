package com.openmausbot.companion.ui

import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class MessageRowTest {
    @Test
    fun shellApprovalDetailsKeepTheFullCommandForChatAndInbox() {
        val command = "sh -c '" + "x".repeat(300) + "'"
        val card = OptionCard(
            title = "Run command",
            subtitle = command.take(200),
            requestType = "permission",
            tool = "shell",
            requestId = "request-1",
            options = listOf("Allow", "Deny"),
            reviewCommand = command,
            reviewReason = "inspect output",
        )

        val details = ApprovalChoices.reviewDetails(card, UiLanguage.EN)
        assertTrue(details.contains(command))
        assertTrue(details.contains("Reason · inspect output"))
        assertEquals(command.length + 2 + "Reason · inspect output".length, details.length)
    }
}
