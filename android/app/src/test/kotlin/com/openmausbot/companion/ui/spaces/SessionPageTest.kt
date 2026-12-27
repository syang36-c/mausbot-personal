package com.openmausbot.companion.ui.spaces

import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.SystemClock
import android.view.KeyEvent
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.core.app.ActivityOptionsCompat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.PendingMessageAttachment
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
import org.robolectric.Shadows.shadowOf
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

    private fun open(
        image: (HttpUrl) -> MockResponse = { picture() },
        commands: () -> MockResponse = { MockResponse().setResponseCode(404) },
        files: (url: HttpUrl, body: String) -> MockResponse = { _, _ -> MockResponse().setResponseCode(404) },
        picks: List<Uri> = emptyList(),
        refuse: (path: String) -> String? = { null },
        dark: Boolean = false,
        screen: (HttpUrl) -> String,
    ) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = requireNotNull(request.requestUrl)
                asked += url
                if (url.queryParameter("subagent") != null) pageDrawn.await(10, TimeUnit.SECONDS)
                return when {
                    "/fs/" in url.encodedPath || url.encodedPath.endsWith("/paste-image") -> files(url, request.body.readUtf8())
                    request.method == "POST" -> {
                        posted += "${url.pathSegments.last()} ${request.body.readUtf8()}"
                        refuse(url.pathSegments.last())?.let { MockResponse().setResponseCode(409).setBody("""{"error":"$it"}""") }
                            ?: MockResponse().setBody("""{"ok":true}""")
                    }
                    url.encodedPath.endsWith("/screen") -> MockResponse().setBody(screen(url))
                    url.encodedPath.endsWith("/image") -> image(url)
                    url.encodedPath.endsWith("/commands") -> commands()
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
            val picker = remember {
                object : ActivityResultRegistryOwner {
                    override val activityResultRegistry = object : ActivityResultRegistry() {
                        override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                            dispatchResult(requestCode, picks)
                        }
                    }
                }
            }
            CompositionLocalProvider(LocalCompanion provides scene.environment, LocalActivityResultRegistryOwner provides picker) {
                CompanionTheme(darkTheme = dark) {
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

    private val asked1 = listOf(
        "user" to "现在到哪了？还要多久？",
        "assistant" to "两个在做，一个在审：\\n\\n- **重启后恢复对话**：正在跑测试。\\n- **核对手机连接**：读日志，还没有结论。\\n\\n都验收以后我一次装好。",
    )
    private val reports = listOf(
        "user" to "<hc from=\\\"t2 restore\\\">修好了，提交 0132924a14。\\n改动：重启后恢复对话。\\n检查：相关 12 条用例通过。\\n剩余：没有。</hc>",
        "assistant" to "已处理。",
        "user" to "<hc from=\\\"t3 review\\\">没有发现必须改的问题。</hc>",
        "assistant" to "已处理",
        "user" to "<task-notification><summary>Agent 核对测试环境 completed</summary></task-notification>",
        "assistant" to "已处理",
        "user" to "<hc>t6 build exited (exit 0).</hc>",
        "assistant" to "**三件都做完了**，已合进 main，还没安装。安装会让手机断开约一分钟，等你说一声再装。",
    )
    private fun steps(lines: List<Pair<String, String>>) =
        lines.withIndex().joinToString(",") { (at, line) -> """{"index":$at,"role":"${line.first}","content":"${line.second}"}""" }

    private fun quietTurns(theme: String) {
        val now = java.util.concurrent.atomic.AtomicReference(asked1 + reports to "idle")
        open(dark = theme == "dark") { now.get().let { (lines, attention) -> session(steps(lines), attention) } }
        waitForText("自动处理了 4 条消息")
        compose.waitForIdle()
        compose.onNodeWithText("两个在做", substring = true).assertIsDisplayed()
        compose.onNodeWithText("三件都做完了，已合进 main，还没安装。安装会让手机断开约一分钟，等你说一声再装。").assertIsDisplayed()
        for (text in listOf("没有发现必须改的问题。", "已处理")) compose.onNodeWithText(text, substring = true).assertDoesNotExist()
        shoot("quiet-turns-$theme")

        compose.onNodeWithText("自动处理了 4 条消息").performClick()
        compose.waitForIdle()
        for (text in listOf("restore", "没有发现必须改的问题。", "t6 build exited (exit 0).")) compose.onNodeWithText(text).assertExists()
        shoot("quiet-turns-open-$theme")
        compose.onNodeWithText("自动处理了 4 条消息").performClick()

        now.set(asked1 + reports.dropLast(1) + ("user" to "先别装，我想先看一眼。") + ("assistant" to "好，先不装。看完告诉我。") + reports.take(1) to "working")
        waitForText("正在处理第 1 条消息")
        compose.waitForIdle()
        compose.onNodeWithText("好，先不装。看完告诉我。").assertIsDisplayed()
        shoot("quiet-turns-cut-in-$theme")

        now.set(asked1 + reports + ("user" to "<hc from=\\\"t7 install\\\">准备好了。</hc>") to "blocked")
        compose.waitUntil(15_000) { compose.onAllNodesWithText("正在处理第 1 条消息").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("屏幕").performClick()
        waitForText("自动处理了 1 条消息")
        compose.waitForIdle()
        shoot("quiet-turns-waiting-$theme")
    }

    @Test
    fun automaticTurnsTakeOneRowThatOpensInFull() = quietTurns("light")

    @Test
    fun automaticTurnsTakeOneRowThatOpensInFullInTheDark() = quietTurns("dark")

    @Test
    fun aConversationThePersonNeverSpokeInIsShownInFull() {
        open { session(steps(reports), "idle") }
        waitForText("没有发现必须改的问题。")
        compose.onNodeWithText("自动处理了 4 条消息").assertExists()
    }

    private val earlier = (1..8).flatMap { n -> listOf("user" to "问题 $n", "assistant" to "回答 $n") }
    private fun talked(range: IntRange) = range.flatMap { n -> listOf("user" to "<hc from=\\\"t$n job\\\">report $n</hc>", "assistant" to "第 $n 件做完了。\\n\\n- 改了两处样式\\n- 装的时候会断开约一分钟") }
    private fun y(text: String) = compose.onNodeWithText(text, substring = true).assertIsDisplayed().fetchSemanticsNode().positionInRoot.y

    private fun newReplyBelow(theme: String) {
        val now = java.util.concurrent.atomic.AtomicReference(earlier + asked1.take(1))
        open(dark = theme == "dark") { session(steps(now.get()), "working") }
        waitForText("现在到哪了？还要多久？")
        now.set(earlier + asked1)
        compose.waitUntil(15_000) { compose.onAllNodesWithText("都验收以后", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        val held = y("都验收以后")
        val quiet = (5..7).flatMap { n -> listOf("user" to "<hc from=\\\"t$n job\\\">report $n</hc>", "assistant" to "已处理") }
        now.set(earlier + asked1 + reports + quiet + talked(8..8))
        waitForText("有新回复")
        compose.waitForIdle()
        assertEquals(held, y("都验收以后"))
        shoot("new-reply-$theme")
        compose.onNodeWithText("有新回复").performClick()
        gone("有新回复")
        compose.onNodeWithText("第 8 件做完了。", substring = true).assertIsDisplayed()
    }

    @Test
    fun automaticTurnsLeaveTheAnswerInPlaceAndSayANewReplyIsBelow() = newReplyBelow("light")

    @Test
    fun automaticTurnsLeaveTheAnswerInPlaceInTheDark() = newReplyBelow("dark")

    private fun talkative(theme: String) {
        open(dark = theme == "dark") { session(steps(earlier + asked1 + talked(1..9)), "idle", extra = "") }
        waitForText("内有较早的回复 6 条")
        compose.waitForIdle()
        compose.onNodeWithText("第 9 件做完了。", substring = true).assertIsDisplayed()
        shoot("earlier-replies-$theme")
    }

    @Test
    fun manyRepliesInARowKeepTheLastThreeInFull() = talkative("light")

    @Test
    fun manyRepliesInARowKeepTheLastThreeInFullInTheDark() = talkative("dark")

    @Test
    fun aConversationOpensAtTheStartOfTheLastThingSaidToThePerson() {
        val long = (1..60).joinToString("\\n\\n") { "第 $it 段" }
        open { session(steps(earlier + asked1 + ("user" to "<hc from=\\\"t2 fix\\\">改好了</hc>") + ("assistant" to long) + reports.take(2)), "idle") }
        waitForText("第 1 段")
        compose.waitUntil(10_000) { asked.count { it.encodedPath.endsWith("/screen") } >= 2 }
        compose.waitForIdle()
        compose.onNodeWithText("第 1 段").assertIsDisplayed()
    }

    @Test
    fun aReplyBeingReadStaysWhenNewerOnesTakeItsPlaceAndThePersonsOwnMessageGoesToTheEnd() {
        val now = java.util.concurrent.atomic.AtomicReference(earlier + asked1 + talked(1..3))
        open { session(steps(now.get()), "working") }
        compose.waitUntil(15_000) { compose.onAllNodesWithText("第 3 件做完了。", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        val list = compose.onNode(hasScrollToIndexAction())
        list.performTouchInput { swipeDown(startY = top + 40f, endY = top + 240f, durationMillis = 600) }
        compose.waitForIdle()
        val held = y("第 1 件做完了。")
        now.set(earlier + asked1 + talked(1..7))
        waitForText("有新回复")
        compose.waitForIdle()
        assertEquals(held, y("第 1 件做完了。"))
        now.set(earlier + asked1 + talked(1..7) + ("user" to "装吧"))
        waitForText("装吧")
        compose.waitForIdle()
        compose.onNodeWithText("装吧").assertIsDisplayed()
    }

    @Test
    fun whatArrivesDoesNotMoveAReaderWhoOpenedAnAutomaticTurn() {
        val long = (1..14).flatMap { n -> listOf("user" to "<hc from=\\\"t$n job\\\">report $n</hc>", "assistant" to "已处理") }
        val now = java.util.concurrent.atomic.AtomicReference(asked1 + long)
        open { session(steps(now.get()), "working") }
        waitForText("正在处理第 14 条消息")
        compose.waitForIdle()
        compose.onNodeWithText("正在处理第 14 条消息").performClick()
        compose.waitForIdle()
        val held = compose.onNodeWithText("report 1").assertIsDisplayed().fetchSemanticsNode().positionInRoot.y
        now.set(asked1 + long + ("user" to "<hc from=\\\"t15 job\\\">report 15</hc>"))
        waitForText("正在处理第 15 条消息")
        compose.waitForIdle()
        assertEquals(held, compose.onNodeWithText("report 1").assertIsDisplayed().fetchSemanticsNode().positionInRoot.y)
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
    fun missingToolFileReportsInsideTheSubagentDialog() {
        open(files = { _, _ -> MockResponse().setResponseCode(404).setBody("""{"error":"missing tool file"}""") }) { url ->
            if (url.queryParameter("subagent") != null) {
                session("""{"index":1,"role":"assistant","toolCalls":[{"name":"read_file","filePath":"src/Old.kt"}]}""")
            } else session(
                """{"index":1,"role":"assistant","content":"派了一个。"}""",
                extra = ""","subagents":[{"id":"only1","title":"看一遍","state":"done","startedAt":"2026-12-26T01:00:00Z"}]""",
            )
        }
        waitForText("子代理：1 个完成")
        compose.onNodeWithText("子代理：1 个完成").performClick()
        compose.waitForIdle()
        pageDrawn.countDown()
        waitForText("做了 1 步")
        compose.onNodeWithText("做了 1 步").performClick()
        compose.onNodeWithText("Old.kt").performClick()
        val inDialog = hasText("missing tool file") and hasAnyAncestor(isDialog())
        compose.waitUntil(5_000) { compose.onAllNodes(inDialog).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(inDialog).assertIsDisplayed()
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
    fun anOpenMenuInAnIdleTerminalHasButtonsAndTypedTextIsAMessage() {
        open { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", extra = ""","choices":["Opus","Sonnet"]""") }
        waitForText("Sonnet")
        compose.onNodeWithText("Earlier reply").assertIsDisplayed()
        compose.onNodeWithText("Sonnet").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"Sonnet","force":true}"""), posted.toList())
        compose.waitForIdle()
        composer.performTextInput("2")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForPost(2)
        assertEquals("""send {"text":"2"}""", posted.last())
    }

    @Test
    fun aMessageSentAsAQuestionComesUpIsNotItsAnswerAndStaysInTheBox() {
        val waits = "它正停下来等你回答，这条没有发送。先回答它，再发一次。"
        open(refuse = { waits.takeIf { _ -> it == "send" } }) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""") }
        waitForText("Earlier reply")
        composer.performTextInput("1 点再装")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForText(waits)
        assertEquals(listOf("""send {"text":"1 点再装"}"""), posted.toList())
        val polls = asked.count { it.encodedPath.endsWith("/screen") }
        compose.waitUntil(15_000) { asked.count { it.encodedPath.endsWith("/screen") } >= polls + 2 }
        compose.waitForIdle()
        compose.onNodeWithText(waits).assertIsDisplayed()
        assertEquals("1 点再装", draft())
    }

    private fun readAtOnce(theme: String) {
        val now = java.util.concurrent.atomic.AtomicReference(earlier + asked1)
        open(dark = theme == "dark") { session(steps(now.get()), "working") }
        waitForText("它正在忙，发了会排队")
        for (text in listOf("先别装，我想先看一眼", "看完告诉你")) {
            composer.performTextInput(text)
            compose.onNodeWithContentDescription("发送").performClick()
            compose.waitUntil(5_000) { draft().isEmpty() }
        }
        waitForText("还没读到：先别装，我想先看一眼")
        shoot("read-now-$theme")
        compose.onNodeWithText("让它马上读").performClick()
        gone("让它马上读")
        assertEquals("""send {"text":"先别装，我想先看一眼","now":"waiting"}""", posted.last())
        compose.onNodeWithText("还没读到：先别装，我想先看一眼").assertIsDisplayed()

        now.set(earlier + asked1 + ("user" to "先别装，我想先看一眼"))
        waitForText("还没读到：看完告诉你")
        compose.onNodeWithText("让它马上读").assertIsDisplayed()
        now.set(earlier + asked1 + ("user" to "先别装，我想先看一眼") + ("user" to "看完告诉你"))
        gone("让它马上读")
        assertEquals(3, posted.size)
    }

    @Test
    fun aWorkingTerminalCanBeMadeToReadAMessageAtOnce() = readAtOnce("light")

    @Test
    fun aWorkingTerminalCanBeMadeToReadAMessageAtOnceInTheDark() = readAtOnce("dark")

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
        assertEquals(listOf("""send {"text":"继续"}"""), posted.toList())

        SystemClock.setCurrentTimeMillis(SystemClock.uptimeMillis() + 1_100)
        compose.onNodeWithContentDescription("中断").performClick()
        compose.waitUntil(5_000) { posted.size == 2 }
        assertEquals("interrupt ", posted.last())
    }

    private val composer get() = compose.onNode(hasSetTextAction())
    private fun draft() = composer.fetchSemanticsNode().config[SemanticsProperties.EditableText].text
    private fun top(text: String) = compose.onNodeWithText(text).fetchSemanticsNode().positionInRoot.y
    private fun gone(text: String) = compose.waitUntil(15_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isEmpty() }
    private fun waitForPost(count: Int) = compose.waitUntil(5_000) { posted.count { it.startsWith("send") } == count }
    private fun systemBack() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }

    private fun commandList(vararg rows: String) = { MockResponse().setBody("""{"commands":[${rows.joinToString(",")}]}""") }
    private fun command(text: String, about: String, tap: String) =
        """{"text":"$text","about":"$about","group":"${if (tap == "fill") "skill" else "builtin"}","tap":"$tap"}"""

    private val claudeCommands = commandList(
        command("/compact", "压缩对话，腾出空间", "send"),
        command("/model", "换模型", "send"),
        command("/clear", "清空对话，从头开始", "confirm"),
        command("/context", "看上下文用了多少", "send"),
        command("/writing-plans", "TDD 实施规划", "fill"),
        command("/ponytail:tail-review", "Review a change of the model.", "fill"),
    )

    @Test
    fun typingADollarOpensCodexSkillsAndTheButtonReusesThePrefix() {
        open(commands = commandList(command("\$writing-plans", "TDD 实施规划", "fill"))) {
            session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", program = "codex")
        }
        waitForText("/ 命令")
        composer.performTextInput("$")
        compose.onNodeWithText("\$writing-plans").assertIsDisplayed()
        systemBack()
        compose.onNodeWithText("/ 命令").performClick()
        compose.onNodeWithText("\$writing-plans").performClick()
        assertEquals("\$writing-plans ", draft())
    }

    @Test
    fun deletingTheArgumentSpaceReopensCommands() {
        open(commands = claudeCommands) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("/ 命令")
        composer.performTextInput("/compact")
        composer.performTextInput(" ")
        compose.onNodeWithText("压缩对话，腾出空间").assertDoesNotExist()
        composer.performTextReplacement("/compact")
        compose.onNodeWithText("压缩对话，腾出空间").assertIsDisplayed()
    }

    @Test
    fun typingASlashListsTheCommandsAndNarrowsThem() {
        open(commands = claudeCommands) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("/ 命令")
        composer.performTextInput("/")
        waitForText("/compact")
        assertTrue(top("/compact") < top("/model") && top("/model") < top("/clear"), "the computer's order")
        assertTrue(top("换模型") < composer.fetchSemanticsNode().positionInRoot.y)
        composer.performTextInput("mod")
        gone("/compact")
        assertTrue(top("/model") < top("/tail-review"), "a name comes before what another one does")

        systemBack()
        gone("/model")
        assertEquals("/mod", draft())
        composer.performTextInput("e")
        compose.waitForIdle()
        compose.onNodeWithText("/model").assertDoesNotExist()
        assertEquals(1, asked.count { it.encodedPath.endsWith("/commands") })
    }

    @Test
    fun aCommandIsSentOrFilledInOrAskedAboutFirst() {
        open(commands = claudeCommands) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("/ 命令")
        composer.performTextInput("/mo")
        waitForText("/model")
        compose.onNodeWithText("/model").performClick()
        waitForPost(1)
        gone("/model")
        assertEquals("", draft())

        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/clear")
        assertTrue(top("/model") < top("/compact"), "the last one used comes first")
        compose.onNodeWithText("/clear").performClick()
        waitForText("清空这个对话？")
        compose.onNodeWithText("取消").performClick()
        gone("清空这个对话？")
        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/clear")
        compose.onNodeWithText("/clear").performClick()
        waitForText("清空")
        compose.onNodeWithText("清空").performClick()
        waitForPost(2)

        composer.performTextInput("看登录页")
        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/clear")
        assertTrue(top("/clear") < top("/model"), "newest first")
        compose.onNodeWithText("/writing-plans").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("/writing-plans 看登录页", draft())
        composer.assertIsFocused()
        compose.onNodeWithText("TDD 实施规划").assertDoesNotExist()
        assertEquals(listOf("""send {"text":"/model"}""", """send {"text":"/clear"}"""), posted.toList())
    }

    @Test
    fun whileTheTerminalWorksItsCommandsCanBePickedToo() {
        open(commands = claudeCommands) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", extra = ""","model":"Opus 5.6","screenText":"Select model"""") }
        waitForText("/ 命令")
        compose.onNodeWithText("它正在忙，发了会排队").assertIsDisplayed()
        compose.onNodeWithText("Opus 5.6").assertIsEnabled()
        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/writing-plans")
        shoot("commands-while-working")
        compose.onNodeWithText("/writing-plans").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("/writing-plans ", draft())
        composer.performTextReplacement("")
        compose.onNodeWithText("/ 命令").performClick()
        compose.onNodeWithText("/model").performClick()
        waitForPost(1)
        waitForText("Select model")
        compose.onNodeWithText("还没读到", substring = true).assertDoesNotExist()
        assertEquals(listOf("""send {"text":"/model"}"""), posted.toList())
    }

    @Test
    fun aCodexSkillIsWrittenWithADollar() {
        open(commands = commandList(command("/model", "换模型和思考强度", "send"), command("${'$'}writing-plans", "TDD 实施规划", "fill"))) {
            session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", program = "codex")
        }
        waitForText("/ 命令")
        composer.performTextInput("/")
        composer.performTextInput("writ")
        waitForText("${'$'}writing-plans")
        compose.onNodeWithText("${'$'}writing-plans").performClick()
        compose.waitForIdle()
        assertEquals("${'$'}writing-plans ", draft())
        composer.performTextInput("登录页")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForPost(1)
        assertEquals("""send {"text":"${'$'}writing-plans 登录页"}""", posted.single())
        assertEquals(listOf("${'$'}writing-plans"), scene.chatPreferences.recentCommands("codex"))
    }

    @Test
    fun withoutCommandsThereIsNoButtonAndOptionsHideTheList() {
        var options = false
        open(commands = claudeCommands) {
            session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", extra = if (options) ""","choices":["Opus","Sonnet"]""" else "")
        }
        waitForText("/ 命令")
        composer.performTextInput("/")
        waitForText("/compact")
        options = true
        waitForText("Sonnet")
        compose.onNodeWithText("/compact").assertDoesNotExist()
        compose.onNodeWithText("/ 命令").assertDoesNotExist()
        compose.onNodeWithText("收起命令").assertDoesNotExist()
    }

    @Test
    fun aProgramWithoutAListHasNoCommandButton() {
        open(commands = commandList()) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("Earlier reply")
        compose.waitUntil(5_000) { asked.any { it.encodedPath.endsWith("/commands") } }
        composer.performTextInput("/")
        compose.waitForIdle()
        compose.onNodeWithText("/ 命令").assertDoesNotExist()
        compose.onNodeWithText("收起命令").assertDoesNotExist()
    }

    @Test
    fun aCommandThatOnlyPrintsShowsTheScreenAndOneWithAMenuDoesNot() {
        open(commands = claudeCommands) {
            val sent = posted.lastOrNull { it.startsWith("send") }.orEmpty()
            session(
                """{"index":1,"role":"assistant","content":"Earlier reply"}""",
                attention = "idle",
                extra = when {
                    "/model" in sent -> ""","screenText":"Select a model","choices":["Opus","Sonnet"]"""
                    "/context" in sent -> ""","screenText":"Context Usage 62%""""
                    else -> ""","screenText":"ready""""
                },
            )
        }
        waitForText("/ 命令")
        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/model")
        compose.onNodeWithText("/model").performClick()
        waitForText("Sonnet")
        compose.mainClock.advanceTimeBy(8_000)
        compose.waitForIdle()
        compose.onNodeWithText("Earlier reply").assertIsDisplayed()

        posted.clear()
        gone("Sonnet")
        compose.onNodeWithText("/ 命令").performClick()
        waitForText("/context")
        compose.onNodeWithText("/context").performScrollTo().performClick()
        waitForText("Context Usage 62%")
        compose.onNodeWithText("Earlier reply").assertDoesNotExist()
    }

    @Test
    fun theLineUnderTheTitleShowsWhatIsKnownAndActsOnATap() {
        var known = ""
        open(commands = claudeCommands) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle", extra = known) }
        fun shows(vararg texts: String) {
            compose.waitUntil(15_000) { texts.all { compose.onAllNodesWithText(it).fetchSemanticsNodes().isNotEmpty() } }
            for (part in listOf("Opus 5.6", "还剩 38%") - texts.toSet()) compose.onNodeWithText(part).assertDoesNotExist()
        }
        waitForText("/ 命令")
        shows()
        known = ""","contextLeft":38"""
        shows("还剩 38%")
        known = ""","model":"Opus 5.6""""
        gone("还剩 38%")
        shows("Opus 5.6")
        known = ""","model":"Opus 5.6","contextLeft":38"""
        shows("Opus 5.6", "还剩 38%")

        compose.onNodeWithText("还剩 38%").performClick()
        waitForText("压缩对话？")
        compose.onNodeWithText("压缩").performClick()
        waitForPost(1)
        compose.waitForIdle()
        compose.onNodeWithText("Opus 5.6").performClick()
        waitForPost(2)
        assertEquals(listOf("""send {"text":"/compact"}""", """send {"text":"/model"}"""), posted.toList())
    }

    private fun windowBack() = compose.runOnUiThread {
        val top = WindowInspector.getGlobalWindowViews().last()
        for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) top.dispatchKeyEvent(KeyEvent(action, KeyEvent.KEYCODE_BACK))
    }

    private fun tapLink(text: String) {
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodesWithText(text, substring = true).onFirst().performTouchInput { down(topLeft + Offset(30f, height / 2f)); up() }
    }

    private val shotsFolder = "/home/me/work/screenshots/"

    @Test
    fun aFolderInAMessageOpensGoesInAndComesBack() {
        val resolved = CopyOnWriteArrayList<String>()
        open(
            files = { url, body ->
                when {
                    url.encodedPath.endsWith("/resolve") -> {
                        resolved += body
                        MockResponse().setBody("""{"ok":true,"found":true,"isDir":true,"machine":"wsl","absolutePath":"/home/me/work/screenshots","hostPath":"x"}""")
                    }
                    url.encodedPath.endsWith("/tree") && url.queryParameter("path") == "old" ->
                        MockResponse().setBody("""{"entries":[{"name":"notes.md","path":"old/notes.md","size":12}]}""")
                    url.encodedPath.endsWith("/tree") -> MockResponse().setBody(
                        """{"entries":[{"name":"b.png","path":"b.png","size":2048},{"name":"run.log","path":"run.log","size":340},{"name":"old","path":"old","isDir":true}]}""",
                    )
                    url.encodedPath.endsWith("/file") -> MockResponse().setBody("""{"path":"old/notes.md","content":"第一行","mimeType":"text/plain","size":12}""")
                    else -> picture()
                }
            },
        ) { session("""{"index":1,"role":"assistant","content":"`$shotsFolder`"}""", attention = "idle") }
        tapLink(shotsFolder)
        waitForText("run.log")
        assertEquals(listOf("""{"rawRef":"$shotsFolder","cwd":"/repo","machine":"wsl"}"""), resolved.toList())
        compose.onNodeWithText("screenshots").assertIsDisplayed()
        compose.onNodeWithText("340 字节").assertIsDisplayed()
        compose.waitUntil(5_000) { asked.any { it.encodedPath.endsWith("/raw") } }
        assertEquals("b.png", asked.first { it.encodedPath.endsWith("/raw") }.queryParameter("path"))
        assertTrue(top("old") < top("run.log"), "folders come first")

        compose.onNodeWithText("old").performClick()
        waitForText("notes.md")
        assertEquals("/home/me/work/screenshots" to "old", asked.last { it.encodedPath.endsWith("/tree") }.let { it.queryParameter("cwd") to it.queryParameter("path") })
        compose.onNodeWithText("notes.md").performClick()
        compose.waitUntil(5_000) { asked.any { it.encodedPath.endsWith("/file") } }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("第一行", substring = true).fetchSemanticsNodes().isNotEmpty() }
        windowBack()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("第一行", substring = true).fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("notes.md").assertIsDisplayed()
        windowBack()
        waitForText("run.log")
        windowBack()
        gone("run.log")
    }

    @Test
    fun aPathThatIsNotThereOrMayNotBeReadSaysSoAndStays() {
        var reply = """{"ok":true,"found":false,"machine":"wsl","absolutePath":"/tmp/gone/a.md","hostPath":"x"}"""
        open(
            files = { url, _ ->
                if (url.encodedPath.endsWith("/resolve")) MockResponse().setBody(reply)
                else MockResponse().setResponseCode(500).setBody("""{"error":"ls: cannot open directory: Permission denied"}""")
            },
        ) { session("""{"index":1,"role":"assistant","content":"`/tmp/gone/a.md`"}""", attention = "working") }
        tapLink("/tmp/gone/a.md")
        waitForText("电脑上找不到 a.md")
        val polls = asked.count { it.encodedPath.endsWith("/screen") }
        compose.waitUntil(15_000) { asked.count { it.encodedPath.endsWith("/screen") } > polls + 1 }
        compose.onNodeWithText("电脑上找不到 a.md").assertIsDisplayed()

        reply = """{"ok":true,"found":true,"isDir":true,"machine":"wsl","absolutePath":"/tmp/gone","hostPath":"x"}"""
        compose.onAllNodesWithText("/tmp/gone/a.md", substring = true).onLast().performTouchInput { down(topLeft + Offset(30f, height / 2f)); up() }
        waitForText("打不开 gone")
    }

    @Test
    fun aPictureAndAPdfAreSentAsPathsTheTerminalsOwnMachineReads() {
        val staged = CopyOnWriteArrayList<String>()
        var folder = "/tmp/openmausbot-clipboard/"
        open(
            files = { _, body ->
                staged += body
                val name = if ("application/pdf" in body) "paste-2-a.pdf" else "paste-1.png"
                MockResponse().setBody("""{"ok":true,"path":"$folder$name"}""")
            },
        ) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("Earlier reply")
        val waiting = scene.environment.chatDrafts.attachments("ext-1").items
        fun attach() = compose.runOnIdle {
            waiting += PendingMessageAttachment(data = byteArrayOf(1, 2, 3), name = "Photo.png", mime = "image/png", kind = PendingMessageAttachment.Kind.IMAGE)
            waiting += PendingMessageAttachment(data = byteArrayOf(4), name = "a.pdf", mime = "application/pdf", kind = PendingMessageAttachment.Kind.FILE)
        }
        attach()
        waitForText("Photo.png")
        assertEquals("", draft())
        composer.performTextInput("看一下")
        assertTrue(posted.isEmpty() && staged.isEmpty(), "nothing goes up before Send")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForPost(1)
        gone("Photo.png")
        assertEquals("", draft())
        assertEquals(
            listOf("""{"mimeType":"image/png","fileName":"Photo.png","dataBase64":"AQID"}""", """{"mimeType":"application/pdf","fileName":"a.pdf","dataBase64":"BA=="}"""),
            staged.toList(),
        )

        folder = """C:\\Users\\me\\Temp\\"""
        attach()
        waitForText("a.pdf")
        compose.onNodeWithContentDescription("移除Photo.png").performClick()
        gone("Photo.png")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForPost(2)
        assertEquals(
            listOf("""send {"text":"看一下\n/tmp/openmausbot-clipboard/paste-1.png\n/tmp/openmausbot-clipboard/paste-2-a.pdf"}""", """send {"text":"C:\\Users\\me\\Temp\\paste-2-a.pdf"}"""),
            posted.toList(),
        )
    }

    @Test
    fun aFileThatDoesNotGoUpKeepsTheMessageInTheBox() {
        open(files = { _, _ -> MockResponse().setResponseCode(413).setBody("""{"error":"The file exceeds the 25 MB limit."}""") }) {
            session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle")
        }
        waitForText("Earlier reply")
        compose.runOnIdle {
            scene.environment.chatDrafts.attachments("ext-1").items +=
                PendingMessageAttachment(data = byteArrayOf(4), name = "a.pdf", mime = "application/pdf", kind = PendingMessageAttachment.Kind.FILE)
        }
        composer.performTextInput("看一下")
        compose.onNodeWithContentDescription("发送").performClick()
        waitForText("The file exceeds the 25 MB limit.")
        assertEquals("看一下", draft())
        compose.onNodeWithText("a.pdf").assertIsDisplayed()
        assertTrue(posted.isEmpty())
    }

    @Test
    fun plusOffersPhotosAndFilesAndPutsThePickInTheBox() {
        val uri = Uri.parse("content://docs/报告.pdf")
        shadowOf(compose.activity.contentResolver).registerInputStream(uri, "%PDF".byteInputStream())
        open(picks = listOf(uri)) { session("""{"index":1,"role":"assistant","content":"Earlier reply"}""", attention = "idle") }
        waitForText("Earlier reply")
        compose.onNodeWithContentDescription("更多").performClick()
        waitForText("相册")
        compose.onNodeWithText("选择文件").performClick()
        waitForText("报告.pdf")
        gone("相册")
        assertEquals("", draft())
        compose.onNodeWithContentDescription("更多").performClick()
        waitForText("相册")
        systemBack()
        gone("相册")
    }

    private fun session(steps: String, attention: String = "working", extra: String = "", program: String = "claude") =
        """{"agent":{"id":"ext-1","source":"herdr","machine":"wsl","program":"$program","sessionId":"s1","title":"修手机终端页","attention":"$attention","cwd":"/repo","canSend":true,"canKeys":true,"canInterrupt":true}$extra,"steps":[$steps]}"""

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
