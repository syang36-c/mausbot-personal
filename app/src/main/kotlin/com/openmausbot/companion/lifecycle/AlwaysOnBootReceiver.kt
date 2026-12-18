package com.openmausbot.companion.lifecycle

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.openmausbot.companion.OpenMausApp
import kotlinx.coroutines.launch

/**
 * Restarts [AlwaysOnConnectionService] after a reboot, when the setting is on
 * and a pairing can be restored. Android does not carry a running foreground
 * service across a restart on its own. An unpaired phone does not start it:
 * the default-on setting must not post a connection notification by itself.
 */
class AlwaysOnBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val app = context.applicationContext as? OpenMausApp ?: return
        if (!app.alwaysOn.enabled.value) return
        val pending = goAsync()
        app.appScope.launch {
            try {
                app.session.awaitRestored()
                if (app.alwaysOn.enabled.value && app.session.connection.value != null) {
                    AlwaysOnConnectionService.start(app)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
