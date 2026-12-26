package com.openmausbot.companion.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import com.openmausbot.companion.OpenMausApp
import com.openmausbot.companion.core.ReminderRef
import com.openmausbot.companion.storage.ChatPreferences
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** The buttons of a reminder. It stays in the shade until the computer has taken the answer. */
class ReminderActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? OpenMausApp ?: return
        val reminder = ReminderRef(
            todoId = intent.getStringExtra(NotificationIntents.EXTRA_TODO_ID) ?: return,
            ringId = intent.getStringExtra(NotificationIntents.EXTRA_RING_ID) ?: return,
            attempt = intent.getIntExtra(NotificationIntents.EXTRA_ATTEMPT, 0),
        )
        val snooze = intent.getIntExtra(NotificationIntents.EXTRA_SNOOZE, 0).takeIf { it > 0 }
        val pending = goAsync()
        app.appScope.launch {
            try {
                val taken = withTimeoutOrNull(BROADCAST_LIMIT_MS) { app.session.answerReminder(reminder, snooze) }?.isSuccess == true
                if (taken) {
                    app.notifications.dismiss(listOf(reminder.ringId))
                } else {
                    val lang = ChatPreferences(app).language.value.ui
                    Toast.makeText(
                        app,
                        lang.pick(en = "The computer did not get it. Try again.", zh = "电脑没收到，请再点一次"),
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } finally {
                pending.finish()
            }
        }
    }

    private companion object {
        /** Android stops a broadcast that runs for 10 seconds. */
        const val BROADCAST_LIMIT_MS = 9_000L
    }
}
