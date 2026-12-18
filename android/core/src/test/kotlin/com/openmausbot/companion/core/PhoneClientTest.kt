package com.openmausbot.companion.core

import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class PhoneClientTest {
    private lateinit var server: MockWebServer
    private lateinit var client: CompanionClient

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        val connection = requireNotNull(Connection.parse(server.url("/").toString()))
        client = CompanionClient(connection, "paired-token")
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `putPhoneSelf and deletePhoneSelf hit expected endpoints and wire bodies`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))

        client.putPhoneSelf(
            PhoneRegistration(
                installId = "install-abcdef12",
                name = "Pixel 9",
                appVersion = "0.11.18",
                timeZone = "Asia/Tokyo",
                capabilities = mapOf("calendar" to "full"),
            ),
        )
        client.deletePhoneSelf()

        val putReq = server.takeRequest()
        assertEquals("PUT", putReq.method)
        assertEquals("/api/phones/self", putReq.path)
        assertEquals("Bearer paired-token", putReq.getHeader("Authorization"))
        val putBody = CompanionJson.parseToJsonElement(putReq.body.readUtf8()).jsonObject
        assertEquals("install-abcdef12", putBody["installId"]?.jsonPrimitive?.content)
        assertEquals("android", putBody["platform"]?.jsonPrimitive?.content)
        assertEquals("full", putBody["capabilities"]?.jsonObject?.get("calendar")?.jsonPrimitive?.content)

        val delReq = server.takeRequest()
        assertEquals("DELETE", delReq.method)
        assertEquals("/api/phones/self", delReq.path)
    }

    @Test
    fun `pollPhoneJob, leasePhoneJob, and submitPhoneJobResult follow contract`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"job":null}"""))
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """{"job":{"id":"job-1","tool":"PHONE_SEARCH_CONTACTS","arguments":{"query":"Alice"}}}""",
            ),
        )
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"active":true}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"active":false}"""))

        assertNull(client.pollPhoneJob())

        val job = client.pollPhoneJob()
        assertNotNull(job)
        assertEquals("job-1", job.id)
        assertEquals("PHONE_SEARCH_CONTACTS", job.tool)
        assertEquals("Alice", job.arguments["query"]?.jsonPrimitive?.content)

        assertTrue(client.leasePhoneJob(job.id))
        client.submitPhoneJobResult(
            job.id,
            PhoneJobResult.success(buildJsonObject { put("contacts", 1) }),
        )
        assertFalse(client.leasePhoneJob("job#2"))

        assertEquals("GET /api/phones/self/jobs", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("GET /api/phones/self/jobs", server.takeRequest().let { "${it.method} ${it.path}" })
        assertEquals("POST /api/phones/self/jobs/job-1/lease", server.takeRequest().let { "${it.method} ${it.path}" })

        val resultReq = server.takeRequest()
        assertEquals("POST", resultReq.method)
        assertEquals("/api/phones/self/jobs/job-1/result", resultReq.path)
        val resultBody = CompanionJson.parseToJsonElement(resultReq.body.readUtf8()).jsonObject
        assertEquals("true", resultBody["ok"]?.jsonPrimitive?.content)

        assertEquals("POST /api/phones/self/jobs/job%232/lease", server.takeRequest().let { "${it.method} ${it.path}" })
    }
}
