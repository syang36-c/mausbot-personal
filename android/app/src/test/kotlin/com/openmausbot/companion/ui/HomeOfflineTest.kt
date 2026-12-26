package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.ui.home.HomeShell
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.flow
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** With the computer unreachable, the home tabs say so: the strip clears the controls and empty tabs stop saying "loading". */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class HomeOfflineTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun bannerAbove(tab: HomeTab, firstControl: String) {
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse =
                    MockResponse().setHeader("Content-Type", "application/json").setBody("""{"rows":[]}""")
            }
            start()
        }
        val scout = bot(id = "b1", name = "Scout").copy(chiefOfStaff = true)
        val scene = WiringScene(
            connection = Connection(id = "banner", name = "Dev Mac", host = "127.0.0.1", port = server.port),
            fleet = Fleet(bots = listOf(scout), groups = emptyList()),
            language = AppLanguage.EN,
            // The first stream hydrates the roster and then drops; every later one fails at once.
            events = { n ->
                flow {
                    if (n == 1) emit(StreamFrame(Frame.Hello(cursor = "b:1", resumed = false), seq = 1))
                    throw APIError.Status(522)
                }
            },
        )
        var active by mutableStateOf(tab)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface {
                        val state by scene.session.state.collectAsState()
                        if (state.bot(scout.id) != null) {
                            HomeShell(navigator = CompanionNavigator(), activeTab = active, onSelectTab = { active = it })
                        }
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { compose.onAllNodesWithContentDescription("Reconnect").fetchSemanticsNodes().isNotEmpty() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText(firstControl).fetchSemanticsNodes().isNotEmpty() }

        val banner = compose.onNodeWithContentDescription("Reconnect").getBoundsInRoot()
        val control = compose.onNodeWithText(firstControl).getBoundsInRoot()
        assertTrue(banner.bottom <= control.top, "banner $banner covers $firstControl $control")
        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun `inbox list clears the banner`() = bannerAbove(HomeTab.INBOX, "Nothing is waiting for you")

    @Test
    fun `chats list clears the banner`() = bannerAbove(HomeTab.CHATS, "Scout")

    private fun offlineWithoutRoster(tab: HomeTab, expected: String) {
        val server = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = MockResponse().setResponseCode(503)
            }
            start()
        }
        val scene = WiringScene(
            connection = Connection(id = "offline", name = "Dev Mac", host = "127.0.0.1", port = server.port),
            language = AppLanguage.EN,
            events = { flow { throw APIError.Status(522) } },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    Surface { HomeShell(navigator = CompanionNavigator(), activeTab = tab, onSelectTab = {}) }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText(expected).fetchSemanticsNodes().isNotEmpty() }
        scene.session.disconnect()
        server.shutdown()
    }

    @Test
    fun `an empty inbox says it cannot load while the computer is unreachable`() =
        offlineWithoutRoster(HomeTab.INBOX, "Can't load the inbox. It loads again once your computer is reachable.")
}
