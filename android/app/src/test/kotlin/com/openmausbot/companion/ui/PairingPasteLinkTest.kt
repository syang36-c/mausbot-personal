package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A phone whose camera is unavailable pairs from the link the computer copies, through the same confirmation a scan opens. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class PairingPasteLinkTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `a pasted pairing link opens the confirmation`() {
        val scene = WiringScene(connection = null, token = null)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) { PairingScreen(onCancel = {}) }
            }
        }
        compose.onNodeWithText("Other ways to connect").performClick()
        compose.onAllNodes(hasSetTextAction())[0].performTextInput("openmausbot://pair?address=10.0.0.1:8810&code=123456")
        compose.onNodeWithText("Continue").performScrollTo().performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Pair with this computer").assertIsDisplayed()
        scene.session.disconnect()
    }

    private fun mount(): WiringScene {
        val scene = WiringScene(connection = null, token = null)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) { PairingScreen(onCancel = {}) }
            }
        }
        return scene
    }

    private fun paste(link: String) {
        compose.onNodeWithText("Other ways to connect").performClick()
        compose.onAllNodes(hasSetTextAction())[0].performTextInput(link)
        compose.onNodeWithText("Continue").performScrollTo().performClick()
        compose.waitForIdle()
    }

    private val e2e = com.openmausbot.companion.core.e2e.b64u(
        """{"v":1,"k":"BJiFmi3bzpQUayMJErl6eqt24mUOvHEUR6uzutPTHfundIgyZxs3bSzUMydGOfgbWdwQshIyzzlMWqxMkNHnmd0"}""".toByteArray(),
    )
    private val token = "omb_pair_" + "A".repeat(43)

    @Test
    fun `an encrypted invitation is described as end to end encrypted`() {
        val scene = mount()
        paste("openmausbot://pair?address=192.168.1.20:8810&token=$token&e2e=$e2e")
        compose.onNodeWithText("end-to-end encrypted", substring = true).assertIsDisplayed()
        scene.session.disconnect()
    }

    @Test
    fun `a relay-only invitation is explained instead of being dialed`() {
        val scene = mount()
        paste("openmausbot://pair?address=relay-only.invalid%3A443&token=$token&e2e=$e2e")
        compose.onNodeWithText("only works through MausBot Relay", substring = true).assertIsDisplayed()
        scene.session.disconnect()
    }
}
