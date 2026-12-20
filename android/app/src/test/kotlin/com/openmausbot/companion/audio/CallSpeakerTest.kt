package com.openmausbot.companion.audio

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

class CallSpeakerTest {
    @Test
    fun `a denied audio focus request fails the speak and starts no clip`() = runBlocking<Unit> {
        val engine = FakeEngine(startOk = true)
        val speaker = CallSpeaker(engineFactory = { engine }, focus = FakeFocus(grant = false))

        assertFailsWith<CallSpeechFailure> { speaker.speak(listOf(byteArrayOf(1))) }
        assertEquals(0, engine.starts)
    }

    @Test
    fun `a clip that cannot start fails the speak instead of reporting success`() = runBlocking<Unit> {
        val speaker = CallSpeaker(engineFactory = { FakeEngine(startOk = false) }, focus = FakeFocus(grant = true))

        assertFailsWith<CallSpeechFailure> { speaker.speak(listOf(byteArrayOf(1), byteArrayOf(2))) }
    }

    @Test
    fun `clips that play to the end report success`() = runBlocking<Unit> {
        val speaker = CallSpeaker(
            engineFactory = { FakeEngine(startOk = true, completeOnStart = true) },
            focus = FakeFocus(grant = true),
        )

        assertTrue(speaker.speak(listOf(byteArrayOf(1), byteArrayOf(2))))
    }

    private class FakeFocus(private val grant: Boolean) : PreviewAudioFocus {
        override fun request(onInterrupted: () -> Unit): Boolean = grant
        override fun abandon() = Unit
    }

    private class FakeEngine(
        private val startOk: Boolean,
        private val completeOnStart: Boolean = false,
    ) : PreviewAudioEngine {
        override var onCompletion: (() -> Unit)? = null
        override var onError: (() -> Unit)? = null
        var starts = 0

        override fun start(data: ByteArray): Boolean {
            starts += 1
            if (startOk && completeOnStart) onCompletion?.invoke()
            return startOk
        }

        override fun stop() = Unit
        override fun release() = Unit
    }
}
