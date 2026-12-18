package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Room
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Issue #48 Phase 1: the twelve desktop accents and the collapsed-header dot. */
class DepartmentUiRulesTest {

    @Test
    fun `all twelve desktop colour names resolve in both themes`() {
        assertEquals(12, DepartmentPalette.NAMES.size)
        DepartmentPalette.NAMES.forEach { name ->
            val light = departmentAccentColor(name, isDark = false)
            val dark = departmentAccentColor(name, isDark = true)
            assertNotNull(light, "missing light accent for $name")
            assertNotNull(dark, "missing dark accent for $name")
            assertNotEquals(light, dark, "$name should brighten in dark mode")
        }
    }

    @Test
    fun `colour names are read case- and space-insensitively`() {
        assertEquals(
            departmentAccentColor("green", isDark = false),
            departmentAccentColor("  GREEN ", isDark = false),
        )
    }

    @Test
    fun `an unknown or absent colour is no accent at all`() {
        assertNull(departmentAccentColor(null, isDark = false))
        assertNull(departmentAccentColor("", isDark = false))
        assertNull(departmentAccentColor("chartreuse", isDark = false))
    }

    @Test
    fun `an idle department needs no dot`() {
        val attention = RosterLayout.sectionAttentionState(
            bots = listOf(bot()),
            rooms = listOf(room()),
            waitingChatIds = emptySet(),
        )
        assertFalse(attention.showsDot)
        assertEquals(RosterLayout.SectionAttentionState(), attention)
    }

    @Test
    fun `unread on a bot or any of its threads lights the dot`() {
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = listOf(bot(unread = true)),
                rooms = emptyList(),
                waitingChatIds = emptySet(),
            ).showsDot,
        )
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = listOf(bot(tasks = listOf(BotTask(threadId = "t", unread = true)))),
                rooms = emptyList(),
                waitingChatIds = emptySet(),
            ).showsDot,
        )
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = emptyList(),
                rooms = listOf(room(unread = true)),
                waitingChatIds = emptySet(),
            ).showsDot,
        )
    }

    @Test
    fun `a pending card on any visible chat lights the dot`() {
        val attention = RosterLayout.sectionAttentionState(
            bots = listOf(bot(id = "b1")),
            rooms = listOf(room(id = "r1")),
            waitingChatIds = setOf("r1"),
        )
        assertTrue(attention.waiting)
        assertTrue(attention.showsDot)
    }

    @Test
    fun `working bots and rooms light the dot`() {
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = listOf(bot(busy = true)),
                rooms = emptyList(),
                waitingChatIds = emptySet(),
            ).working,
        )
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = emptyList(),
                rooms = listOf(room(working = true)),
                waitingChatIds = emptySet(),
            ).working,
        )
        assertTrue(
            RosterLayout.sectionAttentionState(
                bots = emptyList(),
                rooms = listOf(room(busyBotId = "b1")),
                waitingChatIds = emptySet(),
            ).working,
        )
    }

    private fun bot(
        id: String = "b1",
        unread: Boolean = false,
        busy: Boolean? = null,
        tasks: List<BotTask>? = null,
    ) = Bot(
        id = id,
        threadId = "t-$id",
        name = "Bot $id",
        unread = unread,
        busy = busy,
        tasks = tasks,
    )

    private fun room(
        id: String = "r1",
        unread: Boolean = false,
        working: Boolean = false,
        busyBotId: String? = null,
    ) = Room(
        id = id,
        threadId = "t-$id",
        name = "Room $id",
        memberIds = emptyList(),
        defaultResponder = GroupResponder("auto"),
        bulletin = "",
        unread = unread,
        createdAt = 0.0,
        section = "Research",
        busyBotId = busyBotId,
        working = working,
    )
}
