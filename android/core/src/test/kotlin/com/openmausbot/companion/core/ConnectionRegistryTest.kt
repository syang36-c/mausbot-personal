package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ConnectionRegistryTest {
    private val air = Connection(id = "air", name = "MacBook Air", host = "air.local", port = 8810)
    private val pro = Connection(id = "pro", name = "MacBook Pro", host = "pro.local", port = 8810)

    @Test
    fun upsertSelectAndRemoveKeepIndependentComputers() {
        val registry = ConnectionRegistry()
            .upsert(air)
            .upsert(pro)

        assertEquals(listOf(air, pro), registry.connections)
        assertEquals(pro, registry.activeConnection)
        assertEquals(air, registry.select(air.id)?.activeConnection)
        assertNull(registry.select("missing"))
        assertEquals(pro, registry.select(air.id)?.remove(air.id)?.activeConnection)
    }

    @Test
    fun anotherComputerSharingARouteIsNotTheSameComputer() {
        val first = air.copy(e2e = E2ePin("key-a"))
        val registry = ConnectionRegistry(listOf(first), first.id)
        val other = Connection(name = "Other", host = "air.local", port = 8810, e2e = E2ePin("key-b"))
        val server = Connection(name = "Server", host = "air.local", port = 8810, serverEnvironmentId = "env-b")

        assertNull(registry.matchingConnection(other))
        assertNull(registry.matchingConnection(server))
        assertEquals(first, registry.matchingConnection(other.copy(e2e = E2ePin("key-a"), host = "moved.local")))
    }

    @Test
    fun matchingUsesAdvertisedRoutesNotTheDisplayName() {
        val sameComputerNewPairing = Connection(
            id = "new-id",
            name = "Renamed laptop",
            host = "air.local",
            port = 8810,
        )
        val registry = ConnectionRegistry(listOf(air, pro), air.id)

        assertEquals(air, registry.matchingConnection(sameComputerNewPairing))
        assertNull(registry.matchingConnection(Connection(name = air.name, host = "third.local", port = 8810)))
    }

    @Test
    fun matchingNeverMergesComputersWithDifferentPinnedIdentities() {
        val home = Connection(id = "home", name = "Home", host = "192.168.1.5", port = 8810, e2e = E2ePin("key-a"))
        val registry = ConnectionRegistry(listOf(home), home.id)
        val sameAddressOtherComputer = Connection(name = "Office", host = "192.168.1.5", port = 8810, e2e = E2ePin("key-b"))
        val sameComputerNewAddress = Connection(name = "Home", host = "home.tail.ts.net", port = 8810, e2e = E2ePin("key-a"))

        assertNull(registry.matchingConnection(sameAddressOtherComputer))
        assertEquals(home, registry.matchingConnection(sameComputerNewAddress))
    }

    @Test
    fun restoringNormalizesBadPersistedSelectionAndDuplicates() {
        val raw = CompanionJson.encodeToString(
            ConnectionRegistry(connections = listOf(air, air, pro), activeConnectionId = "missing"),
        )
        val decoded = CompanionJson.decodeFromString<ConnectionRegistry>(raw).normalized()

        assertEquals(listOf(air, pro), decoded.connections)
        assertEquals(air, decoded.activeConnection)
    }

    @Test
    fun compatibilityStoreExposesItsSingleConnectionAsARegistry() = kotlinx.coroutines.test.runTest {
        val legacy = object : ConnectionStore {
            override suspend fun load(): Connection = air
            override suspend fun save(connection: Connection) = Unit
            override suspend fun clear() = Unit
        }

        val restored = legacy.loadRegistry()
        assertFalse(restored.migratedLegacyConnection)
        assertEquals(air, restored.registry.activeConnection)
        assertFalse(restored.registry.connections.isEmpty())
    }
}
