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
    fun `sign-in and connector cards post to their own scoped routes`() = runBlocking {
        repeat(3) { server.enqueue(MockResponse().setBody("{}")) }

        client.settleSignInCard("bot-1", "t-1", "m-1", done = true)
        client.settleSignInCard("bot-1", "t-1", "m-2", done = false)
        client.connectorCardAction("bot-1", "t-1", "m-3", "resume")

        val seen = List(3) { server.takeRequest() }
        assertEquals(
            listOf(
                "/api/bots/bot-1/sign-in-cards/m-1/done",
                "/api/bots/bot-1/sign-in-cards/m-2/cancel",
                "/api/bots/bot-1/connector-cards/m-3/resume",
            ),
            seen.map { it.path },
        )
        assertTrue(seen.all { it.method == "POST" && it.body.readUtf8().contains(""""threadId":"t-1"""") })
    }

    @Test
    fun `sign-in and connector messages decode as cards and settle by their flags`() {
        val signIn = CompanionJson.decodeFromString<Message>(
            """{"id":"m1","role":"bot","kind":"signin","at":1,"text":"Sign in","signIn":{"url":"https://a.com","site":"a.com","place":"browser","done":true}}""",
        )
        assertEquals(Message.Kind.SIGNIN, signIn.kind)
        assertEquals("a.com", signIn.signIn?.site)
        assertEquals(false, signIn.signIn?.isPending)
        val connector = CompanionJson.decodeFromString<Message>(
            """{"id":"m2","role":"bot","kind":"connector","at":1,"text":"Connect","connector":{"slug":"gmail","label":"Gmail","description":"","status":"connected","resumeKey":"k"}}""",
        )
        assertEquals(Message.Kind.CONNECTOR, connector.kind)
        assertEquals(true, connector.connector?.isPending)
        assertEquals(true, connector.connector?.isConnected)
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
    fun `memory files read the server text and save it as text`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"path":"MEMORY.md","text":"- likes tea","hash":"h1","exists":true}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setBody("""{"path":"memory/thread/t-1.md","text":"notes","hash":"h2","exists":true}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))

        assertEquals("- likes tea", client.botMemoryFile("bot-1").text)
        server.takeRequest()
        client.saveBotMemoryFile("bot-1", "MEMORY.md", "- likes coffee")
        val file = server.takeRequest()
        assertEquals("PUT", file.method)
        assertEquals("""{"path":"MEMORY.md","text":"- likes coffee"}""", file.body.readUtf8())

        assertEquals("notes", client.botThreadMemory("bot-1", "t-1").text)
        server.takeRequest()
        client.saveBotThreadMemory("bot-1", "t-1", "new notes")
        val thread = server.takeRequest()
        assertEquals("/api/bots/bot-1/memory/thread/t-1", thread.path)
        assertEquals("""{"text":"new notes"}""", thread.body.readUtf8())
    }

    @Test
    fun `pair names the token it replaces`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"token":"new","device":{"id":"d","name":"Pixel","createdAt":1,"lastSeenAt":1},"serverName":"Mac"}"""))
        val connection = requireNotNull(Connection.parse(server.url("/").toString()))
        CompanionClient.pair(connection, "123456", "Pixel", "request-id-0123456789", replacesToken = "old-token")
        val body = server.takeRequest().body.readUtf8()
        assertTrue(""""replacesToken":"old-token"""" in body, body)
    }

    @Test
    fun `pinning a room task sends only the pin`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        client.setRoomTaskPinned("g1", "t1", true)
        val req = server.takeRequest()
        assertEquals("PATCH", req.method)
        assertEquals("/api/groups/g1/tasks/t1", req.path)
        assertEquals("""{"pinned":true}""", req.body.readUtf8())
    }

    @Test
    fun `inbox decodes the server's row with its origin and unread flag`() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """{"botId":null,"threadId":null,"anchor":null,"rows":[{"id":"m1","kind":"message","tab":"info","from":{"name":"Maus","botId":"b1"},"origin":{"botId":"b1","threadId":"t1","title":"Main","groupId":"g1"},"text":"hi","at":5,"unread":true,"replies":true}]}""",
            ),
        )
        val row = client.inbox().rows.single()
        assertEquals("/api/inbox", server.takeRequest().path)
        assertEquals(InboxOrigin("b1", "t1", "Main", "g1"), row.origin)
        assertTrue(row.unread)
    }

    @Test
    fun `ensureTeamRoom asks the computer for its Everyone room instead of making a group`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"group":{"id":"g-team","threadId":"t-team","name":"Everyone","memberIds":[],"defaultResponder":{"kind":"mentions"},"defaultKind":"team"},"created":false}"""))
        val room = client.ensureTeamRoom()
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/groups/default", req.path)
        assertTrue(req.body.readUtf8().contains(""""kind":"team""""))
        assertEquals("g-team", room.id)
        assertEquals("team", room.defaultKind)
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
