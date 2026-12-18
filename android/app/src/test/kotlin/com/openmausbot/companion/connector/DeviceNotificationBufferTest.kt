package com.openmausbot.companion.connector

import kotlin.test.Test
import kotlin.test.assertEquals

class DeviceNotificationBufferTest {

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
