package com.openmausbot.companion.lifecycle

import android.os.Build
import android.os.SystemClock

/**
 * The owner's bedtime, 23:00 to 8:00 Beijing time. The app stays shut through it, with no way past, and only the
 * reminders they set themselves come through.
 */
object SleepHours {
    enum class Phase { AWAKE, SOON, ASLEEP }

    private const val MINUTE = 60_000L
    private const val HOUR = 60 * MINUTE
    private const val DAY = 24 * HOUR
    private const val WAKE = 8 * HOUR
    private const val SLEEP = 23 * HOUR
    private const val WARN = SLEEP - 10 * MINUTE

    /** The network's time where the system has it (Android 13), so setting the phone's clock back does not open the app. */
    var clock: () -> Long = {
        runCatching {
            check(Build.VERSION.SDK_INT >= 33)
            SystemClock.currentNetworkTimeClock().millis()
        }.getOrElse { System.currentTimeMillis() }
    }

    /** Beijing keeps UTC+8 all year. */
    private fun timeOfDay(at: Long) = Math.floorMod(at + 8 * HOUR, DAY)

    fun phase(at: Long = clock()): Phase = when (timeOfDay(at)) {
        in WAKE until WARN -> Phase.AWAKE
        in WARN until SLEEP -> Phase.SOON
        else -> Phase.ASLEEP
    }

    fun untilNextPhase(at: Long = clock()): Long {
        val time = timeOfDay(at)
        return (listOf(WAKE, WARN, SLEEP).firstOrNull { it > time } ?: (WAKE + DAY)) - time
    }
}
