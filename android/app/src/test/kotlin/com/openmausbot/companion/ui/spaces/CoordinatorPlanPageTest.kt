package com.openmausbot.companion.ui.spaces

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.view.inspector.WindowInspector
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.question
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.CompanionNavigator
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.Destination
import com.openmausbot.companion.ui.ExternalSessionScreen
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.WiringScene
import com.openmausbot.companion.ui.home.InboxTabScreen
import com.openmausbot.companion.ui.home.homeInbox
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h890dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CoordinatorPlanPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private val posted = CopyOnWriteArrayList<String>()
    private val answers = RuntimeEnvironment.getApplication().getSharedPreferences("coordinator-plan-test", Context.MODE_PRIVATE)
    private lateinit var scene: WiringScene
    private lateinit var navigator: CompanionNavigator
    private val desk get() = requireNotNull(scene.environment.spacesRepository).coordinators

    @Volatile private var overview: String? = null
    @Volatile private var asked = "现在到哪了？"
    @Volatile private var refusal: String? = null

    /** The messages the computer took for a question, by question. */
    private val counted = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** [overview] as the computer tells it once it has [counted]. */
    private fun told(json: String): String {
        val now = Json.parseToJsonElement(json).jsonObject
        val rows = now.getValue("rows").jsonArray.filter { it.jsonObject.getValue("name").jsonPrimitive.content.let { !counted.containsKey(it) } }
        val answered = counted.map { (question, text) -> buildJsonObject { put("question", question); put("text", text) } }
        return JsonObject(now + ("rows" to JsonArray(rows)) + ("answered" to JsonArray(answered))).toString()
    }

    /** What the overview is after something was done on it. */
    @Volatile private var acted: String? = null

    private fun agent(id: String, title: String, attention: String, program: String = "claude", extra: String = ""","parent":"herdr:wsl:t0"""") =
        """{"id":"herdr:wsl:$id","source":"herdr","machine":"wsl","program":"$program","title":"$title","attention":"$attention","terminalId":"wsl/$id","space":"wsl/omb","cwd":"/repo","updatedAt":"2026-12-27T08:00:00Z","canSend":true,"canKeys":true$extra}"""

    private val lead = agent("t0", "总协调者", "idle", extra = ""","coordinator":true""")
    private var agents = listOf(lead, agent("t2", "手机页", "working"), agent("t3", "收成一行", "idle", "codex"), agent("t4", "评审", "idle", "antigravity"))

    private fun row(key: String, name: String, state: String, extra: String = "") = """{"key":${JsonPrimitive(key)},"name":${JsonPrimitive(name)},"state":"$state"$extra}"""

    private fun overview(rows: List<String>, extra: String = "") = """{"goal":"修好总协调者和手机的 bug","rows":[${rows.joinToString(",")}],"decisions":["旧数据先留着"]$extra}"""

    private val review = listOf(
        "评审看完以后提了三处，都不影响现在用，但你大概率会碰到：",
        "1. 用键盘选中一行时，外面那圈边框被切掉一半，看不出选中了哪一行。",
        "2. 任务名太长时，会把右边的图标挤出屏幕，尤其是窗口拉窄以后。",
        "3. 一件事都没有的时候是一片空白，看着像没加载出来。",
        "不改也能先装，只是第 2 处你很快会遇到。",
    ).joinToString("\n")

    private val long = listOf(
        row(
            "list:概览的评审提了 3 处，要不要都改？", "概览的评审提了 3 处，要不要都改？", "decide",
            ""","asks":true,"note":"改的话多花约半小时","details":${JsonPrimitive(review)},"options":["都改完再装（推荐）","只改第 2 处，今天先装上，另外两处放到下一批再说","都不改，现在就装"]""",
        ),
        row("list:现在重启装这 2 项？", "现在重启装这 2 项？", "decide", ""","asks":true,"note":"应用会断开约一分钟","options":["现在装（推荐）","今晚再装"]"""),
        row("list:新功能叫什么名字？", "新功能叫什么名字？", "decide", ""","asks":true,"note":"会写在侧栏上""""),
        row("worker:herdr:wsl:t2", "手机上回答问题", "doing", ""","worker":"herdr:wsl:t2","progress":"正在写页面。""""),
        row("list:工人消息收成一行", "工人消息收成一行", "install", ""","note":"桌面","worker":"herdr:wsl:t3""""),
        row("list:更新说明", "更新说明", "queued"),
        row("list:粘贴图片", "粘贴图片", "done", ""","note":"桌面已装""""),
    )
    private val written = ""","writtenAt":"2026-12-27T08:05:00.000Z""""

    @After
    fun stop() {
        compose.runOnIdle { scene.session.disconnect() }
        server.shutdown()
        answers.edit().clear().commit()
    }

    private fun open(dark: Boolean = false, at: Destination = Destination.ExternalSession("herdr:wsl:t0")) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = requireNotNull(request.requestUrl)
                val path = url.encodedPath
                return when {
                    request.method == "POST" -> {
                        val body = request.body.readUtf8()
                        posted += "${url.pathSegments.last()} $body"
                        if (path.endsWith("/send") && refusal == null) Json.parseToJsonElement(body).jsonObject.let { sent -> sent["about"]?.jsonObject?.get("question")?.let { counted[it.jsonPrimitive.content] = sent.getValue("text").jsonPrimitive.content } }
                        if (path.endsWith("/overview")) acted?.let { overview = it }
                        if (path.endsWith("/overview")) MockResponse().setBody("""{"overview":$overview}""")
                        else refusal?.let { MockResponse().setResponseCode(409).setBody("""{"error":"$it"}""").setHeadersDelay(500, TimeUnit.MILLISECONDS) } ?: MockResponse().setBody("""{"ok":true}""")
                    }
                    path.endsWith("/overview") && url.queryParameter("archived") != null -> MockResponse().setBody("""{"rows":[${row("archived:0", "十月的老事", "done", ""","at":"2026-10-02"""")}],"decisions":["先不推送"]}""")
                    path.endsWith("/overview") -> overview?.takeIf { url.pathSegments.dropLast(1).last() == "herdr:wsl:t0" }?.let { MockResponse().setBody(told(it)) } ?: MockResponse().setResponseCode(404)
                    path.endsWith("/external-agents") -> MockResponse().setBody("""{"agents":[${agents.joinToString(",")}],"herdrConnected":true}""")
                    path.endsWith("/spaces") -> MockResponse().setBody("""{"spaces":[{"id":"wsl/omb","machine":"wsl","name":"omb","cwd":"/repo"}]}""")
                    path.endsWith("/external-agents/events") -> MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
                    path.endsWith("/screen") -> {
                        val shown = agents.first { """"id":"${url.pathSegments.dropLast(1).last()}"""" in it }
                        MockResponse().setBody("""{"agent":$shown,"steps":[{"index":0,"role":"user","content":"$asked"},{"index":1,"role":"assistant","content":"在这个终端里说的话"}]}""")
                    }
                    else -> MockResponse().setBody("{}")
                }
            }
        }
        server.start()
        scene = WiringScene(
            connection = Connection(id = "plan", name = "Dev", host = "127.0.0.1", port = server.port),
            language = AppLanguage.ZH,
            events = { flow { emit(StreamFrame(Frame.Hello("plan:1", false), 1)); awaitCancellation() } },
            spaces = { scope, session -> SpacesRepository(scope, session, answers = answers).also { it.start() } },
        )
        navigator = CompanionNavigator(listOf(Destination.Roster, at))
        compose.runOnUiThread { compose.activity.enableEdgeToEdge() }
        compose.setContent {
            androidx.compose.runtime.CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = dark) {
                    Surface {
                        Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                            when (val now = navigator.current) {
                                is Destination.ExternalSession -> ExternalSessionScreen(now.agentId, onBack = navigator::pop, onOpenPlan = { navigator.push(Destination.CoordinatorPlan(now.agentId)) })
                                is Destination.CoordinatorPlan -> CoordinatorPlanScreen(now.agentId, onBack = navigator::pop, onOpenSession = { navigator.push(Destination.ExternalSession(it)) })
                                else -> Unit
                            }
                        }
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
    }

    private fun waitForText(text: String) =
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }

    private fun waitUntilGone(text: String) =
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isEmpty() }

    private fun blocked(attention: String) = compose.runOnIdle {
        val repository = requireNotNull(scene.environment.spacesRepository)
        repository.setSnapshotForTesting(repository.snapshot.value.let { now -> now.copy(agents = now.agents.map { if (it.coordinator) it.copy(attention = attention) else it }) })
    }

    private fun open(text: String) = compose.onAllNodesWithText(text, substring = true).onFirst().performClick()

    private fun questionsAreAnsweredOneAfterAnother(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark")
        waitForText("3 项等你定 · 1 项在做 · 1 项待安装")
        waitForText("在这个终端里说的话")
        shoot("coordinator-strip-$theme")
        open("3 项等你定 · 1 项在做 · 1 项待安装")
        waitForText("等你定 3")
        for (text in listOf("概览的评审提了 3 处，要不要都改？", "新功能叫什么名字？", "手机上回答问题", "正在写页面。", "待安装 1", "工人消息收成一行", "排队 1", "已完成 1", "已定的事 1")) compose.onNodeWithText(text).assertIsDisplayed()
        for (text in listOf("改的话多花约半小时", "都改完再装")) compose.onNodeWithText(text, substring = true).assertDoesNotExist()
        shoot("coordinator-work-$theme")

        open("概览的评审提了 3 处")
        waitForText("等你定 1/3")
        for (text in listOf("改的话多花约半小时", "看着像没加载出来", "都不改，现在就装", "推荐")) compose.onAllNodesWithText(text, substring = true).onFirst().assertIsDisplayed()
        shoot("coordinator-question-$theme")
        compose.onNodeWithText("都改完再装").performClick()
        waitForText("等你定 1/2")
        waitForText("应用会断开约一分钟")
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"答“概览的评审提了 3 处，要不要都改？”：都改完再装（推荐）","about":{"question":"概览的评审提了 3 处，要不要都改？","writtenAt":"2026-12-27T08:05:00.000Z"}}"""), posted.toList())
        compose.onNodeWithText("下一个").performClick()
        waitForText("会写在侧栏上")
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("会写在侧栏上")
        waitForText("等你定 2")

        open("手机上回答问题")
        waitForText("在这个终端里说的话")
        assertEquals(Destination.ExternalSession("herdr:wsl:t2"), navigator.current)
        compose.runOnIdle { navigator.pop() }
        waitForText("等你定 2")
        compose.runOnIdle { navigator.pop() }
        waitForText("2 项等你定 · 1 项在做 · 1 项待安装")
    }

    @Test
    fun questionsAreAnsweredOneAfterAnotherAndAWorkerOpensFromTheList() = questionsAreAnsweredOneAfterAnother("light")

    @Test
    fun questionsAreAnsweredOneAfterAnotherInTheDark() = questionsAreAnsweredOneAfterAnother("dark")

    private fun ownWordsWithTheKeyboardUp(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark", at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("新功能叫什么名字？")
        open("新功能叫什么名字？")
        waitForText("会写在侧栏上")
        compose.onNode(hasSetTextAction()).performClick()
        compose.onNode(hasSetTextAction() and isFocused()).performTextInput("就叫“任务清单”，别用英文")
        compose.runOnUiThread {
            val insets = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, KEYBOARD_PX)).setVisible(WindowInsetsCompat.Type.ime(), true).build()
            windows().forEach { ViewCompat.dispatchApplyWindowInsets(it, insets) }
        }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(1_000)
        val box = compose.onNode(hasText("就叫“任务清单”", substring = true) and isFocused()).assertIsDisplayed().fetchSemanticsNode().boundsInWindow
        assertTrue(box.bottom <= compose.activity.window.decorView.height - KEYBOARD_PX, "the box is above the keyboard: $box")
        shoot("coordinator-keyboard-$theme", keyboard = true)
        compose.onNodeWithContentDescription("发送回答").performClick()
        compose.waitUntil(10_000) { compose.onAllNodesWithText("新功能叫什么名字？").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("下一个")
        compose.onNodeWithText("新功能叫什么名字？", substring = true).assertDoesNotExist()
        shoot("coordinator-answered-$theme")
        assertEquals(listOf("""send {"text":"答“新功能叫什么名字？”：就叫“任务清单”，别用英文","about":{"question":"新功能叫什么名字？","writtenAt":"2026-12-27T08:05:00.000Z"}}"""), posted.toList())
    }

    @Test
    fun anAnswerIsMarkedInTheConversationUntilItIsRead() {
        agents = listOf(agent("t0", "总协调者", "working", extra = ""","coordinator":true""")) + agents.drop(1)
        overview = overview(long, written)
        open()
        waitForText("在这个终端里说的话")
        open("3 项等你定")
        waitForText("等你定 3")
        open("概览的评审提了 3 处")
        waitForText("等你定 1/3")
        compose.onNodeWithText("都改完再装").performClick()
        waitForText("等你定 1/2")
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("下一个")
        compose.runOnIdle { navigator.pop() }
        waitForText("还没读到：答“概览的评审提了 3 处，要不要都改？”：都改完再装")
        shoot("coordinator-answer-unread-light")
        compose.onNodeWithText("让它马上读").performClick()
        compose.waitUntil(5_000) { posted.size == 2 }
        assertEquals("""send {"text":"答“概览的评审提了 3 处，要不要都改？”：都改完再装（推荐）","now":"waiting"}""", posted.last())
        waitUntilGone("让它马上读")
        asked = "答“概览的评审提了 3 处，要不要都改？”：都改完再装（推荐）"
        waitUntilGone("还没读到")
    }

    @Test
    fun aQuestionWhoseAnswerWasLostSaysSo() {
        overview = overview(listOf(row("list:改名？", "改名？", "decide", ""","asks":true,"undelivered":true"""), row("list:换图？", "换图？", "decide", ""","asks":true""")), written)
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("换图？")
        compose.onNodeWithText("上次没送到").assertIsDisplayed()
    }

    @Test
    fun theBoxStaysAboveTheKeyboard() = ownWordsWithTheKeyboardUp("light")

    @Test
    fun theBoxStaysAboveTheKeyboardInTheDark() = ownWordsWithTheKeyboardUp("dark")

    @Test
    fun anAnswerThatDoesNotGoIsKeptAndSaidOnItsRow() {
        overview = overview(listOf(row("list:叫什么？", "叫什么？", "decide", ""","asks":true,"options":["甲","乙"]""")))
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("叫什么？")
        blocked("blocked")
        open("叫什么？")
        waitForText("甲")
        compose.onNode(hasSetTextAction()).performTextInput("1")
        compose.onNodeWithContentDescription("发送回答").performClick()
        waitForText("没发出")
        assertEquals(emptyList(), posted.toList())
        open("叫什么？")
        waitForText("你的回答还没发出")
        assertEquals("1", compose.onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsProperties.EditableText].text)

        blocked("idle")
        refusal = "它正停下来等你回答，这条没有发送。先回答它，再发一次。"
        compose.onNodeWithContentDescription("发送回答").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"答“叫什么？”：1","about":{"question":"叫什么？"}}"""), posted.toList(), "a prompt that came up meanwhile is the computer's to refuse, so nothing is forced")
        waitForText("没发出")
        open("叫什么？")
        waitForText("它正停下来等你回答")
    }

    /** 10 questions, 42 things a restart stopped and 44 done, 5 of them today. */
    private val crowd = List(10) { row("list:问题 ${it + 1}：选哪一种？", "问题 ${it + 1}：选哪一种？", "decide", ""","asks":true${if (it > 7) ""","later":true""" else ""},"options":["甲","乙"]""") } +
        List(42) { row("lost:w$it", "停了的事 ${it + 1}", "stopped", ""","trouble":"restart","gone":["w$it"],"resumable":["w$it"],"topic":"大事 ${it % 6 + 1}"""") } +
        listOf(row("worker:herdr:wsl:t2", "手机页", "doing", ""","worker":"herdr:wsl:t2","progress":"正在写页面。""""), row("list:发布说明", "发布说明", "install"), row("list:清理", "清理", "queued")) +
        List(44) { row("list:做完的事 ${it + 1}", "做完的事 ${it + 1}", "done", ""","topic":"大事 ${it % 6 + 1}"${if (it < 5) ""","at":"2026-12-27","fresh":true""" else ""","at":"2026-12-${10 + it % 9}""""}""") }

    private fun muchFitsOnOneScreen(theme: String) {
        overview = overview(crowd, """$written,"archived":12""")
        open(dark = theme == "dark", at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("等你定 10")
        for (text in listOf("还有 5 个", "停了 42", "42 件：重启时断掉的 · 对话还在，可以接着做", "恢复全部 42 件", "正在做 1", "待安装 1", "排队 1", "已完成 44", "5 件没看过", "已定的事 1")) compose.onNodeWithText(text).assertIsDisplayed()
        shoot("coordinator-crowd-$theme")

        open("已完成 44")
        waitForText("5 件没看过")
        compose.waitUntil(5_000) { """overview {"action":"seen","keys":[${(1..5).joinToString(",") { "\"list:做完的事 $it\"" }}]}""" in posted }
        compose.onNodeWithText("按日期").performClick()
        waitForText("2026-12-18")
        shoot("coordinator-done-$theme")
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("按日期")

        open("逐个看")
        waitForText("重启时断掉的 42")
        shoot("coordinator-stopped-$theme")
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("重启时断掉的 42")
        acted = overview(crowd.filter { "lost:" !in it }, written)
        compose.onNodeWithText("恢复全部 42 件").performClick()
        waitUntilGone("停了 42")
        assertEquals(List(42) { "w$it" }, Regex("\"(w\\d+)\"").findAll(posted.last()).map { it.groupValues[1] }.toList())
    }

    @Test
    fun muchFitsOnOneScreen() = muchFitsOnOneScreen("light")

    @Test
    fun muchFitsOnOneScreenInTheDark() = muchFitsOnOneScreen("dark")

    private fun muchBeingDoneIsGrouped(theme: String) {
        val doing = List(42) { row("worker:g$it", "活 ${it + 1}", "doing", if (it < 39) ""","topic":"大事 ${it % 6 + 1}"""" else "") }
        val topics = listOf("""{"name":"大事 1","doing":7,"stuck":1,"done":2}""") + (2..6).map { """{"name":"大事 $it","doing":${if (it < 4) 7 else 6},"stuck":0,"done":0}""" } + """{"name":"","doing":3,"stuck":0,"done":0}"""
        overview = overview(listOf(row("lost:w1", "断了的", "stopped", ""","trouble":"crash","gone":["w1"],"topic":"大事 1"""")) + doing, ""","topics":[${topics.joinToString(",")}]$written""")
        open(dark = theme == "dark", at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("正在做 42")
        for (text in listOf("断了的", "让总协调者重新派", "大事 1", "1 卡住 · 7 在做 · 2 做完", "大事 6", "没归类")) compose.onNodeWithText(text).assertIsDisplayed()
        compose.onNodeWithText("活 1").assertDoesNotExist()
        shoot("coordinator-topics-$theme")
        open("没归类")
        waitForText("活 40")
        compose.onNodeWithText("活 1").assertDoesNotExist()
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("活 40")
        open("大事 1")
        waitForText("正在做 · 7")
        shoot("coordinator-topic-$theme")
    }

    @Test
    fun muchBeingDoneIsGrouped() = muchBeingDoneIsGrouped("light")

    @Test
    fun muchBeingDoneIsGroupedInTheDark() = muchBeingDoneIsGrouped("dark")

    private fun whatAnEarlierCoordinatorLeftIsOneLine(theme: String) {
        val left = crowd.filter { """"state":"doing"""" !in it }
        overview = """{"goal":"","rows":[],"decisions":[],"leftover":{"goal":"旧目标","rows":[${left.joinToString(",")}],"decisions":[]$written}}"""
        open(dark = theme == "dark")
        waitForText("上次留下 54 件没做完")
        open("上次留下 54 件没做完")
        waitForText("10 个问题 · 42 件停了 · 2 件其他")
        compose.onNodeWithText("等你定", substring = true).assertDoesNotExist()
        shoot("coordinator-leftover-$theme")
        compose.onNodeWithText("让它接着做").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertTrue(posted.single().endsWith(""""about":{"leftover":true}}"""))
        acted = """{"goal":"","rows":[],"decisions":[],"putAway":"2026-12-27T08:10:00.000Z"}"""
        compose.waitUntil(5_000) { runCatching { compose.onNodeWithText("不要了").performClick() }.isSuccess && posted.last() == """overview {"action":"putAway"}""" }
        waitUntilGone("上次留下")
        acted = overview
        compose.onNodeWithText("放回").performClick()
        compose.waitUntil(5_000) { posted.last() == """overview {"action":"putBack"}""" }
    }

    @Test
    fun whatAnEarlierCoordinatorLeftIsOneLine() = whatAnEarlierCoordinatorLeftIsOneLine("light")

    @Test
    fun whatAnEarlierCoordinatorLeftIsOneLineInTheDark() = whatAnEarlierCoordinatorLeftIsOneLine("dark")

    @Test
    fun notesThatCouldNotBeReadAreSaidSoWhenNothingElseIsOpen() {
        agents = listOf(lead)
        overview = overview(emptyList(), ""","unread":true""")
        open()
        waitForText("在这个终端里说的话")
        waitForText("读不到总协调者记的任务")
        compose.onNodeWithText("读不到总协调者记的任务").performClick()
        waitForText("这里只有正在做的")
        compose.onNodeWithText("没有还没做完的事").assertDoesNotExist()
    }

    @Test
    fun withNothingOpenThereIsNoLine() {
        overview = overview(listOf(row("worker:herdr:wsl:t2", "", "doing", ""","worker":"herdr:wsl:t2"""")))
        open()
        waitForText("在这个终端里说的话")
        waitForText("1 项在做")
        overview = overview(emptyList())
        compose.runOnIdle {
            val repository = requireNotNull(scene.environment.spacesRepository)
            repository.setSnapshotForTesting(repository.snapshot.value.let { now -> now.copy(agents = now.agents.filter { it.coordinator }) })
        }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("项在做", substring = true).fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("任务").assertDoesNotExist()
    }

    @Test
    fun whatWasPutAwayCanBeReachedWithNothingElseOpen() {
        overview = """{"goal":"","rows":[],"decisions":[],"archived":12,"putAway":"2026-12-27T08:10:00.000Z"}"""
        open()
        waitForText("任务")
        compose.onNodeWithText("任务").performClick()
        waitForText("放回")
        open("已完成 0")
        open("更早收走的 12 条")
        waitForText("十月的老事")
    }

    @Test
    fun whatWasMovedOutOfTheNotesCanBeReachedWithNothingElseOpen() {
        overview = """{"goal":"","rows":[],"decisions":[],"archived":12}"""
        open()
        waitForText("任务")
        compose.onNodeWithText("任务").performClick()
        waitForText("已完成 0")
    }

    @Test
    fun eachGroupSaysWhatStandsInItsWayAndNeverAProgramsOwnWord() {
        agents = listOf(lead, agent("t2", "手机页", "working", extra = ""","parent":"herdr:wsl:t0","statusMessage":"compacting"""")) + agents.drop(2)
        overview = overview(
            listOf(
                row("worker:herdr:wsl:t4", "", "decide", ""","worker":"herdr:wsl:t4","progress":"要不要删旧数据？""""),
                row("lost:搬镜像", "搬镜像", "stopped", ""","trouble":"crash","gone":["w1"]"""),
                row("worker:herdr:wsl:t2", "手机上回答问题", "doing", ""","worker":"herdr:wsl:t2","progress":"正在写页面。""""),
                row("worker:herdr:wsl:t3", "收消息", "review", ""","worker":"herdr:wsl:t3","helpers":2,"progress":"做完了。""""),
                row("list:看不懂的", "看不懂的", "unclear", ""","note":"写了一半""""),
                row("list:写发布说明", "写发布说明", "queued"),
            ),
            written,
        )
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("等你定 1")
        for (text in listOf("评审", "工人在等你处理", "停了 1", "搬镜像", "AI 出错退出了 · 没有记下对话，恢复不了", "正在写页面。", "等总协调者看 1", "状态不明 1", "排队 1", "正在做是实时的；其余由总协调者记，上次更新")) {
            compose.onAllNodesWithText(text, substring = true).onFirst().assertIsDisplayed()
        }
        for (text in listOf("compacting", "要不要删旧数据？", "做完了。")) compose.onNodeWithText(text, substring = true).assertDoesNotExist()
        shoot("coordinator-groups-light")
        open("等总协调者看 1")
        waitForText("另开了 2 个终端 · 做完了。")
        compose.onNodeWithContentDescription("关闭").performClick()
        waitUntilGone("做完了。")
        compose.onNodeWithText("让总协调者重新派").performClick()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"这些事现在没人在做：搬镜像。请重新派人接着做。"}"""), posted.toList())
    }

    private fun aRenamedCoordinatorKeepsItsNameEverywhere(theme: String) {
        overview = overview(long, written)
        agents = listOf(agent("t0", "装修总管", "idle", extra = ""","coordinator":true,"named":true""")) + agents.drop(1)
        open(dark = theme == "dark")
        waitForText("3 项等你定")
        compose.onNodeWithText("装修总管").assertIsDisplayed()
        shoot("coordinator-named-$theme")
        compose.onNodeWithText("3 项等你定", substring = true).performClick()
        waitForText("装修总管 · 任务")
        shoot("coordinator-named-list-$theme")
        val now = requireNotNull(scene.environment.spacesRepository).snapshot.value.agents
        val inbox = homeInbox(scene.session.state.value, null, now, emptyList(), UiLanguage.ZH, desk.waitingQuestions(now, desk.overviews.value, desk.answers.value))
        assertEquals(listOf("herdr:wsl:t0"), inbox.matching("装修总管", UiLanguage.ZH).waitingAgents.map { it.id })
        asked = """<hc from=\"t0\">先量尺寸</hc>"""
        compose.runOnIdle { navigator.push(Destination.ExternalSession("herdr:wsl:t2")) }
        waitForText("先量尺寸")
        waitForText("装修总管")
        shoot("coordinator-named-letter-$theme")
    }

    @Test
    fun aRenamedCoordinatorKeepsItsNameEverywhere() = aRenamedCoordinatorKeepsItsNameEverywhere("light")

    @Test
    fun aRenamedCoordinatorKeepsItsNameEverywhereInTheDark() = aRenamedCoordinatorKeepsItsNameEverywhere("dark")

    private fun inbox(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark", at = Destination.Roster)
        compose.waitUntil(10_000) {
            compose.waitForIdle()
            desk.overviews.value.isNotEmpty()
        }
        val repository = requireNotNull(scene.environment.spacesRepository)
        fun content() = repository.snapshot.value.agents.let { now ->
            homeInbox(scene.session.state.value, null, now, emptyList(), UiLanguage.ZH, desk.waitingQuestions(now, desk.overviews.value, desk.answers.value))
        }
        assertEquals(listOf("herdr:wsl:t0"), content().waitingAgents.map { it.id })
        val shown = content()
        compose.runOnUiThread {
            compose.activity.setContentView(
                androidx.compose.ui.platform.ComposeView(compose.activity).apply {
                    setContent {
                        androidx.compose.runtime.CompositionLocalProvider(LocalCompanion provides scene.environment) {
                            CompanionTheme(darkTheme = theme == "dark") {
                                Surface { InboxTabScreen(content = shown, inboxView = null, unavailable = false, onOpenChat = {}, onOpenExternalSession = {}, onRefresh = {}) }
                            }
                        }
                    }
                },
            )
        }
        waitForText("3 项等你定：概览的评审提了 3 处")
        shoot("coordinator-inbox-$theme")

        val coordinator = repository.snapshot.value.agents.first { it.coordinator }
        val questions = desk.overviews.value.getValue(coordinator.id).rows.filter { it.asks }
        compose.runOnIdle { questions.forEach { desk.reply(coordinator, it.question(), "好", UiLanguage.ZH) } }
        compose.waitUntil(5_000) {
            compose.waitForIdle()
            posted.size == 3
        }
        assertEquals(emptyList(), content().waitingAgents)

        compose.runOnIdle { desk.draft(coordinator, questions.first().question(), "再想想") }
        val reopened = SpacesRepository(kotlinx.coroutines.MainScope(), scene.session, answers = answers).coordinators
        assertEquals("再想想", reopened.answers.value.values.single().getValue(questions.first().name).draft, "words being written outlive the app")
    }

    @Test
    fun whatIsBeingDoneFoldsFromItsHeadingAndStaysFolded() {
        overview = overview(long, written)
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("手机上回答问题")
        compose.onNodeWithText("正在做 1").performClick()
        waitUntilGone("手机上回答问题")
        compose.runOnIdle { navigator.pop() }
        compose.runOnIdle { navigator.push(Destination.CoordinatorPlan("herdr:wsl:t0")) }
        waitForText("正在做 1")
        compose.onNodeWithText("手机上回答问题").assertDoesNotExist()
        val reopened = SpacesRepository(kotlinx.coroutines.MainScope(), scene.session, answers = answers).coordinators
        assertEquals(setOf("DOING"), reopened.folded.value.values.single(), "what is folded outlives the app")
    }

    @Test
    fun theInboxSaysACoordinatorWaitsForDecisions() = inbox("light")

    @Test
    fun theInboxSaysACoordinatorWaitsForDecisionsInTheDark() = inbox("dark")

    /** The page and what is opened over it, bottom first. */
    private fun windows() = WindowInspector.getGlobalWindowViews().filter { it.isShown }

    private fun shoot(name: String, keyboard: Boolean = false) {
        compose.waitForIdle()
        compose.runOnIdle {
            val decor = compose.activity.window.decorView
            val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            for (view in windows()) {
                if (view !== decor) canvas.drawColor(0x52000000)
                view.draw(canvas)
            }
            if (keyboard) canvas.drawRect(0f, (decor.height - KEYBOARD_PX).toFloat(), decor.width.toFloat(), decor.height.toFloat(), Paint().apply { color = 0xFF9AA0A6.toInt() })
            val file = File("build/outputs/session-screenshots/$name.png")
            file.parentFile?.mkdirs()
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private companion object {
        const val KEYBOARD_PX = 620
    }
}
