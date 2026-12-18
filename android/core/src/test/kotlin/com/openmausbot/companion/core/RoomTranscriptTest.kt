package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

class RoomTranscriptTest {
    private fun textMessage(
        id: String,
        role: Message.Role,
        text: String,
        at: Double,
        parentId: String? = null,
    ) = Message(
        id = id,
        role = role,
        kind = Message.Kind.TEXT,
        at = at,
        text = text,
        parentId = parentId,
    )

    @Test
    fun roomDeserializesWithMinimalFields() {
        val rawRoom = """{"id":"room-1","threadId":"rt-1","name":"Launch"}"""
        val room = CompanionJson.decodeFromString<Room>(rawRoom)
        assertEquals("room-1", room.id)
        assertEquals("rt-1", room.threadId)
        assertEquals("Launch", room.name)
        assertEquals(emptyList(), room.memberIds)
        assertEquals(GroupResponder("auto"), room.defaultResponder)
        assertEquals("", room.bulletin)
        assertFalse(room.unread)
        assertEquals(0.0, room.createdAt)

        val rawFleet = """{"bots":[],"groups":[$rawRoom]}"""
        val fleet = CompanionJson.decodeFromString<Fleet>(rawFleet)
        assertEquals(listOf(room), fleet.groups)
    }

    @Test
    fun multiTurnGroupChatKeepsAllMessagesWhenParentIdsAreNullOrMismatched() {
        val roomTask = BotTask(threadId = "room-task-1", title = "Thread 1", createdAt = 1.0)
        val room = Room(
            id = "room-1",
            threadId = "room-main",
            name = "Team",
            tasks = listOf(roomTask),
        )
        val initial = CompanionState(rooms = listOf(room))

        fun runMultiTurn(threadId: String): List<String> {
            var state = initial
            state = state.apply(Frame.Message(threadId, textMessage("q1", Message.Role.USER, "Q1", 1.0, parentId = null)))
            state = state.apply(Frame.Message(threadId, textMessage("a1", Message.Role.BOT, "A1", 2.0, parentId = "q1")))
            state = state.apply(Frame.Message(threadId, textMessage("q2", Message.Role.USER, "Q2", 3.0, parentId = null)))
            state = state.apply(Frame.Message(threadId, textMessage("a2", Message.Role.BOT, "A2", 4.0, parentId = "unrelated")))
            return state.visibleTranscript(threadId).map(Message::id)
        }

        assertEquals(listOf("q1", "a1", "q2", "a2"), runMultiTurn(room.threadId))
        assertEquals(listOf("q1", "a1", "q2", "a2"), runMultiTurn(roomTask.threadId))
    }

    @Test
    fun oneToOneBotBranchingRemainsIntact() {
        val bot = Bot(id = "b1", threadId = "bot-t1", name = "Scout", activeLeafId = "a1")
        val initial = CompanionState(
            bots = listOf(bot),
            messages = mapOf(
                "bot-t1" to listOf(
                    textMessage("q1", Message.Role.USER, "Q1", 1.0, parentId = null),
                    textMessage("a1", Message.Role.BOT, "A1", 2.0, parentId = "q1"),
                ),
            ),
            activeLeafIds = mapOf("bot-t1" to "a1"),
        )
        // A message on an alternate branch (parentId = null) does not hijack the active branch.
        val after = initial.apply(
            Frame.Message("bot-t1", textMessage("alt", Message.Role.USER, "Alt", 3.0, parentId = null)),
        )
        assertEquals(listOf("q1", "a1"), after.visibleTranscript("bot-t1").map(Message::id))
    }
}
