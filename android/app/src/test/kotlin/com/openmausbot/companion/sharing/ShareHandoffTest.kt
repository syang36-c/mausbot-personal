package com.openmausbot.companion.sharing

import com.openmausbot.companion.ui.ShareLoadException
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

class ShareHandoffTest {
    @Test
    fun copyHappensBeforeTheRecordFinishesAndDeliveryFollowsFinish() = runBlocking {
        val order = mutableListOf<String>()
        val runnerThread = Thread.currentThread()
        var copyThread: Thread? = null
        ShareHandoff.run(
            copy = {
                copyThread = Thread.currentThread()
                order += "copy-start"
                // Real async work on IO — order is observed, not assembled by hand.
                Thread.sleep(40)
                order += "copy"
                SharePayload.Failed("ok")
            },
            relaunch = { order += "relaunch" },
            markFinishing = { order += "finish" },
            deliver = { order += "deliver" },
            lang = UiLanguage.EN,
        )
        assertEquals(listOf("copy-start", "copy", "relaunch", "finish", "deliver"), order)
        assertTrue(order.indexOf("copy") < order.indexOf("finish"))
        assertTrue(order.indexOf("finish") < order.indexOf("deliver"))
        // Proves withContext(Dispatchers.IO): removing that hop leaves copy on the runner.
        assertNotEquals(runnerThread, copyThread)
    }

    @Test
    fun aCopyFailureStillRelaunchesFinishesAndDeliversTheError() = runBlocking {
        val order = mutableListOf<String>()
        var delivered: SharePayload? = null
        ShareHandoff.run(
            copy = {
                order += "copy"
                Thread.sleep(20)
                throw ShareLoadException("Send up to 4 items at a time.")
            },
            relaunch = { order += "relaunch" },
            markFinishing = { order += "finish" },
            deliver = {
                order += "deliver"
                delivered = it
            },
            lang = UiLanguage.EN,
        )
        assertEquals(listOf("copy", "relaunch", "finish", "deliver"), order)
        assertEquals("Send up to 4 items at a time.", (delivered as SharePayload.Failed).message)
    }
}

class ShareInboxTest {
    private fun share(name: String): SharePayload.Failed {
        val dir = java.nio.file.Files.createTempDirectory(name).toFile()
        return SharePayload.Failed(name, dir)
    }

    @Test
    fun aShareArrivingMidSendWaitsAndTheSendKeepsItsFiles() {
        val inbox = ShareInbox()
        val first = share("first")
        val second = share("second")
        inbox.offer(first)
        val sending = inbox.pending.value!!
        inbox.sessionFor(sending.generation).phase = ShareSheetPhase.SENDING

        inbox.offer(second)

        assertEquals(first, inbox.pending.value?.payload)
        assertTrue(first.inboxDir!!.exists())
        assertTrue(second.inboxDir!!.exists())

        inbox.consume()

        assertEquals(second, inbox.pending.value?.payload)
        assertTrue(!first.inboxDir!!.exists())
        assertTrue(second.inboxDir!!.exists())
    }

    @Test
    fun aShareArrivingOverAnUnsentSheetReplacesIt() {
        val inbox = ShareInbox()
        val first = share("first")
        val second = share("second")
        inbox.offer(first)

        inbox.offer(second)

        assertEquals(second, inbox.pending.value?.payload)
        assertTrue(!first.inboxDir!!.exists())
    }
}
