package com.openmausbot.companion.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import kotlin.test.Test
import com.openmausbot.companion.permissions.CompanionPermissions
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The pairing confirmation: what System Back does there, and what is asked of the phone before Pair is tapped. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class PairingFormTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `back at the confirmation returns to the pairing options instead of leaving pairing`() {
        val scene = WiringScene(connection = null, token = null)
        var left = 0
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) { PairingScreen(onCancel = { left += 1 }) }
            }
        }
        compose.runOnIdle { scene.session.receivePairingURL("openmausbot://pair?address=10.0.0.1:8810&code=123456") }
        compose.waitForIdle()
        compose.onNodeWithText("Pair with this computer").assertIsDisplayed()

        compose.runOnIdle { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()

        compose.onNodeWithText("Scan QR Code").assertIsDisplayed()
        assertEquals(0, left, "Back must not leave pairing while a confirmation is open")
        scene.session.disconnect()
    }

    @Test
    fun `a Wi-Fi invite asks for local network access at the confirmation`() {
        val asked = mutableListOf<List<String>>()
        val scene = WiringScene(
            connection = null,
            token = null,
            permissions = CompanionPermissions(sdkInt = 37, granted = { false }),
            requestPermissions = { asked += it.toList() },
        )
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) { PairingScreen(onCancel = {}) }
            }
        }
        compose.runOnIdle { scene.session.receivePairingURL("openmausbot://pair?address=192.168.1.5:8810&code=123456") }
        compose.waitForIdle()

        compose.onNodeWithText("Pair with this computer").assertIsDisplayed()
        assertTrue(asked.any { CompanionPermissions.PERMISSION_ACCESS_LOCAL_NETWORK in it }, "asked: $asked")
        scene.session.disconnect()
    }
}
