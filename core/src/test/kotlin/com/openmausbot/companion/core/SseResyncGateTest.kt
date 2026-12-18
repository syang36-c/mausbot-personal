package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Deterministic rate limiting for silent SSE decode-failure resyncs. */
class SseResyncGateTest {
    @Test
    fun `same thread resyncs are cooled down for ten seconds`() {
        val gate = SseResyncGate()

        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a", nowMs = 1_000))
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide("thread-a", nowMs = 10_999))
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a", nowMs = 11_000))
    }

    @Test
    fun `a global two second interval separates resyncs for different threads`() {
        val gate = SseResyncGate()

        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a", nowMs = 0))
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide("thread-b", nowMs = 1_999))
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-b"), gate.decide("thread-b", nowMs = 2_000))
        // The global interval passed, but thread-a's own ten second cooldown did not.
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide("thread-a", nowMs = 2_001))
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a", nowMs = 10_000))
    }

    @Test
    fun `unknown thread failures prefer the open thread and fall back to hydrate on a thirty second cooldown`() {
        val gate = SseResyncGate()

        assertEquals(
            SseResyncGate.Decision.ReloadThread("open-thread"),
            gate.decide(threadId = null, openThreadId = "open-thread", nowMs = 0),
        )
        assertEquals(
            SseResyncGate.Decision.Suppressed,
            gate.decide(threadId = null, openThreadId = "open-thread", nowMs = 29_999),
        )
        assertEquals(
            SseResyncGate.Decision.Suppressed,
            gate.decide(threadId = null, openThreadId = null, nowMs = 29_999),
        )
        assertEquals(
            SseResyncGate.Decision.Hydrate,
            gate.decide(threadId = null, openThreadId = null, nowMs = 30_000),
        )
        assertEquals(
            SseResyncGate.Decision.Suppressed,
            gate.decide(threadId = null, openThreadId = "open-thread", nowMs = 59_999),
        )
        assertEquals(
            SseResyncGate.Decision.ReloadThread("open-thread"),
            gate.decide(threadId = null, openThreadId = "open-thread", nowMs = 60_000),
        )
    }

    @Test
    fun `unknown thread failures without an open thread hydrate and stay suppressed for thirty seconds`() {
        val gate = SseResyncGate()

        assertEquals(SseResyncGate.Decision.Hydrate, gate.decide(threadId = null, nowMs = 0))
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide(threadId = null, nowMs = 29_999))
        assertEquals(SseResyncGate.Decision.Hydrate, gate.decide(threadId = null, nowMs = 30_000))
    }

    @Test
    fun `invalid thread ids are treated as unknown and untrusted open threads are ignored`() {
        val gate = SseResyncGate()
        assertEquals(
            SseResyncGate.Decision.Hydrate,
            gate.decide(threadId = "bad/thread", openThreadId = null, nowMs = 0),
        )

        val second = SseResyncGate()
        assertEquals(
            SseResyncGate.Decision.Hydrate,
            second.decide(threadId = null, openThreadId = "bad open thread", nowMs = 0),
        )
    }

    @Test
    fun `suppressed attempts do not consume or extend the cooldown`() {
        val gate = SseResyncGate()

        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a", nowMs = 0))
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-b"), gate.decide("thread-b", nowMs = 2_000))
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide("thread-b", nowMs = 5_000))
        // thread-b was last resynced at 2_000, so it reopens at 12_000 regardless of the suppressed try.
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-b"), gate.decide("thread-b", nowMs = 12_000))
    }

    @Test
    fun `default decision time comes from the injected clock`() {
        var now = 500L
        val gate = SseResyncGate(clock = { now })

        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a"))
        now += 9_999
        assertEquals(SseResyncGate.Decision.Suppressed, gate.decide("thread-a"))
        now += 1
        assertEquals(SseResyncGate.Decision.ReloadThread("thread-a"), gate.decide("thread-a"))
    }

    @Test
    fun `tracked thread map is bounded to sixty four entries and evicts the oldest`() {
        val defaultGate = SseResyncGate()
        for (index in 0 until 100) {
            assertEquals(
                SseResyncGate.Decision.ReloadThread("thread-$index"),
                defaultGate.decide("thread-$index", nowMs = index * 2_000L),
            )
        }
        assertEquals(64, SseResyncGate.MAX_TRACKED_THREADS)
        assertEquals(64, defaultGate.trackedThreadCount)

        val small = SseResyncGate(maxTrackedThreads = 2)
        assertEquals(SseResyncGate.Decision.ReloadThread("a"), small.decide("a", nowMs = 0))
        assertEquals(SseResyncGate.Decision.ReloadThread("b"), small.decide("b", nowMs = 2_000))
        assertEquals(SseResyncGate.Decision.ReloadThread("c"), small.decide("c", nowMs = 4_000))
        assertEquals(2, small.trackedThreadCount)
        // "a" was evicted. If it were still tracked, its ten second cooldown would suppress this.
        assertEquals(SseResyncGate.Decision.ReloadThread("a"), small.decide("a", nowMs = 6_000))
    }

    @Test
    fun `thread id validation is conservative`() {
        assertTrue(SseResyncGate.isValidThreadId("thread-1"))
        assertTrue(SseResyncGate.isValidThreadId("A_b.c:1-2"))
        assertTrue(SseResyncGate.isValidThreadId("a".repeat(128)))

        assertFalse(SseResyncGate.isValidThreadId(null))
        assertFalse(SseResyncGate.isValidThreadId(""))
        assertFalse(SseResyncGate.isValidThreadId("a".repeat(129)))
        assertFalse(SseResyncGate.isValidThreadId("has space"))
        assertFalse(SseResyncGate.isValidThreadId("slash/thread"))
        assertFalse(SseResyncGate.isValidThreadId("question?thread"))
        assertFalse(SseResyncGate.isValidThreadId("thread\n"))
        assertFalse(SseResyncGate.isValidThreadId("スレッド"))
    }
}
