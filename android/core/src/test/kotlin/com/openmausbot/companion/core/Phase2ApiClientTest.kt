package com.openmausbot.companion.core

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class Phase2ApiClientTest {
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
    fun `quickActions reads suggestions and pending flag`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"actions":["Summarize PR","Run tests"],"pending":true}"""))
        val res = client.quickActions("bot-1")
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/bots/bot-1/quick-actions", req.path)
        assertEquals(listOf("Summarize PR", "Run tests"), res.actions)
        assertTrue(res.pending)
    }

    @Test
    fun `compact posts bot threadId`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(202).setBody("""{"ok":true,"threadId":"t-1"}"""))
        client.compact("bot-1", "t-1")
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/bots/bot-1/compact", req.path)
        assertTrue(req.body.readUtf8().contains(""""threadId":"t-1""""))
    }

    @Test
    fun `steerQueued posts to bot and group queue steer routes`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true,"steered":true,"threadId":"t-1","queueIds":["q-1","q-2"]}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true,"queued":true,"blockedBy":"images"}"""))

        val botRes = client.steerQueued("q-1", MessageDestination.Bot("bot-1", "t-1"))
        val botReq = server.takeRequest()
        assertEquals("POST", botReq.method)
        assertEquals("/api/bots/bot-1/queue/q-1/steer", botReq.path)
        assertTrue(botRes.steered)
        assertEquals(listOf("q-1", "q-2"), botRes.queueIds)

        val roomRes = client.steerQueued("q-2", MessageDestination.Room("room-1", "t-2"))
        val roomReq = server.takeRequest()
        assertEquals("POST", roomReq.method)
        assertEquals("/api/groups/room-1/queue/q-2/steer", roomReq.path)
        assertTrue(roomRes.queued)
        assertEquals("images", roomRes.blockedBy)
    }

    @Test
    fun `markAllInboxRead posts inbox read-all`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"rows":[]}"""))
        val view = client.markAllInboxRead()
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/inbox/read-all", req.path)
        assertEquals(emptyList(), view.rows)
    }

    @Test
    fun `inbox decodes the server row shape with its nested origin`() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """{"botId":null,"threadId":null,"anchor":null,"rows":[{"id":"m1","kind":"ask","tab":"needs-you","from":{"name":"Scout","botId":"b1"},"origin":{"botId":"b1","threadId":"t1","title":"Plan","groupId":"g1","messageId":"m1"},"text":"Which?","at":5,"unread":true}]}""",
            ),
        )
        val row = client.inbox().rows.single()
        assertEquals("m1", row.id)
        assertEquals("needs-you", row.tab)
        assertEquals("b1", row.origin?.botId)
        assertEquals("t1", row.origin?.threadId)
        assertEquals("g1", row.origin?.groupId)
        assertEquals("Plan", row.origin?.title)
    }

    @Test
    fun `limitResets and continueAfterLimitReset hit limit-resets endpoints`() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """{"checkedAt":1234,"engines":[{"engine":"claude","name":"Claude","driver":"claude","window":"5-hour","usedPercent":100,"resetsAt":5678,"blocked":true}]}""",
            ),
        )
        server.enqueue(MockResponse().setResponseCode(201).setBody("""{"routine":{"id":"r-1"}}"""))

        val report = client.limitResets(refresh = true)
        val reportReq = server.takeRequest()
        assertEquals("GET", reportReq.method)
        assertEquals("/api/limit-resets?refresh=1", reportReq.path)
        assertEquals(1, report.engines.size)
        assertTrue(report.engines.first().blocked)

        client.continueAfterLimitReset("bot-1", "t-1")
        val contReq = server.takeRequest()
        assertEquals("POST", contReq.method)
        assertEquals("/api/limit-resets/continue", contReq.path)
        val contBody = contReq.body.readUtf8()
        assertTrue(contBody.contains(""""botId":"bot-1""""))
        assertTrue(contBody.contains(""""threadId":"t-1""""))
    }
}
