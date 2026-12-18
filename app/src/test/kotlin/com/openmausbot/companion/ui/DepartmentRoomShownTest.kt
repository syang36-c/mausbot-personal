package com.openmausbot.companion.ui

import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Room
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The PC's departmentRoomShown conditions for a department group row. */
class DepartmentRoomShownTest {
    private fun room(
        id: String = "room-dept",
        unread: Boolean = false,
        working: Boolean = false,
        busyBotId: String? = null,
        tasks: List<BotTask>? = null,
    ) = Room(
        id = id,
        threadId = "t1",
        name = "Launch",
        memberIds = emptyList(),
        defaultResponder = GroupResponder("auto"),
        bulletin = "",
        unread = unread,
        createdAt = 0.0,
        section = "Research",
        busyBotId = busyBotId,
        tasks = tasks,
        working = working,
    )

    private fun shown(room: Room, selectedRoomId: String? = null, hasMessages: Boolean = false): Boolean =
        RosterLayout.departmentRoomShown(room, selectedRoomId = selectedRoomId, hasMessages = hasMessages)

    @Test
    fun `an unused department chat with no activity is hidden`() {
        assertFalse(shown(room()))
        assertFalse(shown(room(tasks = emptyList())))
        assertFalse(shown(room(tasks = listOf(BotTask(threadId = "t1")))))
    }

    @Test
    fun `messages unread working or an active bot shows the room`() {
        assertTrue(shown(room(), hasMessages = true))
        assertTrue(shown(room(unread = true)))
        assertTrue(shown(room(working = true)))
        assertTrue(shown(room(busyBotId = "bot-1")))
    }

    @Test
    fun `more than one thread or the selected room shows the room`() {
        assertTrue(
            shown(
                room(
                    tasks = listOf(
                        BotTask(threadId = "t1"),
                        BotTask(threadId = "t2"),
                    ),
                ),
            ),
        )
        assertTrue(shown(room(id = "room-dept"), selectedRoomId = "room-dept"))
        assertFalse(shown(room(id = "room-dept"), selectedRoomId = "other-room"))
    }
}
