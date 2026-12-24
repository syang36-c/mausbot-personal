package com.openmausbot.companion.lifecycle

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import com.openmausbot.companion.MainActivity
import com.openmausbot.companion.R
import com.openmausbot.companion.storage.ChatPreferences
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * Foreground service with `microphone` type and [NotificationCompat.CallStyle]
 * so Android OS recognizes an active ongoing voice call (system call pill,
 * call-volume routing, and microphone access while screen dims).
 */
class CallForegroundService : Service() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_END_CALL) {
            _endCallRequests.tryEmit(Unit)
            stopSelf()
            return START_NOT_STICKY
        }
        val hasMicPermission = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMicPermission) {
            // Android 14+ throws SecurityException if startForeground(MICROPHONE)
            // is called without RECORD_AUDIO already granted.
            stopSelf()
            return START_NOT_STICKY
        }

        val botName = intent?.getStringExtra(EXTRA_BOT_NAME)?.takeIf { it.isNotBlank() } ?: "MausBot"
        ensureChannel()

        val openIntent = PendingIntent.getActivity(
            this,
            1,
            Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val hangUpIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, CallForegroundService::class.java).setAction(ACTION_END_CALL),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val caller = Person.Builder()
            .setName(botName)
            .setImportant(true)
            .build()

        val lang = ChatPreferences(this).language.value.ui
        val baseBuilder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_phone)
            .setContentTitle(botName)
            .setContentText(lang.pick(en = "MausBot Live Call", zh = "OpenMausBot 语音通话中"))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setUsesChronometer(true)
            .setContentIntent(openIntent)

        val notification = runCatching {
            baseBuilder
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, hangUpIntent))
                .build()
        }.getOrElse {
            baseBuilder.build()
        }

        val started = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }.isSuccess
        if (!started) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val lang = ChatPreferences(this).language.value.ui
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID,
                lang.pick(en = "Active Voice Calls", zh = "进行中的语音通话"),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = lang.pick(
                    en = "Shown while an OpenMausBot voice call is active",
                    zh = "OpenMausBot 语音通话进行时显示",
                )
            },
        )
    }

    companion object {
        private const val CHANNEL_ID = "mausbot_active_call"
        private const val NOTIFICATION_ID = 4102
        private const val EXTRA_BOT_NAME = "botName"
        private const val ACTION_END_CALL = "com.openmausbot.companion.ACTION_END_CALL"
        private val _endCallRequests = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val endCallRequests: SharedFlow<Unit> = _endCallRequests.asSharedFlow()

        fun start(context: Context, botName: String) {
            val hasMic = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasMic) return
            val intent = Intent(context, CallForegroundService::class.java)
                .putExtra(EXTRA_BOT_NAME, botName)
            runCatching { ContextCompat.startForegroundService(context, intent) }
        }

        /** Hangs up the call in progress, if there is one, as its own notification does. */
        fun hangUp() { _endCallRequests.tryEmit(Unit) }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, CallForegroundService::class.java)) }
        }
    }
}
