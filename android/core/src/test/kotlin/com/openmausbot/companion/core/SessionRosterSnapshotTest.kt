package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.consumeAsFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy

class SessionRosterSnapshotTest {
    private val connection = Connection(id = "c1", name = "Mac", host = "127.0.0.1", port = 8810)

    private class Store(var connection: Connection) : ConnectionStore {
        override suspend fun load() = connection
        override suspend fun save(connection: Connection) { this.connection = connection }
        override suspend fun clear() = Unit
    }

    private class Tokens : TokenStore {
        override suspend fun read(connectionId: String) = TokenStore.ReadResult.Found("token")
        override suspend fun save(connectionId: String, token: String) = Unit
        override suspend fun remove(connectionId: String) = Unit
    }

    private fun snapshotJson(cursor: String? = null): String = CompanionJson.encodeToString(
        RosterSnapshot.serializer(),
        RosterSnapshot(
            cursor,
            CompanionJson.decodeFromString(
                FleetSerializer,
                """{"bots":[{"id":"b1","threadId":"t1"}],"groups":[],"sections":["研究后台"]}""",
            ),
        ),
    )

    private fun <T> withSession(rosterSnapshots: RosterSnapshotStore, block: suspend (Session) -> T): T =
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val session = Session(scope, Store(connection), Tokens(), InMemoryOnboardingStore(), { "Phone" },
                eventsFn = { _, _, _ -> flow { awaitCancellation() } },
                rosterSnapshots = rosterSnapshots,
            )
            try {
                session.awaitRestored()
                block(session)
            } finally {
                scope.cancel()
            }
        }

    @Test
    fun coldStartShowsTheStoredRosterWhileStillConnecting() {
        val store = InMemoryRosterSnapshotStore().apply { write("c1", snapshotJson()) }
        withSession(store) { session ->
            assertEquals(listOf("b1"), session.state.value.bots.map { it.id })
            assertEquals(listOf("研究后台"), session.state.value.sections)
            assertEquals(Session.Status.Connecting, session.status.value)
        }
    }

    @Test
    @OptIn(kotlinx.coroutines.DelicateCoroutinesApi::class)
    fun theStoredRosterIsReadAndDecodedOffTheCallersThread() {
        val readOn = java.util.concurrent.atomic.AtomicReference<String>()
        val store = object : RosterSnapshotStore {
            override fun read(id: String): String? {
                readOn.set(Thread.currentThread().name)
                return snapshotJson()
            }
            override fun write(id: String, json: String) = Unit
            override fun remove(id: String) = Unit
        }
        val appThread = kotlinx.coroutines.newSingleThreadContext("app-thread")
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + appThread)
            val session = Session(scope, Store(connection), Tokens(), InMemoryOnboardingStore(), { "Phone" },
                eventsFn = { _, _, _ -> flow { awaitCancellation() } },
                rosterSnapshots = store,
            )
            try {
                session.awaitRestored()
                assertEquals(listOf("b1"), session.state.value.bots.map { it.id })
                kotlin.test.assertFalse(readOn.get().startsWith("app-thread"), readOn.get())
            } finally {
                scope.cancel()
                appThread.close()
            }
        }
    }

    @Test
    fun brokenSnapshotIsDroppedAndShowsNothing() {
        val store = InMemoryRosterSnapshotStore().apply { write("c1", "{broken") }
        withSession(store) { session ->
            assertEquals(emptyList(), session.state.value.bots)
            assertNull(store.read("c1"))
        }
    }

    @Test
    fun anotherComputersSnapshotIsNotShown() {
        val store = InMemoryRosterSnapshotStore().apply { write("c2", snapshotJson()) }
        withSession(store) { session ->
            assertEquals(emptyList(), session.state.value.bots)
        }
    }

    private suspend fun InMemoryRosterSnapshotStore.snapshot(id: String, until: (RosterSnapshot?) -> Boolean): RosterSnapshot? =
        withTimeout(5_000) {
            while (true) {
                val current = read(id)?.let { CompanionJson.decodeFromString(RosterSnapshot.serializer(), it) }
                if (until(current)) return@withTimeout current
                delay(20)
            }
            @Suppress("UNREACHABLE_CODE") null
        }

    @Test
    fun snapshotIsWrittenAfterAFullFetchOnBackgroundAndRemovedOnSignOut() = runBlocking<Unit> {
        val store = InMemoryRosterSnapshotStore()
        val frames = Channel<StreamFrame>(Channel.UNLIMITED)
        frames.send(StreamFrame(Frame.Hello(cursor = "s:5", resumed = false), seq = 5))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val session = Session(scope, Store(connection), Tokens(), InMemoryOnboardingStore(), { "Phone" },
            eventsFn = { _, _, _ -> frames.consumeAsFlow() },
            hydrateFn = { _, _ ->
                CompanionJson.decodeFromString(FleetSerializer, """{"bots":[{"id":"b2","threadId":"t2"}],"groups":[]}""")
            },
            instancesFn = { emptyList() },
            metadataFn = { throw APIError.Status(404) },
            rosterSnapshots = store,
        )
        try {
            session.awaitRestored()
            session.connect()
            withTimeout(5_000) { session.status.first { it == Session.Status.Live } }
            val first = store.snapshot("c1") { it != null }!!
            assertEquals("s:5", first.cursor)
            assertEquals(listOf("b2"), first.fleet.bots.map { it.id })

            frames.send(StreamFrame(Frame.Config, seq = 6))
            withTimeout(5_000) { session.state.first { it.cursor == "s:6" } }
            session.setBackground(true)
            assertEquals("s:6", store.snapshot("c1") { it?.cursor == "s:6" }!!.cursor)

            session.signOutAndAwait()
            store.snapshot("c1") { it == null }
            assertNull(store.read("c1"))
        } finally {
            scope.cancel()
        }
    }

    /** Cold start from a snapshot at "s:5"; the computer answers hello with [hello]. Returns (event request, /api/bots count). */
    private fun coldStart(hello: String): Pair<RecordedRequest, Int> = runBlocking {
        MockWebServer().use { server ->
            val events = Channel<RecordedRequest>(Channel.UNLIMITED)
            val botRequests = java.util.concurrent.atomic.AtomicInteger()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.path.orEmpty()
                    return when {
                        path.startsWith("/api/events") -> {
                            events.trySend(request)
                            MockResponse().setHeader("Content-Type", "text/event-stream")
                                .setBody("data: $hello\n\n").removeHeader("Content-Length").setSocketPolicy(SocketPolicy.KEEP_OPEN)
                        }
                        path.startsWith("/api/bots") -> {
                            botRequests.incrementAndGet()
                            MockResponse().setHeader("Content-Type", "application/json").setBody("""{"bots":[],"groups":[]}""")
                        }
                        else -> MockResponse().setResponseCode(404)
                    }
                }
            }
            server.start()
            val live = requireNotNull(Connection.parse(server.url("/").toString())).copy(id = "c1")
            val store = InMemoryRosterSnapshotStore().apply { write("c1", snapshotJson(cursor = "s:5")) }
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val session = Session(scope, Store(live), Tokens(), InMemoryOnboardingStore(), { "Phone" },
                instancesFn = { emptyList() },
                metadataFn = { throw APIError.Status(404) },
                rosterSnapshots = store,
            )
            try {
                session.awaitRestored()
                session.connect()
                withTimeout(5_000) { session.status.first { it == Session.Status.Live } }
                delay(300)
                withTimeout(5_000) { events.receive() } to botRequests.get()
            } finally {
                scope.cancel()
            }
        }
    }

    @Test
    fun resumedHelloKeepsTheSnapshotAndSkipsTheFullFetch() {
        val (request, botRequests) = coldStart("""{"kind":"hello","cursor":"s:7","resumed":true}""")
        assertEquals("s:5", request.getHeader("Last-Event-ID") ?: request.requestUrl?.queryParameter("since"))
        assertEquals(0, botRequests)
    }

    @Test
    fun freshHelloFetchesTheFullList() {
        val (_, botRequests) = coldStart("""{"kind":"hello","cursor":"t:1","resumed":false}""")
        assertEquals(1, botRequests)
    }

    private class Recorded(
        val bots: MutableList<String> = mutableListOf(),
        val pages: MutableList<String> = mutableListOf(),
        @Volatile var pagesFail: Boolean = false,
        @Volatile var pageBody: String = """{"messages":[],"hasMore":false}""",
    )

    /** Serves [hello] on the event stream; /api/bots answers t1 with one preview message; records bot-list and t1 page requests. */
    private fun withServer(
        hello: String,
        snapshot: String? = null,
        block: suspend (Session, Recorded) -> Unit,
    ) = runBlocking<Unit> {
        MockWebServer().use { server ->
            val seen = Recorded()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.path.orEmpty()
                    return when {
                        path.startsWith("/api/events") -> MockResponse().setHeader("Content-Type", "text/event-stream")
                            .setBody("data: $hello\n\n").removeHeader("Content-Length").setSocketPolicy(SocketPolicy.KEEP_OPEN)
                        path.startsWith("/api/bots") -> {
                            synchronized(seen) { seen.bots += path }
                            MockResponse().setHeader("Content-Type", "application/json").setBody(
                                """{"bots":[{"id":"b1","threadId":"t1","messages":[{"id":"m1","role":"user","kind":"text","at":"2026-12-19T00:00:00Z","text":"hi"}],"hasMore":true}],"groups":[]}""",
                            )
                        }
                        path.startsWith("/api/threads/t1/messages") -> {
                            synchronized(seen) { seen.pages += path }
                            if (seen.pagesFail) return MockResponse().setResponseCode(500)
                            MockResponse().setHeader("Content-Type", "application/json").setBody(seen.pageBody)
                        }
                        else -> MockResponse().setResponseCode(404)
                    }
                }
            }
            server.start()
            val live = requireNotNull(Connection.parse(server.url("/").toString())).copy(id = "c1")
            val store = InMemoryRosterSnapshotStore().apply { snapshot?.let { write("c1", it) } }
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val session = Session(scope, Store(live), Tokens(), InMemoryOnboardingStore(), { "Phone" },
                instancesFn = { emptyList() },
                metadataFn = { throw APIError.Status(404) },
                rosterSnapshots = store,
            )
            try {
                session.awaitRestored()
                block(session, seen)
            } finally {
                scope.cancel()
            }
        }
    }

    private suspend fun Session.goLive() {
        connect()
        withTimeout(5_000) { status.first { it == Session.Status.Live } }
        delay(150)
    }

    @Test
    fun firstScreenAsksForOneMessageWithoutPersonaAndOpeningAPreviewOnlyThreadPullsOnePage() {
        withServer("""{"kind":"hello","cursor":"t:1","resumed":false}""") { session, seen ->
            session.goLive()
            assertEquals(1, seen.bots.size)
            assertEquals(listOf("messages=1", "soul=0"), java.net.URI(seen.bots.single()).query.split("&").sorted())
            assertEquals(0, seen.pages.size)
            session.loadThreadIfNeeded("t1")
            assertEquals(1, seen.pages.size)
            assertEquals("50", java.net.URI(seen.pages.single()).query.split("&").first { it.startsWith("limit=") }.removePrefix("limit="))
            session.loadThreadIfNeeded("t1")
            assertEquals(1, seen.pages.size)
        }
    }

    @Test
    fun theViewedThreadIsFilledInAfterHelloWhetherOrNotTheStreamResumed() {
        withServer("""{"kind":"hello","cursor":"t:1","resumed":false}""") { session, seen ->
            session.loadThreadIfNeeded("t1")
            seen.pages.clear()
            session.goLive()
            assertEquals(1, seen.pages.size)
            assertEquals(true, seen.pages.single().contains("limit=50"))
        }
        withServer("""{"kind":"hello","cursor":"s:7","resumed":true}""", snapshot = snapshotJson(cursor = "s:5")) { session, seen ->
            seen.pagesFail = true
            session.loadThreadIfNeeded("t1")
            seen.pagesFail = false
            seen.pages.clear()
            session.goLive()
            assertEquals(1, seen.pages.size)
            assertEquals(true, seen.pages.single().contains("limit=50"))
        }
    }

    @Test
    fun theViewedThreadKeepsWhatItShowedWhenTheListIsFetchedAgain() {
        withServer("""{"kind":"hello","cursor":"t:1","resumed":false}""") { session, seen ->
            seen.pageBody = """{"messages":[""" +
                """{"id":"m0","role":"assistant","kind":"text","at":"2026-12-18T23:59:00Z","text":"早先"},""" +
                """{"id":"m1","role":"user","kind":"text","at":"2026-12-19T00:00:00Z","text":"hi"}],"hasMore":false}"""
            session.loadThreadIfNeeded("t1")
            seen.pageBody = """{"messages":[{"id":"m2","role":"assistant","kind":"text","at":"2026-12-19T00:01:00Z","text":"新"}],"hasMore":false}"""
            session.goLive()
            withTimeout(5_000) { session.state.first { state -> state.transcript("t1").any { it.id == "m2" } } }
            assertEquals(listOf("m0", "m1", "m2"), session.state.value.transcript("t1").map { it.id })
        }
    }

    private fun withHistory(block: suspend (Session, MockWebServer, Channel<StreamFrame>) -> Unit) = runBlocking<Unit> {
        MockWebServer().use { server ->
            server.start()
            val live = requireNotNull(Connection.parse(server.url("/").toString())).copy(id = "c1")
            val frames = Channel<StreamFrame>(Channel.UNLIMITED)
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val session = Session(scope, Store(live), Tokens(), InMemoryOnboardingStore(), { "Phone" },
                eventsFn = { _, _, _ -> frames.consumeAsFlow() },
                hydrateFn = { _, _ -> Fleet(emptyList(), listOf(Room("room", "t1", "Room"))) },
                instancesFn = { emptyList() },
                metadataFn = { throw APIError.Status(404) },
            )
            try {
                session.awaitRestored()
                block(session, server, frames)
            } finally {
                scope.cancel()
            }
        }
    }

    private fun row(i: Int) = Message("$i", kind = Message.Kind.TEXT, at = i.toDouble(), text = "$i")

    private fun MockWebServer.page(rows: List<Message>, more: Boolean, leaf: String? = null) {
        enqueue(MockResponse().setBody(CompanionJson.encodeToString(ThreadPage.serializer(), ThreadPage(rows, more, leaf))))
    }

    private fun MockWebServer.before() = requireNotNull(takeRequest(5, java.util.concurrent.TimeUnit.SECONDS))
        .requestUrl!!.queryParameter("before")

    @Test
    fun anOpeningPageThatFailsRaisesNoDialog() = withHistory { session, server, _ ->
        server.enqueue(MockResponse().setResponseCode(503))
        session.loadThreadIfNeeded("t1")
        assertNull(session.actionErrorFlow.value)
        assertFalse(session.state.value.hasLoadedPage("t1"))
    }

    @Test
    fun olderPagesAdvanceAcrossHiddenBranch() = withHistory { session, server, _ ->
        server.page(listOf(row(202).copy(parentId = "1")), true, "202")
        session.loadThread("t1")
        assertNull(server.before())
        for (start in listOf(102, 2, 1)) {
            val end = if (start == 1) 1 else start + 99
            server.page((start..end).map { row(it).copy(parentId = if (it == 1) null else "${it - 1}") }, start > 1)
            session.loadOlder("t1", maxPages = 1).getOrThrow()
            assertEquals("${end + 1}", server.before())
        }
        assertEquals(listOf("1", "202"), session.state.value.visibleTranscript("t1").map(Message::id))
    }

    @Test
    fun freshHelloPagesAcrossRoomGap() = withHistory { session, server, frames ->
        server.page((1..20).map(::row), false)
        session.loadThread("t1")
        assertNull(server.before())
        server.page((51..100).map(::row), true)
        frames.send(StreamFrame(Frame.Hello("s:5", resumed = false), seq = 5))
        session.connect()
        withTimeout(5_000) { session.state.first { it.transcript("t1").lastOrNull()?.id == "100" } }
        assertNull(server.before())
        server.page((11..50).map(::row), true)
        session.loadOlder("t1").getOrThrow()
        assertEquals("51", server.before())
        assertEquals((1..100).map(Int::toString), session.state.value.visibleTranscript("t1").map(Message::id))
    }

    @Test
    fun latePageKeepsConcurrentReactionAndRefreshesUnchangedRows() = withHistory { session, server, frames ->
        frames.send(StreamFrame(Frame.Hello("s:5", resumed = false), seq = 5))
        session.goLive()
        server.page(listOf(row(1), row(2)), false)
        session.loadThread("t1")
        assertNull(server.before())
        val patched = row(1).copy(reactions = listOf(Reaction("👍", "me")))
        coroutineScope {
            val loading = async(Dispatchers.Default) { session.loadThread("t1") }
            assertNull(server.before())
            frames.send(StreamFrame(Frame.MessagePatch("t1", patched), seq = 6))
            withTimeout(5_000) { session.state.first { it.cursor == "s:6" } }
            server.page(listOf(row(1), row(2).copy(text = "updated")), false)
            loading.await()
        }
        assertEquals("s:6", session.state.value.cursor)
        assertEquals("updated", session.state.value.transcript("t1").last().text)
        assertEquals(patched.reactions, session.state.value.transcript("t1").first().reactions)
        session.leaveThread("t1")
        session.loadThreadIfNeeded("t1")
        assertEquals(patched.reactions, session.state.value.transcript("t1").first().reactions)
    }

    @Test
    fun taskSwitchPageKeepsMessageStreamedBeforeItArrives() = withHistory { session, server, frames ->
        frames.send(StreamFrame(Frame.Hello("s:5", resumed = false), seq = 5))
        session.goLive()
        val room = session.state.value.rooms.single()
        coroutineScope {
            val switching = async(Dispatchers.Default) { session.switchTask(BotTask("t2", "Second", 2.0), room) }
            val request = requireNotNull(server.takeRequest(5, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals("50", request.requestUrl!!.queryParameter("messages"))
            frames.send(StreamFrame(Frame.Message("t2", row(3)), seq = 6))
            withTimeout(5_000) { session.state.first { it.cursor == "s:6" } }
            server.enqueue(
                MockResponse().setBody(
                    CompanionJson.encodeToString(
                        RoomResponse.serializer(),
                        RoomResponse(Room("room", "t2", "Room", messages = listOf(row(1), row(2)), hasMore = false)),
                    ),
                ),
            )
            switching.await()
        }
        assertEquals(listOf("1", "2", "3"), session.state.value.transcript("t2").map(Message::id))
    }
}
