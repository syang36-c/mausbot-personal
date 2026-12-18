package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.target
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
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

/**
 * R2 measured through the real root navigation: in a landscape two-pane window
 * neither the chat pane nor screens opened beside the roster carry a back
 * button; in portrait the chat keeps its back button and it pops to the roster.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@OptIn(ExperimentalTestApi::class)
class TwoPaneBackButtonTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>(
        effectContext = object : MotionDurationScale { override val scaleFactor = 0f },
    )

    private lateinit var server: MockWebServer
    private var scene: WiringScene? = null

    private val scout = bot(id = "scout", name = "Scout", title = "Research").copy(
        threadId = "t-scout",
        color = "green",
    )

    private val history = """
        {"messages":[
          {"id":"m1","at":1786742400000,"role":"bot","kind":"text",
           "text":"Hello from the fixture"}
        ],"hasMore":false}
    """.trimIndent()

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
    fun `wide root shows the roster beside chat and settings with no back button`() {
        mountRoot()
        compose.onNodeWithText("Scout").performClick()
        awaitText("Hello from the fixture")

        // The chat pane sits beside the roster: no back pill.
        assertTrue(compose.onAllNodesWithContentDescription("Back").fetchSemanticsNodes().isEmpty())
        compose.onNodeWithContentDescription("Account and settings").assertIsDisplayed()

        // Settings joins the right pane too; the roster stays and no back button appears.
        compose.onNodeWithContentDescription("Account and settings").performClick()
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("Settings").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText("Settings").assertIsDisplayed()
        assertTrue(compose.onAllNodesWithContentDescription("Back").fetchSemanticsNodes().isEmpty())
        compose.onNodeWithContentDescription("Account and settings").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp-mdpi")
    fun `portrait chat keeps its back button and pops to the roster`() {
        mountRoot()
        compose.onNodeWithText("Scout").performClick()
        awaitText("Hello from the fixture")

        assertTrue(compose.onAllNodesWithContentDescription("Back").fetchSemanticsNodes().isNotEmpty())
        compose.onNodeWithContentDescription("Back").performClick()
        compose.waitUntil(5_000) {
            compose.onAllNodesWithContentDescription("Account and settings").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithContentDescription("Account and settings").assertIsDisplayed()
        assertTrue(compose.onAllNodesWithContentDescription("Back").fetchSemanticsNodes().isEmpty())
    }

    @Test
    @Config(qualifiers = "w900dp-h411dp-mdpi")
    fun `two-pane chat screen renders no back pill`() {
        val scene = scene()
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        ChatScreen(
                            destination = Destination.Chat(Chat.BotChat(scout).target),
                            onResolved = {},
                            onBack = {},
                            onOpenComputer = {},
                            onOpenOverview = {},
                            twoPane = true,
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(scout.id) != null }
        awaitText("Hello from the fixture")
        assertTrue(compose.onAllNodesWithContentDescription("Back").fetchSemanticsNodes().isEmpty())
    }

    private fun mountRoot() {
        val scene = scene()
        // A paired phone that has answered first-run setup lands on the chats.
        runBlocking {
            scene.environment.onboarding.setWelcomeSeen(true)
            scene.environment.onboarding.setNotificationPromptSeen(true)
        }
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionRoot(pendingNotification = null, onPendingTargetConsumed = {})
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(scout.id) != null }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText("Scout").fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun scene(): WiringScene = WiringScene(
        connection = Connection(id = "back-fixture", name = "Studio Mac", host = "127.0.0.1", port = server.port),
        fleet = Fleet(listOf(scout), emptyList()),
        events = {
            flow {
                emit(StreamFrame(Frame.Hello(cursor = "back:1", resumed = false), seq = 1))
                awaitCancellation()
            }
        },
    ).also { scene = it }

    private fun awaitText(text: String) {
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
        compose.waitForIdle()
    }

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
}
