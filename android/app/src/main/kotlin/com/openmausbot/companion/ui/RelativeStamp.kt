package com.openmausbot.companion.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.openmausbot.companion.core.UiLanguage
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * Timestamps the way a messaging app writes them — the port of
 * `RelativeStamp` in `ios/App/ChatListView.swift`.
 *
 * Every function takes "now" rather than reading the clock, so the branching —
 * which is the actual spec — is unit-testable without a fake clock.
 */
object RelativeStamp {
    /** The phone's own 12- or 24-hour setting. Read by every clock time the app writes; set when the app comes to the front. */
    var is24Hour: Boolean by mutableStateOf(false)

    /** Roster: time today, "Yesterday", weekday within the week, date beyond that. */
    fun list(
        atMillis: Double,
        nowMillis: Long,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
        lang: UiLanguage = UiLanguage.EN,
    ): String {
        if (atMillis <= 0) return ""
        val effectiveLocale = when (lang) {
            UiLanguage.ZH -> Locale.SIMPLIFIED_CHINESE
            UiLanguage.EN -> locale
        }
        val at = zoned(atMillis, zone)
        val now = zoned(nowMillis.toDouble(), zone)
        return when {
            at.toLocalDate() == now.toLocalDate() -> time(atMillis, zone, effectiveLocale)
            at.toLocalDate() == now.toLocalDate().minusDays(1) -> lang.pick(en = "Yesterday", zh = "昨天")
            at.isAfter(now.minusDays(6)) -> weekdayFormatter(effectiveLocale).format(at)
            else -> dateFormatter(effectiveLocale).format(at)
        }
    }

    /** In a transcript: enough to place a gap in the conversation. */
    fun separator(
        atMillis: Double,
        nowMillis: Long,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
        lang: UiLanguage = UiLanguage.EN,
    ): String {
        val effectiveLocale = when (lang) {
            UiLanguage.ZH -> Locale.SIMPLIFIED_CHINESE
            UiLanguage.EN -> locale
        }
        val at = zoned(atMillis, zone)
        val now = zoned(nowMillis.toDouble(), zone)
        val clock = time(atMillis, zone, effectiveLocale)
        return when {
            at.toLocalDate() == now.toLocalDate() -> lang.pick(en = "Today $clock", zh = "今天 ${clock}")
            at.toLocalDate() == now.toLocalDate().minusDays(1) -> lang.pick(en = "Yesterday $clock", zh = "昨天 ${clock}")
            else -> "${dateFormatter(effectiveLocale).format(at)} $clock"
        }
    }

    /** Thread row: short date and short time. The default zone is the OS zone. */
    fun updated(
        atMillis: Double,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
    ): String {
        if (atMillis <= 0.0 || !atMillis.isFinite()) return ""
        return dated(FormatStyle.SHORT, atMillis, zone, locale)
    }

    fun time(
        atMillis: Double,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
    ): String = clockFormatter(locale).format(zoned(atMillis, zone))

    /**
     * A schedule's instant, spelled out — Swift's
     * `.formatted(date: .abbreviated, time: .shortened)`, which is a medium
     * date beside a short time in the reader's locale.
     */
    fun dateAndTime(
        atMillis: Double,
        zone: ZoneId = ZoneId.systemDefault(),
        locale: Locale = Locale.getDefault(),
    ): String = dated(FormatStyle.MEDIUM, atMillis, zone, locale)

    private fun dated(style: FormatStyle, atMillis: Double, zone: ZoneId, locale: Locale): String {
        val at = zoned(atMillis, zone)
        val date = DateTimeFormatter.ofLocalizedDate(style).withLocale(locale).format(at)
        return if (locale.language == "zh") "$date ${time(atMillis, zone, locale)}" else "$date, ${time(atMillis, zone, locale)}"
    }

    fun clock(at: LocalTime, locale: Locale = Locale.getDefault()): String = clockFormatter(locale).format(at)

    private fun clockFormatter(locale: Locale) = DateTimeFormatter.ofPattern(
        if (is24Hour) "H:mm" else if (locale.language == "zh") "ah:mm" else "h:mm a",
        locale,
    )

    private fun zoned(millis: Double, zone: ZoneId): ZonedDateTime =
        ZonedDateTime.ofInstant(Instant.ofEpochMilli(millis.toLong()), zone)

    private fun weekdayFormatter(locale: Locale) = DateTimeFormatter.ofPattern("EEEE", locale)

    private fun dateFormatter(locale: Locale) =
        DateTimeFormatter.ofPattern(if (locale.language == "zh" || locale.language == "ja") "M月d日" else "MMM d", locale)
}
