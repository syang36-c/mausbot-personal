// 目标路径: android/core/src/test/kotlin/com/openmausbot/companion/core/SessionRosterSnapshotHoldoutTest.kt
// 对应: AC2、AC3（快照游标续传 → 补收事件 → 退到后台写回的快照与游标一致）
package com.openmausbot.companion.core

import java.net.InetAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest

class SessionRosterSnapshotHoldoutTest {
    @Test
    fun resumedColdStartReplaysOntoTheSnapshotAndWritesBackTheAdvancedCursor() = runBlocking<Unit> {
        MockWebServer().use { server ->
            val paths = java.util.Collections.synchronizedList(mutableListOf<String>())
            val resumeFrom = java.util.Collections.synchronizedList(mutableListOf<String?>())
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.path.orEmpty()
                    paths += path
                    return if (path.startsWith("/api/events")) {
                        val url = request.requestUrl
                        resumeFrom += request.getHeader("Last-Event-ID") ?: url?.queryParameter("since")
                        MockResponse().setHeader("Content-Type", "text/event-stream").setBody(
                            "data: {\"kind\":\"hello\",\"cursor\":\"s:6\",\"resumed\":true}\n\n" +
                                "id: s:6\ndata: {\"kind\":\"bot\",\"seq\":6,\"bot\":{\"id\":\"b1\",\"threadId\":\"t1\",\"name\":\"新名字\"}}\n\n",
                        ).setBodyDelay(0, java.util.concurrent.TimeUnit.MILLISECONDS)
                    } else {
                        MockResponse().setResponseCode(404)
                    }
                }
            }
            server.start()
            val endpoint = assertNotNull(CompanionEndpoint.create(
                "http://snap.fixture.ts.net:${server.port}", CompanionEndpointKind.TAILNET, 0,
            ))
            val connection = Connection(id = "c1", name = "Fixture", host = endpoint.host, port = endpoint.port,
                activeEndpoint = endpoint, endpoints = listOf(endpoint)).establishingRoutePolicyFromInvite()
            val seeded = RosterSnapshot(
                cursor = "s:5",
                fleet = CompanionJson.decodeFromString(
                    FleetSerializer,
                    "{\"bots\":[{\"id\":\"b1\",\"threadId\":\"t1\",\"name\":\"旧名字\"}],\"groups\":[],\"sections\":[\"研究后台\"]}",
                ),
            )
            val snapshots = InMemoryRosterSnapshotStore()
            snapshots.write("c1", CompanionJson.encodeToString(RosterSnapshot.serializer(), seeded))
            var hydrates = 0
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val http = OkHttpClient.Builder().dns(object : okhttp3.Dns {
                override fun lookup(hostname: String) = listOf(InetAddress.getByName("127.0.0.1"))
            }).build()
            val session = Session(scope, Store(connection), Tokens(), InMemoryOnboardingStore(), { "Fixture phone" },
                httpClient = http,
                hydrateFn = { _, _ -> hydrates += 1; Fleet(emptyList(), emptyList()) },
                instancesFn = { emptyList() },
                metadataFn = { throw APIError.Status(404) },
                rosterSnapshots = snapshots,
            )
            try {
                session.awaitRestored()
                // Before any network: the snapshot is on screen.
                assertEquals(listOf("旧名字"), session.state.value.bots.map { it.name })
                assertEquals(listOf("研究后台"), session.state.value.sections)
                session.connect()
                withTimeout(5_000) { session.state.first { it.cursor == "s:6" } }
                assertEquals("s:5", resumeFrom.first())
                assertEquals(0, hydrates)
                assertEquals(listOf("新名字"), session.state.value.bots.map { it.name })
                session.setBackground(true)
                val written = withTimeout(5_000) {
                    var decoded: RosterSnapshot? = null
                    while (decoded?.cursor != "s:6") {
                        decoded = snapshots.read("c1")?.let { CompanionJson.decodeFromString(RosterSnapshot.serializer(), it) }
                        if (decoded?.cursor != "s:6") delay(20)
                    }
                    decoded!!
                }
                assertEquals(listOf("新名字"), written.fleet.bots.map { it.name })
                assertEquals(listOf("研究后台"), written.fleet.sections)
                assertEquals(0, paths.count { it.startsWith("/api/bots") })
            } finally {
                session.disconnect()
                scope.cancel()
                http.connectionPool.evictAll()
                http.dispatcher.executorService.shutdown()
            }
        }
    }

    private class Store(var connection: Connection) : ConnectionStore {
        override suspend fun load() = connection
        override suspend fun save(connection: Connection) { this.connection = connection }
        override suspend fun clear() = Unit
    }

    private class Tokens : TokenStore {
        override suspend fun read(connectionId: String) = TokenStore.ReadResult.Found("fixture-token")
        override suspend fun save(connectionId: String, token: String) = Unit
        override suspend fun remove(connectionId: String) = Unit
    }
}
