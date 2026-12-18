package com.openmausbot.companion.core

import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals

class ExternalAgentsClientTest {
    private lateinit var server: MockWebServer
    private lateinit var client: CompanionClient

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = CompanionClient(requireNotNull(Connection.parse(server.url("/").toString())), "device-token")
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `events yield only external agent updates`() = runBlocking {
        server.enqueue(
            MockResponse().setHeader("Content-Type", "text/event-stream").setBody(
                """
                data: {"kind":"hello","cursor":"0","resumed":true}

                : keepalive

                data: {"kind":"ping"}

                data: {"kind":"external_agent.updated","event":{"type":"external_agent.updated","agent":{"id":"a","attention":"working"},"at":"x"}}

                data: {"kind":"external_agent.updated","event":{"type":"external_agent.updated","removedId":"b","at":"x"}}

                """.trimIndent() + "\n\n",
            ),
        )

        val events = client.externalAgentEvents().toList()

        assertEquals(listOf("working", null), events.map { it.agent?.attention })
        assertEquals(listOf(null, "b"), events.map { it.removedId })
        assertEquals("/api/external-agents/events", server.takeRequest().path)
    }

    @Test
    fun `screen asks for the steps after the last one held`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"agent":{"id":"a"}}""")) }

        client.externalScreen("a", after = 41)
        client.externalScreen("a")

        assertEquals("/api/external-agents/a/screen?after=41", server.takeRequest().path)
        assertEquals("/api/external-agents/a/screen", server.takeRequest().path)
    }
}
