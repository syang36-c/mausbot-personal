package com.openmausbot.companion.ui

import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.CompanionJson
import com.openmausbot.companion.core.PlanWindow
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.UsageFigures
import com.openmausbot.companion.core.UsageInsights
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class UsageRulesTest {
    private val utc = ZoneId.of("UTC")

    @Test
    fun `the range is the last seven local days, today included`() {
        assertEquals("2026-12-13" to "2026-12-19", UsageRules.range(LocalDate.of(2026, 12, 19)))
        assertEquals("2026-12-26" to "2027-01-01", UsageRules.range(LocalDate.of(2027, 1, 1)))
    }

    @Test
    fun `a bot's figures are its bot-keyed entry, or none`() {
        val insights = UsageInsights(bots = listOf(UsageFigures(key = "bot:b1", turns = 3), UsageFigures(key = "bot:b10", turns = 9)))
        assertEquals(3, UsageRules.botFigures(insights, "b1")?.turns)
        assertNull(UsageRules.botFigures(insights, "b2"))
    }

    @Test
    fun `thread totals add the counters the computer sends, count cache reads apart from input, and leave an unreported cost unknown`() {
        val tasks = CompanionJson.decodeFromString<List<BotTask>>(
            """[{"threadId":"t1","usage":{"input":1200,"output":300,"cachedInput":800,"costUsd":null,"turns":2}},
                {"threadId":"t2","usage":{"input":100,"output":50,"costUsd":null,"turns":1}},
                {"threadId":"t3"}]""",
        )
        assertEquals(ThreadTotals(turns = 3, input = 500, output = 350, cachedInput = 800, costUsd = null), UsageRules.threadTotals(tasks))
        val priced = tasks.take(1).map { it.copy(usage = it.usage!!.copy(costUsd = 0.25)) }
        assertEquals(0.25, UsageRules.threadTotals(priced).costUsd)
    }

    @Test
    fun `a window reads as percent used and when it resets`() {
        val window = PlanWindow(available = true, usedPercent = 42.6, resetsAt = "2026-12-19T10:00:00.000Z")
        val at = RelativeStamp.dateAndTime(java.time.Instant.parse("2026-12-19T10:00:00Z").toEpochMilli().toDouble(), utc, Locale.US)
        assertEquals("已用 42% · $at 重置", UsageRules.windowLine(window, UiLanguage.ZH, utc, Locale.US))
        assertEquals("42% used · resets $at", UsageRules.windowLine(window, UiLanguage.EN, utc, Locale.US))
        assertEquals("42% used", UsageRules.windowLine(window.copy(resetsAt = null), UiLanguage.EN, utc, Locale.US))
        assertEquals("42% used", UsageRules.windowLine(window.copy(resetsAt = "not a time"), UiLanguage.EN, utc, Locale.US))
    }

    @Test
    fun `an unavailable or unreported window has no line`() {
        assertNull(UsageRules.windowLine(PlanWindow(available = false, usedPercent = 10.0), UiLanguage.EN, utc))
        assertNull(UsageRules.windowLine(PlanWindow(available = true, usedPercent = null), UiLanguage.EN, utc))
    }

    @Test
    fun `cost is dollars or a dash when nothing had a price, tokens include cached input`() {
        assertEquals("$0.42", UsageRules.cost(0.4249))
        assertEquals("—", UsageRules.cost(null))
        assertEquals("1,900", UsageRules.tokens(UsageFigures(input = 1200, cachedInput = 300, output = 400)))
    }
}
