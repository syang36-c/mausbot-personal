package com.openmausbot.companion.connector

import android.content.SharedPreferences
import com.openmausbot.companion.storage.ConnectorToolKind
import com.openmausbot.companion.storage.DeviceConnectorPreferences
import java.lang.reflect.Proxy
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.assertEquals

class DeviceNotificationBufferTest {
    private val notifications = ConnectorToolKind.NOTIFICATIONS
    private val buffer = DeviceNotificationBuffer.shared

    @AfterTest
    fun clearBuffer() = buffer.clear()

    private fun preferences(): DeviceConnectorPreferences {
        val values = mutableMapOf<String, Boolean>()
        val prefs = Proxy.newProxyInstance(
            javaClass.classLoader,
            arrayOf(SharedPreferences::class.java, SharedPreferences.Editor::class.java),
        ) { proxy, method, args ->
            when (method.name) {
                "getBoolean" -> values[args[0]] ?: args[1]
                "edit" -> proxy
                "putBoolean" -> {
                    values[args[0] as String] = args[1] as Boolean
                    proxy
                }
                "commit" -> saveSucceeds
                else -> error(method.name)
            }
        }
        return DeviceConnectorPreferences(prefs as SharedPreferences)
    }

    private var saveSucceeds = true

    @Test
    fun disabledIntervalNeverCollectsContent() {
        val prefs = preferences()
        val parsed = mutableListOf<String>()
        fun post(text: String) {
            prefs.recordNotification {
                parsed.add(text)
                BufferedNotification("pkg", null, text, System.currentTimeMillis())
            }
        }
        post("default")
        assertTrue(parsed.isEmpty())
        assertTrue(prefs.setEnabled(notifications, true))
        post("A")
        assertEquals("A", buffer.recent().single().text)
        assertTrue(prefs.setEnabled(notifications, false))
        assertTrue(buffer.recent().isEmpty())
        post("B")
        assertTrue(prefs.setEnabled(notifications, true))
        post("C")
        assertEquals(listOf("A", "C"), parsed)
        assertEquals("C", buffer.recent().single().text)
    }

    @Test
    fun failedDisablePreservesEnabledState() {
        val prefs = preferences()
        assertTrue(prefs.setEnabled(notifications, true))
        prefs.recordNotification { BufferedNotification("pkg", null, "A", System.currentTimeMillis()) }
        saveSucceeds = false
        assertFalse(prefs.setEnabled(notifications, false))
        assertTrue(prefs.isEnabled(notifications))
        saveSucceeds = true
        assertTrue(prefs.setEnabled(ConnectorToolKind.CALENDAR, true))
        assertTrue(prefs.isEnabled(notifications))
        assertEquals("A", buffer.recent().single().text)
    }

    @Test
    fun `evicts oldest entries when maxEntries is exceeded`() {
        var now = 1_000L
        val buffer = DeviceNotificationBuffer(
            maxEntries = 3,
            retentionMs = 60_000L,
            nowMs = { now },
        )

        repeat(5) { idx ->
            now += 10L
            buffer.record(
                BufferedNotification(
                    packageName = "pkg.$idx",
                    title = "t$idx",
                    text = "b$idx",
                    postedAtMs = now,
                ),
            )
        }

        val recent = buffer.recent(limit = 10)
        assertEquals(listOf("pkg.4", "pkg.3", "pkg.2"), recent.map { it.packageName })
    }

    @Test
    fun `evicts entries older than retentionMs`() {
        var now = 10_000L
        val buffer = DeviceNotificationBuffer(
            maxEntries = 10,
            retentionMs = 5_000L,
            nowMs = { now },
        )

        buffer.record(BufferedNotification("pkg.old", "old", "body", postedAtMs = 4_000L))
        buffer.record(BufferedNotification("pkg.fresh", "fresh", "body", postedAtMs = 8_000L))

        val recent = buffer.recent(limit = 10)
        assertEquals(listOf("pkg.fresh"), recent.map { it.packageName })

        now = 20_000L
        assertEquals(emptyList(), buffer.recent(limit = 10))
    }

    @Test
    fun `filters by sinceMs and limit`() {
        val now = 10_000L
        val buffer = DeviceNotificationBuffer(
            maxEntries = 10,
            retentionMs = 60_000L,
            nowMs = { now },
        )

        buffer.record(BufferedNotification("pkg.1", "1", "a", postedAtMs = 1_000L))
        buffer.record(BufferedNotification("pkg.2", "2", "b", postedAtMs = 2_000L))
        buffer.record(BufferedNotification("pkg.3", "3", "c", postedAtMs = 3_000L))
        buffer.record(BufferedNotification("pkg.4", "4", "d", postedAtMs = 4_000L))

        val sinceFiltered = buffer.recent(limit = 10, sinceMs = 2_500L)
        assertEquals(listOf("pkg.4", "pkg.3"), sinceFiltered.map { it.packageName })

        val limited = buffer.recent(limit = 2, sinceMs = 1_000L)
        assertEquals(listOf("pkg.4", "pkg.3"), limited.map { it.packageName })
    }
}
