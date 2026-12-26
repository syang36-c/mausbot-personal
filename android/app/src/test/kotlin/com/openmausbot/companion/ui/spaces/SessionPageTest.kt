package com.openmausbot.companion.ui.spaces

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.SystemClock
import android.view.KeyEvent
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.ExternalSessionScreen
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.WiringScene
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import okhttp3.HttpUrl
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
class SessionPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private val asked = CopyOnWriteArrayList<HttpUrl>()
    private val posted = CopyOnWriteArrayList<String>()
    private lateinit var scene: WiringScene
    /** Compose's test dispatcher resumes a reply on the network thread, so a subagent's reply waits until its page is drawn. */
    private val pageDrawn = CountDownLatch(1)

    @After
    fun stop() {
        compose.runOnIdle { scene.session.disconnect() }
        server.shutdown()
    }

    private fun open(image: (HttpUrl) -> MockResponse = { picture() }, screen: (HttpUrl) -> String) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = requireNotNull(request.requestUrl)
                asked += url
                if (url.queryParameter("subagent") != null) pageDrawn.await(10, TimeUnit.SECONDS)
                return when {
                    request.method == "POST" -> {
                        posted += "${url.pathSegments.last()} ${request.body.readUtf8()}"
                        MockResponse().setBody("""{"ok":true}""")
                    }
                    url.encodedPath.endsWith("/screen") -> MockResponse().setBody(screen(url))
                    url.encodedPath.endsWith("/image") -> image(url)
                    else -> MockResponse().setBody("{}")
                }
            }
        }
        server.start()
        scene = WiringScene(
            connection = Connection(id = "page", name = "Dev", host = "127.0.0.1", port = server.port),
            language = AppLanguage.ZH,
            events = { flow { emit(StreamFrame(Frame.Hello("page:1", false), 1)); awaitCancellation() } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface { ExternalSessionScreen(agentId = "ext-1", onBack = {}) }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
    }

    private fun waitForText(text: String) =
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    private fun images(subagent: String? = null) = asked.filter { it.encodedPath.endsWith("/image") && it.queryParameter("subagent") == subagent }
        .map { it.queryParameter("ref") }

    @Test
    fun picturesShowInTheBubbleAndUnderTheirStep() {
        var fail = true
        open(
            image = { url -> if (url.queryParameter("ref") == "900-0" && fail) MockResponse().setResponseCode(404) else picture(url) },
        ) {
            session(
                steps = """
                    {"index":1,"role":"user","content":"这里排版乱了，四张图都看一下","images":["10-0","10-1","10-2","10-3"]},
                    {"index":2,"role":"assistant","content":"我先截图看一下。"},
                    {"index":3,"role":"assistant","toolName":"Bash, Read, Bash","toolCalls":[
                      {"name":"Bash","detail":"Run the Android screenshot test for the terminal page at 400 dp and copy the picture out of the build folder"},
                      {"name":"Read","filePath":"/tmp/shots/terminal.png"},{"name":"Bash","detail":"Run the type check"}]},
                    {"index":4,"role":"tool"},{"index":5,"role":"tool","images":["500-0"]},
                    {"index":6,"role":"tool","content":"Command exited with code 2"},
                    {"index":7,"role":"assistant","content":"标题被挤到第二行了，已经改好。"},
                    {"index":8,"role":"user","images":["900-0"]}
                """,
            )
        }
        waitForText("图片不可用")
        Thread.sleep(500)
        compose.waitForIdle()
        shoot("images")
        // Not opened: a text field in a dialog never lets Robolectric go idle.
        assertEquals("改名", compose.onNodeWithText("修手机终端页").fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        assertEquals(setOf<String?>("10-0", "10-1", "10-2", "900-0"), images().toSet(), "neither a picture off screen nor a folded step's is fetched")

        fail = false
        compose.onNodeWithText("重试").performClick()
        compose.waitUntil(10_000) { compose.onAllNodesWithText("图片不可用").fetchSemanticsNodes().isEmpty() }

        compose.onNodeWithText("做了 3 步 · 1 张图").performClick()
        compose.waitUntil(10_000) { "500-0" in images() }
        compose.onNodeWithText("退出码 2 · Run the type check").assertExists()
        compose.waitForIdle()
        shoot("images-steps-open")

        compose.waitUntil(10_000) {
            compose.onAllNodesWithContentDescription("图片附件：图片 1。点按预览。").onLast().performClick()
            compose.onAllNodesWithContentDescription("关闭").fetchSemanticsNodes().isNotEmpty()
        }
        shoot("image-full-screen")
    }

    @Test
    fun olderStepsLoadAtTheTopWithoutMovingTheReader() {
        fun talk(range: IntRange) = range.joinToString(",") { """{"index":$it,"role":"${if (it % 2 == 0) "user" else "assistant"}","content":"message $it"}""" }
        open { url ->
            val before = url.queryParameter("before")?.toInt()
            session(
                steps = when {
                    before != null -> talk(maxOf(0, before - 200) until before)
                    url.queryParameter("after") != null -> talk(449..449)
                    url.queryParameter("limit") != null -> talk(410..449)
                    else -> talk(250..449)
                },
            )
        }
        waitForText("message 449")
        compose.waitUntil(10_000) { asked.any { it.query == null && it.encodedPath.endsWith("/screen") } }
        compose.waitForIdle()
        assertTrue(asked.none { it.queryParameter("before") != null }, "nothing older is fetched at the bottom")

        val list = compose.onNode(hasScrollToIndexAction())
        repeat(200) {
            if (asked.none { it.queryParameter("before") != null }) list.performTouchInput { swipeDown(startY = top + 40f, endY = bottom - 40f, durationMillis = 60) }
            compose.waitForIdle()
        }
        compose.waitUntil(10_000) { asked.any { it.queryParameter("before") == "250" } }
        compose.waitForIdle()
        val held = compose.onNodeWithText("message 250").assertIsDisplayed().fetchSemanticsNode().positionInRoot.y
        val topOfList = list.fetchSemanticsNode().positionInRoot.y
        assertTrue(held - topOfList in 0f..200f, "message 250 stays at the top, at $held of $topOfList")

        list.performTouchInput { swipeDown(startY = top + 40f, endY = top + 540f, durationMillis = 600) }
        compose.waitForIdle()
        compose.onNodeWithText("message 249").assertIsDisplayed()
        compose.onNodeWithContentDescription("回到底部").assertDoesNotExist()
        list.performTouchInput { swipeUp(startY = top + 540f, endY = top + 340f, durationMillis = 600) }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("回到底部").assertIsDisplayed()
        assertEquals(1, asked.count { it.queryParameter("before") != null })
    }

    @Test
    fun manySubagentsOpenAListAndOneOfThemReadsLikeAConversation() {
        val titles = listOf("看手机回车键能换成什么", "看手机上能不能看到子代理", "看终端里的图片怎么显示", "看机器人对话里的图片", "看终端页一整页怎么排", "挑刺：哪些不该做", "改电脑端", "改手机端")
        val now = java.time.Instant.now()
        val states = listOf("done", "done", "failed", "running", "running", "running", "running", "running")
        var childRuns = true
        fun subagents() = titles.indices.joinToString(",", "[", "]") { i ->
            val state = if (i == 3 && !childRuns) "done" else states[i]
            val ended = if (state == "running") "" else ""","endedAt":"${now.minusSeconds(60)}""""
            """{"id":"sub$i","title":"${titles[i]}","state":"$state","startedAt":"${now.minusSeconds(200L + 300L * i)}"$ended}"""
        }
        open { url ->
            if (url.queryParameter("subagent") != null) {
                session("""{"index":1,"role":"user","content":"查一下图片怎么存的","images":["7-0"]},{"index":2,"role":"assistant","content":"正在看解析代码。"}""")
            } else {
                session("""{"index":1,"role":"assistant","content":"派了八个人去看。"}""", extra = ""","subagents":${subagents()}""")
            }
        }
        waitForText("子代理：5 个在跑，2 个完成，1 个没做完")
        compose.waitForIdle()
        shoot("subagents-line")
        compose.onNodeWithText("子代理：5 个在跑，2 个完成，1 个没做完").performClick()
        waitForText(titles[3])
        val top = titles.map { title -> compose.onNodeWithText(title).fetchSemanticsNode().positionInRoot.y }
        assertTrue(top.drop(3).max() < top.take(3).min(), "the running ones come first")
        shoot("subagents-sheet")

        compose.onNodeWithText(titles[3]).performClick()
        compose.waitForIdle()
        pageDrawn.countDown()
        waitForText("正在看解析代码。")
        compose.waitUntil(10_000) { images("sub3") == listOf<String?>("7-0") }
        compose.waitForIdle()
        shoot("subagent-page")

        fun childPolls() = asked.count { it.queryParameter("subagent") == "sub3" && it.encodedPath.endsWith("/screen") }
        fun letTimePass(ms: Long) {
            repeat((ms / 1_000).toInt()) {
                compose.mainClock.advanceTimeBy(1_000)
                Thread.sleep(150)
                compose.waitForIdle()
            }
        }
        val seen = childPolls()
        letTimePass(4_000)
        assertTrue(childPolls() > seen, "a running subagent is polled")
        childRuns = false
        letTimePass(8_000)
        val settled = childPolls()
        letTimePass(8_000)
        assertEquals(settled, childPolls(), "a finished one is not")

        compose.runOnUiThread {
            val top = WindowInspector.getGlobalWindowViews().last()
            for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) top.dispatchKeyEvent(KeyEvent(action, KeyEvent.KEYCODE_BACK))
        }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("正在看解析代码。").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("派了八个人去看。").assertIsDisplayed()
    }

    @Test
    fun aSingleSubagentOpensDirectly() {
        open { url ->
            if (url.queryParameter("subagent") == "only1") session("""{"index":1,"role":"assistant","content":"全部看完了。"}""")
            else session(
                """{"index":1,"role":"assistant","content":"派了一个。"}""",
                extra = ""","subagents":[{"id":"only1","title":"看一遍","state":"done","startedAt":"2026-12-26T01:00:00Z","endedAt":"2026-12-26T01:05:00Z"}]""",
            )
        }
        waitForText("子代理：1 个完成")
        compose.onNodeWithText("子代理：1 个完成").performClick()
        compose.waitForIdle()
        pageDrawn.countDown()
        waitForText("全部看完了。")
    }

    @Test
    fun fourOptionsAndCancelFitAndTheKeysWaitBehindAButton() {
        val options = listOf("Yes", "Yes, and don't ask again for git push commands in this project", "Yes, and allow everything during this session", "No, and tell Claude what to do differently")
        open {
            session(
                """{"index":1,"role":"assistant","content":"Earlier reply"}""",
                attention = "blocked",
                extra = ""","screenText":"${"─".repeat(120)}\n Bash command\n\n   git push origin main\n   Push the branch\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don't ask again\n   3. Yes, and allow everything\n   4. No\n\n Esc to cancel","choices":[${options.joinToString(",") { "\"$it\"" }}]""",
            )
        }
        waitForText(options.last())
        compose.waitForIdle()
        shoot("blocked-four-options")
        (options + "取消" + "按键").forEach { label ->
            val node = compose.onNodeWithText(label).assertIsDisplayed().fetchSemanticsNode()
            assertEquals(node.size.height.toFloat(), node.boundsInRoot.height, 1f, "$label is cut off")
        }
        compose.onNodeWithText("Enter").assertDoesNotExist()
        compose.onNodeWithText("按键").performClick()
        compose.onNodeWithText("Enter").assertIsDisplayed()
        shoot("blocked-keys-open")

        compose.onNodeWithText("取消").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""keys {"keys":["\u001b"]}"""), posted.toList())
    }

    @Test
    fun anOpenMenuInAnIdleTerminalHasButtonsAndTypedTextAnswersIt() {
        open { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", extra = ""","choices":["Opus","Sonnet"]""") }
        waitForText("Sonnet")
        compose.onNodeWithText("Earlier reply").assertIsDisplayed()
        compose.onNodeWithText("Sonnet").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"Sonnet","force":true}"""), posted.toList())
    }

    @Test
    fun theScreenOpensAndStaysAtItsBottomUntilThePersonScrollsUp() {
        val question = java.util.concurrent.atomic.AtomicReference("Trust this folder?")
        open {
            val rows = (1..120).joinToString("\n") { row -> "output row $row" }
            session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "blocked", extra = ""","screenText":"$rows\n${question.get()}"""")
        }
        fun endInView(text: String): Boolean {
            val node = compose.onNode(hasText(text, substring = true) and hasSetTextAction().not()).fetchSemanticsNode()
            return node.positionInRoot.y + node.size.height <= node.boundsInRoot.bottom + 1f
        }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Trust this folder?", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        shoot("screen-opens-at-bottom")
        assertTrue(endInView("Trust this folder?"))

        question.set("more\nmore\nmore\nReally trust it?")
        compose.waitUntil(15_000) { compose.onAllNodesWithText("Really trust it?", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        assertTrue(endInView("Really trust it?"), "a longer screen keeps its end in view")

        compose.onNodeWithText("Really trust it?", substring = true).performTouchInput { swipeDown(startY = bottom - 900f, endY = bottom - 300f, durationMillis = 300) }
        question.set("more\nmore\nmore\nmore\nStill there?")
        compose.waitUntil(15_000) { compose.onAllNodesWithText("Still there?", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        assertTrue(!endInView("Still there?"), "a reader who scrolled up is left there")
    }

    @Test
    fun aDoubleTapOnSendDoesNotStopTheTerminal() {
        open { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""") }
        waitForText("Earlier reply")
        compose.onNode(hasSetTextAction()).performTextInput("继续")
        compose.onNodeWithContentDescription("发送").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithContentDescription("中断").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithContentDescription("中断").performClick()
        compose.waitForIdle()
        assertEquals(listOf("""send {"text":"继续","force":true}"""), posted.toList())

        SystemClock.setCurrentTimeMillis(SystemClock.uptimeMillis() + 1_100)
        compose.onNodeWithContentDescription("中断").performClick()
        compose.waitUntil(5_000) { posted.size == 2 }
        assertEquals("interrupt ", posted.last())
    }

    private fun session(steps: String, attention: String = "working", extra: String = "") =
        """{"agent":{"id":"ext-1","source":"herdr","machine":"wsl","program":"claude","sessionId":"s1","title":"修手机终端页","attention":"$attention","cwd":"/repo","canSend":true,"canKeys":true,"canInterrupt":true}$extra,"steps":[$steps]}"""

    private fun picture(url: HttpUrl? = null): MockResponse {
        val colours = mapOf("10-0" to 0xFF3B7DD8, "10-1" to 0xFFD8743B, "10-2" to 0xFF3BB273, "500-0" to 0xFF8B5CF6)
        val bytes = ByteArrayOutputStream().also { out ->
            Bitmap.createBitmap(360, 640, Bitmap.Config.ARGB_8888).apply {
                eraseColor((colours[url?.queryParameter("ref")] ?: 0xFF5B8DEF).toInt())
                compress(Bitmap.CompressFormat.PNG, 100, out)
                recycle()
            }
        }.toByteArray()
        return MockResponse().setHeader("Content-Type", "image/png").setBody(Buffer().write(bytes))
    }

    /** Every window as the phone stacks it, so a sheet or a full-screen page is in the picture too. */
    private fun shoot(name: String) = compose.runOnIdle {
        val decor = compose.activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        WindowInspector.getGlobalWindowViews().forEach { view ->
            val at = IntArray(2).also(view::getLocationOnScreen)
            canvas.save()
            canvas.translate(at[0].toFloat(), at[1].toFloat())
            view.draw(canvas)
            canvas.restore()
        }
        val file = File("build/outputs/session-screenshots/$name.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
