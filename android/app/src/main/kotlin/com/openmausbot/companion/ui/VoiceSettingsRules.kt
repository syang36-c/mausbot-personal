package com.openmausbot.companion.ui

import com.openmausbot.companion.core.ConfigStatus
import com.openmausbot.companion.core.VoiceProvider


/** What Settings → Voice says and offers — the decisions of `ios/App/VoiceSettingsView.swift`. */
object VoiceSettingsRules {
    const val HEADER: String = "Calls and spoken replies"
    const val HEADER_FOOTER: String = "Calls use the voice set up on your computer. Each bot's voice is chosen on its profile."
    const val SYSTEM_NOTE: String = "This computer is using its built-in voices. Switch to ElevenLabs to use a key from here."
    const val KEY_FOOTER: String =
        "The key is checked and stored on your computer, never on this phone. Get one at elevenlabs.io → Settings → API Keys."
    const val SAVED: String = "Key saved. Calls are ready."
    const val REMOVED: String = "Key removed."

    fun statusText(status: ConfigStatus?): String? = status?.let { if (it.isTTSConfigured) "Ready" else "Not set up" }

    fun usesSystemVoices(status: ConfigStatus?): Boolean = status?.voiceProvider == VoiceProvider.SYSTEM

    /** The key section is drawn only under ElevenLabs; the built-in engine has no key to enter. */
    fun showsKeyField(status: ConfigStatus?): Boolean = !usesSystemVoices(status)

    fun saveLabel(status: ConfigStatus?): String = if (status?.isTTSConfigured == true) "Replace key" else "Save key"

    fun canSave(key: String, saving: Boolean): Boolean = !saving && key.isNotBlank()

    fun canRemove(status: ConfigStatus?, saving: Boolean): Boolean = !saving && status?.isTTSConfigured == true
}
