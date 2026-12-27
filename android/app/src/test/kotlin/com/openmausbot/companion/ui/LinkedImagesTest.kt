package com.openmausbot.companion.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.openmausbot.companion.core.*
import com.openmausbot.companion.storage.AppLanguage
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h890dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LinkedImagesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    /** Each file request as `path` or `path!` when it asked for a file outside the chat's folder. */
    private val asked = CopyOnWriteArrayList<String>()
    private val resolved = CopyOnWriteArrayList<String>()
    private lateinit var scene: WiringScene

    @After
    fun stop() {
        compose.runOnIdle { scene.session.disconnect() }
        server.shutdown()
    }

    private fun open(messages: List<Message>, respond: (RecordedRequest) -> MockResponse? = { null }) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                respond(request)?.let { return it }
                if (request.path.orEmpty().endsWith("/fs/resolve")) {
                    resolved += request.body.readUtf8()
                    val gone = "gone" in resolved.last()
                    return MockResponse().setBody("""{"ok":true,"found":${!gone},"isDir":${!gone},"machine":"win32","absolutePath":"C:\\\\bot\\\\shots","hostPath":"x"}""")
                }
                if ("/fs/tree" in request.path.orEmpty()) return MockResponse().setBody("""{"entries":[{"name":"run.log","path":"run.log","size":340}]}""")
                if (!request.path.orEmpty().endsWith("/file")) return MockResponse().setBody("{}")
                val body = CompanionJson.parseToJsonElement(request.body.readUtf8()).jsonObject
                val path = body.getValue("path").jsonPrimitive.content
                val outside = body["allowOutsideWorkspace"]?.jsonPrimitive?.content == "true"
                asked += if (outside) "$path!" else path
                if (path == "shots/big.pdf") return MockResponse().setResponseCode(413).setBody("""{"error":"big.pdf is 900 MB"}""")
                if (path.startsWith("shots/")) return MockResponse().setResponseCode(400).setBody("""{"error":"the link points to a folder, not a file"}""")
                if (path.startsWith("/elsewhere/") && !outside) {
                    return MockResponse().setResponseCode(403)
                        .setBody("""{"error":"the linked file is outside this conversation's workspace","code":"outside_workspace","canOpenOutside":true}""")
                }
                return MockResponse().setHeader("Content-Type", "image/png").setBody(Buffer().write(png(path)))
            }
        }
        server.start()
        val fixture = bot().copy(threadId = "first", messages = messages)
        scene = WiringScene(
            connection = Connection(id = "linked", name = "Fixture", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(fixture), emptyList()),
            language = AppLanguage.ZH,
            events = { flow { emit(StreamFrame(Frame.Hello("linked:1", false), 1)); awaitCancellation() } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        val state by scene.session.state.collectAsState()
                        if (state.bot(fixture.id) != null) ChatScreen(
                            Destination.Chat(Chat.BotChat(fixture).target),
                            onResolved = {}, onBack = {}, onOpenComputer = {}, onOpenOverview = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(fixture.id) != null }
    }

    private fun thumb(name: String) = compose.onNodeWithContentDescription("图片附件：$name。点按预览。")
    private fun viewerOpen() = compose.onAllNodesWithContentDescription("关闭").fetchSemanticsNodes().isNotEmpty()

    @Test
    fun linkedImagesShareOneRowThatFetchesOnlyWhatIsOnScreen() {
        val links = (1..12).joinToString("\n") { "- [第 $it 张](/work/shot-$it.png)" }
        open(
            listOf(
                Message("ask", Message.Role.USER, Message.Kind.TEXT, 1_000.0, text = "把截图都给我"),
                Message("sent", Message.Role.BOT, Message.Kind.TEXT, 2_000.0, turnId = "t1", attachments = listOf(MessageImageAttachment("image", "/data/attachments/shot-2.png", "image/png"))),
                Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "截图都在这里：\n$links", turnId = "t1"),
            ),
        )
        compose.waitUntil(10_000) { "/work/shot-1.png" in asked }
        Thread.sleep(500)
        compose.waitForIdle()
        shoot("bot-linked-images")
        assertEquals(1, compose.onAllNodesWithTag("image-strip", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertTrue("/work/shot-2.png" !in asked, "already sent in this turn")
        assertTrue("/work/shot-12.png" !in asked, "off screen")

        compose.waitUntil(10_000) {
            thumb("shot-1.png").performClick()
            viewerOpen()
        }
    }

    @Test
    fun aThumbnailOutsideTheChatFolderOpensOnlyOnATap() {
        open(listOf(Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "看这张 ![](/elsewhere/a.png)")))
        compose.waitUntil(10_000) { compose.onAllNodesWithText("仍然打开").fetchSemanticsNodes().isNotEmpty() }
        shoot("bot-image-outside-folder")
        assertEquals(listOf("/elsewhere/a.png"), asked.toList())
        assertTrue(compose.onAllNodesWithText("!", substring = true).fetchSemanticsNodes().isEmpty())

        compose.onNodeWithText("仍然打开").performClick()
        compose.waitUntil(10_000) { viewerOpen() }
        assertEquals(listOf("/elsewhere/a.png", "/elsewhere/a.png!"), asked.toList())
    }

    @Test
    fun aLinkOutsideTheChatFolderOffersToOpenAnyway() {
        open(listOf(Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "[notes.txt](/elsewhere/notes.txt)")))
        compose.waitUntil(10_000) { compose.onAllNodesWithText("notes.txt", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodesWithText("notes.txt", substring = true).onFirst().performTouchInput { down(topLeft + androidx.compose.ui.geometry.Offset(30f, height / 2f)); up() }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("仍然打开").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("这个文件不在对话文件夹里。").assertIsDisplayed()
        shoot("bot-link-outside-folder")

        compose.onNodeWithText("仍然打开").performClick()
        compose.waitUntil(10_000) { viewerOpen() }
        assertEquals(listOf("/elsewhere/notes.txt", "/elsewhere/notes.txt!"), asked.toList())
        assertTrue(compose.onAllNodesWithText("仍然打开").fetchSemanticsNodes().isEmpty())
    }

    private fun tap(text: String) {
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodesWithText(text, substring = true).onFirst().performTouchInput { down(topLeft + androidx.compose.ui.geometry.Offset(30f, height / 2f)); up() }
    }

    @Test
    fun markdownInChatFollowsRelativeAndAbsoluteLinks() = followMarkdown(false)

    @Test
    fun markdownInFolderFollowsRelativeAndAbsoluteLinks() = followMarkdown(true)

    private fun followMarkdown(folder: Boolean) {
        val link = if (folder) "shots/" else "shots/start.md"
        val reply = Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "`$link`")
        open(listOf(reply)) { request ->
            val url = requireNotNull(request.requestUrl)
            when {
                url.encodedPath.endsWith("/fs/resolve") -> {
                    val body = CompanionJson.parseToJsonElement(request.body.readUtf8()).jsonObject
                    val path = body.getValue("rawRef").jsonPrimitive.content
                    val cwd = body["cwd"]?.jsonPrimitive?.content ?: "/repo"
                    val full = if (path.startsWith('/')) path else "$cwd/$path"
                    resolved += full
                    MockResponse().setBody("""{"found":true,"isDir":${path == "shots/"},"machine":"wsl","absolutePath":"${full.trimEnd('/')}"}""")
                }
                url.encodedPath.endsWith("/fs/tree") -> MockResponse().setBody("""{"entries":[{"name":"start.md","path":"start.md"}]}""")
                url.encodedPath.endsWith("/fs/file") -> {
                    val path = url.queryParameter("path")
                    val content = when (path) {
                        "start.md" -> "[Next page](next.md)"
                        "/repo/shots/next.md" -> "[Last page](/end.md)"
                        "/end.md" -> "[Sibling](sibling.md)"
                        "/sibling.md" -> "Reached the end"
                        else -> "Wrong target"
                    }
                    MockResponse().setBody("""{"path":"$path","content":"$content"}""")
                }
                !folder && url.encodedPath.endsWith("/file") -> MockResponse().setHeader("Content-Type", "text/markdown")
                    .setHeader("Content-Disposition", "attachment; filename=start.md").setBody("[Next page](next.md)")
                else -> null
            }
        }
        tap(link)
        if (folder) {
            compose.waitUntil(5_000) { compose.onAllNodesWithText("start.md").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("start.md").performClick()
        }
        tap("Next page")
        tap("Last page")
        tap("Sibling")
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Reached the end").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("/repo/shots/next.md", "/end.md", "/sibling.md"), resolved.takeLast(3))
    }

    @Test
    fun aFolderInAReplyOpensItsPage() {
        open(listOf(Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "`shots/`")))
        tap("shots/")
        compose.waitUntil(10_000) { compose.onAllNodesWithText("run.log").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("""{"rawRef":"shots/","threadId":"first"}"""), resolved.toList())
    }

    @Test
    fun aPathInAReplyThatIsNotThereSaysSo() {
        open(listOf(Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "`shots/gone.md`")))
        tap("shots/gone.md")
        compose.waitUntil(10_000) { compose.onAllNodesWithText("电脑上找不到 gone.md").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun aFileTooLargeToOpenKeepsItsOwnReason() {
        open(listOf(Message("reply", Message.Role.BOT, Message.Kind.TEXT, 3_000.0, text = "`shots/big.pdf`")))
        tap("shots/big.pdf")
        compose.waitUntil(10_000) { compose.onAllNodesWithText("big.pdf is 900 MB").fetchSemanticsNodes().isNotEmpty() }
    }

    private fun png(path: String) = ByteArrayOutputStream().also { out ->
        Bitmap.createBitmap(360, 640, Bitmap.Config.ARGB_8888).apply {
            eraseColor(android.graphics.Color.HSVToColor(floatArrayOf((path.hashCode() and 0xFFFF) % 360f, 0.6f, 0.85f)))
            compress(Bitmap.CompressFormat.PNG, 100, out)
            recycle()
        }
    }.toByteArray()

    private fun shoot(name: String) = compose.runOnIdle {
        val decor = compose.activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        WindowInspector.getGlobalWindowViews().forEach { it.draw(Canvas(bitmap)) }
        val file = File("build/outputs/session-screenshots/$name.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
