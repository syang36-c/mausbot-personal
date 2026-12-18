package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.target
import kotlin.test.Test
import kotlin.test.assertEquals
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

/** R1: the width rule the chat column follows before any drawing happens. */
class ChatLayoutPolicyTest {
    @Test
    fun `portrait keeps the 560dp column and narrows to a smaller window`() {
        assertEquals(411.dp, ChatLayoutPolicy.contentMaxWidth(411.dp, 891.dp))
        assertEquals(560.dp, ChatLayoutPolicy.contentMaxWidth(600.dp, 1000.dp))
        assertEquals(560.dp, ChatLayoutPolicy.contentMaxWidth(560.dp, 1000.dp))
    }

    @Test
    fun `landscape gives the column the whole pane`() {
        assertEquals(900.dp, ChatLayoutPolicy.contentMaxWidth(900.dp, 411.dp))
        assertEquals(800.dp, ChatLayoutPolicy.contentMaxWidth(800.dp, 360.dp))
        // The right pane of a landscape two-pane layout is narrower but still wide.
        assertEquals(573.dp, ChatLayoutPolicy.contentMaxWidth(573.dp, 411.dp))
    }

    @Test
    fun `a square window stays on the portrait rule`() {
        assertEquals(560.dp, ChatLayoutPolicy.contentMaxWidth(600.dp, 600.dp))
        assertEquals(400.dp, ChatLayoutPolicy.contentMaxWidth(400.dp, 400.dp))
    }
}

/**
 * R1 measured on the real `ChatScreen`: in landscape the transcript, header and
 * composer track the available width instead of the 560dp portrait column, and
 * a long bubble is allowed to use it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@OptIn(ExperimentalTestApi::class)
class LandscapeChatWidthTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>(
        effectContext = object : MotionDurationScale { override val scaleFactor = 0f },
    )

    private lateinit var server: MockWebServer
    private var scene: WiringScene? = null

    private val longMessage = (
        "This reply is long enough to reach the edge of whatever column the chat is given. " +
            "It keeps going for a while so that the bubble has to wrap across the width rather " +
            "than shrink to its own short length. Every sentence repeats the point to fill the row. "
        ).repeat(3)

    private val history = """
        {"messages":[
          {"id":"m1","at":1786742400000,"role":"user","kind":"text",
           "text":"Compare the pricing pages."},
          {"id":"m2","at":1786742430000,"parentId":"m1","role":"bot","kind":"text",
           "text":"$longMessage"}
        ],"hasMore":false}
    """.trimIndent()

    private val scout = bot(id = "scout", name = "Scout", title = "Research").copy(
        threadId = "t-scout",
        color = "green",
        tasks = listOf(BotTask(threadId = "t-scout", title = "Pricing", createdAt = 0.0)),
    )

    @Before
    fun startServer() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when {
                request.path == "/api/instances" -> json("""{"instances":[]}""")
                request.path?.startsWith("/api/threads/") == true -> json(history)
                else -> MockResponse().setResponseCode(404)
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
    @Config(qualifiers = "w900dp-h411dp-mdpi")
    fun `a 900dp landscape window uses the full width`() = assertFullWidthChat(900f)

    @Test
    @Config(qualifiers = "w800dp-h360dp-mdpi")
    fun `an 800dp landscape window uses the full width`() = assertFullWidthChat(800f)

    @Test
    @Config(qualifiers = "w411dp-h891dp-mdpi")
    fun `a portrait phone stays within the 560dp column`() = assertPortraitChat(411f)

    @Test
    @Config(qualifiers = "w600dp-h1000dp-mdpi")
    fun `a wider portrait window is capped at 560dp`() {
        mount()
        assertTrue(compose.onNodeWithTag("chat-transcript").fetchSemanticsNode().boundsInRoot.width <= 560f)
        assertTrue(compose.onNodeWithTag("chat-header").fetchSemanticsNode().boundsInRoot.width <= 560f)
        assertTrue(compose.onNodeWithTag("chat-composer").fetchSemanticsNode().boundsInRoot.width <= 560f)
        assertTrue(
            compose.onNodeWithTag("chat-transcript").fetchSemanticsNode().boundsInRoot.width >= 555f,
            "expected the 560dp cap on a 600dp portrait window",
        )
    }

    private fun assertFullWidthChat(windowWidth: Float) {
        mount()
        listOf("chat-transcript", "chat-header", "chat-composer").forEach { tag ->
            val width = compose.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.width
            assertTrue(
                width > 560f,
                "$tag should use more than 560dp in landscape, was $width",
            )
            assertTrue(
                width >= windowWidth - 2f,
                "$tag should track the $windowWidth dp window, was $width",
            )
        }
        val widestBubble = compose.onAllNodesWithTag("message-bubble", useUnmergedTree = true)
            .fetchSemanticsNodes().maxOf { it.boundsInRoot.width }
        assertTrue(
            widestBubble > 560f,
            "a long bubble should not stay at the portrait cap in landscape, was $widestBubble",
        )
    }

    private fun assertPortraitChat(windowWidth: Float) {
        mount()
        listOf("chat-transcript", "chat-header", "chat-composer").forEach { tag ->
            val width = compose.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.width
            assertTrue(width <= 560f, "$tag must stay within 560dp in portrait, was $width")
            assertTrue(width >= windowWidth - 2f, "$tag should fill the phone width, was $width")
        }
    }

    private fun mount() {
        scene = WiringScene(
            connection = Connection(id = "width-fixture", name = "Studio Mac", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(scout), emptyList()),
            events = {
                flow {
                    emit(StreamFrame(Frame.Hello(cursor = "width:1", resumed = false), seq = 1))
                    awaitCancellation()
                }
            },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene!!.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        ChatScreen(
                            destination = Destination.Chat(Chat.BotChat(scout).target),
                            onResolved = {},
                            onBack = {},
                            onOpenComputer = {},
                            onOpenOverview = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene?.session?.connect() }
        compose.waitUntil(5_000) { scene?.session?.state?.value?.bot(scout.id) != null }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("This reply is long enough", substring = true)
                .fetchSemanticsNodes().isNotEmpty()
        }
        compose.waitForIdle()
    }

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
}
