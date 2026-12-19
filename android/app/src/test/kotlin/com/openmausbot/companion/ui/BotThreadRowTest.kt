package com.openmausbot.companion.ui

import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The row's status line is wording only — these tests keep the split honest. */
class BotThreadRowTest {
    private fun task(id: String, activity: String? = null, busy: Boolean? = null, waiting: Boolean? = null) =
        BotTask(threadId = id, title = id, createdAt = 0.0, activity = activity, busy = busy, waitingOnTeammate = waiting)

    @Test
    fun teammateWaitIsLabeledAsWaitingNeverAsWork() {
        assertEquals(ThreadRuntime.WaitingOnTeammate, task("dispatch", activity = "idle", waiting = true).runtimeState())
    }

    @Test
    fun aTeammateWaitOutranksThePaintedWorkingStatus() {
        assertEquals(ThreadRuntime.WaitingOnTeammate, task("run", activity = "working", busy = true, waiting = true).runtimeState())
        assertEquals(ThreadRuntime.Working, task("run", busy = true).runtimeState())
    }

    @Test
    fun onlyWorkShowsWorkAndUnknownActivitiesStayQuiet() {
        assertEquals(ThreadRuntime.Working, task("run", activity = "working").runtimeState())
        assertEquals(ThreadRuntime.Working, task("run", activity = "running").runtimeState(), "a running thread is work, exactly as its row labels it")
        assertEquals(ThreadRuntime.WaitingOnYou, task("ask", activity = "waiting-on-you").runtimeState())
        assertEquals(ThreadRuntime.Queued, task("later", activity = "queued").runtimeState())
        assertEquals(ThreadRuntime.Queued, task("held").runtimeState(queued = true), "a client-held send labels the row Queued without wire activity")
        assertNull(task("idle", activity = "idle").runtimeState())
        assertNull(task("idle").runtimeState())
    }

    @Test
    fun runtimeLabelsFollowTheUiLanguage() {
        assertEquals("Waiting on you", ThreadRuntime.WaitingOnYou.label(UiLanguage.EN))
        assertEquals("等你回复", ThreadRuntime.WaitingOnYou.label(UiLanguage.ZH))
    }
}
