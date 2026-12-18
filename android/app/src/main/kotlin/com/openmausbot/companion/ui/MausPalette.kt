package com.openmausbot.companion.ui

/**
 * The mascot palette — `src/lib/mascot.ts` MAUS_COLORS, the same ten the desktop
 * and `ios/App/MausAvatar.swift` use, with the same fallback grey. Rooms are
 * always `"blue"` (that lives in `:core`'s `Chat.RoomChat.color`).
 *
 * Plain ARGB ints rather than `Color` so the mapping is unit-testable on the JVM.
 */
object MausPalette {
    const val FALLBACK: Int = 0xFF8E8E93.toInt()

    private val hex: Map<String, Int> = mapOf(
        "green" to 0xFF009957.toInt(),
        "blue" to 0xFF377FE6.toInt(),
        "red" to 0xFFD94B52.toInt(),
        "orange" to 0xFFE78531.toInt(),
        "purple" to 0xFF8057C8.toInt(),
        "cyan" to 0xFF0EA5C6.toInt(),
        "pink" to 0xFFD84F8B.toInt(),
        "yellow" to 0xFFD8A729.toInt(),
        "teal" to 0xFF01A492.toInt(),
        "coral" to 0xFFE5634E.toInt(),
        "silver" to 0xFFA8ADB4.toInt(),
        "chrome" to 0xFFB3BAC4.toInt(),
    )

    val names: Set<String> get() = hex.keys

    fun argb(name: String): Int = hex[name] ?: FALLBACK

    fun parseHexOrNull(raw: String?): Int? {
        val clean = raw?.trim()?.removePrefix("#") ?: return null
        if (clean.length != 6) return null
        val rgb = clean.toIntOrNull(16) ?: return null
        return (0xFF shl 24) or rgb
    }

    /**
     * Linear mix in sRGB, matching the `mix()` the desktop uses to build its
     * gradient stops. Not perceptually correct, and deliberately so: the point is
     * to land on the same colours as the other screen.
     */
    fun mix(from: Int, to: Int, amount: Double): Int {
        val t = amount.coerceIn(0.0, 1.0)
        fun channel(shift: Int): Int {
            val a = (from shr shift) and 0xFF
            val b = (to shr shift) and 0xFF
            return (a + (b - a) * t).toInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or
            (channel(16) shl 16) or
            (channel(8) shl 8) or
            channel(0)
    }

    private const val WHITE = 0xFFFFFFFF.toInt()
    private const val BLACK = 0xFF000000.toInt()

    /**
     * PC `ws()` helper: boosts HSL saturation by 1.15x for object-body fills so
     * flat and 3D-shaded object mascots match the desktop colour vibrancy.
     */
    fun boostSaturation(argb: Int): Int {
        val r = ((argb shr 16) and 0xFF) / 255.0
        val g = ((argb shr 8) and 0xFF) / 255.0
        val b = (argb and 0xFF) / 255.0
        val maxC = maxOf(r, g, b)
        val minC = minOf(r, g, b)
        val l = (maxC + minC) / 2.0
        val d = maxC - minC
        if (d == 0.0) return argb
        val s = ((if (l > 0.5) d / (2.0 - maxC - minC) else d / (maxC + minC)) * 1.15).coerceAtMost(1.0)
        val h = when (maxC) {
            r -> ((g - b) / d + (if (g < b) 6.0 else 0.0)) / 6.0
            g -> ((b - r) / d + 2.0) / 6.0
            else -> ((r - g) / d + 4.0) / 6.0
        }
        val q = if (l < 0.5) l * (1.0 + s) else l + s - l * s
        val p = 2.0 * l - q
        fun hue2rgb(tRaw: Double): Int {
            val t = (tRaw + 1.0) % 1.0
            val v = when {
                t < 1.0 / 6.0 -> p + (q - p) * 6.0 * t
                t < 0.5 -> q
                t < 2.0 / 3.0 -> p + (q - p) * (2.0 / 3.0 - t) * 6.0
                else -> p
            }
            return (v * 255.0 + 0.5).toInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or (hue2rgb(h + 1.0 / 3.0) shl 16) or (hue2rgb(h) shl 8) or hue2rgb(h - 1.0 / 3.0)
    }

    /** The three gradient stops the desktop draws the mascot with. */
    fun gradient(name: String): List<Pair<Float, Int>> {
        val base = argb(name)
        return listOf(
            0f to mix(base, WHITE, 0.55),
            0.55f to base,
            1f to mix(base, BLACK, 0.42),
        )
    }
}
