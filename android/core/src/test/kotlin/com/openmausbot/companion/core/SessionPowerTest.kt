package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

@OptIn(ExperimentalCoroutinesApi::class)
class SessionPowerTest {

    @Test
    fun backgroundReconnectBacksOffTo120SecondsAndWakesImmediatelyOnForeground() = runTest {
        var attempts = 0
        val session = pairedSession(
            eventsFn = { _, _, _ ->
                flow {
                    attempts += 1
                    throw APIError.Transport("unreachable")
                }
            },
        )
        session.setBackground(true)
        session.connect()
        runCurrent()
        assertEquals(1, attempts)

        // Exponential backoff in background: 1s, 2s, 4s, 8s, 16s, 32s, 64s, 120s...
        // Advance 1 + 2 + 4 + 8 + 16 + 32 = 63s -> 6 more attempts (total 7)
        advanceTimeBy(63_000)
        runCurrent()
        assertEquals(7, attempts)

        // Next backoff is 64s (attempt 8 at +64s), then 120s (attempt 9 at +120s).
        advanceTimeBy(64_000)
        runCurrent()
        assertEquals(8, attempts)

        // At +60s into the 120s wait, no new attempt should have happened yet.
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals(8, attempts)

        // Returning to foreground wakes the sleeping backoff immediately.
        session.setBackground(false)
        runCurrent()
        assertEquals(9, attempts)

        session.disconnect()
    }

    @Test
    fun alwaysOnBackgroundReconnectCapsAtThirtySeconds() = runTest {
        var attempts = 0
        val session = pairedSession(
            alwaysOn = true,
            eventsFn = { _, _, _ ->
                flow {
                    attempts += 1
                    throw APIError.Transport("unreachable")
                }
            },
        )
        session.setBackground(true)
        session.connect()
        runCurrent()
        assertEquals(1, attempts)

        // 1 + 2 + 4 + 8 + 16 = 31s -> attempts 2..6; then the cap: 30s, not 32s.
        advanceTimeBy(31_000)
        runCurrent()
        assertEquals(6, attempts)
        advanceTimeBy(30_000)
        runCurrent()
        assertEquals(7, attempts)
        advanceTimeBy(30_000)
        runCurrent()
        assertEquals(8, attempts)

        session.disconnect()
    }

    @Test
    fun reconnectPausesWhileNetworkUnavailableAndResumesImmediatelyWhenRestored() = runTest {
        var attempts = 0
        val networkAvailable = MutableStateFlow(false)
        val session = pairedSession(
            networkAvailable = networkAvailable,
            eventsFn = { _, _, _ ->
                flow {
                    attempts += 1
                    throw APIError.Transport("offline")
                }
            },
        )
        session.connect()
        runCurrent()
        // Initial attempt runs and fails, then suspends waiting for networkAvailable == true.
        assertEquals(1, attempts)

        // Even after 10 minutes offline, no additional wakeup/dial attempts occur.
        advanceTimeBy(600_000)
        runCurrent()
        assertEquals(1, attempts)

        // Network returns -> reconnects immediately.
        networkAvailable.value = true
        runCurrent()
        assertEquals(2, attempts)

        session.disconnect()
    }

    @Test
    fun aNetworkChangeAfterADeliberateDisconnectOpensNoStream() = runTest {
        var opens = 0
        val session = pairedSession(
            eventsFn = { _, _, _ ->
                flow {
                    opens += 1
                    awaitCancellation()
                }
            },
        )
        session.awaitRestored()
        session.connect()
        runCurrent()
        assertEquals(1, opens)

        session.disconnect()
        session.onNetworkChanged()
        runCurrent()
        assertEquals(1, opens)
    }

    @Test
    fun aDeliberateDisconnectLeavesTheSessionNotLive() = runTest {
        val session = pairedSession(
            eventsFn = { _, _, _ ->
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "s:1", resumed = true), seq = 1))
                    awaitCancellation()
                }
            },
        )
        session.connect()
        runCurrent()
        assertEquals(Session.Status.Live, session.status.value)

        session.disconnect()
        runCurrent()

        assertTrue(session.status.value is Session.Status.Offline)
    }

    private fun TestScope.pairedSession(
        networkAvailable: MutableStateFlow<Boolean> = MutableStateFlow(true),
        alwaysOn: Boolean = false,
        eventsFn: (CompanionClient, String?, Boolean) -> kotlinx.coroutines.flow.Flow<StreamFrame>,
    ): Session {
        val connection = Connection(id = "c1", name = "PC", host = "127.0.0.1", port = 8810)
        val connectionStore = object : ConnectionStore {
            override suspend fun load(): Connection? = connection
            override suspend fun save(connection: Connection) {}
            override suspend fun clear() {}
        }
        val tokenStore = object : TokenStore {
            override suspend fun save(connectionId: String, token: String) {}
            override suspend fun read(connectionId: String): TokenStore.ReadResult =
                TokenStore.ReadResult.Found("tok-1")
            override suspend fun remove(connectionId: String) {}
        }
        return Session(
            scope = backgroundScope,
            connectionStore = connectionStore,
            tokenStore = tokenStore,
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
            eventsFn = eventsFn,
            hydrateFn = { _, _ -> Fleet(emptyList(), emptyList()) },
            metadataFn = { throw APIError.Status(404) },
            networkAvailable = networkAvailable,
            alwaysOn = { alwaysOn },
        )
    }
}
