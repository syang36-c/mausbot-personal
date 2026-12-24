package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class BedtimeHeaderTest {
    /** Without it the computer turns the app away at night, and the reminders with it. */
    @Test
    fun everyRequestAndTheEventStreamSayTheAppShutsItselfAtNight() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"bots":[],"rooms":[]}"""))
            server.enqueue(MockResponse().setHeader("Content-Type", "text/event-stream").setBody(": ping\n\n"))
            server.start()
            val client = CompanionClient(Connection(id = "c", name = "PC", host = "127.0.0.1", port = server.port), "paired-token")
            runCatching { client.fleet() }
            runCatching { client.events(null).toList() }
            assertEquals(listOf("1", "1"), List(2) { server.takeRequest().getHeader("X-OpenMausBot-Bedtime") })
        }
    }
}
