package com.openmausbot.companion.core

import com.openmausbot.companion.core.e2e.b64u
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient

@OptIn(ExperimentalCoroutinesApi::class)
class SessionE2eRouteRefreshTest {
    @AfterTest
    fun tearDown() = E2eTunnels.closeAll()

    private val hosted = assertNotNull(CompanionEndpoint.create("https://mac.example", CompanionEndpointKind.HOSTED, 0))
    private val tailnet = assertNotNull(CompanionEndpoint.create("http://mac.tail1234.ts.net:8810", CompanionEndpointKind.TAILNET, 100))
    private val saved = Connection(
        id = "mac",
        name = "Mac",
        host = hosted.host,
        port = hosted.port,
        activeEndpoint = hosted,
        endpoints = listOf(hosted),
        e2e = E2ePin(b64u(ByteArray(65).also { it[0] = 0x04 })),
    )

    /** The encrypted client owns its dial list, so a refreshed list must reach the tunnel the next reconnect dials. */
    @Test
    fun `a metadata refresh gives the encrypted tunnel the new routes for its next dial`() = runTest {
        val store = object : ConnectionStore {
            var registry = ConnectionRegistry(listOf(saved), saved.id)
            override suspend fun load(): Connection? = registry.activeConnection
            override suspend fun save(connection: Connection) { registry = registry.upsert(connection) }
            override suspend fun clear() { registry = ConnectionRegistry() }
            override suspend fun loadRegistry() = ConnectionRegistryRestore(registry, migratedLegacyConnection = false)
            override suspend fun saveRegistry(registry: ConnectionRegistry) { this.registry = registry.normalized() }
        }
        val tokens = object : TokenStore {
            override suspend fun save(connectionId: String, token: String) {}
            override suspend fun read(connectionId: String) = TokenStore.ReadResult.Found("device-token")
            override suspend fun remove(connectionId: String) {}
        }
        val session = Session(
            scope = backgroundScope,
            connectionStore = store,
            tokenStore = tokens,
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
            eventsFn = { _, _, _ ->
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "s:1", resumed = true), seq = 1))
                    awaitCancellation()
                }
            },
            hydrateFn = { _, _ -> Fleet(emptyList(), emptyList()) },
            metadataFn = { CompanionConnectionMetadata(serverName = "Mac", hosts = emptyList(), endpoints = listOf(hosted, tailnet)) },
        )
        val tunnel = assertNotNull(E2eTunnels.forConnection(saved, "device-token", OkHttpClient()))
        session.awaitRestored()
        session.connect()
        repeat(6) { runCurrent() }

        val refreshed = assertNotNull(store.registry.activeConnection)
        assertEquals(2, refreshed.e2eRoutes.size, "the refreshed list was not persisted")
        assertEquals(refreshed.e2eRoutes, tunnel.routes)
    }
}
