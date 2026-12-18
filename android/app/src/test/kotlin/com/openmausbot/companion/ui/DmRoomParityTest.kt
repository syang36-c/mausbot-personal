package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** R4: what a DM room decides before it is drawn. */
class DmRoomPolicyTest {
    private fun dmRoom(tasks: List<BotTask>? = listOf(BotTask(threadId = "t", createdAt = 0.0))) =
        room().copy(dm = true, tasks = tasks)

    @Test
    fun `a DM room never uses the thread feed even when a task list is present`() {
        assertFalse(RoomFeedPolicy.usesThreadFeed(Chat.RoomChat(dmRoom())))
        assertFalse(RoomFeedPolicy.usesThreadFeed(Chat.RoomChat(dmRoom(tasks = null))))
        // A channel with tasks still gets the feed; one without them does not.
        assertTrue(RoomFeedPolicy.usesThreadFeed(Chat.RoomChat(room().copy(tasks = listOf(BotTask("t", createdAt = 0.0))))))
        assertFalse(RoomFeedPolicy.usesThreadFeed(Chat.RoomChat(room().copy(tasks = null))))
        assertTrue(RoomFeedPolicy.usesThreadFeed(Chat.BotChat(bot())))
    }

    @Test
    fun `member faces show three and count the rest`() {
        val members = listOf(bot("a"), bot("b"), bot("c"), bot("d"), bot("e"))
        val preview = RoomHeaderPolicy.memberFacePreview(members)
        assertEquals(listOf("a", "b", "c"), preview.shown.map { it.id })
        assertEquals(2, preview.overflow)
        assertEquals(0, RoomHeaderPolicy.memberFacePreview(members.take(2)).overflow)
        assertEquals(3, RoomHeaderPolicy.MAX_MEMBER_FACES)
    }

    @Test
    fun `DM copy matches the desktop locale strings`() {
        assertEquals("ボット同士の会話を続けるには、ここで返信してください。", RoomCopy.emptyHint(UiLanguage.JA))
        assertEquals("Reply here to continue the bot-to-bot conversation.", RoomCopy.emptyHint(UiLanguage.EN))
        assertEquals("Scout & Ada へのメッセージ — 会話を続けます", RoomCopy.dmPlaceholder("Scout & Ada", UiLanguage.JA))
        assertEquals(
            "Message Scout & Ada (continue the conversation)",
            RoomCopy.dmPlaceholder("Scout & Ada", UiLanguage.EN),
        )
    }

    @Test
    fun `the composer placeholder uses the DM hint and leaves other chats alone`() {
        assertEquals(
            RoomCopy.dmPlaceholder("Scout & Ada", UiLanguage.EN),
            ComposerPromise.placeholder(
                name = "Scout & Ada",
                busy = false,
                engineCanSteer = false,
                sending = false,
                listening = false,
                isDmRoom = true,
                lang = UiLanguage.EN,
            ),
        )
        assertEquals(
            "Ask Scout & Ada",
            ComposerPromise.placeholder(
                name = "Scout & Ada",
                busy = false,
                engineCanSteer = false,
                sending = false,
                listening = false,
            ),
        )
    }
}

/**
 * R4 measured on the real `ChatScreen`: a DM opens as one conversation — the
 * PC empty-room hint, member faces in the header, the DM composer hint, and no
 * thread feed or `/threads/summary` request even when the payload carries a task
 * list.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
@OptIn(ExperimentalTestApi::class)
class DmRoomScreenRenderTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>(
        effectContext = object : MotionDurationScale { override val scaleFactor = 0f },
    )

    private lateinit var server: MockWebServer
    private var scene: WiringScene? = null
    private val requestPaths = CopyOnWriteArrayList<String>()

    private val scout = bot(id = "scout", name = "Scout", title = "Research").copy(threadId = "t-scout", color = "green")
    private val ada = bot(id = "ada", name = "Ada", title = "Code review").copy(threadId = "t-ada", color = "blue")
    private val dmRoom = Room(
        id = "dm-1",
        threadId = "t-dm",
        name = "Scout & Ada",
        memberIds = listOf("scout", "ada"),
        defaultResponder = GroupResponder("auto"),
        bulletin = "",
        unread = false,
        createdAt = 0.0,
        dm = true,
        // Even an older payload with a task list must not turn a DM into a feed.
        tasks = listOf(BotTask(threadId = "t-dm", title = "Old thread", createdAt = 0.0)),
        messages = emptyList(),
        hasMore = false,
    )

    @Before
    fun startServer() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requestPaths.add(request.path.orEmpty())
                return when {
                    request.path == "/api/instances" -> json("""{"instances":[]}""")
                    request.path?.contains("/threads/summary") == true -> json("""{"threads":[]}""")
                    request.path?.startsWith("/api/threads/") == true -> json("""{"messages":[],"hasMore":false}""")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
    }

    @After
    fun cleanup() {
        compose.runOnIdle { scene?.session?.disconnect() }
        server.shutdown()
    }

    @Test
    fun `a DM room shows the PC hint and composer copy without its thread feed`() {
        val wiring = WiringScene(
            connection = Connection(id = "dm-fixture", name = "Studio Mac", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(scout, ada), listOf(dmRoom)),
            language = AppLanguage.EN,
            events = {
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "dm:1", resumed = false), seq = 1))
                    awaitCancellation()
                }
            },
        ).also { scene = it }
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides wiring.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        ChatScreen(
                            destination = Destination.Chat(ChatTarget.Room(dmRoom.id, dmRoom.threadId)),
                            onResolved = {},
                            onBack = {},
                            onOpenComputer = {},
                            onOpenOverview = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { wiring.session.connect() }
        compose.waitUntil(5_000) { wiring.session.state.value.rooms.any { it.id == dmRoom.id } }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText(RoomCopy.emptyHint(UiLanguage.EN)).fetchSemanticsNodes().isNotEmpty()
        }
        compose.waitForIdle()

        // Header: the room name and the member faces (no room-glyph-only header).
        assertTrue(compose.onAllNodesWithText("Scout & Ada").fetchSemanticsNodes().isNotEmpty())
        compose.onNodeWithTag("room-member-faces", useUnmergedTree = true).assertIsDisplayed()

        // Empty-state hint from the PC's room.hint.dm and the DM composer hint.
        compose.onNodeWithText(RoomCopy.emptyHint(UiLanguage.EN)).assertIsDisplayed()
        compose.onNodeWithText(RoomCopy.dmPlaceholder("Scout & Ada", UiLanguage.EN)).assertIsDisplayed()

        // No thread feed and no summary request (the DM never loads one).
        assertTrue(compose.onAllNodesWithText("Start a new thread…").fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("No threads yet").fetchSemanticsNodes().isEmpty())
        assertFalse(requestPaths.any { it.contains("/threads/summary") }, "summary was requested: $requestPaths")
    }

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
}
