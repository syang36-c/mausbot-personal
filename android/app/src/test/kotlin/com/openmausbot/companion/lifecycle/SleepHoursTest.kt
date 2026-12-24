package com.openmausbot.companion.lifecycle

import com.openmausbot.companion.lifecycle.SleepHours.Phase
import java.time.ZonedDateTime
import kotlin.test.Test
import kotlin.test.assertEquals

class SleepHoursTest {
    private fun beijing(time: String) = ZonedDateTime.parse("2026-12-24T$time+08:00[Asia/Shanghai]").toInstant().toEpochMilli()

    @Test
    fun `shut from 23 to 8 in Beijing, with ten minutes' notice`() {
        val expected = mapOf(
            "00:00:00" to Phase.ASLEEP, "07:59:59" to Phase.ASLEEP, "08:00:00" to Phase.AWAKE, "22:49:59" to Phase.AWAKE,
            "22:50:00" to Phase.SOON, "22:59:59" to Phase.SOON, "23:00:00" to Phase.ASLEEP, "23:59:59" to Phase.ASLEEP,
        )
        assertEquals(expected, expected.mapValues { (time, _) -> SleepHours.phase(beijing(time)) })
    }

    @Test
    fun `the wait ends exactly where the phase changes`() {
        for ((from, next) in listOf("00:00:00" to "08:00:00", "08:00:00" to "22:50:00", "22:50:00" to "23:00:00")) {
            assertEquals(beijing(next) - beijing(from), SleepHours.untilNextPhase(beijing(from)), from)
        }
        assertEquals(9 * 3_600_000L, SleepHours.untilNextPhase(beijing("23:00:00")))
    }
}
