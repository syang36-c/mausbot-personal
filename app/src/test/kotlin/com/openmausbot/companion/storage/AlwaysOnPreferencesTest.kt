package com.openmausbot.companion.storage

import android.content.Context
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The always-on switch is on when the key has never been written. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlwaysOnPreferencesTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun prefs(name: String) =
        context.getSharedPreferences(name, Context.MODE_PRIVATE)

    @Test
    fun missingKeyStartsOnAndAnExplicitFalseStaysOff() {
        val unset = AlwaysOnPreferences(prefs("always-on-unset"))
        assertTrue(unset.enabled.value)

        val store = prefs("always-on-off")
        assertTrue(store.edit().putBoolean(AlwaysOnPreferences.KEY_ENABLED, false).commit())
        val disabled = AlwaysOnPreferences(store)
        assertFalse(disabled.enabled.value)

        assertTrue(disabled.setEnabled(true))
        assertTrue(AlwaysOnPreferences(store).enabled.value)
        assertTrue(disabled.setEnabled(false))
        assertFalse(AlwaysOnPreferences(store).enabled.value)
    }

    @Test
    fun batteryExemptionIsAskedOnceWhileTheServiceStaysEnabled() {
        val store = prefs("always-on-battery")
        val preferences = AlwaysOnPreferences(store)
        assertTrue(preferences.shouldAskBatteryExemption(alreadyExempt = false))
        assertFalse(preferences.shouldAskBatteryExemption(alreadyExempt = true))
        assertTrue(preferences.markBatteryExemptionAsked())
        assertFalse(preferences.shouldAskBatteryExemption(alreadyExempt = false))
        assertTrue(preferences.enabled.value, "a denied exemption must not turn the service off")

        val off = prefs("always-on-battery-off")
        assertTrue(off.edit().putBoolean(AlwaysOnPreferences.KEY_ENABLED, false).commit())
        assertFalse(AlwaysOnPreferences(off).shouldAskBatteryExemption(alreadyExempt = false))
        assertEquals(false, store.getBoolean("not-a-key", false))
    }
}
