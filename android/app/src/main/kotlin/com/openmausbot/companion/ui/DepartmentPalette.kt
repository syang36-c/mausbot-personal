package com.openmausbot.companion.ui

import androidx.compose.ui.graphics.Color

/**
 * The desktop's twelve `MAUS_COLOR_NAMES`, as the phone draws them.
 *
 * One table, one place: the department card's tint, its header dot and any
 * later accent all read [departmentAccentColor], so a name the computer sends
 * can never mean two different colours on one screen.
 */
object DepartmentPalette {
    /** The exact names PC 0.1.206 accepts, in its own order. */
    val NAMES: List<String> = listOf(
        "green",
        "blue",
        "red",
        "orange",
        "purple",
        "cyan",
        "pink",
        "yellow",
        "teal",
        "coral",
        "silver",
        "chrome",
    )

    /**
     * The accent for [colorName], or null when the desktop named no colour or
     * a colour this build does not know. Dark mode uses the brighter pair so
     * an accent stays legible on the night background.
     */
    fun accentColor(colorName: String?, isDark: Boolean): Color? =
        when (colorName?.trim()?.lowercase()) {
            "green" -> if (isDark) Color(0xFF30D158) else Color(0xFF34C759)
            "blue" -> if (isDark) Color(0xFF0A84FF) else Color(0xFF007AFF)
            "red" -> if (isDark) Color(0xFFFF453A) else Color(0xFFFF3B30)
            "orange" -> if (isDark) Color(0xFFFF9F0A) else Color(0xFFFF9500)
            "purple" -> if (isDark) Color(0xFFBF5AF2) else Color(0xFFAF52DE)
            "cyan" -> if (isDark) Color(0xFF64D2FF) else Color(0xFF32ADE6)
            "pink" -> if (isDark) Color(0xFFFF375F) else Color(0xFFFF2D55)
            "yellow" -> if (isDark) Color(0xFFFFD60A) else Color(0xFFFFCC00)
            "teal" -> if (isDark) Color(0xFF40C8E0) else Color(0xFF30B0C7)
            "coral" -> if (isDark) Color(0xFFFF7D6F) else Color(0xFFFF6C5C)
            "silver" -> if (isDark) Color(0xFFAEAEB2) else Color(0xFF8E8E93)
            "chrome" -> if (isDark) Color(0xFF8E8E93) else Color(0xFF636366)
            else -> null
        }
}

/** Top-level spelling for call sites that prefer a function to an object. */
fun departmentAccentColor(colorName: String?, isDark: Boolean): Color? =
    DepartmentPalette.accentColor(colorName, isDark)
