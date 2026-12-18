package com.openmausbot.companion.connector

import kotlinx.serialization.Serializable

@Serializable
data class BufferedNotification(
    val packageName: String,
    val title: String?,
    val text: String?,
    val postedAtMs: Long,
)

/**
 * Thread-safe bounded in-memory ring buffer for recent system notifications.
 * Enforces both a maximum entry count and a maximum retention window.
 * Never logs notification contents.
 */
class DeviceNotificationBuffer(
    private val maxEntries: Int = 50,
    private val retentionMs: Long = 24 * 60 * 60 * 1000L,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private val lock = Any()
    private val entries = ArrayDeque<BufferedNotification>()

    fun record(entry: BufferedNotification) {
        synchronized(lock) {
            pruneExpiredLocked(nowMs())
            entries.addLast(entry)
            while (entries.size > maxEntries) {
                entries.removeFirst()
            }
        }
    }

    fun recent(limit: Int = 20, sinceMs: Long? = null): List<BufferedNotification> {
        val clampedLimit = limit.coerceIn(0, maxEntries)
        if (clampedLimit == 0) return emptyList()
        synchronized(lock) {
            pruneExpiredLocked(nowMs())
            return entries
                .asReversed()
                .asSequence()
                .filter { entry -> sinceMs == null || entry.postedAtMs >= sinceMs }
                .take(clampedLimit)
                .toList()
        }
    }

    fun clear() {
        synchronized(lock) {
            entries.clear()
        }
    }

    private fun pruneExpiredLocked(currentMs: Long) {
        val cutoff = currentMs - retentionMs
        while (entries.isNotEmpty() && entries.first().postedAtMs < cutoff) {
            entries.removeFirst()
        }
    }

    companion object {
        val shared = DeviceNotificationBuffer()
    }
}
