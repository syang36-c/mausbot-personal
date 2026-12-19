package com.openmausbot.companion

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.openmausbot.companion.sharing.ShareHandoff
import com.openmausbot.companion.sharing.ShareInbox
import com.openmausbot.companion.sharing.ShareItemLoader
import com.openmausbot.companion.sharing.SharePayload
import com.openmausbot.companion.storage.ChatPreferences
import com.openmausbot.companion.ui.ShareLoadException
import com.openmausbot.companion.ui.SharePolicy
import kotlinx.coroutines.launch

/**
 * The only door `ACTION_SEND` may come through.
 *
 * The sending app's content URIs are granted to this Activity. Copying them
 * into the app cache has to happen here, while that grant is still alive.
 * [MainActivity] then receives an Intent with no extras, the same shape the
 * pairing trampoline uses, so shared files never become the launching Intent
 * the system keeps for the root of the main task.
 */
class ShareReceiveActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as OpenMausApp
        val lang = ChatPreferences(this).language.value.ui
        // Stay alive until the inbox copy finishes; URI grants die with this record.
        lifecycleScope.launch {
            ShareHandoff.run(
                copy = {
                    try {
                        SharePayload.Ready(
                            ShareItemLoader.load(intent, contentResolver, ShareInbox.root(cacheDir), lang),
                        )
                    } catch (error: Exception) {
                        SharePayload.Failed(
                            (error as? ShareLoadException)?.message ?: SharePolicy.generic(lang),
                        )
                    }
                },
                relaunch = {
                    startActivity(
                        Intent(this@ShareReceiveActivity, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        },
                    )
                },
                markFinishing = ::finish,
                deliver = app.shareInbox::offer,
                lang = lang,
            )
        }
    }
}
