package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.target
import com.openmausbot.companion.storage.AppLanguage
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w375dp-h812dp-xhdpi")
class ChatOpensAtUnreadTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun open(unread: Boolean) {
        val messages = (1..40).joinToString(",") { """{"id":"m$it","at":$it,"role":"${if (it == 1) "user" else "bot"}","kind":"text","text":"第 $it 条"}""" }
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest) = MockResponse().setHeader("Content-Type", "application/json").setBody(
                    if (request.path?.startsWith("/api/threads/") == true) """{"messages":[$messages],"hasMore":false}""" else "{}",
                )
            }
            start()
        }
        val scout = bot(id = "scout", name = "督学官").copy(
            unread = unread,
            tasks = listOf(BotTask(threadId = "t-scout", title = "主对话", unread = unread, lastReadMessageId = "m12")),
            threadId = "t-scout",
        )
        val scene = WiringScene(
            connection = Connection(id = "unread-$unread", name = "Dev", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(scout), emptyList()),
            language = AppLanguage.ZH,
            events = { flow { emit(StreamFrame(Frame.Hello(cursor = "u:1", resumed = false), seq = 1)); awaitCancellation() } },
        )
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        val state by scene.session.state.collectAsState()
                        if (state.bot(scout.id) != null) ChatScreen(
                            destination = Destination.Chat(Chat.BotChat(scout).target),
                            onResolved = {}, onBack = {}, onOpenComputer = {}, onOpenOverview = {}, retainsDraft = { false },
                        )
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            val first = if (unread) "第 13 条" else "第 40 条"
            compose.waitUntil(10_000) { compose.onAllNodesWithText(first).fetchSemanticsNodes().isNotEmpty() }
            compose.waitForIdle()
            compose.onNodeWithText(first).assertIsDisplayed()
            compose.onNodeWithText(if (unread) "第 40 条" else "第 13 条").assertDoesNotExist()
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }

    @Test
    fun `an unread chat opens at the first message the person has not read`() = open(unread = true)

    @Test
    fun `a read chat opens on its newest message`() = open(unread = false)
}
