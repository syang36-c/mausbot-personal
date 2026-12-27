package com.openmausbot.companion.ui.spaces

import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.PendingMessageAttachment
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.ExternalSessionScreen
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.WiringScene
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertEquals
import kotlin.test.assertTrue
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
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ExternalSessionComposerTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val sent = CopyOnWriteArrayList<String>()

    private fun server(attention: String) = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                if (request.method == "POST") sent += "$path ${request.body.readUtf8()}"
                if (path.endsWith("/paste-image")) return MockResponse().setBody("""{"path":"/tmp/Photo.png"}""")
                return if (path.startsWith("/api/external-agents/ext-1/screen")) {
                    MockResponse().setBody(
                        """{"agent":{"id":"ext-1","source":"herdr","program":"claude","title":"Review","attention":"$attention","canSend":true,"canKeys":true,"canInterrupt":true},"screenText":"Trust this folder?","steps":[{"index":1,"role":"assistant","content":"Previous reply"}]}""",
                    )
                } else {
                    MockResponse().setBody("""{"ok":true}""")
                }
            }
        }
        start()
    }

    private fun scene(server: MockWebServer) = WiringScene(
        connection = Connection(id = "ext", name = "Dev", host = "127.0.0.1", port = server.port),
        language = AppLanguage.EN,
        events = { flow { emit(StreamFrame(Frame.Hello("ext:1", false), 1)); awaitCancellation() } },
    )

    @Test
    fun `a draft survives leaving the session and coming back`() {
        val server = server("idle")
        val scene = scene(server)
        var open by mutableStateOf(true)
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { if (open) ExternalSessionScreen(agentId = "ext-1", onBack = {}) }
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("Previous reply").fetchSemanticsNodes().isNotEmpty() }
            compose.onNode(hasSetTextAction()).performTextInput("check the workspace")

            val drafts = scene.environment.chatDrafts
            compose.runOnIdle {
                drafts.attachments("ext-1").items += PendingMessageAttachment(
                    data = byteArrayOf(1, 2, 3), name = "Photo.png", mime = "image/png", kind = PendingMessageAttachment.Kind.IMAGE,
                )
            }
            compose.onNodeWithText("Photo.png").assertIsDisplayed()
            compose.runOnIdle { open = false }
            compose.waitForIdle()
            compose.runOnIdle { open = true }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("Previous reply").fetchSemanticsNodes().isNotEmpty() }

            compose.onNodeWithText("check the workspace").assertIsDisplayed()
            compose.onNodeWithText("Photo.png").assertIsDisplayed()
            assertTrue(sent.isEmpty())
            compose.onNodeWithContentDescription("Send").performClick()
            compose.waitUntil(5_000) {
                compose.onAllNodesWithText("Photo.png").fetchSemanticsNodes().isEmpty() &&
                    compose.onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.isEmpty()
            }
            assertEquals(
                listOf(
                    """/api/external-agents/ext-1/paste-image {"mimeType":"image/png","fileName":"Photo.png","dataBase64":"AQID"}""",
                    """/api/external-agents/ext-1/send {"text":"check the workspace\n/tmp/Photo.png"}""",
                ),
                sent.toList(),
            )
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }

    @Test
    fun disconnectShowsReconnectWithoutDroppingTheTranscript() {
        var agent by mutableStateOf("ext-1")
        val server = server("idle")
        val scene = scene(server)
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { ExternalSessionScreen(agentId = agent, onBack = {}) }
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("Previous reply").fetchSemanticsNodes().isNotEmpty() }
            compose.runOnIdle { scene.session.disconnect() }
            compose.onNodeWithContentDescription("Reconnect").assertIsDisplayed()
            compose.onNodeWithText("Previous reply").assertIsDisplayed()

            compose.runOnIdle { agent = "uncached" }
            compose.onNodeWithContentDescription("Reconnect").assertIsDisplayed()
            compose.onNodeWithText("Previous reply").assertDoesNotExist()
            compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).assertDoesNotExist()
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }

    @Test
    fun `typed text sent to a blocked prompt carries force`() {
        val server = server("blocked")
        val scene = scene(server)
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { ExternalSessionScreen(agentId = "ext-1", onBack = {}) }
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("Esc").fetchSemanticsNodes().isNotEmpty() }
            compose.onNode(hasSetTextAction()).performTextInput("yes")
            compose.onNodeWithContentDescription("Send").performClick()
            compose.waitUntil(5_000) { sent.any { it.startsWith("/api/external-agents/ext-1/send") } }

            assertTrue(sent.single { it.startsWith("/api/external-agents/ext-1/send") }.contains(""""force":true"""))
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }
}
