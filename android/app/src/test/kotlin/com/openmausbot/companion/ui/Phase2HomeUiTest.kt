package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.InboxOrigin
import com.openmausbot.companion.core.InboxRow
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.PendingCard
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.home.CreateSessionSheet
import com.openmausbot.companion.ui.home.HomeShell
import com.openmausbot.companion.ui.home.InboxTabScreen
import com.openmausbot.companion.ui.home.homeInbox
import com.openmausbot.companion.ui.home.resolveChatForInboxRow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class Phase2HomeUiTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun inboxOf(
        state: CompanionState = CompanionState(),
        rows: List<InboxRow> = emptyList(),
        agents: List<ExternalAgent> = emptyList(),
        cards: List<PendingCard> = emptyList(),
    ) = homeInbox(state, InboxView(rows = rows), agents, cards, UiLanguage.ZH)

    @Test
    fun coordinatorLeadsItsInboxGroup() {
        val lead = ExternalAgent(id = "lead", coordinator = true, attention = "working")
        val worker = ExternalAgent(id = "busy", attention = "working", updatedAt = "2026-12-24T01:00:00Z")
        val inbox = inboxOf(agents = listOf(worker, lead))
        assertEquals(listOf(lead, worker), inbox.runningAgents)
        assertEquals(listOf(lead), inbox.matching("总协调者", UiLanguage.ZH).runningAgents)
    }

    @Test
    fun `terminals fall into waiting, finished and running, and only what waits is counted`() {
        val inbox = inboxOf(
            agents = listOf(
                ExternalAgent(id = "ran-first", attention = "working", updatedAt = "2026-12-24T01:00:00Z"),
                ExternalAgent(id = "ran-last", attention = "working", updatedAt = "2026-12-24T02:00:00Z"),
                ExternalAgent(id = "asks", attention = "blocked"),
                ExternalAgent(id = "failed", attention = "error"),
                ExternalAgent(id = "done", attention = "done", unreadDone = true),
                ExternalAgent(id = "idle", attention = "idle"),
            ),
            cards = listOf(PendingCard(id = "c1", kind = "act", title = "报名"), PendingCard(id = "c2", kind = "learn"), PendingCard(id = "c3", kind = "news")),
        )
        assertEquals(setOf("asks", "failed"), inbox.waitingAgents.map { it.id }.toSet())
        assertEquals(listOf("done"), inbox.finishedAgents.map { it.id })
        assertEquals(listOf("ran-last", "ran-first"), inbox.runningAgents.map { it.id })
        assertEquals(listOf("c2", "c3"), inbox.reading.map { it.id })
        assertEquals(3, inbox.waiting)
        assertEquals(listOf("c1"), inbox.matching("报名", UiLanguage.ZH).toDo.map { it.id })
        assertEquals(1, inbox.matching("报名", UiLanguage.ZH).waiting)
    }

    @Test
    fun `a question counts once, by its room origin too, and not when it is also a card`() {
        val room = Room(id = "g1", threadId = "room-t", name = "Plan")
        val asker = bot(id = "b1").copy(activity = "waiting-on-you")
        val state = CompanionState(bots = listOf(asker), rooms = listOf(room))
        val rows = listOf(
            InboxRow(id = "m1", origin = InboxOrigin("b1", asker.threadId, messageId = "m1"), tab = "needs-you", text = "周六还是周日？"),
            InboxRow(id = "m2", origin = InboxOrigin("b1", "room-t", groupId = "g1", messageId = "m2"), tab = "needs-you", text = "Which?"),
        )
        assertEquals(listOf(asker.threadId, "room-t"), inboxOf(state, rows).questions.map { it.chat.threadId })
        assertEquals(listOf("周六还是周日？", "Which?"), inboxOf(state, rows).questions.map { it.line })
        val asCard = inboxOf(state, rows, cards = listOf(PendingCard(id = "c1", kind = "act", threadId = asker.threadId, messageId = "m1")))
        assertEquals(listOf("room-t"), asCard.questions.map { it.chat.threadId })
        assertEquals(2, asCard.waiting)
    }

    @Test
    fun `a line a bot wrote to the person is finished work until it is read, and resolves to its conversation`() {
        val scout = bot(id = "b1")
        val state = CompanionState(bots = listOf(scout))
        val line = InboxRow(
            id = "m1", kind = "message", tab = "info", unread = true, text = "FYI",
            origin = InboxOrigin(botId = "b1", threadId = scout.threadId, title = "Main"),
        )
        assertEquals(scout.threadId, resolveChatForInboxRow(state, line)?.threadId)
        val inbox = inboxOf(state, listOf(line))
        assertEquals(listOf("FYI"), inbox.finishedChats.map { it.line })
        assertEquals(0, inbox.waiting)
        assertEquals(0, inboxOf(state, listOf(line.copy(unread = false))).finished)
    }

    /** The home screen over a fake computer: what it was asked, and the cards it still lists. */
    private class InboxComputer {
        val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
        @Volatile var cards = listOf("act", "learn", "news")
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    asked += "${request.method} ${request.path} ${request.body.readUtf8()}".trim()
                    val path = request.path.orEmpty()
                    if (request.method == "POST" && path.startsWith("/api/cards/")) {
                        val id = path.substringAfterLast('/')
                        cards = if ("reopen" in asked.last()) (cards + id).sorted() else cards - id
                    }
                    return MockResponse().setHeader("Content-Type", "application/json").setBody(
                        when {
                            path == "/api/cards" || path.startsWith("/api/cards/") -> """{"cards":[${cards.joinToString(transform = ::card)}]}"""
                            path.startsWith("/api/inbox") -> """{"rows":[]}"""
                            else -> "{}"
                        },
                    )
                }
            }
            start()
        }

        private fun card(id: String) = """{"id":"$id","kind":"$id","from":"督学官","botId":"b1","threadId":"${bot(id = "b1").threadId}","title":"标题 $id",
            "choices":${if (id == "act") """["周六"]""" else "[]"},"blocks":[{"kind":"text","parts":[{"text":"正文 $id"}]},{"kind":"links","parts":[{"text":"原文 · BBC","href":"https://bbc.com"}]}]}"""
    }

    private fun inboxScreen(computer: InboxComputer, agents: List<ExternalAgent>, opened: MutableList<String> = mutableListOf()): WiringScene {
        val scout = bot(id = "b1", name = "督学官")
        val scene = WiringScene(
            connection = Connection(id = "in", name = "Dev Mac", host = "127.0.0.1", port = computer.server.port),
            fleet = Fleet(bots = listOf(scout), groups = emptyList()),
            language = AppLanguage.ZH,
            events = {
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "in:1", resumed = false), seq = 1))
                    awaitCancellation()
                }
            },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        val state by scene.session.state.collectAsState()
                        val cards by scene.session.cards.collectAsState()
                        val view by scene.session.inbox.collectAsState()
                        InboxTabScreen(
                            content = homeInbox(state, view, agents, cards, UiLanguage.ZH),
                            inboxView = view,
                            unavailable = false,
                            onOpenChat = { opened += it.threadId },
                            onOpenExternalSession = { opened += it },
                            onRefresh = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(scout.id) != null }
        compose.runOnIdle { CoroutineScope(Dispatchers.Main).launch { scene.session.refreshInbox(); scene.session.refreshCards() } }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("标题 act").fetchSemanticsNodes().isNotEmpty() }
        return scene
    }

    @Test
    fun `a card put away can be brought back, and reading opens in place`() {
        val computer = InboxComputer()
        val scene = inboxScreen(computer, emptyList())
        compose.onNodeWithText("办好了").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("撤销").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("没有等你的事").assertIsDisplayed()
        compose.onNodeWithText("撤销").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("标题 act").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("""POST /api/cards/act {"action":"done"}""", """POST /api/cards/act {"action":"reopen"}"""), computer.asked.filter { "POST" in it })

        compose.onNodeWithText("督学官 · 1 条").performClick()
        compose.onNodeWithText("正文 news").assertIsDisplayed()
        compose.onNodeWithText("关掉").performClick()
        compose.waitUntil(5_000) { "news" !in computer.cards }
        scene.session.disconnect()
        computer.server.shutdown()
    }

    @Test
    fun `an answer goes to the card's chat in its own words`() {
        val computer = InboxComputer()
        val scene = inboxScreen(computer, emptyList())
        compose.onNodeWithText("周六").performClick()
        compose.waitUntil(5_000) { computer.asked.any { "周六" in it } }
        val sent = computer.asked.first { "周六" in it }
        assertTrue(bot(id = "b1").threadId in sent && """"text":"周六"""" in sent, sent)
        scene.session.disconnect()
        computer.server.shutdown()
    }

    @Test
    fun `mark all read also clears finished terminals, and a waiting one opens itself`() {
        val computer = InboxComputer()
        val opened = mutableListOf<String>()
        val scene = inboxScreen(
            computer,
            listOf(
                ExternalAgent(id = "asks", title = "等着的", attention = "blocked", statusMessage = "要不要继续？"),
                ExternalAgent(id = "done", title = "重出第一场", attention = "done", unreadDone = true, turn = 4),
            ),
            opened,
        )
        compose.onNodeWithText("要不要继续？").assertIsDisplayed()
        compose.onNodeWithText("等着的").performClick()
        assertEquals(listOf("asks"), opened)
        compose.onNodeWithText("全部已读").performScrollTo().performClick()
        compose.waitUntil(5_000) { computer.asked.any { it.startsWith("POST /api/inbox/read-all") } }
        assertTrue("""POST /api/external-agents/done/seen {"seenTurn":4}""" in computer.asked, "${computer.asked}")
        scene.session.disconnect()
        computer.server.shutdown()
    }

    @Test
    fun `departments start folded and pausing every bot is a settings row behind a question`() {
        val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
        val paused = java.util.concurrent.atomic.AtomicBoolean()
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (request.path != "/api/paused") return MockResponse().setBody("{}")
                    if (request.method == "POST") {
                        asked += request.body.readUtf8()
                        paused.set("\"paused\":true" in asked.last())
                    }
                    return MockResponse().setHeader("Content-Type", "application/json").setBody("""{"all":${paused.get()}}""")
                }
            }
            start()
        }
        val radar = bot(id = "radar", name = "二级雷达").copy(section = "研究后台")
        val scene = WiringScene(
            connection = Connection(id = "folded", name = "Dev", host = "127.0.0.1", port = server.port),
            fleet = Fleet(bots = listOf(bot(id = "b1", name = "督学官"), radar), groups = emptyList()),
            language = AppLanguage.ZH,
            events = { flow { emit(StreamFrame(Frame.Hello(cursor = "f:1", resumed = false), seq = 1)); awaitCancellation() } },
        )
        var settings by mutableStateOf(false)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface { if (settings) SettingsScreen(onBack = {}) else RosterScreen(CompanionNavigator(), embeddedInHome = true) }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("督学官").fetchSemanticsNodes().isNotEmpty() }
        listOf("二级雷达", "所有人", "全部", "全部暂停").forEach { compose.onNodeWithText(it).assertDoesNotExist() }
        compose.onNodeWithText("研究后台").performClick()
        compose.onNodeWithText("二级雷达").assertIsDisplayed()
        compose.onNodeWithContentDescription("新建对话").assertDoesNotExist()

        settings = true
        compose.waitUntil(5_000) { compose.onAllNodesWithText("暂停所有机器人").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("暂停所有机器人").performScrollTo().performClick()
        assertEquals(emptyList(), asked.toList())
        compose.onNodeWithText("全部暂停").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("恢复所有机器人").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("""{"kind":"all","paused":true}"""), asked.toList())

        settings = false
        compose.waitUntil(5_000) { compose.onAllNodesWithText("所有机器人已暂停，不接新任务").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("恢复").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("所有机器人已暂停，不接新任务").fetchSemanticsNodes().isEmpty() }

        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun `HomeShell displays 3-tab bottom bar and switches tabs cleanly`() {
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when (request.path) {
                    "/api/inbox" -> MockResponse().setHeader("Content-Type", "application/json").setBody("""{"rows":[]}""")
                    else -> MockResponse().setResponseCode(200).setBody("{}")
                }
            }
            start()
        }
        val scout = bot(id = "b1", name = "Scout").copy(chiefOfStaff = true)
        val scene = WiringScene(
            connection = Connection(id = "p2", name = "Dev Mac", host = "127.0.0.1", port = server.port),
            fleet = Fleet(bots = listOf(scout), groups = emptyList()),
            language = AppLanguage.EN,
            events = {
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "p2:1", resumed = false), seq = 1))
                    awaitCancellation()
                }
            },
        )
        var tab by mutableStateOf(HomeTab.CHATS)
        val navigator = CompanionNavigator()
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        val state by scene.session.state.collectAsState()
                        if (state.bot(scout.id) != null) {
                            HomeShell(
                                navigator = navigator,
                                activeTab = tab,
                                onSelectTab = { tab = it },
                            )
                        }
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(scout.id) != null }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("Scout").fetchSemanticsNodes().isNotEmpty()
        }

        compose.onNodeWithText("Inbox").assertIsDisplayed()
        compose.onNodeWithText("Chats").assertIsDisplayed()
        compose.onNodeWithText("Spaces").assertIsDisplayed()
        compose.onNodeWithText("Scout").assertIsDisplayed()
        compose.onNodeWithContentDescription("Settings").assertIsDisplayed()

        compose.onNodeWithText("Inbox").performClick()
        compose.waitUntil(3_000) { tab == HomeTab.INBOX }
        compose.waitUntil(3_000) {
            compose.onAllNodesWithText("Nothing is waiting for you").fetchSemanticsNodes().isNotEmpty()
        }

        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun `CreateSessionSheet includes CLI launch and excludes Space or Worktree creation`() {
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = MockResponse().setResponseCode(200).setBody("{}")
            }
            start()
        }
        val scout = bot(id = "b1", name = "Scout").copy(chiefOfStaff = true)
        val scene = WiringScene(
            connection = Connection(id = "p2b", name = "Dev Mac", host = "127.0.0.1", port = server.port),
            fleet = Fleet(bots = listOf(scout), groups = emptyList()),
            language = AppLanguage.EN,
            events = {
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "p2b:1", resumed = false), seq = 1))
                    awaitCancellation()
                }
            },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        val state by scene.session.state.collectAsState()
                        if (state.bot(scout.id) != null) {
                            CreateSessionSheet(
                                onOpenChat = {},
                                onOpenNewGroup = {},
                                onOpenNewSection = {},
                                onLaunchCliAgent = {},
                                onDismiss = {},
                            )
                        }
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(scout.id) != null }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("Quick ask Scout").fetchSemanticsNodes().isNotEmpty()
        }

        compose.onNodeWithText("Quick ask Scout").assertIsDisplayed()
        compose.onNodeWithText("New thread with bot").assertIsDisplayed()
        compose.onNodeWithText("New terminal").assertIsDisplayed()
        compose.onNodeWithText("New group").assertIsDisplayed()
        compose.onNodeWithText("New bot").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("New space", substring = true, ignoreCase = true).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithText("worktree", substring = true, ignoreCase = true).fetchSemanticsNodes().size)

        scene.session.disconnect()
        server.shutdown()
    }
}
