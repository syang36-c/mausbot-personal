package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Room
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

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
    fun `a folded department shows the most pressing state under it`() {
        fun status(bots: List<Bot> = emptyList(), rooms: List<Room> = emptyList(), waiting: Set<String> = emptySet()) =
            RosterLayout.sectionStatus(bots, rooms, waiting)
        assertEquals(BotVisualStatus.IDLE, status(listOf(bot()), listOf(room())))
        assertEquals(BotVisualStatus.COMPLETED, status(listOf(bot(unread = true))))
        assertEquals(BotVisualStatus.COMPLETED, status(listOf(bot(tasks = listOf(BotTask(threadId = "t", unread = true))))))
        assertEquals(BotVisualStatus.COMPLETED, status(rooms = listOf(room(unread = true))))
        assertEquals(BotVisualStatus.WORKING, status(listOf(bot(busy = true)), listOf(room(unread = true))))
        assertEquals(BotVisualStatus.WORKING, status(rooms = listOf(room(working = true))))
        assertEquals(BotVisualStatus.WORKING, status(rooms = listOf(room(busyBotId = "b1"))))
        assertEquals(BotVisualStatus.NEEDS_ATTENTION, status(listOf(bot(busy = true)), listOf(room(id = "r1")), setOf("r1")))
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
