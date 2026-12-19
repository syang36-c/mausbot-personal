package com.openmausbot.companion.ui

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.openmausbot.companion.core.UiLanguage

/**
 * HyperOS/MIUI force-stops an app swiped out of recents, and after that neither the always-on
 * service nor the boot receiver comes back. Only the user can lift that, in three places.
 */
internal object XiaomiBackgroundGuide {
    private val manufacturers = setOf("xiaomi", "redmi", "poco")

    fun isXiaomiFamily(manufacturer: String): Boolean = manufacturer.lowercase() in manufacturers

    val applies: Boolean get() = isXiaomiFamily(Build.MANUFACTURER)

    fun title(lang: UiLanguage): String =
        lang.pick(en = "Keep the connection alive on Xiaomi", zh = "小米手机保活设置")

    fun steps(lang: UiLanguage): String = lang.pick(
        en = "1. Allow “Autostart” for this app.\n" +
            "2. Battery saver: set this app to “No restrictions”.\n" +
            "3. Open recents, pull this app's card down or tap its lock icon so swiping away does not close it.",
        zh = "1. 允许本应用「自启动」。\n" +
            "2. 省电策略改为「无限制」。\n" +
            "3. 打开最近任务，下拉本应用卡片或点锁形图标锁定，这样清理后台时不会被关掉。",
    )

    fun openAutostartLabel(lang: UiLanguage): String = lang.pick(en = "Open autostart settings", zh = "打开自启动设置")

    /** The MIUI autostart list, or this app's details page when that activity is missing. */
    fun openAutostart(context: Context) {
        val autostart = Intent().setComponent(
            ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // The activity is MIUI-internal: missing or not exported on some builds.
        if (runCatching { context.startActivity(autostart) }.isSuccess) return
        context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}
