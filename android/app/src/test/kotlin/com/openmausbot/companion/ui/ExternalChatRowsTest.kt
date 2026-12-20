package com.openmausbot.companion.ui

import com.openmausbot.companion.core.ExternalAgentStep
import com.openmausbot.companion.core.TranscriptBlock
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals

class ExternalChatRowsTest {
    @Test
    fun mapsPromptsRepliesAndConsecutiveToolsInOrder() {
        val rows = externalChatRows(
            listOf(
                ExternalAgentStep(1, "user", content = "hello", timestamp = "1970-01-01T00:00:01Z"),
                ExternalAgentStep(2, content = "checking", timestamp = "1970-01-01T00:30:01Z"),
                ExternalAgentStep(3, toolName = "Read"),
                ExternalAgentStep(4, toolName = "Bash"),
                ExternalAgentStep(5, content = "**done**", timestamp = "1970-01-01T01:00:02Z"),
                ExternalAgentStep(1, "user", content = "again", timestamp = "invalid"),
            ),
            UiLanguage.EN,
        )
        assertEquals(5, rows.size)
        assertEquals("hello", (rows[0].block as TranscriptBlock.User).text)
        assertEquals("checking", (rows[1].block as TranscriptBlock.Assistant).text)
        assertEquals(listOf("Read", "Bash"), (rows[2].block as TranscriptBlock.ActivityGroup).items.map { it.rawToolName })
        assertEquals("**done**", (rows[3].block as TranscriptBlock.Assistant).text)
        assertEquals("again", (rows[4].block as TranscriptBlock.User).text)
        assertEquals(rows.size, rows.distinctBy { it.key }.size)
        assertEquals(listOf(1000.0, null, null, 3602000.0, null), rows.map { it.separator })
    }
}
