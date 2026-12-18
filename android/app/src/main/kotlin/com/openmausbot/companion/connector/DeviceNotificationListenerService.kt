package com.openmausbot.companion.connector

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Listens for posted system notifications when the user grants notification access
 * and buffers them in memory for `android_notifications_recent`.
 * Never logs notification titles, bodies, or package details.
 */
class DeviceNotificationListenerService : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val statusBarNotification = sbn ?: return
        val sourcePackage = statusBarNotification.packageName ?: return
        if (sourcePackage == packageName) return

        val extras = statusBarNotification.notification?.extras
        val title = extras?.getCharSequence(Notification.EXTRA_TITLE)
            ?.toString()
            ?.takeIf { it.isNotBlank() }
        val text = (extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras?.getCharSequence(Notification.EXTRA_TEXT))
            ?.toString()
            ?.takeIf { it.isNotBlank() }
        val postedAtMs = statusBarNotification.postTime
            .takeIf { it > 0L }
            ?: System.currentTimeMillis()

        DeviceNotificationBuffer.shared.record(
            BufferedNotification(
                packageName = sourcePackage,
                title = title,
                text = text,
                postedAtMs = postedAtMs,
            ),
        )
    }
}
