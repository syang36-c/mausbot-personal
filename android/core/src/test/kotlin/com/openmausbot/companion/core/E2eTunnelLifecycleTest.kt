package com.openmausbot.companion.core

import com.openmausbot.companion.core.e2e.E2eHardStop
import com.openmausbot.companion.core.e2e.b64u
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient

@OptIn(ExperimentalCoroutinesApi::class)
class E2eTunnelLifecycleTest {
    @AfterTest
    fun tearDown() {
        E2eTunnels.closeAll()
    }

    @Test
    fun closeForAndCloseAllClearOpenTunnels() {
        val keyBytes = ByteArray(65).also { it[0] = 0x04 }
        val pin = E2ePin(b64u(keyBytes))
        val c1 = Connection(id = "c1", name = "A", host = "127.0.0.1", port = 8810, e2e = pin)
        val c2 = Connection(id = "c2", name = "B", host = "127.0.0.1", port = 8811, e2e = E2ePin(b64u(keyBytes.copyOf().also { it[1] = 7 })))
        val http = OkHttpClient()

        E2eTunnels.forConnection(c1, "tok-1", http)
        E2eTunnels.forConnection(c2, "tok-2", http)
        assertEquals(2, E2eTunnels.openCount())

        E2eTunnels.closeFor(c1, "tok-1")
        assertEquals(1, E2eTunnels.openCount())

        E2eTunnels.closeAll()
        assertEquals(0, E2eTunnels.openCount())
    }

    @Test
    fun e2eHardStopTransitionsStreamToUnauthorizedWithoutLooping() = runTest {
        val conn = Connection(id = "hard", name = "Studio", host = "127.0.0.1", port = 8810)
        val store = SimpleConnStore(ConnectionRegistry(listOf(conn), conn.id))
        val tokens = SimpleTokenStore(mapOf(conn.id to "tok"))
        var streamStarts = 0
        val session = Session(
            scope = backgroundScope,
            connectionStore = store,
            tokenStore = tokens,
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
            eventsFn = { _, _, _ ->
                streamStarts += 1
                flow {
                    throw APIError.Transport("revoked", E2eHardStop("Phone removed"))
                }
            },
        )

        session.awaitRestored()
        session.connect()
        runCurrent()

        assertIs<Session.Status.Unauthorized>(session.status.value)
        assertEquals(1, streamStarts)
    }

    private class SimpleConnStore(var registry: ConnectionRegistry) : ConnectionStore {
        override suspend fun load(): Connection? = registry.activeConnection
        override suspend fun save(connection: Connection) {
            registry = registry.upsert(connection)
        }
        override suspend fun clear() {
            registry = ConnectionRegistry()
        }
        override suspend fun loadRegistry() = ConnectionRegistryRestore(registry, migratedLegacyConnection = false)
        override suspend fun saveRegistry(registry: ConnectionRegistry) {
            this.registry = registry.normalized()
        }
    }

    private class SimpleTokenStore(initial: Map<String, String>) : TokenStore {
        private val tokens = initial.toMutableMap()
        override suspend fun save(connectionId: String, token: String) {
            tokens[connectionId] = token
        }
        override suspend fun read(connectionId: String): TokenStore.ReadResult =
            tokens[connectionId]?.let(TokenStore.ReadResult::Found) ?: TokenStore.ReadResult.Missing
        override suspend fun remove(connectionId: String) {
            tokens.remove(connectionId)
        }
    }
}
