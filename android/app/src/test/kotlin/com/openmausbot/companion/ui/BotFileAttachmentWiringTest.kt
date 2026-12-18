package com.openmausbot.companion.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.openmausbot.companion.core.*
import com.openmausbot.companion.storage.AppLanguage
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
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
import org.robolectric.annotation.GraphicsMode

/**
 * Bot `attach_file` replies (`kind: "file"`) in the real message row: the file
 * card renders with its desktop name, opens through `openAttachment`, uses the
 * bubble's theme foreground, and never doubles a user's legacy tag attachment.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BotFileAttachmentWiringTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private var scene: WiringScene? = null

    @Before fun startServer() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = MockResponse().setResponseCode(404)
        }
        server.start()
    }

    @After fun cleanup() {
        compose.runOnIdle { scene?.session?.disconnect() }
        server.shutdown()
    }

    private fun fixture() = bot().copy(threadId = "first", messages = emptyList())

    private fun wiring(language: AppLanguage): WiringScene {
        val fixture = fixture()
        val wiring = WiringScene(
            connection = Connection(id = "file-fixture", name = "Fixture", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(fixture), emptyList()),
            language = language,
        ) { flow { emit(StreamFrame(Frame.Hello(cursor = "fixture:1", resumed = false), seq = 1)); awaitCancellation() } }
        scene = wiring
        return wiring
    }

    private fun awaitConnected(wiring: WiringScene) {
        compose.runOnIdle { wiring.session.connect() }
        compose.waitUntil(5_000) { wiring.session.state.value.bot("bot-1") != null }
        compose.waitForIdle()
    }

    @Test
    fun botFileCardShowsTheAttachedNameAndOpensTheExpectedAttachment() {
        val path = """C:\Users\alice\.openmausbot\attachments\00000000-0000-4000-8000-000000000001.md"""
        val name = "日本語ドキュメント-2026-01-01-draft.md"
        val message = Message(
            "reply",
            Message.Role.BOT,
            Message.Kind.TEXT,
            1.0,
            text = "",
            attachments = listOf(
                MessageImageAttachment("file", path, "text/markdown", name = name),
            ),
        )
        val wiring = wiring(AppLanguage.JA)
        val chat = Chat.BotChat(fixture())
        var opened: DisplayedMessageAttachment? = null
        var openedMessage: Message? = null
        var openedDownload: DownloadedFile? = null
        var calls = 0
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides wiring.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        MessageRow(
                            chat,
                            message,
                            openAttachment = { attachment, source, download ->
                                opened = attachment
                                openedMessage = source
                                openedDownload = download
                                calls += 1
                            },
                        )
                    }
                }
            }
        }
        awaitConnected(wiring)

        val description = "File attachment: $name. Tap to preview."
        compose.onNodeWithContentDescription(description).assertIsDisplayed()
        compose.onNodeWithText(name).assertIsDisplayed()
        compose.onNodeWithText("タップしてプレビュー").assertIsDisplayed()
        compose.onNodeWithText("ファイル").assertIsDisplayed()

        compose.onNodeWithContentDescription(description).performClick()
        compose.waitForIdle()
        assertEquals(1, calls)
        assertEquals(DisplayedMessageAttachment(DisplayedMessageAttachment.Kind.FILE, name, path), opened)
        assertEquals("reply", openedMessage?.id)
        assertNull(openedDownload)
    }

    @Test
    fun botFileCardUsesOnSurfaceForegroundInLightTheme() = exerciseForeground(dark = false)

    @Test
    fun botFileCardUsesOnSurfaceForegroundInDarkTheme() = exerciseForeground(dark = true)

    private fun exerciseForeground(dark: Boolean) {
        val name = "report.md"
        val message = Message(
            "reply",
            Message.Role.BOT,
            Message.Kind.TEXT,
            1.0,
            text = "",
            attachments = listOf(MessageImageAttachment("file", "/attachments/report.md", "text/markdown", name = name)),
        )
        val wiring = wiring(AppLanguage.EN)
        val chat = Chat.BotChat(fixture())
        var expectedForeground = Color.Unspecified
        var mineText = Color.Unspecified
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides wiring.environment) {
                CompanionTheme(darkTheme = dark) {
                    expectedForeground = MaterialTheme.colorScheme.onSurface
                    mineText = BubbleColor.mineText
                    Surface(Modifier.fillMaxSize()) {
                        MessageRow(chat, message)
                    }
                }
            }
        }
        awaitConnected(wiring)

        val description = "File attachment: $name. Tap to preview."
        compose.onNodeWithContentDescription(description).assertIsDisplayed()
        compose.onNodeWithText(name).assertIsDisplayed()
        compose.onNodeWithText("Tap to preview").assertIsDisplayed()
        compose.waitForIdle()
        assertNotEquals(Color.Unspecified, expectedForeground)
        if (!dark) assertNotEquals(mineText, expectedForeground, "light theme's mineText differs from onSurface")

        val bounds = compose.onNodeWithContentDescription(description).fetchSemanticsNode().boundsInRoot
        val bitmap = captureContentBitmap()
        val stats = sampleCard(bitmap, bounds, expectedForeground)
        bitmap.recycle()
        assertTrue(stats.total > 0, "no pixels sampled for card bounds=$bounds")
        assertTrue(
            stats.matchingForeground >= 20,
            "dark=$dark expected onSurface=$expectedForeground mineText=$mineText bounds=$bounds stats=$stats",
        )
        if (dark) {
            assertTrue(stats.maxLuminance > 0.75f, "dark=$dark stats=$stats")
        } else {
            assertTrue(stats.minLuminance < 0.35f, "light=$dark stats=$stats")
        }
    }

    @Test
    fun userMessageWithLegacyTagAndStructuredFileAttachmentRendersOneCard() {
        val path = "/tmp/report.md"
        val name = "report.md"
        val message = Message(
            "user-1",
            Message.Role.USER,
            Message.Kind.TEXT,
            1.0,
            text = "Here is the file.\n\n<attached-file path=\"$path\" name=\"$name\" />",
            attachments = listOf(MessageImageAttachment("file", path, "text/markdown", name = name)),
        )
        val wiring = wiring(AppLanguage.EN)
        val chat = Chat.BotChat(fixture())
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides wiring.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        MessageRow(chat, message)
                    }
                }
            }
        }
        awaitConnected(wiring)

        val description = "File attachment: $name. Tap to preview."
        assertEquals(
            1,
            compose.onAllNodesWithContentDescription(description, useUnmergedTree = true).fetchSemanticsNodes().size,
        )
        compose.onNodeWithContentDescription(description).assertIsDisplayed()
        compose.onNodeWithText("Here is the file.").assertIsDisplayed()
    }

    @Test
    fun attachmentOnlyBotMessageSkipsEmptyBodyWhileNormalTextStillDraws() {
        val message = Message(
            "reply",
            Message.Role.BOT,
            Message.Kind.TEXT,
            1.0,
            text = "",
            attachments = listOf(
                MessageImageAttachment("file", "/attachments/report.md", "text/markdown", name = "report.md"),
            ),
        )
        val body = Message("body", Message.Role.BOT, Message.Kind.TEXT, 2.0, text = "Body stays visible.")
        val wiring = wiring(AppLanguage.EN)
        val chat = Chat.BotChat(fixture())
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides wiring.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface(Modifier.fillMaxSize()) {
                        Column {
                            MessageRow(chat, message)
                            Text("After message", modifier = Modifier.testTag("after"))
                            MessageRow(chat, body)
                        }
                    }
                }
            }
        }
        awaitConnected(wiring)

        val description = "File attachment: report.md. Tap to preview."
        compose.onNodeWithContentDescription(description).assertIsDisplayed()
        compose.onNodeWithText("Body stays visible.").assertIsDisplayed()
        val cardBottom = compose.onNodeWithContentDescription(description).fetchSemanticsNode().boundsInRoot.bottom
        val markerTop = compose.onNodeWithTag("after").fetchSemanticsNode().boundsInRoot.top
        val density = compose.activity.resources.displayMetrics.density
        val gap = markerTop - cardBottom
        // Only the bubble's 11dp bottom padding separates the card from the next
        // row. Drawing the empty markdown column would add its 4dp spacing.
        assertTrue(
            abs(gap - 11f * density) <= 1.5f,
            "gap=$gap expected=${11f * density} density=$density",
        )
    }

    private fun captureContentBitmap(): Bitmap = compose.runOnIdle {
        val content = compose.activity.findViewById<ViewGroup>(android.R.id.content)
        val view = content.getChildAt(0)
        require(view.width > 0 && view.height > 0) { "compose view not laid out" }
        Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { bitmap ->
            view.draw(Canvas(bitmap))
        }
    }

    private data class PixelStats(
        val total: Int,
        val matchingForeground: Int,
        val minLuminance: Float,
        val maxLuminance: Float,
    )

    private fun sampleCard(bitmap: Bitmap, bounds: Rect, expected: Color): PixelStats {
        val left = bounds.left.toInt().coerceAtLeast(0)
        val top = bounds.top.toInt().coerceAtLeast(0)
        val right = bounds.right.toInt().coerceAtMost(bitmap.width)
        val bottom = bounds.bottom.toInt().coerceAtMost(bitmap.height)
        val expectedR = (expected.red * 255f).roundToInt().coerceIn(0, 255)
        val expectedG = (expected.green * 255f).roundToInt().coerceIn(0, 255)
        val expectedB = (expected.blue * 255f).roundToInt().coerceIn(0, 255)
        var total = 0
        var matching = 0
        var minLuminance = 1f
        var maxLuminance = 0f
        for (y in top until bottom) {
            for (x in left until right) {
                val pixel = bitmap.getPixel(x, y)
                val r = (pixel shr 16) and 0xFF
                val g = (pixel shr 8) and 0xFF
                val b = pixel and 0xFF
                total += 1
                if (abs(r - expectedR) <= 28 && abs(g - expectedG) <= 28 && abs(b - expectedB) <= 28) {
                    matching += 1
                }
                val luminance = (0.2126f * r + 0.7152f * g + 0.0722f * b) / 255f
                if (luminance < minLuminance) minLuminance = luminance
                if (luminance > maxLuminance) maxLuminance = luminance
            }
        }
        return PixelStats(total, matching, minLuminance, maxLuminance)
    }
}
