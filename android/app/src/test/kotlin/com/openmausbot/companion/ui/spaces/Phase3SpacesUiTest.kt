package com.openmausbot.companion.ui.spaces

import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalAgentProject
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.HerdrSpace
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.ExternalSessionScreen
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.WiringScene
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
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
import org.robolectric.annotation.GraphicsMode
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class Phase3SpacesUiTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `a remembered session detail is shown again only on the computer it came from`() {
        val scene = WiringScene(language = AppLanguage.EN)
        val repo = SpacesRepository(CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate), scene.session)
        val detail = ExternalAgentDetail(
            agent = ExternalAgent(id = "herdr:wsl:t2ct", source = "herdr", machine = "wsl", program = "claude", title = "Fix build", attention = "idle"),
        )

        repo.rememberDetail("c1", "herdr:wsl:t2ct", detail)

        assertEquals(detail, repo.cachedDetail("c1", "herdr:wsl:t2ct"))
        assertNull(repo.cachedDetail("c2", "herdr:wsl:t2ct"))
        assertNull(repo.cachedDetail(null, "herdr:wsl:t2ct"))
    }

    @Test
    fun `SpacesTabScreen displays herdr spaces agy projects and standalone sessions`() {
        val scene = WiringScene(language = AppLanguage.EN)
        val repo = SpacesRepository(CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate), scene.session)
        repo.setSnapshotForTesting(
            SpacesSnapshot(
                spaces = listOf(HerdrSpace(id = "sp-1", machine = "wsl", name = "OpenMausBot", cwd = "/repo")),
                agyProjects = listOf(ExternalAgentProject(id = "proj-1", name = "MobileApp", cwd = "/mobile")),
                agents = listOf(
                    ExternalAgent(id = "a1", source = "herdr", machine = "wsl", program = "claude", title = "Fix build", attention = "blocked", space = "sp-1"),
                    ExternalAgent(id = "a2", source = "agy-desktop", machine = "win32", program = "agy", title = "Review layout", attention = "idle", projectId = "proj-1"),
                    ExternalAgent(id = "a3", source = "codex-standalone", machine = "wsl", program = "codex", title = "Run suite", attention = "idle"),
                ),
                herdrConnected = true,
                agyConnected = true,
                loaded = true,
            ),
        )
        compose.setContent {
            val env = com.openmausbot.companion.ui.CompanionEnvironment(
                session = scene.environment.session,
                permissions = scene.environment.permissions,
                discovery = scene.environment.discovery,
                onboarding = scene.environment.onboarding,
                chatPreferences = scene.environment.chatPreferences,
                camera = scene.environment.camera,
                mic = scene.environment.mic,
                notifications = scene.environment.notifications,
                avatars = scene.environment.avatars,
                voicePreview = scene.environment.voicePreview,
                voiceNotes = scene.environment.voiceNotes,
                dictation = scene.environment.dictation,
                chatDrafts = scene.environment.chatDrafts,
                requestPermissions = scene.environment.requestPermissions,
                openAppSettings = scene.environment.openAppSettings,
                shareTranscript = scene.environment.shareTranscript,
                openCloudDesktop = scene.environment.openCloudDesktop,
                shareInbox = scene.environment.shareInbox,
                alwaysOnEnabled = scene.environment.alwaysOnEnabled,
                onToggleAlwaysOn = scene.environment.onToggleAlwaysOn,
                spacesRepository = repo,
            )
            CompositionLocalProvider(LocalCompanion provides env) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        SpacesTabScreen(onOpenSpace = {}, onOpenSession = {})
                    }
                }
            }
        }
        compose.onNodeWithText("OpenMausBot").assertIsDisplayed()
        compose.onNodeWithText("MobileApp").assertIsDisplayed()
        compose.onNodeWithText("Fix build").assertIsDisplayed()
        compose.onNodeWithText("Run suite").assertIsDisplayed()

        compose.onNodeWithText("Active").assertDoesNotExist()
        compose.onNodeWithText("With sessions").assertDoesNotExist()
    }

    @Test
    fun changesReloadOnReconnect() = reconnectTab(1)

    @Test
    fun filesReloadOnReconnect() = reconnectTab(2)

    private fun reconnectTab(tab: Int) {
        val online = AtomicBoolean()
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (!online.get()) return MockResponse().setResponseCode(503)
                    return MockResponse().setBody(when (request.requestUrl?.encodedPath) {
                        "/api/external-agents/git/changes" -> """{"isRepo":true,"changes":[{"path":"New.kt","group":"workingTree","status":"M"}]}"""
                        "/api/external-agents/fs/tree" -> """{"entries":[{"name":"New.kt","path":"New.kt","isDir":false}]}"""
                        else -> "{}"
                    })
                }
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "retry", name = "Dev", host = "127.0.0.1", port = server.port),
            language = AppLanguage.EN,
            events = { flow { emit(StreamFrame(Frame.Hello("retry:1", false), 1)); awaitCancellation() } },
        )
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { SpaceDetailScreen("sp", "Project", "wsl", "/repo", tab, onBack = {}, onOpenSession = {}) }
                    }
                }
            }
            compose.waitForIdle()
            online.set(true)
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("New.kt").fetchSemanticsNodes().isNotEmpty() }
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }

    @Test
    fun `SpaceDetailScreen loads Changes and Files tabs from backend`() {
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.path.orEmpty()
                    return when {
                        path.startsWith("/api/external-agents/git/changes") -> MockResponse().setBody(
                            """{"isRepo":true,"branch":"feat/ui","changes":[{"path":"app/Home.kt","group":"workingTree","status":"M"}]}""",
                        )
                        path.startsWith("/api/external-agents/fs/tree") -> MockResponse().setBody(
                            """{"cwd":"/repo","path":"","entries":[{"name":"README.md","path":"README.md","isDir":false}]}""",
                        )
                        path.startsWith("/api/external-agents/fs/file") -> MockResponse().setBody(
                            """{"path":"README.md","content":"# OpenMausBot","size":13,"binary":false,"truncated":false}""",
                        )
                        else -> MockResponse().setBody("{}")
                    }
                }
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "p3d", name = "Dev", host = "127.0.0.1", port = server.port),
            fleet = Fleet(emptyList(), emptyList()),
            language = AppLanguage.EN,
            events = { flow { emit(StreamFrame(Frame.Hello("p3d:1", false), 1)); awaitCancellation() } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        SpaceDetailScreen(
                            spaceId = "sp-1",
                            spaceName = "OpenMausBot",
                            machine = "wsl",
                            cwd = "/repo",
                            onBack = {},
                            onOpenSession = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.status.value is com.openmausbot.companion.core.Session.Status.Live }

        compose.onNodeWithText("Changes").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Home.kt").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("feat/ui").assertIsDisplayed()

        compose.onNodeWithText("Files").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("README.md").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("README.md").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("OpenMausBot").fetchSemanticsNodes().size >= 2 }

        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun showsClaudeCompactionAndKeepsStopWithADraft() {
        val resumed = AtomicBoolean()
        val stopped = AtomicBoolean()
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest) = MockResponse().setBody(
                    if (request.path == "/api/external-agents/ext-1/interrupt") {
                        stopped.set(true)
                        """{"ok":true}"""
                    } else if (resumed.get() && request.path == "/api/external-agents/ext-1/screen?after=1") {
                        """{"agent":{"id":"ext-1","source":"herdr","program":"claude","title":"Review","attention":"idle","canSend":true},"steps":[{"index":1,"role":"assistant","content":"Previous reply"},{"index":2,"role":"user","content":"/compact"},{"index":3,"role":"user","content":"Start monitoring"},{"index":4,"role":"assistant","content":"Watching"}]}"""
                    } else {
                        """{"agent":{"id":"ext-1","source":"herdr","program":"claude","title":"Review","attention":"working","statusMessage":"compacting","compacting":"manual","canSend":true,"canInterrupt":true},"steps":[{"index":1,"role":"assistant","content":"Previous reply"}]}"""
                    },
                )
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "compact", name = "Dev", host = "127.0.0.1", port = server.port),
            language = AppLanguage.EN,
            events = { flow { emit(StreamFrame(Frame.Hello("compact:1", false), 1)); awaitCancellation() } },
        )
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { ExternalSessionScreen(agentId = "ext-1", onBack = {}) }
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText("Previous reply").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithContentDescription("Interrupt").assertIsDisplayed()
            compose.onNode(hasSetTextAction()).performTextInput("monitor")
            compose.onNodeWithContentDescription("Send").assertIsDisplayed()
            compose.onNodeWithContentDescription("Interrupt").assertIsDisplayed().performClick()
            compose.waitUntil(5_000) { stopped.get() }
            compose.onNodeWithText("monitor").assertIsDisplayed()
            compose.onNodeWithText("Summarizing earlier messages…").assertIsDisplayed()
            resumed.set(true)
            compose.waitUntil(7_000) { compose.onAllNodesWithText("Watching").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Previous reply").assertIsDisplayed()
            compose.onNodeWithText("/compact").assertIsDisplayed()
            compose.onNodeWithText("Start monitoring").assertIsDisplayed()
            compose.onNodeWithText("Summarizing earlier messages…").assertDoesNotExist()
            compose.onNodeWithContentDescription("Interrupt").assertDoesNotExist()
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }

    @Test
    fun `ExternalSessionScreen folds thinking and tool calls by default, expands to open file, and shows blocked actions`() {
        val sentPaths = CopyOnWriteArrayList<String>()
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val p = request.path.orEmpty()
                    sentPaths += "${request.method} $p"
                    return when {
                        p.startsWith("/api/external-agents/ext-1/screen") -> MockResponse().setBody(
                            """{"agent":{"id":"ext-1","source":"herdr","machine":"wsl","program":"claude","title":"Debug build","attention":"blocked","statusMessage":"Approve command?","cwd":"/repo","canSend":true,"canKeys":true,"canInterrupt":true},"steps":[{"index":1,"role":"assistant","summary":"Run /swarm board (default shortcut alt+s) to open the live board.","content":"Run /swarm board (default shortcut alt+s) to open the live board."},{"index":2,"role":"assistant","summary":"Checked files","thinking":"Need to inspect App.kt","content":"Looking into App.kt","toolCalls":[{"name":"read_file","filePath":"src/App.kt","startLine":42}]},{"index":3,"role":"tool","summary":"{\"messages\":[]}","content":"{\"messages\":[]}"}]}""",
                        )
                        p.startsWith("/api/external-agents/fs/file") -> MockResponse().setBody(
                            """{"path":"src/App.kt","content":"package app\nfun main() {}","size":25,"binary":false,"truncated":false}""",
                        )
                        else -> MockResponse().setBody("""{"ok":true}""")
                    }
                }
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "p3s", name = "Dev", host = "127.0.0.1", port = server.port),
            fleet = Fleet(emptyList(), emptyList()),
            language = AppLanguage.EN,
            events = { flow { emit(StreamFrame(Frame.Hello("p3s:1", false), 1)); awaitCancellation() } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        ExternalSessionScreen(agentId = "ext-1", onBack = {})
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Ctrl+C").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Tab").assertIsDisplayed()
        compose.onNodeWithContentDescription("Stop").assertDoesNotExist()

        compose.onNodeWithText("Screen").performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Ran 1 steps").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Ctrl+C").assertDoesNotExist()

        compose.onNodeWithText("Looking into App.kt").assertIsDisplayed()
        compose.onNodeWithText("Approve command?").assertIsDisplayed()
        assertTrue(compose.onAllNodesWithText("Run /swarm board", substring = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("\"messages\"", substring = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("Need to inspect App.kt").fetchSemanticsNodes().isEmpty())

        compose.onNodeWithText("Ran 1 steps").performClick()
        compose.onNodeWithText("App.kt · L42+").assertIsDisplayed()
        compose.onNodeWithText("Thinking").performClick()
        compose.onNodeWithText("Need to inspect App.kt").assertIsDisplayed()

        compose.onNodeWithText("App.kt · L42+").performClick()
        compose.waitUntil(5_000) { sentPaths.any { it.contains("/api/external-agents/fs/file") } }
        assertTrue(sentPaths.any { it.contains("path=src%2FApp.kt") })

        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    @Config(qualifiers = "w400dp-h890dp-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun aBlockedPromptOpensOnItsScreenWithEveryOptionAndKeyInView() {
        val answers = CopyOnWriteArrayList<String>()
        val rule = "─".repeat(200)
        val options = listOf("Yes, I trust this folder and everything that is in the folders below it", "No, exit")
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (request.path == "/api/external-agents/ext-1/send") answers += request.body.readUtf8()
                    return MockResponse().setBody(
                        if (request.path.orEmpty().startsWith("/api/external-agents/ext-1/screen")) {
                            """{"agent":{"id":"ext-1","source":"herdr","machine":"wsl","program":"claude","title":"OpenMausBot","attention":"blocked","statusMessage":"trust this folder","cwd":"/repo","canSend":true,"canKeys":true,"canInterrupt":true},"screenText":"$rule\n Trust this folder?\n\n ❯ ${options[0]}\n   ${options[1]}\n\n enter to confirm","choices":["${options[0]}","${options[1]}"],"steps":[{"index":1,"role":"assistant","content":"Earlier reply"}]}"""
                        } else """{"ok":true}""",
                    )
                }
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "blocked", name = "Dev", host = "127.0.0.1", port = server.port),
            language = AppLanguage.EN,
            events = { flow { emit(StreamFrame(Frame.Hello("blocked:1", false), 1)); awaitCancellation() } },
        )
        try {
            compose.setContent {
                CompositionLocalProvider(LocalCompanion provides scene.environment) {
                    CompanionTheme(darkTheme = false) {
                        Surface { ExternalSessionScreen(agentId = "ext-1", onBack = {}) }
                    }
                }
            }
            compose.runOnIdle { scene.session.connect() }
            compose.waitUntil(5_000) { compose.onAllNodesWithText(options[1]).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Trust this folder?", substring = true).assertIsDisplayed()
            compose.onNodeWithText("Earlier reply").assertDoesNotExist()
            compose.onNodeWithText("Esc").assertDoesNotExist()
            compose.onNodeWithText("Keys").performClick()
            (options + listOf("Screen", "Cancel", "Esc", "Tab", "Ctrl+C", "↑", "↓", "Enter")).forEach { label ->
                val node = compose.onNodeWithText(label).assertIsDisplayed().fetchSemanticsNode()
                assertEquals(node.size.width, node.boundsInRoot.width.roundToInt(), label)
                assertEquals(node.size.height, node.boundsInRoot.height.roundToInt(), label)
                val layouts = mutableListOf<TextLayoutResult>()
                compose.onNodeWithText(label, useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
                val text = layouts.single()
                assertTrue((0 until text.lineCount).all { text.getLineRight(it) <= text.size.width + 1 }, label)
            }
            compose.onNodeWithContentDescription("Stop").assertDoesNotExist()

            compose.onNodeWithText(options[1]).performClick()
            compose.waitUntil(5_000) { answers.isNotEmpty() }
            assertEquals(listOf("""{"text":"No, exit","force":true}"""), answers.toList())
        } finally {
            scene.session.disconnect()
            server.shutdown()
        }
    }
}
