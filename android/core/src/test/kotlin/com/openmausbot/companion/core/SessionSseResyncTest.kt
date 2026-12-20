package com.openmausbot.companion.core

import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.encodeToString
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest

/** Session-level behaviour of silent SSE decode-failure resync. */
class SessionSseResyncTest {
    private lateinit var server: MockWebServer

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun taskMutationsRunOnceDuringStream() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val frames = Channel<StreamFrame>()
        val session = session(scope, events = { _, _, _, _ -> flow { for (frame in frames) emit(frame) } })
        val task = BotTask("t2", "Task", 1.0)
        val bot = Bot(id = "b1", threadId = "t1", name = "Bot", tasks = listOf(task))
        val operations = listOf<suspend () -> Boolean>(
            { session.renameTask(task, bot, "New") },
            { session.pinTask(task, Chat.BotChat(bot), true) },
            { session.archiveTask(task, bot, 2.0) },
            { session.snoozeTask(task, bot, 3000L) },
        )
        try {
            session.connect()
            operations.forEachIndexed { index, operation ->
                val result = scope.async { operation() }
                val request = assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
                assertEquals("PATCH", request.method)
                assertEquals("/api/bots/b1/tasks/t2", request.path)
                val message = Message("m$index", Message.Role.USER, Message.Kind.TEXT, index.toDouble(), text = "hi")
                withTimeout(5_000) { frames.send(StreamFrame(Frame.Message("other", message))) }
                awaitCondition { session.state.value.transcript("other").contains(message) }
                val updated = bot.copy(name = "updated$index")
                server.enqueue(MockResponse().setBody("""{"bot":${CompanionJson.encodeToString(updated)}}"""))
                awaitCondition { result.isCompleted || server.requestCount > index + 1 }
                assertEquals(index + 1, server.requestCount)
                assertTrue(result.await())
                assertEquals(updated.name, session.state.value.bot("b1")?.name)
                assertEquals(message, session.state.value.transcript("other").last())
            }
        } finally {
            scope.cancel()
            session.disconnect()
        }
    }

    @Test
    fun latePageKeepsStreamLeaf() = checkPageDuringStream("t1", listOf("A", "B"))

    @Test
    fun unchangedLeafAcceptsPage() = checkPageDuringStream("other", listOf("A", "C"))

    private fun checkPageDuringStream(streamThread: String, expected: List<String>) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val frames = Channel<StreamFrame>()
        val session = session(scope, events = { _, _, _, _ -> flow { for (frame in frames) emit(frame) } })
        val a = Message("A", Message.Role.USER, Message.Kind.TEXT, 1.0, text = "hi")
        val b = Message("B", Message.Role.BOT, Message.Kind.TEXT, 2.0, text = "ok", parentId = "A".takeIf { streamThread == "t1" })
        try {
            session.connect()
            withTimeout(5_000) { frames.send(StreamFrame(Frame.Message("t1", a))) }
            awaitCondition { session.state.value.activeLeafIds["t1"] == "A" }
            val load = scope.async { session.loadThread("t1") }
            assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            withTimeout(5_000) { frames.send(StreamFrame(Frame.Message(streamThread, b))) }
            awaitCondition { session.state.value.transcript(streamThread).contains(b) }
            val c = b.copy(id = "C", parentId = "A")
            val page = ThreadPage(listOf(a.copy(text = "history"), c), hasMore = true, activeLeafId = if (streamThread == "t1") "A" else "C")
            server.enqueue(MockResponse().setBody(CompanionJson.encodeToString(page)))
            withTimeout(5_000) { load.await() }
            val state = session.state.value
            assertEquals(true, state.hasMore["t1"])
            assertEquals("history", state.transcript("t1").first().text)
            assertEquals(expected, state.visibleTranscript("t1").map { it.id })
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `a decode failure with a known thread id reloads that thread silently`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val gate = SseResyncGate(clock = { 0L })
        val session = session(
            scope,
            resyncGate = gate,
            events = { _, _, _, onHint ->
                flow {
                    onHint(SseResyncHint(threadId = "thread-1", kind = "message"))
                    awaitCancellation()
                }
            },
        )
        try {
            server.enqueue(jsonPage("fresh", "Fresh"))
            session.connect()
            awaitCondition { session.state.value.transcript("thread-1").any { it.id == "fresh" } }

            assertEquals(listOf("fresh"), session.state.value.transcript("thread-1").map { it.id })
            val request = assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            assertEquals("GET", request.method)
            assertEquals("/api/threads/thread-1/messages?limit=50", request.path)
            assertNull(session.actionError)
            assertNull(session.actionErrorFlow.value)
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `consecutive decode failures for one thread are suppressed until the cooldown passes`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val now = AtomicLong(0)
        val gate = SseResyncGate(clock = { now.get() })
        val hints = Channel<SseResyncHint>(Channel.UNLIMITED)
        val handled = Channel<Unit>(Channel.UNLIMITED)
        val session = session(
            scope,
            resyncGate = gate,
            events = { _, _, _, onHint ->
                flow {
                    for (hint in hints) {
                        onHint(hint)
                        handled.trySend(Unit)
                    }
                }
            },
        )
        try {
            server.enqueue(jsonPage("first", "First"))
            session.connect()
            hints.trySend(SseResyncHint(threadId = "thread-1", kind = "message"))
            withTimeout(5_000) { handled.receive() }
            awaitCondition { session.state.value.transcript("thread-1").any { it.id == "first" } }
            assertEquals(1, server.requestCount)

            // Still inside the ten second per-thread cooldown: no second HTTP request.
            now.set(9_999)
            hints.trySend(SseResyncHint(threadId = "thread-1", kind = "message"))
            withTimeout(5_000) { handled.receive() }
            delay(150)
            assertEquals(1, server.requestCount)

            // The cooldown elapsed: the next failure resyncs again.
            now.set(10_000)
            server.enqueue(jsonPage("second", "Second"))
            hints.trySend(SseResyncHint(threadId = "thread-1", kind = "message"))
            withTimeout(5_000) { handled.receive() }
            awaitCondition { session.state.value.transcript("thread-1").any { it.id == "second" } }
            assertEquals(2, server.requestCount)
            assertNull(session.actionError)
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `a resync result from the previous computer is discarded after a connection switch`() = runBlocking {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path?.startsWith("/api/threads/thread-1/messages") == true) {
                    started.countDown()
                    release.await(5, TimeUnit.SECONDS)
                    return jsonPage("stale", "Stale")
                }
                return MockResponse().setResponseCode(404)
            }
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val session = session(
            scope,
            otherComputer = true,
            resyncGate = SseResyncGate(clock = { 0L }),
            events = { client, _, _, onHint ->
                if (client.connection.id == "other") {
                    flow { awaitCancellation() }
                } else {
                    flow {
                        onHint(SseResyncHint(threadId = "thread-1", kind = "message"))
                        awaitCancellation()
                    }
                }
            },
        )
        try {
            session.connect()
            assertTrue(started.await(5, TimeUnit.SECONDS))

            session.switchComputer("other")
            awaitCondition { session.connection.value?.id == "other" }
            release.countDown()
            delay(250)

            assertTrue(
                session.state.value.transcript("thread-1").isEmpty(),
                "the previous computer's resynced page must not land on the new connection",
            )
            assertNull(session.actionError)
        } finally {
            release.countDown()
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `a failed silent resync leaves actionError null`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                MockResponse()
                    .setResponseCode(500)
                    .setHeader("Content-Type", "application/json")
                    .setBody("""{"error":"resync failed"}""")
        }
        val session = session(
            scope,
            resyncGate = SseResyncGate(clock = { 0L }),
            events = { _, _, _, onHint ->
                flow {
                    onHint(SseResyncHint(threadId = "thread-1", kind = "message"))
                    awaitCancellation()
                }
            },
        )
        try {
            session.connect()
            awaitCondition { server.requestCount >= 1 }
            awaitCondition { session.state.value.transcript("thread-1").isEmpty() }
            delay(200)

            assertNull(session.actionError)
            assertNull(session.actionErrorFlow.value)
            assertTrue(session.state.value.transcript("thread-1").isEmpty())
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `an unknown thread failure resyncs the currently open thread instead of hydrating`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val hydrates = AtomicInteger(0)
        val session = session(
            scope,
            resyncGate = SseResyncGate(clock = { 0L }),
            hydrate = {
                hydrates.incrementAndGet()
                Fleet(emptyList(), emptyList())
            },
            events = { _, _, _, onHint ->
                flow {
                    onHint(SseResyncHint(threadId = null, kind = null))
                    awaitCancellation()
                }
            },
        )
        try {
            server.enqueue(jsonPage("opened", "Opened"))
            session.loadThreadIfNeeded("open-thread")
            assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))

            server.enqueue(jsonPage("resynced", "Resynced"))
            session.connect()
            awaitCondition { session.state.value.transcript("open-thread").any { it.id == "resynced" } }

            val request = assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            assertEquals("/api/threads/open-thread/messages?limit=50", request.path)
            assertEquals(0, hydrates.get())
            assertNull(session.actionError)
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `an unknown thread failure without an open thread hydrates on the thirty second fallback cooldown`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val now = AtomicLong(0)
        val hydrates = AtomicInteger(0)
        val hints = Channel<SseResyncHint>(Channel.UNLIMITED)
        val handled = Channel<Unit>(Channel.UNLIMITED)
        val session = session(
            scope,
            resyncGate = SseResyncGate(clock = { now.get() }),
            hydrate = {
                hydrates.incrementAndGet()
                Fleet(emptyList(), emptyList())
            },
            events = { _, _, _, onHint ->
                flow {
                    for (hint in hints) {
                        onHint(hint)
                        handled.trySend(Unit)
                    }
                }
            },
        )
        try {
            session.connect()
            hints.trySend(SseResyncHint(threadId = null, kind = null))
            withTimeout(5_000) { handled.receive() }
            awaitCondition { hydrates.get() == 1 }

            now.set(29_999)
            hints.trySend(SseResyncHint(threadId = null, kind = null))
            withTimeout(5_000) { handled.receive() }
            delay(150)
            assertEquals(1, hydrates.get())

            now.set(30_000)
            hints.trySend(SseResyncHint(threadId = null, kind = null))
            withTimeout(5_000) { handled.receive() }
            awaitCondition { hydrates.get() == 2 }
            assertNull(session.actionError)
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `after the chat closes an unknown thread failure hydrates instead of reloading it`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val hydrates = AtomicInteger(0)
        val session = session(
            scope,
            resyncGate = SseResyncGate(clock = { 0L }),
            hydrate = {
                hydrates.incrementAndGet()
                Fleet(emptyList(), emptyList())
            },
            events = { _, _, _, onHint ->
                flow {
                    onHint(SseResyncHint(threadId = null, kind = null))
                    awaitCancellation()
                }
            },
        )
        try {
            server.enqueue(jsonPage("opened", "Opened"))
            session.loadThreadIfNeeded("open-thread")
            assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            session.leaveThread("open-thread")

            session.connect()
            awaitCondition { hydrates.get() == 1 }
            assertEquals(1, server.requestCount)
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `a silent hydrate keeps the running turn and the messages the stream already delivered`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val hydrates = AtomicInteger(0)
        val preview = Message("preview", Message.Role.USER, Message.Kind.TEXT, 1.0, text = "hi")
        val arrived = Message("arrived", Message.Role.BOT, Message.Kind.TEXT, 2.0, text = "done", parentId = "preview")
        val session = session(
            scope,
            resyncGate = SseResyncGate(clock = { 0L }),
            hydrate = {
                val name = if (hydrates.incrementAndGet() == 1) "first" else "refreshed"
                Fleet(listOf(Bot(id = "b1", threadId = "t1", name = name, messages = listOf(preview))), emptyList())
            },
            events = { _, _, _, onHint ->
                flow {
                    emit(StreamFrame(Frame.Hello("c0", resumed = false)))
                    emit(StreamFrame(Frame.Message("t1", arrived), seq = 1))
                    emit(StreamFrame(Frame.Runtime(RuntimeEvent("content.delta", "t1", "partial", "assistant_text")), seq = 2))
                    onHint(SseResyncHint(threadId = null, kind = null))
                    awaitCancellation()
                }
            },
        )
        try {
            session.connect()
            awaitCondition { session.state.value.bots.singleOrNull()?.name == "refreshed" }
            val state = session.state.value
            assertEquals("partial", state.streaming["t1"])
            assertEquals(listOf("preview", "arrived"), state.transcript("t1").map(Message::id))
        } finally {
            session.disconnect()
            scope.cancel()
        }
    }

    @Test
    fun `a real malformed SSE message frame silently reloads its thread through the production stream`() = runBlocking {
        SseDiagnostics.reset()
        val paths = Collections.synchronizedList(mutableListOf<String>())
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                paths += request.path.orEmpty()
                return when {
                    request.path?.startsWith("/api/events") == true -> MockResponse()
                        .setHeader("Content-Type", "text/event-stream")
                        .setBody(
                            "data: {\"kind\":\"message\",\"threadId\":\"thread-live\",\"message\":\"broken\"}\n\n",
                        )
                    request.path?.startsWith("/api/threads/thread-live/messages") == true ->
                        jsonPage("recovered", "Recovered")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val session = session(scope, events = null)
        try {
            session.connect()
            awaitCondition { session.state.value.transcript("thread-live").any { it.id == "recovered" } }

            assertTrue(paths.any { it.startsWith("/api/events") })
            assertTrue(paths.any { it.startsWith("/api/threads/thread-live/messages") })
            assertNull(session.actionError)
            val snapshot = SseDiagnostics.snapshot()
            assertTrue(snapshot.totalFailures >= 1)
            assertTrue(snapshot.recent.any { it.kind == "message" })
            assertFalse(snapshot.toString().contains("thread-live"))
        } finally {
            session.disconnect()
            scope.cancel()
            SseDiagnostics.reset()
        }
    }

    @Test
    fun `loadThread rethrows cancellation instead of reporting it as an action error`() = runBlocking {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                started.countDown()
                release.await(5, TimeUnit.SECONDS)
                return jsonPage("late", "Late")
            }
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val session = session(scope)
        try {
            val loading = scope.async { session.loadThread("thread-1") }
            assertTrue(started.await(5, TimeUnit.SECONDS))
            loading.cancel()
            assertFailsWith<CancellationException> { loading.await() }
            release.countDown()
            delay(150)

            assertNull(session.actionError)
            assertTrue(session.state.value.transcript("thread-1").isEmpty())
        } finally {
            release.countDown()
            session.disconnect()
            scope.cancel()
        }
    }

    private suspend fun session(
        scope: CoroutineScope,
        otherComputer: Boolean = false,
        resyncGate: SseResyncGate = SseResyncGate(),
        hydrate: suspend () -> Fleet = { Fleet(emptyList(), emptyList()) },
        events: ((CompanionClient, String?, Boolean, (SseResyncHint) -> Unit) -> Flow<StreamFrame>)? =
            { _, _, _, _ -> flow { awaitCancellation() } },
    ): Session {
        val connection = requireNotNull(Connection.parse(server.url("/").toString()))
        val connections = if (otherComputer) {
            listOf(connection, connection.copy(id = "other"))
        } else {
            listOf(connection)
        }
        val store = TestConnectionStore(ConnectionRegistry(connections, connection.id))
        return Session(
            scope = scope,
            connectionStore = store,
            tokenStore = TestTokenStore(),
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
            eventsWithResyncFn = events,
            resyncGate = resyncGate,
            hydrateFn = { _, _ -> hydrate() },
            instancesFn = { emptyList() },
            metadataFn = { throw APIError.Status(404) },
        ).also { it.awaitRestored() }
    }

    private fun jsonPage(id: String, text: String): MockResponse = MockResponse()
        .setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody(
            CompanionJson.encodeToString(
                ThreadPage(
                    messages = listOf(
                        Message(id, Message.Role.USER, Message.Kind.TEXT, 1.0, text = text),
                    ),
                    hasMore = false,
                ),
            ),
        )

    private suspend fun awaitCondition(timeoutMs: Long = 5_000, condition: () -> Boolean) {
        withTimeout(timeoutMs) {
            while (!condition()) delay(10)
        }
    }

    private class TestConnectionStore(initial: ConnectionRegistry) : ConnectionStore {
        private var registry = initial

        override suspend fun load(): Connection? = registry.activeConnection

        override suspend fun save(connection: Connection) {
            registry = registry.upsert(connection)
        }

        override suspend fun clear() {
            registry = ConnectionRegistry()
        }

        override suspend fun loadRegistry(): ConnectionRegistryRestore =
            ConnectionRegistryRestore(registry, migratedLegacyConnection = false)

        override suspend fun saveRegistry(registry: ConnectionRegistry) {
            this.registry = registry.normalized()
        }
    }

    private class TestTokenStore : TokenStore {
        override suspend fun save(connectionId: String, token: String) = Unit

        override suspend fun read(connectionId: String): TokenStore.ReadResult =
            TokenStore.ReadResult.Found("device-token")

        override suspend fun remove(connectionId: String) = Unit
    }
}
