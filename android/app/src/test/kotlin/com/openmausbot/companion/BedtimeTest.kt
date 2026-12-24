package com.openmausbot.companion

import android.app.NotificationManager
import android.content.Intent
import android.os.Looper
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.test.core.app.ActivityScenario
import com.openmausbot.companion.core.NotificationFrame
import com.openmausbot.companion.lifecycle.CallForegroundService
import com.openmausbot.companion.lifecycle.SleepHours
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.storage.ChatPreferences
import java.time.Duration
import java.time.Instant
import org.junit.Assert.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-xhdpi")
class BedtimeTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    private val app get() = RuntimeEnvironment.getApplication() as OpenMausApp
    private val realClock = SleepHours.clock

    private fun setTime(beijing: String) {
        val at = Instant.parse("2026-12-24T${beijing}:00+08:00").toEpochMilli()
        SleepHours.clock = { at }
        app.checkSleep()
    }

    @Before
    fun chinese() {
        ChatPreferences(app).setLanguage(AppLanguage.ZH)
        shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    @After
    fun restoreClock() {
        SleepHours.clock = realClock
    }

    private fun shown() = shadowOf(app.getSystemService(NotificationManager::class.java)).allNotifications
        .mapNotNull { it.extras.getCharSequence("android.title")?.toString() }

    private fun notice(kind: String, name: String, routine: Boolean = false) =
        app.notifications.deliver(NotificationFrame(kind, "b", name, "t-$name", name, "body", routine = routine), 1)

    @Test
    fun `at night the app is one page, back leads nowhere else, and morning opens it`() {
        setTime("23:00")
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            compose.onNodeWithText("该睡觉了").assertExists()
            scenario.recreate()
            compose.onNodeWithText("该睡觉了").assertExists()
            setTime("08:00")
            compose.waitForIdle()
            assertEquals(0, compose.onAllNodesWithText("该睡觉了").fetchSemanticsNodes().size)
        }
    }

    @Test
    fun `the hour shuts the app in use and ends the call`() {
        setTime("22:59")
        var ended = 0
        val scope = CoroutineScope(Dispatchers.Main.immediate)
        scope.launch { CallForegroundService.endCallRequests.collect { ended++ } }
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitForIdle()
            assertEquals(0, compose.onAllNodesWithText("该睡觉了").fetchSemanticsNodes().size)
            assertEquals(0, ended)
            // Only the clock moves: the app notices by itself.
            val night = Instant.parse("2026-12-24T23:00:00+08:00").toEpochMilli()
            SleepHours.clock = { night }
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(30))
            compose.onNodeWithText("该睡觉了").assertExists()
            assertTrue(ended > 0)
        }
        scope.cancel()
    }

    @Test
    fun `a call asked for at night does not start in the morning`() {
        setTime("23:30")
        val call = Intent(app, MainActivity::class.java).setAction(MainActivity.ACTION_CALL_CHIEF_OF_STAFF)
        ActivityScenario.launch<MainActivity>(call).use { scenario ->
            scenario.onActivity { activity ->
                val saved = android.os.Bundle()
                activity.javaClass.getDeclaredMethod("onSaveInstanceState", android.os.Bundle::class.java).apply { isAccessible = true }.invoke(activity, saved)
                assertEquals(false, saved.getBoolean("openmaus.pendingChiefCall"))
            }
        }
    }

    @Test
    fun `at night only the reminders the person set come through`() {
        setTime("02:00")
        notice("done", "回复")
        notice("approval", "审批")
        notice("reminder", "报告", routine = true)
        notice("reminder", "闹钟")
        assertEquals(listOf("闹钟"), shown().map { it.filter { c -> c.code in 0x4e00..0x9fff } })
        setTime("08:00")
        notice("approval", "早上")
        assertEquals(2, shown().size)
    }

    @Test
    fun `ten minutes before, the app in use says so once`() {
        fun warnings() = shown().count { it == "快到睡觉时间了" }
        val process = ProcessLifecycleOwner.get().lifecycle as LifecycleRegistry
        setTime("22:50")
        assertEquals("not in use, so nothing to finish", 0, warnings())
        process.handleLifecycleEvent(Lifecycle.Event.ON_START)
        try {
            assertEquals(1, warnings())
            app.getSystemService(NotificationManager::class.java).cancelAll()
            process.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
            process.handleLifecycleEvent(Lifecycle.Event.ON_START)
            assertEquals("said once a night", 0, warnings())
        } finally {
            process.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        }
    }
}
