package com.openmausbot.companion.ui

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.util.Log
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.openmausbot.companion.MainActivity
import com.openmausbot.companion.R
import com.openmausbot.companion.core.UiLanguage

private const val CHIEF_CALL_SHORTCUT_ID = "dynamic_call_chief"
private const val SHORTCUT_TAG = "CompanionShortcuts"

private fun buildChiefCallShortcut(
    context: Context,
    chiefName: String?,
    lang: UiLanguage,
): ShortcutInfoCompat {
    val label = if (!chiefName.isNullOrBlank()) {
        lang.pick(en = "Call $chiefName", ja = "${chiefName}に電話", zh = "给${chiefName}打电话")
    } else {
        lang.pick(en = "Call Chief of Staff", ja = "秘書に電話", zh = "给总协调机器人打电话")
    }
    val longLabel = if (!chiefName.isNullOrBlank()) {
        lang.pick(en = "Voice call with $chiefName", ja = "${chiefName}と音声通話", zh = "与${chiefName}语音通话")
    } else {
        lang.pick(en = "Voice call with Chief of Staff", ja = "秘書と音声通話", zh = "与总协调机器人语音通话")
    }
    val intent = Intent(context, MainActivity::class.java).apply {
        action = MainActivity.ACTION_CALL_CHIEF_OF_STAFF
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    return ShortcutInfoCompat.Builder(context, CHIEF_CALL_SHORTCUT_ID)
        .setShortLabel(label)
        .setLongLabel(longLabel)
        .setIcon(IconCompat.createWithResource(context, R.drawable.ic_phone))
        .setIntent(intent)
        .build()
}

internal fun updateChiefCallShortcut(
    context: Context,
    chiefName: String?,
    lang: UiLanguage,
) {
    runCatching {
        val shortcut = buildChiefCallShortcut(context, chiefName, lang)
        ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
    }.onFailure { error ->
        val isDebuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (isDebuggable) {
            Log.w(SHORTCUT_TAG, "Failed to update dynamic shortcut", error)
        }
    }
}

internal fun pinChiefCallShortcut(
    context: Context,
    chiefName: String?,
    lang: UiLanguage,
): Boolean {
    if (!ShortcutManagerCompat.isRequestPinShortcutSupported(context)) return false
    val shortcut = buildChiefCallShortcut(context, chiefName, lang)
    return ShortcutManagerCompat.requestPinShortcut(context, shortcut, null)
}
