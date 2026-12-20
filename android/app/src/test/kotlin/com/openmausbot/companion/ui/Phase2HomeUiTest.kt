package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.InboxOrigin
import com.openmausbot.companion.core.InboxRow
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.home.CreateSessionSheet
import com.openmausbot.companion.ui.home.HomeShell
import com.openmausbot.companion.ui.home.countInboxNeedsYou
import com.openmausbot.companion.ui.home.resolveChatForInboxRow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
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

    @Test
    fun `countInboxNeedsYou merges pending chats, server rows, and blocked external agents`() {
        val chatA = Chat.BotChat(bot(id = "b1"))
        val card = OptionCard(requestId = "req-1", title = "Run?", subtitle = "Allow ls", options = listOf("Allow"))
        val updates = listOf(ChatUpdate(chat = chatA, kind = UpdateKind.NEEDS_YOU, line = "Allow ls", card = card))
        val serverInbox = InboxView(
            rows = listOf(
                InboxRow(id = "r1", origin = InboxOrigin("b1", chatA.threadId), tab = "needs-you", text = "dup"),
                InboxRow(id = "r2", origin = InboxOrigin("b2", "t-2"), tab = "needs-you", text = "Second item"),
                InboxRow(id = "r3", origin = InboxOrigin("b3", "t-3"), tab = "info", kind = "result", text = "Done"),
            ),
        )
        val external = listOf(
            ExternalAgent(id = "ext-1", attention = "blocked", statusMessage = "Needs approval"),
            ExternalAgent(id = "ext-2", attention = "working"),
        )
        assertEquals(3, countInboxNeedsYou(updates, serverInbox, external))
    }

    @Test
    fun `countInboxNeedsYou counts a server ask by its room origin when no local update shows it`() {
        val room = Room(id = "g1", threadId = "room-t", name = "Plan")
        val state = CompanionState(bots = listOf(bot(id = "b1")), rooms = listOf(room))
        val serverInbox = InboxView(
            rows = listOf(InboxRow(id = "r1", origin = InboxOrigin("b1", "room-t", groupId = "g1"), tab = "needs-you", text = "Which?")),
        )
        assertEquals(1, countInboxNeedsYou(emptyList(), serverInbox, emptyList(), state = state))
    }

    @Test
    fun `a bot's own message line counts for the badge and resolves to its conversation`() {
        val scout = bot(id = "b1")
        val state = CompanionState(bots = listOf(scout))
        val line = InboxRow(
            id = "m1", kind = "message", tab = "info", unread = true, text = "FYI",
            origin = InboxOrigin(botId = "b1", threadId = scout.threadId, title = "Main"),
        )
        assertEquals(scout.threadId, resolveChatForInboxRow(state, line)?.threadId)
        assertEquals(1, countInboxNeedsYou(emptyList(), InboxView(rows = listOf(line)), emptyList(), state = state))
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
            compose.onAllNodesWithText("Needs you").fetchSemanticsNodes().isNotEmpty()
        }

        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun `a connection failure banner takes its own row above the category chips`() {
        val scene = WiringScene(
            connection = Connection(id = "p15", name = "Dev Mac", host = "127.0.0.1", port = 1),
            language = AppLanguage.EN,
            events = { flow { throw java.io.IOException("refused") } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        RosterScreen(
                            navigator = CompanionNavigator(),
                            embeddedInHome = true,
                            externalQuery = "",
                            externalSearchOpen = false,
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("Can't reach your computer, retrying").fetchSemanticsNodes().isNotEmpty()
        }

        val banner = compose.onNodeWithText("Can't reach your computer, retrying").getBoundsInRoot()
        val chip = compose.onNodeWithText("All").getBoundsInRoot()
        assertTrue(banner.bottom <= chip.top, "banner $banner overlaps the chips $chip")
        scene.session.disconnect()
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
        compose.onNodeWithText("Launch CLI agent in Space").assertIsDisplayed()
        compose.onNodeWithText("New group").assertIsDisplayed()
        compose.onNodeWithText("New bot").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("New space", substring = true, ignoreCase = true).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithText("worktree", substring = true, ignoreCase = true).fetchSemanticsNodes().size)

        scene.session.disconnect()
        server.shutdown()
    }
}
