package com.openmausbot.companion.storage

import android.content.Context
import android.content.SharedPreferences
import com.openmausbot.companion.connector.BufferedNotification
import com.openmausbot.companion.connector.DeviceNotificationBuffer
import java.util.UUID
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Supported Android Connector tools that can be individually opted into
 * by the user in Settings.
 */
enum class ConnectorToolKind(val toolName: String) {
    CALENDAR("android_calendar_list"),
    CONTACTS("android_contacts_search"),
    NOTIFICATIONS("android_notifications_recent"),
    PHONE_DIAL("android_phone_dial"),
    ;

    companion object {
        fun fromToolName(name: String): ConnectorToolKind? = when (name) {
            "android_calendar_list", "PHONE_LIST_EVENTS" -> CALENDAR
            "android_contacts_search", "PHONE_SEARCH_CONTACTS" -> CONTACTS
            "android_notifications_recent" -> NOTIFICATIONS
            "android_phone_dial" -> PHONE_DIAL
            else -> null
        }
    }
}

/** Snapshot of all Android Connector tool opt-in switches (all default false). */
data class DeviceConnectorConfig(
    val calendarEnabled: Boolean = false,
    val contactsEnabled: Boolean = false,
    val notificationsEnabled: Boolean = false,
    val phoneDialEnabled: Boolean = false,
) {
    fun isEnabled(kind: ConnectorToolKind): Boolean = when (kind) {
        ConnectorToolKind.CALENDAR -> calendarEnabled
        ConnectorToolKind.CONTACTS -> contactsEnabled
        ConnectorToolKind.NOTIFICATIONS -> notificationsEnabled
        ConnectorToolKind.PHONE_DIAL -> phoneDialEnabled
    }
}

/**
 * Durable opt-in toggles for Android Connector tools. All 4 tools default to
 * disabled (`false`) and must be explicitly enabled by the user.
 */
class DeviceConnectorPreferences(private val prefs: SharedPreferences) {

    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE),
    )

    private val _config = MutableStateFlow(readConfig())
    val config: StateFlow<DeviceConnectorConfig> = _config.asStateFlow()

    fun isEnabled(kind: ConnectorToolKind): Boolean = _config.value.isEnabled(kind)

    @Synchronized
    fun recordNotification(read: () -> BufferedNotification) {
        if (isEnabled(ConnectorToolKind.NOTIFICATIONS)) DeviceNotificationBuffer.shared.record(read())
    }

    /** Persists the toggle synchronously via `commit()` and updates [config]. */
    @Synchronized
    fun setEnabled(kind: ConnectorToolKind, enabled: Boolean): Boolean {
        if (isEnabled(kind) == enabled) return true
        val saved = prefs.edit().putBoolean(keyFor(kind), enabled).commit()
        if (saved) {
            val current = _config.value
            _config.value = when (kind) {
                ConnectorToolKind.CALENDAR -> current.copy(calendarEnabled = enabled)
                ConnectorToolKind.CONTACTS -> current.copy(contactsEnabled = enabled)
                ConnectorToolKind.NOTIFICATIONS -> {
                    if (!enabled) DeviceNotificationBuffer.shared.clear()
                    current.copy(notificationsEnabled = enabled)
                }
                ConnectorToolKind.PHONE_DIAL -> current.copy(phoneDialEnabled = enabled)
            }
        }
        return saved
    }

    /** Returns a durable install ID matching `^[\\w-]{8,64}$`. */
    fun installId(): String {
        val existing = prefs.getString(KEY_INSTALL_ID, null)
        if (!existing.isNullOrBlank() && INSTALL_ID_REGEX.matches(existing)) {
            return existing
        }
        val generated = UUID.randomUUID().toString()
        prefs.edit().putString(KEY_INSTALL_ID, generated).apply()
        return generated
    }

    private fun readConfig(): DeviceConnectorConfig = DeviceConnectorConfig(
        calendarEnabled = prefs.getBoolean(KEY_CALENDAR_ENABLED, false),
        contactsEnabled = prefs.getBoolean(KEY_CONTACTS_ENABLED, false),
        notificationsEnabled = prefs.getBoolean(KEY_NOTIFICATIONS_ENABLED, false),
        phoneDialEnabled = prefs.getBoolean(KEY_PHONE_DIAL_ENABLED, false),
    )

    private fun keyFor(kind: ConnectorToolKind): String = when (kind) {
        ConnectorToolKind.CALENDAR -> KEY_CALENDAR_ENABLED
        ConnectorToolKind.CONTACTS -> KEY_CONTACTS_ENABLED
        ConnectorToolKind.NOTIFICATIONS -> KEY_NOTIFICATIONS_ENABLED
        ConnectorToolKind.PHONE_DIAL -> KEY_PHONE_DIAL_ENABLED
    }

    companion object {
        const val NAME = "openmaus.device_connector"
        const val KEY_CALENDAR_ENABLED = "calendar_enabled"
        const val KEY_CONTACTS_ENABLED = "contacts_enabled"
        const val KEY_NOTIFICATIONS_ENABLED = "notifications_enabled"
        const val KEY_PHONE_DIAL_ENABLED = "phone_dial_enabled"
        const val KEY_INSTALL_ID = "phone_install_id"
        private val INSTALL_ID_REGEX = Regex("^[\\w-]{8,64}$")
    }
}
