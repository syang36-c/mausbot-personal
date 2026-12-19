package com.openmausbot.companion.lifecycle

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.openmausbot.companion.MainActivity
import com.openmausbot.companion.OpenMausApp
import com.openmausbot.companion.R
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.storage.ChatPreferences
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * The opt-in counterpart to [SessionLingerService]: instead of a short window
 * after the app leaves the screen, this holds the process out of the `cached`
 * class indefinitely, so a notify frame that arrives with the app fully closed
 * still reaches [com.openmausbot.companion.notifications.LocalNotificationPoster].
 *
 * Deliberately a real foreground service — `startForeground` with a visible,
 * silent, ongoing notification — because that is the one supported way to ask
 * Android for a background process that outlives [SessionLingerController]'s
 * 25-second grace window. The persistent notification is the cost of that; it
 * is not a bug to hide.
 *
 * `stopWithTask="false"` in the manifest is load-bearing: the whole point is
 * surviving the user swiping the app away, which is the opposite of
 * [SessionLingerService]'s `stopWithTask="true"`.
 *
 * `START_STICKY`: if the OS still kills this under memory pressure despite the
 * foreground grant, it restarts with a null Intent and `onStartCommand` runs
 * the same setup again — connect() is idempotent (`Session.kt` only opens a
 * stream when `client == null || streamJob == null`), so a restart is a no-op
 * beyond re-asserting the flag and the notification.
 */
class AlwaysOnConnectionService : Service() {
    private var statusJob: Job? = null
    private var downSince: Long? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as OpenMausApp
        val notification = buildNotification(app.session.status.value)
        val started = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }.isSuccess
        if (!started) {
            stopSelf()
            return START_NOT_STICKY
        }
        AlwaysOnConnectionState.active = true
        if (statusJob == null) {
            statusJob = app.appScope.launch {
                app.session.status.collect { status ->
                    getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, buildNotification(status))
                }
            }
        }
        // Closes the race where the toggle turns this on and the app
        // backgrounds before this callback runs: SessionLingerController may
        // already have opened its own 25s window, whose timer would otherwise
        // disconnect the session this service now depends on staying open.
        app.linger.onAlwaysOnStarted()
        app.session.connect()
        return START_STICKY
    }

    override fun onDestroy() {
        statusJob?.cancel()
        statusJob = null
        AlwaysOnConnectionState.active = false
        super.onDestroy()
    }

    private fun buildNotification(status: Session.Status): Notification {
        val lang = ChatPreferences(this).language.value.ui
        downSince = if (status is Session.Status.Live) null else downSince ?: System.currentTimeMillis()
        val (title, text) = when (status) {
            Session.Status.Live -> lang.pick(en = "MausBot is connected", zh = "MausBot 已连接") to
                lang.pick(en = "Notifications will reach you even with the app closed", zh = "即使关闭应用，你也能收到通知")
            Session.Status.Unauthorized -> lang.pick(en = "MausBot is disconnected", zh = "MausBot 已断开") to
                lang.pick(en = "Pair again from your computer.", zh = "请在电脑上重新配对。")
            else -> {
                val since = SimpleDateFormat("HH:mm", Locale.ROOT).format(Date(downSince!!))
                val reason = (status as? Session.Status.Offline)?.message?.let { " · $it" }.orEmpty()
                lang.pick(en = "MausBot is reconnecting", zh = "MausBot 正在重连") to
                    lang.pick(en = "Disconnected since $since", zh = "$since 起断开") + reason
            }
        }
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_maus_mark)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(openAppIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val system = getSystemService(NotificationManager::class.java) ?: return
        if (system.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_always_on),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_channel_always_on_desc)
            setShowBadge(false)
        }
        system.createNotificationChannel(channel)
    }

    companion object {
        const val CHANNEL_ID = "always_on_status"
        const val NOTIFICATION_ID = 1

        /** Best-effort start: API 31+ background restrictions can refuse FGS starts. */
        fun start(context: Context): Boolean = runCatching {
            androidx.core.content.ContextCompat.startForegroundService(
                context,
                Intent(context, AlwaysOnConnectionService::class.java),
            )
        }.isSuccess

        fun stop(context: Context) {
            context.stopService(Intent(context, AlwaysOnConnectionService::class.java))
        }
    }
}
