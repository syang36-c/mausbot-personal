package com.openmausbot.companion.ui

import com.openmausbot.companion.core.PlanWindow
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.UsageFigures
import com.openmausbot.companion.core.UsageInsights
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/** What the usage page reads from the computer's plan windows and insights. */
object UsageRules {
    const val DAYS = 7

    /** The last [DAYS] local days, today included, as the `from`/`to` the insights route takes. */
    fun range(today: LocalDate): Pair<String, String> = today.minusDays(DAYS - 1L).toString() to today.toString()

    fun botFigures(insights: UsageInsights, botId: String): UsageFigures? = insights.bots.firstOrNull { it.key == "bot:$botId" }

    /** "42% used · resets Dec 19, 10:00", or null when the provider reported no such window. */
    fun windowLine(
        window: PlanWindow,
        lang: UiLanguage,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
    ): String? {
        val used = window.usedPercent?.takeIf { window.available } ?: return null
        val percent = lang.pick(en = "${used.toInt()}% used", zh = "已用 ${used.toInt()}%")
        val resets = window.resetsAt?.let { iso -> runCatching { Instant.parse(iso).toEpochMilli().toDouble() }.getOrNull() }
            ?: return percent
        val at = RelativeStamp.dateAndTime(resets, zone, locale)
        return percent + lang.pick(en = " · resets $at", zh = " · $at 重置")
    }

    fun cost(costUsd: Double?): String = costUsd?.let { "$%.2f".format(Locale.US, it) } ?: "—"

    fun tokens(figures: UsageFigures): String = "%,d".format(Locale.US, figures.input + figures.cachedInput + figures.output)
}
