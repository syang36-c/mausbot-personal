package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** A silent roster refresh while the stream is live must not undo what the stream has already delivered. */
class HydrateBesideStreamTest {
    private fun row(id: String, at: Double, parent: String? = null, role: Message.Role = Message.Role.BOT) =
        Message(id, role, Message.Kind.TEXT, at, text = id, parentId = parent)

    private val question = row("A", 1.0, role = Message.Role.USER)
    private val reply = row("B", 2.0, parent = "A")

    private fun bot(messages: List<Message>, leaf: String) = Bot(
        id = "b1",
        threadId = "t1",
        name = "Bot",
        tasks = listOf(BotTask("t1", "One", 1.0), BotTask("t2", "Two", 2.0)),
        messages = messages,
        activeLeafId = leaf,
    )

    @Test
    fun siblingThreadsKeepTheirRowsAndPagingAcrossTheRefresh() {
        val older = listOf(row("X", 3.0, role = Message.Role.USER), row("Y", 4.0, parent = "X"))
        val state = CompanionState()
            .hydrate(Fleet(listOf(bot(listOf(question), "A")), emptyList()))
            .merge(ThreadPage(older, hasMore = true), "t2")

        val refreshed = state.hydrateBesideStream(Fleet(listOf(bot(listOf(question), "A")), emptyList()))

        assertEquals(older, refreshed.transcript("t2"))
        assertTrue(refreshed.hasLoadedPage("t2"))
        assertEquals(true, refreshed.hasMore["t2"])
    }

    @Test
    fun aReplyTheStreamDeliveredStaysOnTheVisibleBranchWhenTheSnapshotIsOlder() {
        val state = CompanionState()
            .hydrate(Fleet(listOf(bot(listOf(question), "A")), emptyList()))
            .apply(Frame.Message("t1", reply))

        val refreshed = state.hydrateBesideStream(Fleet(listOf(bot(listOf(question), "A")), emptyList()))

        assertEquals(listOf("A", "B"), refreshed.visibleTranscript("t1").map { it.id })
    }
}
