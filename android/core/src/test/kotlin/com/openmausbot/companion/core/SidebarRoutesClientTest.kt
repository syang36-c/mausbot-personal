package com.openmausbot.companion.core

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** Issue #48 Phase 3: the two sidebar routes, against a real socket. */
class SidebarRoutesClientTest {
    private lateinit var server: MockWebServer
    private lateinit var client: CompanionClient

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        val connection = requireNotNull(Connection.parse(server.url("/").toString()))
        client = CompanionClient(connection, "device-token")
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `sections come from GET api sidebar-sections`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"sections":["Research","Ops"]}"""),
        )

        assertEquals(listOf("Research", "Ops"), client.sidebarSections())
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("/api/sidebar-sections", request.path)
    }

    @Test
    fun `meta keeps accents and the rule floor and ignores extra member data`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody(
                    """
                    {"colors":{"Research":"green"},"ruleFloor":"floor-1",
                     "members":[{"email":"someone@example.com"}]}
                    """.trimIndent(),
                ),
        )

        val meta = client.departmentMeta()
        assertEquals(mapOf("Research" to "green"), meta.colors)
        assertEquals("floor-1", meta.ruleFloor)
        assertEquals("/api/sidebar-sections/meta", server.takeRequest().path)
    }

    @Test
    fun `an older computer's 404 is a status error the caller can ignore`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"no route"}"""))

        val error = assertFailsWith<APIError.Status> { client.departmentMeta() }
        assertEquals(404, error.code)
    }
}
