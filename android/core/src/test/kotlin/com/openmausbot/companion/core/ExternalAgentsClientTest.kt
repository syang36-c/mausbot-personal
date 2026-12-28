package com.openmausbot.companion.core

import kotlin.test.assertTrue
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

    @Test
    fun `screen limit asks for only the newest steps and encodes the agent id`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"agent":{"id":"a"}}""")) }

        client.externalScreen("herdr:wsl:t2ct", after = null, limit = 40)
        client.externalScreen("a1", after = 7)

        assertEquals("/api/external-agents/herdr%3Awsl%3At2ct/screen?limit=40", server.takeRequest().path)
        assertEquals("/api/external-agents/a1/screen?after=7", server.takeRequest().path)
    }

    @Test
    fun `screen asks for older steps and for one subagent`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setBody("""{"agent":{"id":"a"},"subagents":[{"id":"x1","title":"Check keys","state":"running","startedAt":"2026-12-26T01:00:00Z"}],"steps":[{"index":4,"role":"user","images":["12-0"],"origin":"program"},{"index":5,"content":"looking","interim":true}]}""")) }

        val detail = client.externalScreen("a", before = 120)
        client.externalScreen("a", after = 7, subagent = "x1")

        assertEquals("/api/external-agents/a/screen?before=120", server.takeRequest().path)
        assertEquals("/api/external-agents/a/screen?after=7&subagent=x1", server.takeRequest().path)
        assertEquals(ExternalSubagent("x1", "Check keys", "running", "2026-12-26T01:00:00Z"), detail.subagents.single())
        assertEquals(listOf("12-0"), detail.steps.first().images)
        assertEquals(listOf("program" to false, null to true), detail.steps.map { it.origin to it.interim })
    }

    @Test
    fun `image names the session's picture by its ref`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setHeader("Content-Type", "image/webp").setBody("bytes")) }

        val image = client.externalImage("herdr:wsl:t1", "120-0")
        client.externalImage("a", "120-0", subagent = "x1")

        assertEquals("/api/external-agents/herdr%3Awsl%3At1/image?ref=120-0", server.takeRequest().path)
        assertEquals("/api/external-agents/a/image?ref=120-0&subagent=x1", server.takeRequest().path)
        assertEquals("image.webp" to "image/webp", image.filename to image.contentType)
        assertEquals("bytes", image.data.decodeToString())
    }

    @Test
    fun `a picture handed in with a job is asked for by its path`() = runBlocking {
        server.enqueue(MockResponse().setHeader("Content-Type", "image/png").setBody("bytes"))

        assertEquals("bytes", client.externalShot("a", "/s/1 a.png").data.decodeToString())
        assertEquals("/s/1 a.png", server.takeRequest().requestUrl?.queryParameter("shot"))
    }

    @Test
    fun `sendToExternal omits force when false and includes it when true`() = runBlocking {
        repeat(3) { server.enqueue(MockResponse().setBody("""{"ok":true}""")) }
        client.sendToExternal("a-1", "hello", force = false)
        client.sendToExternal("a-1", "interrupt and reply", force = true)

        val firstBody = server.takeRequest().body.readUtf8()
        val secondBody = server.takeRequest().body.readUtf8()
        assertEquals("""{"text":"hello"}""", firstBody)
        assertEquals("""{"text":"interrupt and reply","force":true}""", secondBody)

        client.sendToExternal("a-1", "hello", readWaiting = true)
        assertEquals("""{"text":"hello","now":"waiting"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun `a coordinator's overview is answered, acted on and read back`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setBody("""{"ok":true}""")) }
        repeat(2) { server.enqueue(MockResponse().setBody("""{"overview":{"goal":"","rows":[],"decisions":[]},"failed":[{"id":"w1","reason":"open"}],"untold":true}""")) }
        server.enqueue(MockResponse().setBody("""{"rows":[{"key":"archived:0","name":"old","state":"done"}],"decisions":["no push"]}"""))
        client.sendToExternal("a-1", "A", question = "Which?", writtenAt = "2026-12-27T08:05:00.000Z")
        client.sendToExternal("a-1", "go on", leftover = true)
        assertEquals(OverviewActionResult(CoordinatorOverview(), listOf(OverviewFailure("w1", "open")), untold = true), client.actOnOverview("a-1", "resume", listOf("w1")))
        client.actOnOverview("a-1", "seen", keys = listOf("done:x"))
        assertEquals(listOf("no push"), client.coordinatorArchive("a-1").decisions)
        assertEquals(
            listOf(
                "/api/external-agents/a-1/send" to """{"text":"A","about":{"question":"Which?","writtenAt":"2026-12-27T08:05:00.000Z"}}""",
                "/api/external-agents/a-1/send" to """{"text":"go on","about":{"leftover":true}}""",
                "/api/external-agents/a-1/overview" to """{"action":"resume","gone":["w1"]}""",
                "/api/external-agents/a-1/overview" to """{"action":"seen","keys":["done:x"]}""",
                "/api/external-agents/a-1/overview?archived=1" to "",
            ),
            List(5) { server.takeRequest().let { it.path to it.body.readUtf8() } },
        )
    }

    @Test
    fun `spawn templates close label and adopt match strict backend contracts`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"templates":[{"name":"Bugfix","description":"Fix tests","command":"claude"}]}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true,"agent":{"id":"herdr:wsl:t1","source":"herdr","program":"claude"}}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))

        val templates = client.externalTemplates()
        assertEquals("Bugfix", templates.templates.single().name)
        assertEquals("/api/external-agents/templates", server.takeRequest().path)

        val spawned = client.spawnExternalAgent(
            program = "claude",
            space = "MySpace",
            cwd = "/repo",
            machine = "mac-mini",
            task = "Run checks",
        )
        assertEquals("herdr:wsl:t1", spawned.agent?.id)
        val spawnReq = server.takeRequest()
        assertEquals("/api/external-agents/spawn", spawnReq.path)
        val spawnBody = spawnReq.body.readUtf8()
        assertEquals("""{"program":"claude","on":"mac-mini","task":"Run checks","cwd":"/repo","space":"MySpace"}""", spawnBody)

        client.closeExternalAgent("a-1")
        assertEquals("/api/external-agents/a-1/close", server.takeRequest().path)

        client.labelExternalAgent("a-1", "New Title")
        val labelReq = server.takeRequest()
        assertEquals("/api/external-agents/a-1/label", labelReq.path)
        assertEquals("""{"title":"New Title"}""", labelReq.body.readUtf8())

        client.adoptExternalAgent("a-1")
        val adoptReq = server.takeRequest()
        assertEquals("/api/external-agents/a-1/adopt", adoptReq.path)
        assertEquals("""{}""", adoptReq.body.readUtf8())
    }

    @Test
    fun `an Antigravity spawn carries the chosen project id`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true,"sessionId":"conv-1"}"""))

        client.spawnExternalAgent(
            program = "agy",
            machine = "win32",
            task = "Fix login",
            source = "agy-desktop",
            projectId = "proj-7",
        )

        assertEquals(
            """{"program":"agy","source":"agy-desktop","machine":"win32","task":"Fix login","projectId":"proj-7"}""",
            server.takeRequest().body.readUtf8(),
        )
    }

    @Test
    fun `commands come in the computer's order and the screen says the model and what is left`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"commands":[{"text":"/clear","about":"清空对话，从头开始","group":"builtin","tap":"confirm"},{"text":"${'$'}tdd","about":"Tests first.","group":"skill","tap":"fill"}]}"""))
        server.enqueue(MockResponse().setBody("""{"agent":{"id":"a"},"model":"Opus 5.6","contextLeft":38}"""))
        server.enqueue(MockResponse().setBody("""{"agent":{"id":"a"}}"""))

        assertEquals(
            listOf(ExternalAgentCommand("/clear", "清空对话，从头开始", "builtin", "confirm"), ExternalAgentCommand("${'$'}tdd", "Tests first.", "skill", "fill")),
            client.externalCommands("herdr:wsl:t2ct"),
        )
        assertEquals("/api/external-agents/herdr%3Awsl%3At2ct/commands", server.takeRequest().path)
        assertEquals("Opus 5.6" to 38, client.externalScreen("a").let { it.model to it.contextLeft })
        assertEquals(null to null, client.externalScreen("a").let { it.model to it.contextLeft })
    }

    @Test
    fun `a file for a terminal goes up whole and a path in a message is looked up`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true,"path":"/tmp/openmausbot-clipboard/paste-1-a.pdf","shellText":"x"}"""))
        server.enqueue(MockResponse().setBody("""{"ok":true,"found":true,"isDir":true,"machine":"wsl","absolutePath":"/repo/shots","path":"shots","title":"shots"}"""))
        val bytes = ByteArray(200_000) { (it * 31).toByte() }

        assertEquals("/tmp/openmausbot-clipboard/paste-1-a.pdf", client.stageForExternal("herdr:wsl:t2ct", bytes, "报告 \"终\".pdf", "application/pdf"))
        val sent = server.takeRequest()
        assertEquals("/api/external-agents/herdr%3Awsl%3At2ct/paste-image", sent.path)
        val body = CompanionJson.decodeFromString<Map<String, String>>(sent.body.readUtf8())
        assertEquals("application/pdf" to "报告 \"终\".pdf", body["mimeType"] to body["fileName"])
        assertTrue(bytes.contentEquals(java.util.Base64.getDecoder().decode(body["dataBase64"])))

        assertEquals(FsResolved(found = true, isDir = true, machine = "wsl", absolutePath = "/repo/shots"), client.fsResolve("shots/", cwd = "/repo", machine = "wsl"))
        assertEquals("""{"rawRef":"shots/","cwd":"/repo","machine":"wsl"}""", server.takeRequest().body.readUtf8())
    }

    @Test
    fun `workspace fs and git endpoints encode query params and decode payloads`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"cwd":"/repo","path":"src","entries":[{"name":"Main.kt","path":"src/Main.kt","isDir":false,"size":42}]}"""))
        server.enqueue(MockResponse().setBody("""{"path":"src/Main.kt","content":"fun main() {}","size":13,"binary":false,"truncated":false}"""))
        server.enqueue(MockResponse().setHeader("Content-Type", "image/png").setBody("PNGDATA"))
        server.enqueue(MockResponse().setBody("""{"isRepo":true,"branch":"main","changes":[{"path":"src/Main.kt","group":"workingTree","status":"M"}]}"""))
        server.enqueue(MockResponse().setBody("""{"path":"src/Main.kt","diff":"@@ -1 +1 @@\n+fun main() {}","additions":1,"deletions":0,"binary":false,"truncated":false}"""))

        val tree = client.fsTree(cwd = "/repo", path = "src", machine = "wsl")
        assertEquals("Main.kt", tree.entries.single().name)
        assertEquals("/api/external-agents/fs/tree?cwd=%2Frepo&path=src&machine=wsl", server.takeRequest().path)

        val file = client.fsFile(path = "src/Main.kt", cwd = "/repo", machine = "wsl")
        assertEquals("fun main() {}", file.content)
        assertEquals("/api/external-agents/fs/file?path=src%2FMain.kt&cwd=%2Frepo&machine=wsl", server.takeRequest().path)

        val raw = client.fsRaw(path = "img.png", cwd = "/repo", machine = "wsl")
        assertEquals("image/png", raw.contentType)
        assertEquals("/api/external-agents/fs/raw?path=img.png&cwd=%2Frepo&machine=wsl", server.takeRequest().path)

        val changes = client.gitChanges(cwd = "/repo", machine = "wsl")
        assertEquals("main", changes.branch)
        assertEquals("/api/external-agents/git/changes?cwd=%2Frepo&machine=wsl", server.takeRequest().path)

        val diff = client.gitDiff(cwd = "/repo", path = "src/Main.kt", group = "workingTree", machine = "wsl")
        assertEquals(1, diff.additions)
        assertEquals("/api/external-agents/git/diff?cwd=%2Frepo&path=src%2FMain.kt&group=workingTree&machine=wsl", server.takeRequest().path)
    }
}
