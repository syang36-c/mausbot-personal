package com.openmausbot.companion.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A room feed row's waiting/unread dot is color only, so TalkBack needs the state on the row itself. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RoomFeedStateSemanticsTest {

    @get:Rule
    val compose = createComposeRule()

    private fun stateOf(task: BotTask): String? {
        compose.setContent {
            CompanionTheme(darkTheme = false) {
                RoomFeedThreadCard(RoomFeedItem("t1", task, null, 1.0), emptyMap(), UiLanguage.EN) {}
            }
        }
        return compose.onRoot().fetchSemanticsNode().children.first().config.getOrNull(SemanticsProperties.StateDescription)
    }

    @Test
    fun `waiting row announces waiting on you ahead of unread`() {
        assertEquals("Waiting on you", stateOf(BotTask("t1", "T", activity = "waiting-on-you", unread = true)))
    }

    @Test
    fun `unread row announces unread`() {
        assertEquals("Unread", stateOf(BotTask("t1", "T", unread = true)))
    }

    @Test
    fun `quiet row announces no state`() {
        assertEquals(null, stateOf(BotTask("t1", "T")))
    }
}
