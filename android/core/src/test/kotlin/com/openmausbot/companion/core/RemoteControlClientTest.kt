package com.openmausbot.companion.core

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RemoteControlClientTest {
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
    fun `an activity message carries its input, output preview and clipped mark`() {
        val message = CompanionJson.decodeFromString(
            Message.serializer(),
            """{"id":"m1","role":"bot","kind":"activity","tool":{"name":"Bash","ok":false,"summary":"ls","input":"ls -la","output":"total 0…","clipped":true,"problem":"No such folder"}}""",
        )
        val tool = requireNotNull(message.tool)
        assertEquals("ls -la", tool.input)
        assertEquals("total 0…", tool.output)
        assertEquals(true, tool.clipped)
        assertEquals("No such folder", tool.problem)

        val bare = CompanionJson.decodeFromString(Message.serializer(), """{"id":"m2","kind":"activity","tool":{"name":"Read"}}""")
        assertNull(bare.tool?.input)
        assertNull(bare.tool?.clipped)
    }

    @Test
    fun `toolOutput reads the full output of one stored step`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"output":"line 1\nline 2"}"""))
        assertEquals("line 1\nline 2", client.toolOutput("t-1", "m-1"))
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/threads/t-1/messages/m-1/tool", req.path)
    }

    @Test
    fun `interruptRoom stops the group turn in its thread`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        client.interruptRoom("room-1", "t-9")
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/groups/room-1/interrupt", req.path)
        assertEquals("""{"threadId":"t-9"}""", req.body.readUtf8())
    }

    @Test
    fun `interrupt names the turn the person saw so a late Stop reaches nothing newer`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        client.interrupt("b1", "t-1", "turn-a")
        client.interruptRoom("room-1", "t-9", "turn-b")
        assertEquals("""{"threadId":"t-1","turnId":"turn-a"}""", server.takeRequest().body.readUtf8())
        assertEquals("""{"threadId":"t-9","turnId":"turn-b"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun `paused reads every-bot state and setEveryBotPaused posts kind all`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"bots":["b1"],"departments":[],"heldBots":["b1"]}"""))
        server.enqueue(MockResponse().setBody("""{"bots":["b1"],"departments":[],"all":true,"heldBots":["b1","b2"],"stopped":2}"""))

        val before = client.paused()
        assertFalse(before.all)
        assertEquals(listOf("b1"), before.bots)
        assertEquals("/api/paused", server.takeRequest().path)

        val after = client.setEveryBotPaused(true)
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/paused", req.path)
        assertEquals("""{"kind":"all","paused":true}""", req.body.readUtf8())
        assertTrue(after.all)
        assertEquals(listOf("b1", "b2"), after.heldBots)
    }

    @Test
    fun `cancelRoutineRun and markRoutineRunSeen post to the run`() = runBlocking {
        val run = """{"id":"run-1","routineId":"r-1","routineName":"Daily","botId":"b1","runOn":"maus","scheduledFor":1,"manual":true,"createdAt":1"""
        server.enqueue(MockResponse().setBody("""{"run":$run,"status":"cancelled"}}"""))
        server.enqueue(MockResponse().setBody("""{"run":$run,"status":"failed","seenAt":5}}"""))

        assertEquals("cancelled", client.cancelRoutineRun("run-1").status)
        val cancel = server.takeRequest()
        assertEquals("POST", cancel.method)
        assertEquals("/api/routine-runs/run-1/cancel", cancel.path)

        assertEquals(5.0, client.markRoutineRunSeen("run-1").seenAt)
        assertEquals("/api/routine-runs/run-1/seen", server.takeRequest().path)
    }

    @Test
    fun `planUsage decodes provider windows, extras and failed rows`() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """{"fetchedAt":"2026-12-19T08:00:00.000Z","providers":[
                  {"id":"claude","name":"Claude","driver":"claude","ok":true,"error":null,"plan":"max",
                   "fiveHour":{"available":true,"remainingPercent":58,"usedPercent":42,"resetsAt":"2026-12-19T10:00:00.000Z"},
                   "weekly":{"available":true,"remainingPercent":90,"usedPercent":10,"resetsAt":null},
                   "extra":[{"label":"Opus","remainingPercent":20,"usedPercent":80,"resetsAt":null}],"models":[]},
                  {"id":"agy","name":"Antigravity","driver":"antigravity","ok":false,"error":"Sign in again",
                   "plan":null,"fiveHour":{"available":false,"remainingPercent":null,"usedPercent":null,"resetsAt":null},
                   "weekly":{"available":false,"remainingPercent":null,"usedPercent":null,"resetsAt":null},"extra":[],"models":[]}
                ]}""",
            ),
        )
        val report = client.planUsage()
        assertEquals("/api/plan-usage", server.takeRequest().path)
        val (claude, agy) = report.providers
        assertEquals(42.0, claude.fiveHour.usedPercent)
        assertEquals("2026-12-19T10:00:00.000Z", claude.fiveHour.resetsAt)
        assertNull(claude.weekly.resetsAt)
        assertEquals("Opus", claude.extra.single().label)
        assertFalse(agy.ok)
        assertEquals("Sign in again", agy.error)
        assertFalse(agy.fiveHour.available)
        assertNull(agy.fiveHour.usedPercent)
    }

    @Test
    fun `usageInsights sends the range and zone and reads totals and bot entries`() = runBlocking {
        server.enqueue(
            MockResponse().setBody(
                """{"from":"2026-12-13","to":"2026-12-19","timeZone":"Asia/Shanghai",
                  "totals":{"input":1200,"cachedInput":300,"output":400,"reasoning":0,"turns":7,"costUsd":null,"unpriced":7,"errors":1,"tools":3,"durationMs":0,"timedTurns":0,"activeDays":2,"days":7},
                  "unit":"day","buckets":[],"hours":[],
                  "bots":[{"key":"bot:b1","label":"Scout","input":1000,"cachedInput":0,"output":300,"reasoning":0,"turns":5,"costUsd":0.42,"errors":0,"durationMs":0,"timedTurns":0}],
                  "models":[],"engines":[],"people":[],"routines":[],"departments":[]}""",
            ),
        )
        val insights = client.usageInsights("2026-12-13", "2026-12-19", "Asia/Shanghai")
        assertEquals("/api/usage/insights?from=2026-12-13&to=2026-12-19&tz=Asia%2FShanghai", server.takeRequest().path)
        assertEquals(7, insights.totals.turns)
        assertNull(insights.totals.costUsd)
        val scout = insights.bots.single()
        assertEquals("bot:b1", scout.key)
        assertEquals(0.42, scout.costUsd)
    }
}
