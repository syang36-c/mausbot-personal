package com.openmausbot.companion.ui.home

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.WiringScene
import com.openmausbot.companion.ui.bot
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class CreateSessionSheetTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private val scout = bot(id = "b1", name = "Scout")
    @Volatile private var offline = false
    private val sends = AtomicInteger()
    private val receipt = CountDownLatch(1)
    private val actions = mutableListOf<String>()
    private lateinit var scene: WiringScene

    private fun showSheet() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/bots/b1/messages") {
                    sends.incrementAndGet()
                    if (offline) {
                        return MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                    }
                    receipt.await(10, TimeUnit.SECONDS)
                }
                return MockResponse().setBody("{}")
            }
        }
        server.start()
        scene = WiringScene(
            connection = Connection(id = "quick", name = "Test", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(scout), emptyList()),
            language = AppLanguage.EN,
            events = { flow {
                emit(StreamFrame(Frame.Hello(cursor = "quick:1", resumed = false), seq = 1))
                awaitCancellation()
            } },
        )
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5000) { scene.session.state.value.bot(scout.id) != null }
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    CreateSessionSheet(
                        onOpenChat = { actions.add((it as Chat.BotChat).bot.id) },
                        onOpenNewGroup = {},
                        onOpenNewSection = { actions.add("section") },
                        onLaunchCliAgent = {},
                        onDismiss = { actions.add("dismiss") },
                    )
                }
            }
        }
        compose.onNode(hasSetTextAction()).performTextInput("draft")
    }

    @AfterTest
    fun close() {
        receipt.countDown()
        if (::scene.isInitialized) scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun theCreateMenuOffersANewDepartment() {
        showSheet()
        compose.onNodeWithText("New department").performClick()
        assertEquals(listOf("dismiss", "section"), actions)
    }

    @Test
    fun quickAskKeepsTheThreadItWasStartedOnWhenTheDesktopSwitchesAway() {
        val tasks = listOf(BotTask("t1", "One", 1.0), BotTask("t2", "Two", 2.0))
        val onT2 = scout.copy(threadId = "t2", tasks = tasks)
        assertEquals("t1", quickAskTarget(onT2, "t1")?.threadId)
        assertEquals("t2", quickAskTarget(onT2, null)?.threadId)
        assertEquals(null, quickAskTarget(onT2, "gone"))
    }

    @Test
    fun quickAskWaitsForAcceptance() {
        showSheet()
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.onNodeWithContentDescription("Send").performClick()
        compose.waitUntil(5000) { sends.get() > 0 }
        assertEquals(emptyList(), actions)
        compose.onNodeWithText("draft").assertIsNotEnabled()
        compose.onNodeWithText("New thread with bot").assertIsNotEnabled()
        receipt.countDown()
        compose.waitUntil(5000) { actions.isNotEmpty() }
        assertEquals(listOf("dismiss", scout.id), actions)
        assertEquals(1, sends.get())
    }

    @Test
    fun quickAskFailureKeepsText() {
        offline = true
        showSheet()
        compose.onNodeWithContentDescription("Send").performClick()
        compose.waitForIdle()
        compose.waitUntil(5000) { sends.get() > 0 }
        assertEquals(emptyList(), actions)
        compose.waitUntil(5000) {
            compose.onAllNodesWithText("Couldn't send this message. Try again.").fetchSemanticsNodes().isNotEmpty()
        }
        val attempts = sends.get()
        offline = false
        compose.onNodeWithText("draft").performImeAction()
        receipt.countDown()
        compose.waitUntil(5000) { actions.isNotEmpty() }
        assertEquals(listOf("dismiss", scout.id), actions)
        assertEquals(attempts + 1, sends.get())
    }
}
