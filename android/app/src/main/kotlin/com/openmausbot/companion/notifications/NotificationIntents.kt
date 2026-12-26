package com.openmausbot.companion.notifications

import android.content.Intent
import android.net.Uri
import com.openmausbot.companion.MainActivity
import com.openmausbot.companion.core.NotificationFrame
import com.openmausbot.companion.core.NotificationTarget
import com.openmausbot.companion.core.ReminderRef

/**
 * Where a notification tap leads: a terminal, or the bot and thread of a chat.
 * Of those two ids both are required; a partial extra is not a destination.
 */
fun Intent.notificationTarget(): NotificationTarget? =
    getStringExtra(LocalNotificationPoster.EXTRA_AGENT_ID)?.let(NotificationTarget::Terminal) ?: NotificationTarget.from(
        getStringExtra(LocalNotificationPoster.EXTRA_BOT_ID),
        getStringExtra(LocalNotificationPoster.EXTRA_THREAD_ID),
    )

/**
 * Filterable identity for notification content Intents.
 *
 * PendingIntent equality uses request code plus Intent.filterEquals fields
 * (action, data, type, package, component, categories) — **extras do not
 * participate**. Putting `botId` and `threadId` only in extras lets two
 * notifications for the same room thread, or two thread ids whose
 * `String.hashCode()` collide, share one PendingIntent and overwrite each
 * other's target under `FLAG_UPDATE_CURRENT`.
 *
 * The data URI below is the unambiguous discriminator; it is never hashed.
 */
object NotificationIntents {
    const val ACTION_OPEN = "com.openmausbot.companion.OPEN_NOTIFICATION"

    /**
     * Stable, unhashed identity string for [android.content.Intent.setData].
     * Distinct for every `(botId, threadId)` pair — including UUID strings
     * that collide under 32-bit [String.hashCode].
     */
    fun contentIdentity(botId: String, threadId: String): String =
        "openmaus://notification/${encode(botId)}/${encode(threadId)}"

    fun contentUri(botId: String, threadId: String): Uri =
        Uri.parse(contentIdentity(botId, threadId))

    fun contentIntent(
        packageContext: android.content.Context,
        notification: NotificationFrame,
    ): Intent = Intent(packageContext, MainActivity::class.java).apply {
        action = ACTION_OPEN
        data = contentUri(notification.botId, notification.threadId)
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra(LocalNotificationPoster.EXTRA_THREAD_ID, notification.threadId)
        putExtra(LocalNotificationPoster.EXTRA_BOT_ID, notification.botId)
        putExtra(LocalNotificationPoster.EXTRA_KIND, notification.kind)
    }

    fun terminalIntent(packageContext: android.content.Context, agentId: String): Intent =
        Intent(packageContext, MainActivity::class.java).apply {
            action = ACTION_OPEN
            data = Uri.parse("openmaus://terminal/${encode(agentId)}")
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(LocalNotificationPoster.EXTRA_AGENT_ID, agentId)
        }

    /** A reminder's button: done, or once more in [snoozeMinutes]. */
    fun reminderIntent(packageContext: android.content.Context, reminder: ReminderRef, snoozeMinutes: Int?): Intent =
        Intent(packageContext, ReminderActionReceiver::class.java).apply {
            data = Uri.parse("openmaus://reminder/${encode(reminder.ringId)}/${reminder.attempt}/${snoozeMinutes ?: "done"}")
            putExtra(EXTRA_TODO_ID, reminder.todoId)
            putExtra(EXTRA_RING_ID, reminder.ringId)
            putExtra(EXTRA_ATTEMPT, reminder.attempt)
            snoozeMinutes?.let { putExtra(EXTRA_SNOOZE, it) }
        }

    const val EXTRA_TODO_ID = "openmaus.todoId"
    const val EXTRA_RING_ID = "openmaus.ringId"
    const val EXTRA_ATTEMPT = "openmaus.attempt"
    const val EXTRA_SNOOZE = "openmaus.snooze"

    /** Android's URI encoder is available throughout this app's API range. */
    private fun encode(value: String): String = Uri.encode(value)
}
