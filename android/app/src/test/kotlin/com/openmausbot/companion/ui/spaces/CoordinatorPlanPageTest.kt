package com.openmausbot.companion.ui.spaces

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.filterToOne
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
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
import kotlinx.serialization.json.JsonPrimitive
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
                        posted += "${url.pathSegments.last()} ${request.body.readUtf8()}"
                        refusal?.let { MockResponse().setResponseCode(409).setBody("""{"error":"$it"}""").setHeadersDelay(500, TimeUnit.MILLISECONDS) } ?: MockResponse().setBody("""{"ok":true}""")
                    }
                    path.endsWith("/overview") -> overview?.takeIf { url.pathSegments.dropLast(1).last() == "herdr:wsl:t0" }?.let { MockResponse().setBody(it) } ?: MockResponse().setResponseCode(404)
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

    private fun scrollTo(text: String) {
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(text, substring = true))
        compose.waitForIdle()
    }

    private fun blocked(attention: String) = compose.runOnIdle {
        val repository = requireNotNull(scene.environment.spacesRepository)
        repository.setSnapshotForTesting(repository.snapshot.value.let { now -> now.copy(agents = now.agents.map { if (it.coordinator) it.copy(attention = attention) else it }) })
    }

    private fun questionsAreAnsweredOnTheList(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark")
        waitForText("3 项等你定 · 1 项在做 · 1 项待安装")
        waitForText("在这个终端里说的话")
        shoot("coordinator-strip-$theme")
        compose.onNodeWithText("3 项等你定 · 1 项在做 · 1 项待安装").performClick()
        waitForText("概览的评审提了 3 处，要不要都改？")
        for (text in listOf("改的话多花约半小时", "看着像没加载出来", "都不改，现在就装", "推荐")) compose.onAllNodesWithText(text, substring = true).onFirst().assertIsDisplayed()
        shoot("coordinator-questions-$theme")

        compose.onNodeWithText("都改完再装").performClick()
        waitUntilGone("概览的评审提了 3 处")
        waitForText("等你定 2")
        compose.onNodeWithText("已回答", substring = true).assertDoesNotExist()
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"答“概览的评审提了 3 处，要不要都改？”：都改完再装（推荐）"}"""), posted.toList())
        shoot("coordinator-answered-$theme")

        scrollTo("更新说明")
        for (text in listOf("手机页", "正在写页面。", "收成一行", "待安装 1", "正在做 1", "排队 1")) compose.onAllNodesWithText(text, substring = true).onFirst().assertIsDisplayed()
        compose.onNodeWithText("粘贴图片", substring = true).assertDoesNotExist()
        shoot("coordinator-work-$theme")
        val place = compose.runOnIdle { desk.placeIn("herdr:wsl:t0").firstVisibleItemIndex }
        assertTrue(place > 0)
        compose.onNodeWithText("手机上回答问题").performClick()
        waitForText("在这个终端里说的话")
        assertEquals(Destination.ExternalSession("herdr:wsl:t2"), navigator.current)
        compose.onNodeWithText("项等你定", substring = true).assertDoesNotExist()
        compose.runOnIdle { navigator.pop() }
        waitForText("更新说明")
        assertEquals(place, compose.runOnIdle { desk.placeIn("herdr:wsl:t0").firstVisibleItemIndex })
        compose.runOnIdle { navigator.pop() }
        waitForText("2 项等你定 · 1 项在做 · 1 项待安装")
    }

    @Test
    fun questionsAreAnsweredOnTheListAndAWorkerOpensFromIt() = questionsAreAnsweredOnTheList("light")

    @Test
    fun questionsAreAnsweredOnTheListInTheDark() = questionsAreAnsweredOnTheList("dark")

    private fun ownWordsWithTheKeyboardUp(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark", at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("概览的评审提了 3 处")
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(4)
        compose.onAllNodes(hasSetTextAction()).let { boxes -> boxes[boxes.fetchSemanticsNodes().let { all -> all.indexOf(all.maxBy { it.boundsInRoot.top }) }] }.performClick()
        compose.onNode(hasSetTextAction() and isFocused()).performTextInput("就叫“任务清单”，别用英文")
        compose.runOnUiThread {
            val insets = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, KEYBOARD_PX)).setVisible(WindowInsetsCompat.Type.ime(), true).build()
            ViewCompat.dispatchApplyWindowInsets(compose.activity.window.decorView, insets)
        }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(1_000)
        val box = compose.onNode(hasText("就叫“任务清单”", substring = true) and isFocused()).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(box.bottom <= compose.activity.window.decorView.height - KEYBOARD_PX, "the box is above the keyboard: $box")
        shoot("coordinator-keyboard-$theme", keyboard = true)
        compose.onAllNodesWithContentDescription("发送回答").filterToOne(isEnabled()).performClick()
        waitUntilGone("新功能叫什么名字？")
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"答“新功能叫什么名字？”：就叫“任务清单”，别用英文"}"""), posted.toList())
    }

    @Test
    fun theBoxStaysAboveTheKeyboard() = ownWordsWithTheKeyboardUp("light")

    @Test
    fun theBoxStaysAboveTheKeyboardInTheDark() = ownWordsWithTheKeyboardUp("dark")

    @Test
    fun anAnswerNeverReachesAPromptTheCoordinatorWaitsOn() {
        overview = overview(listOf(row("list:叫什么？", "叫什么？", "decide", ""","asks":true,"options":["甲","乙"]""")))
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("叫什么？")
        blocked("blocked")
        compose.onNode(hasSetTextAction()).performTextInput("1")
        compose.onNodeWithContentDescription("发送回答").performClick()
        waitForText("你的回答还没发出")
        compose.onNodeWithText("甲").performClick()
        waitForText("你的回答还没发出")
        assertEquals(emptyList(), posted.toList())
        assertEquals("1", compose.onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        shoot("coordinator-blocked-light")

        blocked("idle")
        refusal = "它正停下来等你回答，这条没有发送。先回答它，再发一次。"
        compose.onNodeWithContentDescription("发送回答").performClick()
        waitForText("它正停下来等你回答")
        assertEquals(listOf("""send {"text":"答“叫什么？”：1"}"""), posted.toList(), "a prompt that came up meanwhile is the computer's to refuse, so nothing is forced")
        assertEquals("1", compose.onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
    }

    @Test
    fun aQuestionWhoseAnswerDidNotGoComesBackIntoView() {
        overview = overview(long + (1..8).map { row("list:后面的事 $it", "后面的事 $it", "queued") })
        refusal = "电脑没有收到"
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("概览的评审提了 3 处")
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(3)
        compose.onNodeWithText("今晚再装").performClick()
        waitUntilGone("现在重启装这 2 项？")
        waitForText("电脑没有收到")
        compose.onNodeWithText("电脑没有收到").assertIsDisplayed()
        compose.onNodeWithText("现在重启装这 2 项？").assertIsDisplayed()
    }

    @Test
    fun aQuestionWhoseAnswerDidNotGoIsShownEvenInAGroupThatComesFolded() {
        answers.edit().putString("answers", """{"plan|wsl/omb":{"叫什么？":{"task":{"name":"叫什么？","options":["甲","乙"]},"draft":"乙","failed":"电脑没有收到"}}}""").commit()
        overview = overview(
            (1..16).map { row("list:后面的事 $it", "后面的事 $it", "queued") } + row("list:叫什么？", "叫什么？", "answered", ""","asks":true,"options":["甲","乙"]"""),
            written,
        )
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("电脑没有收到")
        compose.waitUntil(10_000) { runCatching { compose.onNodeWithText("电脑没有收到").assertIsDisplayed() }.isSuccess }
        compose.onNodeWithText("甲").assertIsDisplayed()
    }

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
    fun eachRowSaysWhatStandsInItsWayAndNeverAProgramsOwnWord() {
        agents = listOf(lead, agent("t2", "手机页", "working", extra = ""","parent":"herdr:wsl:t0","statusMessage":"compacting"""")) + agents.drop(2)
        overview = overview(
            listOf(
                row("worker:herdr:wsl:t4", "", "decide", ""","worker":"herdr:wsl:t4","progress":"要不要删旧数据？""""),
                row("lost:搬镜像", "搬镜像", "doing", ""","trouble":"lost""""),
                row("worker:herdr:wsl:t3", "收消息", "doing", ""","stopped":true,"worker":"herdr:wsl:t3","helpers":2,"progress":"做完了。""""),
                row("worker:herdr:wsl:t2", "手机上回答问题", "doing", ""","worker":"herdr:wsl:t2","progress":"正在写页面。""""),
                row("worker:herdr:wsl:t9", "刚关掉的", "doing", ""","worker":"herdr:wsl:t9""""),
                row("list:看不懂的", "看不懂的", "unclear", ""","note":"写了一半""""),
                row("list:更新说明", "更新说明", "queued"),
                row("list:还要不要旧数据？", "还要不要旧数据？", "answered", ""","asks":true,"note":"你上面说过一句","options":["先不动","删掉"]"""),
                row("list:写发布说明", "写发布说明", "before"),
                row("list:粘贴图片", "粘贴图片", "done"),
                row("worker:herdr:wsl:t5", "空终端", "other"),
            ),
            written,
        )
        open(at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("等你定 1")
        val drawn = listOf(
            "评审", "工人在等你处理", "正在做 4", "没人在做：工人已退出或被关掉", "停下了，等总协调者看 · 另开了 2 个终端", "正在写页面。", "刚关掉的",
            "状态不明 1", "写了一半", "排队 1", "已回话，待确认 1", "排队，可能已在做 1", "正在做是实时的；其余由总协调者记，上次更新",
        )
        for (text in drawn) {
            scrollTo(text)
            compose.onAllNodesWithText(text, substring = true).onFirst().assertIsDisplayed()
        }
        for (text in listOf("compacting", "要不要删旧数据？", "做完了。", "粘贴图片", "空终端", "清单", "你上面说过一句", "写发布说明")) compose.onNodeWithText(text, substring = true).assertDoesNotExist()
        shoot("coordinator-groups-light")
        for ((group, held) in listOf("已回话，待确认 1" to "删掉", "排队，可能已在做 1" to "写发布说明")) {
            compose.onNodeWithText(group).performClick()
            waitForText(held)
        }

        scrollTo("刚关掉的")
        compose.onNodeWithText("刚关掉的").performClick()
        compose.waitForIdle()
        assertEquals(Destination.CoordinatorPlan("herdr:wsl:t0"), navigator.current, "a row whose terminal is not open leads nowhere")

        scrollTo("先不动")
        compose.onNodeWithText("先不动").performClick()
        waitUntilGone("还要不要旧数据？")
        compose.waitUntil(5_000) { posted.isNotEmpty() }
        assertEquals(listOf("""send {"text":"答“还要不要旧数据？”：先不动"}"""), posted.toList())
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

        val reopened = SpacesRepository(kotlinx.coroutines.MainScope(), scene.session, answers = answers).coordinators
        assertEquals(setOf("好" to "2026-12-27T08:05:00.000Z"), reopened.answers.value.values.single().values.map { it.sent to it.listAt }.toSet(), "answers outlive the app")
    }

    private fun aGroupFolds(theme: String) {
        overview = overview(long, written)
        open(dark = theme == "dark", at = Destination.CoordinatorPlan("herdr:wsl:t0"))
        waitForText("概览的评审提了 3 处")
        scrollTo("更新说明")
        compose.onNodeWithText("排队 1").performClick()
        waitUntilGone("更新说明")
        compose.onNodeWithText("待安装 1").performClick()
        waitUntilGone("工人消息收成一行")
        for (text in listOf("待安装 1", "手机上回答问题", "排队 1")) compose.onNodeWithText(text).assertIsDisplayed()

        overview = overview(long + row("list:又来一件", "又来一件", "queued"), written)
        blocked("working")
        waitForText("排队 2")
        compose.onNodeWithText("又来一件").assertDoesNotExist()
        shoot("coordinator-folded-$theme")

        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(0)
        compose.onNodeWithText("等你定 3").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("概览的评审提了 3 处，要不要都改？").assertIsDisplayed()

        compose.runOnIdle { navigator.pop() }
        compose.runOnIdle { navigator.push(Destination.CoordinatorPlan("herdr:wsl:t0")) }
        waitForText("概览的评审提了 3 处")
        scrollTo("排队 2")
        compose.onNodeWithText("又来一件").assertDoesNotExist()
        compose.onNodeWithText("工人消息收成一行").assertDoesNotExist()
        val reopened = SpacesRepository(kotlinx.coroutines.MainScope(), scene.session, answers = answers).coordinators
        assertEquals(setOf("INSTALL", "QUEUED"), reopened.folded.value.values.single(), "what is folded outlives the app")

        compose.onNodeWithText("排队 2").performClick()
        waitForText("又来一件")
        compose.onNodeWithText("又来一件").assertIsDisplayed()
        compose.onNodeWithText("工人消息收成一行").assertDoesNotExist()
    }

    @Test
    fun aGroupFoldsToItsNameAndCountFromItsHeadingAndStaysFolded() = aGroupFolds("light")

    @Test
    fun aGroupFoldsToItsNameAndCountInTheDark() = aGroupFolds("dark")

    @Test
    fun theInboxSaysACoordinatorWaitsForDecisions() = inbox("light")

    @Test
    fun theInboxSaysACoordinatorWaitsForDecisionsInTheDark() = inbox("dark")

    private fun shoot(name: String, keyboard: Boolean = false) = compose.runOnIdle {
        val decor = compose.activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        decor.draw(canvas)
        if (keyboard) canvas.drawRect(0f, (decor.height - KEYBOARD_PX).toFloat(), decor.width.toFloat(), decor.height.toFloat(), Paint().apply { color = 0xFF9AA0A6.toInt() })
        val file = File("build/outputs/session-screenshots/$name.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private companion object {
        const val KEYBOARD_PX = 620
    }
}
