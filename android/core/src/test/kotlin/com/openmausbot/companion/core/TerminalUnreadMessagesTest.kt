package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals

class TerminalUnreadMessagesTest {
    private fun sent(typed: String, after: Int = 5, path: String = "") = SentMessage(listOf(typed, path).filter(String::isNotEmpty).joinToString("\n"), typed, after)
    private fun user(index: Int, text: String) = ExternalAgentStep(index, "user", content = text)

    @Test
    fun aMessageWaitsUntilTheConversationRecordsIt() {
        val message = listOf(sent("先别装，\n我看一眼"))
        val untouched = listOf(user(4, "先别装，我看一眼"), ExternalAgentStep(6, content = "先别装，我看一眼"), user(7, "<hc from=\"t2 fix\">先别装，我看一眼</hc>"), user(8, "别的话"))
        assertEquals(message, unreadMessages(message, untouched))
        assertEquals(emptyList(), unreadMessages(message, untouched + user(9, "先别装，\n我看一眼")))
    }

    @Test
    fun oneThatWasReadEndsTheWaitOfThoseBeforeIt() {
        val (first, second, third) = listOf(sent("第一条"), sent("第二条"), sent("第三条"))
        assertEquals(listOf(third), unreadMessages(listOf(first, second, third), listOf(user(6, "第二条"))))
    }

    @Test
    fun filesAndSkillsAreRecognisedByTheWordsBesideThem() {
        assertEquals(emptyList(), unreadMessages(listOf(sent("看这张图", path = "/tmp/a.png")), listOf(user(6, "[Image #1] 看这张图"))))
        assertEquals(emptyList(), unreadMessages(listOf(sent("", path = "/tmp/a.png")), listOf(user(6, "[Image #1]"))))
        val skill = "<command-message>plans</command-message>\n<command-name>/plans</command-name>\n<command-args>手机页</command-args>"
        assertEquals(emptyList(), unreadMessages(listOf(sent("/plans 手机页")), listOf(user(6, skill))))
    }
}
