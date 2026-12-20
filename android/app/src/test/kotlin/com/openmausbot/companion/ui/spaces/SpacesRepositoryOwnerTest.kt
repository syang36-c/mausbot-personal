package com.openmausbot.companion.ui.spaces

import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.ConnectionRegistry
import com.openmausbot.companion.core.ConnectionRegistryRestore
import com.openmausbot.companion.core.ConnectionStore
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.InMemoryOnboardingStore
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.TokenStore
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

@OptIn(ExperimentalCoroutinesApi::class)
class SpacesRepositoryOwnerTest {
    private val a = Connection(id = "a", name = "A", host = "192.168.1.10", port = 8810)
    private val b = Connection(id = "b", name = "B", host = "192.168.1.11", port = 8810)

    @Test
    fun `switching computers drops the previous computer's agents at once`() = runTest {
        val store = object : ConnectionStore {
            var registry = ConnectionRegistry(listOf(a, b), a.id)
            override suspend fun load(): Connection? = registry.activeConnection
            override suspend fun save(connection: Connection) { registry = registry.upsert(connection) }
            override suspend fun clear() { registry = ConnectionRegistry() }
            override suspend fun loadRegistry() = ConnectionRegistryRestore(registry, migratedLegacyConnection = false)
            override suspend fun saveRegistry(registry: ConnectionRegistry) { this.registry = registry }
        }
        val tokens = object : TokenStore {
            override suspend fun save(connectionId: String, token: String) {}
            override suspend fun read(connectionId: String) = TokenStore.ReadResult.Found("token-$connectionId")
            override suspend fun remove(connectionId: String) {}
        }
        val session = Session(
            scope = backgroundScope,
            connectionStore = store,
            tokenStore = tokens,
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
            eventsFn = { _, _, _ -> flow { awaitCancellation() } },
            hydrateFn = { _, _ -> Fleet(emptyList(), emptyList()) },
        )
        val repo = SpacesRepository(backgroundScope, session, MutableStateFlow(true))
        session.awaitRestored()
        repo.start()
        runCurrent()
        repo.setSnapshotForTesting(
            SpacesSnapshot(
                agents = listOf(ExternalAgent(id = "a1", source = "herdr", machine = "wsl", program = "claude", title = "Fix build", attention = "blocked")),
                loaded = true,
            ),
        )

        session.switchComputer("b")
        repeat(6) { runCurrent() }

        assertEquals("b", session.connection.value?.id)
        assertTrue(repo.snapshot.value.agents.isEmpty(), "B must not show A's agents: ${repo.snapshot.value.agents}")
    }
}
