package com.openmausbot.companion.notifications

import com.openmausbot.companion.core.NotificationFrame

/**
 * Pure mapping from companion notify frames to Android channel + dedupe id.
 * JVM-testable; [LocalNotificationPoster] is the Android glue.
 */
object NotificationMapping {
    const val CHANNEL_BLOCKING = "approval_question"
    /**
     * A new channel id, not "done": Android locks a channel's importance the
     * moment it is first created on a device — an app can never raise it later,
     * only the user can, in system Settings. "done" already exists at DEFAULT
     * importance on every phone with an older build installed, so making bot
     * replies pop up like a normal message (Kate's ask, 2026-09-08) requires a
     * fresh channel id rather than reconfiguring this one.
     */
    const val CHANNEL_DONE = "bot_messages"
    const val CHANNEL_ROUTINE_FAILED = "routine_failed"

    fun channelId(notification: NotificationFrame): String = when {
        notification.isBlocking -> CHANNEL_BLOCKING
        notification.kind == "routine-failed" -> CHANNEL_ROUTINE_FAILED
        else -> CHANNEL_DONE
    }

    /** Matches iOS: `openmaus.{threadId}.{seq}` (title fallback when seq is null). */
    fun dedupeId(notification: NotificationFrame, sequence: Int?): String {
        // The same ring sent again is the same reminder sounding once more.
        notification.ringId?.let { return "openmaus.reminder.$it" }
        val suffix = sequence?.toString() ?: notification.title
        return "openmaus.${notification.threadId}.$suffix"
    }

    fun isHighImportance(notification: NotificationFrame): Boolean = notification.isBlocking || notification.kind == "reminder"

    /** Whether it still comes through at night. */
    fun wakes(notification: NotificationFrame): Boolean = notification.kind == "reminder"

    /** The id a `notifications.read` takes this notification down by: for a reminder the ring it sounds for, since only handling it ends it. */
    fun readableId(notification: NotificationFrame): String? =
        if (notification.kind == "reminder") notification.ringId else notification.id

    /**
     * Shade title: the bot's name only. The server's sentence-style `title`
     * ("X finished", "needs approval") stays out of the title slot; it
     * remains reachable via [dedupeId]'s seq-null fallback.
     */
    fun displayTitle(notification: NotificationFrame): String = when {
        notification.botName.isNotBlank() -> notification.botName
        notification.title.isNotBlank() -> notification.title
        else -> notification.botId
    }
}
