package com.openmausbot.companion.notifications

import com.openmausbot.companion.core.NotificationFrame
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class NotificationMappingTest {
    @Test
    fun blockingKindsUseHighImportanceChannel() {
        val approval = frame("approval")
        val question = frame("question")
        assertEquals(NotificationMapping.CHANNEL_BLOCKING, NotificationMapping.channelId(approval))
        assertEquals(NotificationMapping.CHANNEL_BLOCKING, NotificationMapping.channelId(question))
        assertTrue(NotificationMapping.isHighImportance(approval))
        assertTrue(NotificationMapping.isHighImportance(question))
    }

    @Test
    fun aPasswordOrSignInRequestIsAsUrgentAsAnApproval() {
        for (kind in listOf("secret", "sign-in")) {
            val request = frame(kind)
            assertEquals(NotificationMapping.CHANNEL_BLOCKING, NotificationMapping.channelId(request), kind)
            assertTrue(NotificationMapping.isHighImportance(request), kind)
        }
    }

    @Test
    fun doneAndRoutineUseNormalChannels() {
        assertEquals(NotificationMapping.CHANNEL_DONE, NotificationMapping.channelId(frame("done")))
        assertEquals(
            NotificationMapping.CHANNEL_ROUTINE_FAILED,
            NotificationMapping.channelId(frame("routine-failed")),
        )
        assertFalse(NotificationMapping.isHighImportance(frame("done")))
    }

    @Test
    fun aReadElsewhereTakesDownANoticeAndAHandledRingItsReminder() {
        assertEquals("n1", NotificationMapping.readableId(frame("done").copy(id = "n1")))
        assertEquals(null, NotificationMapping.readableId(frame("reminder").copy(id = "n1")))
        assertEquals("ring-1", NotificationMapping.readableId(frame("reminder").copy(id = "n1", ringId = "ring-1")))
        assertTrue(NotificationMapping.isHighImportance(frame("reminder")))
    }

    @Test
    fun dedupeIdMatchesIosContract() {
        val notification = frame("approval", threadId = "thread-9", title = "Allow?")
        assertEquals("openmaus.thread-9.42", NotificationMapping.dedupeId(notification, 42))
        assertEquals("openmaus.thread-9.Allow?", NotificationMapping.dedupeId(notification, null))
        val ring = frame("reminder").copy(ringId = "ring-1")
        assertEquals(NotificationMapping.dedupeId(ring, 1), NotificationMapping.dedupeId(ring, 2))
    }

    @Test
    fun displayTitlePrefersBotName() {
        val notification = frame("done", title = "秘書が完了しました")
        assertEquals("Scout", NotificationMapping.displayTitle(notification))
    }

    @Test
    fun displayTitleFallsBackToTitleThenBotId() {
        val blankName = frame("done").copy(botName = "  ", title = "従来タイトル")
        assertEquals("従来タイトル", NotificationMapping.displayTitle(blankName))
        val blankBoth = frame("done").copy(botName = "", title = "  ")
        assertEquals("b1", NotificationMapping.displayTitle(blankBoth))
    }

    private fun frame(
        kind: String,
        threadId: String = "t1",
        title: String = "title",
    ) = NotificationFrame(
        kind = kind,
        botId = "b1",
        botName = "Scout",
        threadId = threadId,
        title = title,
        body = "body",
    )
}
