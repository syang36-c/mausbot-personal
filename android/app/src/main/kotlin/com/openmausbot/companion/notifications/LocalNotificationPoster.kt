package com.openmausbot.companion.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import com.openmausbot.companion.R
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.NotificationFrame
import com.openmausbot.companion.core.NotificationSink
import com.openmausbot.companion.lifecycle.SleepHours
import com.openmausbot.companion.storage.ChatPreferences

/**
 * Local-only notifications from live/replayed notify frames. No FCM.
 * PendingIntent carries both `botId` and `threadId` — the same pair iOS puts
 * in `userInfo` — so a tap opens the exact task (the one allowed quality
 * delta vs iOS, which only presents the banner).
 */
class LocalNotificationPoster(
    context: Context,
) : NotificationSink {
    private val appContext = context.applicationContext
    private val manager = NotificationManagerCompat.from(appContext)
    private val attempts = appContext.getSharedPreferences("reminder-attempts", Context.MODE_PRIVATE)

    init {
        ensureChannels()
    }

    override fun deliver(notification: NotificationFrame, sequence: Int?) {
        if (!canPost()) return
        if (SleepHours.phase() == SleepHours.Phase.ASLEEP && !NotificationMapping.wakes(notification)) return
        val reminder = notification.reminder
        if (reminder != null && attempts.getInt(reminder.ringId, -1) >= reminder.attempt) return
        val channelId = NotificationMapping.channelId(notification)
        // Identity lives in Intent data (botId + threadId), not a hashed
        // requestCode — extras alone cannot distinguish PendingIntents.
        val intent = NotificationIntents.contentIntent(appContext, notification)
        val pending = PendingIntent.getActivity(
            appContext,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        // The shade is SystemUI's window, so the app's reading-direction policy
        // has to travel inside the string. See NotificationText.
        val title = NotificationText.anchored(NotificationMapping.displayTitle(notification))
        val body = NotificationText.anchored(notification.body)
        val lang = ChatPreferences(appContext).language.value.ui
        val publicNotification = NotificationCompat.Builder(appContext, channelId)
            .setSmallIcon(R.drawable.ic_maus_mark)
            .setContentTitle("OpenMausBot")
            .setContentText(
                if (notification.isBlocking) {
                    lang.pick(en = "Action required", zh = "需要你处理")
                } else {
                    lang.pick(en = "New message", zh = "新消息")
                },
            )
            .setAutoCancel(true)
            .build()
        val builder = NotificationCompat.Builder(appContext, channelId)
            // The app's own mark, monochrome as the status bar requires.
            .setSmallIcon(R.drawable.ic_maus_mark)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setNumber(lastBadge)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification)
            .setPriority(
                if (NotificationMapping.isHighImportance(notification)) {
                    NotificationCompat.PRIORITY_HIGH
                } else {
                    NotificationCompat.PRIORITY_DEFAULT
                },
            )
            .setCategory(
                when {
                    notification.isBlocking -> NotificationCompat.CATEGORY_ALARM
                    notification.kind == "reminder" -> NotificationCompat.CATEGORY_REMINDER
                    else -> NotificationCompat.CATEGORY_STATUS
                },
            )
        NotificationMapping.readableId(notification)?.let { builder.addExtras(Bundle().apply { putString(EXTRA_NOTIFICATION_ID, it) }) }
        if (reminder != null) {
            fun button(label: String, snoozeMinutes: Int?) = builder.addAction(
                0,
                label,
                PendingIntent.getBroadcast(
                    appContext,
                    0,
                    NotificationIntents.reminderIntent(appContext, reminder, snoozeMinutes),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                ),
            )
            button(lang.pick(en = "Done", zh = "完成"), null)
            button(lang.pick(en = "In 10 minutes", zh = "10 分钟后"), 10)
        }
        try {
            manager.notify(NotificationMapping.dedupeId(notification, sequence), 0, builder.build())
            if (reminder != null) attempts.edit { putInt(reminder.ringId, reminder.attempt) }
        } catch (_: SecurityException) {
            // Permission can be revoked between canPost() and notify(). A missed
            // local banner is safer than crashing the live companion session.
        }
    }

    override fun terminalWaits(waits: Frame.TerminalWaits) {
        if (!canPost() || SleepHours.phase() == SleepHours.Phase.ASLEEP) return
        val lang = ChatPreferences(appContext).language.value.ui
        val text = lang.pick(en = "Stopped and waiting for your answer", zh = "停下来了，等你回答")
        val notification = NotificationCompat.Builder(appContext, NotificationMapping.CHANNEL_BLOCKING)
            .setSmallIcon(R.drawable.ic_maus_mark)
            .setContentTitle(NotificationText.anchored(waits.title))
            .setContentText(text)
            .setContentIntent(
                PendingIntent.getActivity(
                    appContext,
                    0,
                    NotificationIntents.terminalIntent(appContext, waits.agentId),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                ),
            )
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                NotificationCompat.Builder(appContext, NotificationMapping.CHANNEL_BLOCKING)
                    .setSmallIcon(R.drawable.ic_maus_mark)
                    .setContentTitle("OpenMausBot")
                    .setContentText(text)
                    .build(),
            )
            .addExtras(Bundle().apply { putString(EXTRA_NOTIFICATION_ID, waits.id) })
            .build()
        try {
            manager.notify("openmaus.terminal.${waits.agentId}", 0, notification)
        } catch (_: SecurityException) {
            // The permission can go between canPost() and notify().
        }
    }

    /** Shown over the app in use shortly before bedtime shuts it. */
    fun warnOfBedtime() {
        if (!canPost()) return
        val lang = ChatPreferences(appContext).language.value.ui
        val notification = NotificationCompat.Builder(appContext, NotificationMapping.CHANNEL_DONE)
            .setSmallIcon(R.drawable.ic_maus_mark)
            .setContentTitle(lang.pick(en = "Almost bedtime", zh = "快到睡觉时间了"))
            .setContentText(lang.pick(en = "MausBot closes at 23:00. Finish up.", zh = "MausBot 23:00 准时锁上，抓紧收尾。"))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setTimeoutAfter(SleepHours.untilNextPhase())
            .build()
        try {
            manager.notify(TAG_BEDTIME, 0, notification)
        } catch (_: SecurityException) {
            // The permission can go between canPost() and notify().
        }
    }

    override fun dismiss(ids: List<String>) {
        attempts.edit { ids.forEach(::remove) }
        for (shown in manager.activeNotifications) {
            if (shown.notification.extras.getString(EXTRA_NOTIFICATION_ID) in ids) manager.cancel(shown.tag, shown.id)
        }
    }

    override fun setBadge(count: Int) {
        // No universal launcher-badge API without a posted notification. Unread
        // count is attached via setNumber on real notify posts; badge-only updates
        // are a no-op so we never leave a phantom notification in the shade.
        lastBadge = maxOf(0, count)
    }

    @Volatile
    var lastBadge: Int = 0
        private set

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val system = appContext.getSystemService(NotificationManager::class.java) ?: return

        // Re-creating a channel that already exists is supposed to be a no-op
        // for anything but name/description, but a plain process restart on
        // Kate's S26+ (2026-09-09) reset a custom sound she had picked for
        // `bot_messages` — the channel's own mUserLockedFields showed
        // visibility+lights locked but *not* sound, so this call's freshly
        // built (soundless) NotificationChannel object was silently winning.
        // Only ever create each channel once; leave an existing one alone,
        // full stop, so nothing this call passes can clobber a real pick.
        if (system.getNotificationChannel(NotificationMapping.CHANNEL_BLOCKING) == null) {
            system.createNotificationChannel(
                NotificationChannel(
                    NotificationMapping.CHANNEL_BLOCKING,
                    appContext.getString(R.string.notification_channel_blocking),
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = appContext.getString(R.string.notification_channel_blocking_desc)
                },
            )
        }

        if (system.getNotificationChannel(NotificationMapping.CHANNEL_DONE) == null) {
            // The legacy channel could only ever be at DEFAULT or something the
            // user explicitly lowered it to in system settings (Android caps a
            // channel at what the app first declared, so DEFAULT is the
            // ceiling). A lower importance is therefore a deliberate mute, not
            // a default — starting fresh at HIGH would silently override that
            // choice. Carry it forward; only a fresh install or an untouched
            // legacy channel gets the HIGH bump Kate asked for. This whole
            // branch only runs the one time `bot_messages` doesn't exist yet,
            // so it can't re-fire on every launch and re-decide anything.
            val legacyDone = system.getNotificationChannel(LEGACY_CHANNEL_DONE)
            val doneImportance = if (legacyDone != null &&
                legacyDone.importance < NotificationManager.IMPORTANCE_DEFAULT
            ) {
                legacyDone.importance
            } else {
                // HIGH so this pops up (heads-up banner + lock screen) with sound,
                // the way a normal messaging app does — DEFAULT only shows quietly
                // in the shade. Kate's ask (2026-09-08): every bot message, not just
                // approvals, should read as "interesting app noise" rather than sit
                // unnoticed until she happens to pull the shade down.
                NotificationManager.IMPORTANCE_HIGH
            }
            system.createNotificationChannel(
                NotificationChannel(
                    NotificationMapping.CHANNEL_DONE,
                    appContext.getString(R.string.notification_channel_done),
                    doneImportance,
                ).apply {
                    description = appContext.getString(R.string.notification_channel_done_desc)
                    // Importance isn't the only thing a person can customize on a
                    // channel — a picked sound, an intentionally silent one
                    // (sound=null), vibration, and lock-screen visibility all
                    // deserve the same carry-forward as importance above: copy
                    // them straight off the legacy channel rather than letting
                    // this constructor's plain defaults silently win. A fresh
                    // install has no legacy channel, so this is a no-op there.
                    if (legacyDone != null) {
                        setSound(legacyDone.sound, legacyDone.audioAttributes)
                        enableVibration(legacyDone.shouldVibrate())
                        vibrationPattern = legacyDone.vibrationPattern
                        lockscreenVisibility = legacyDone.lockscreenVisibility
                    }
                },
            )
        }
        // The old channel this replaced. Deleting it (rather than leaving it
        // orphaned) keeps Settings -> App notifications from showing a dead
        // "Finished work" entry alongside the new one; harmless no-op once
        // it's already gone.
        system.deleteNotificationChannel(LEGACY_CHANNEL_DONE)

        if (system.getNotificationChannel(NotificationMapping.CHANNEL_ROUTINE_FAILED) == null) {
            system.createNotificationChannel(
                NotificationChannel(
                    NotificationMapping.CHANNEL_ROUTINE_FAILED,
                    appContext.getString(R.string.notification_channel_routine),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply {
                    description = appContext.getString(R.string.notification_channel_routine_desc)
                },
            )
        }
    }

    /** True when the platform will accept a notification post right now. */
    fun canPost(): Boolean {
        if (!manager.areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT < 33) return true
        return ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    /** True when a runtime POST_NOTIFICATIONS request is still required. */
    fun needsNotificationPermission(): Boolean =
        Build.VERSION.SDK_INT >= 33 && !canPost()

    companion object {
        const val EXTRA_THREAD_ID = "openmaus.threadId"
        const val EXTRA_BOT_ID = "openmaus.botId"
        const val EXTRA_AGENT_ID = "openmaus.agentId"
        const val EXTRA_KIND = "openmaus.kind"
        private const val TAG_BEDTIME = "openmaus.bedtime"
        private const val EXTRA_NOTIFICATION_ID = "openmaus.notificationId"

        /** Permission string for the UI pass's launcher contract. */
        const val POST_NOTIFICATIONS_PERMISSION = Manifest.permission.POST_NOTIFICATIONS

        /** The channel id [NotificationMapping.CHANNEL_DONE] replaced. See its kdoc. */
        private const val LEGACY_CHANNEL_DONE = "done"
    }
}
