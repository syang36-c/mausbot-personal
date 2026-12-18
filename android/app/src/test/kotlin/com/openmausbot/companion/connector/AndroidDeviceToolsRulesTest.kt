package com.openmausbot.companion.connector

import android.provider.CalendarContract
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Pure rules for LIKE escaping, calendar visibility, and provider fallback. */
class AndroidDeviceToolsRulesTest {
    @Test
    fun `escapeLike escapes backslashes, percent signs, and underscores`() {
        assertEquals("plain", AndroidDeviceTools.escapeLike("plain"))
        assertEquals("100\\%", AndroidDeviceTools.escapeLike("100%"))
        assertEquals("a\\_b", AndroidDeviceTools.escapeLike("a_b"))
        assertEquals("a\\\\b", AndroidDeviceTools.escapeLike("a\\b"))
        assertEquals("\\\\\\%\\_", AndroidDeviceTools.escapeLike("\\%_"))
    }

    @Test
    fun `like pattern wraps the escaped query in wildcards`() {
        assertEquals("%50\\% off\\_now\\\\x%", AndroidDeviceTools.likeContainsPattern("50% off_now\\x"))
    }

    @Test
    fun `like selection uses an explicit backslash escape clause on both columns`() {
        assertEquals(
            "name LIKE ? ESCAPE '\\' OR number LIKE ? ESCAPE '\\'",
            AndroidDeviceTools.likeSelection("name", "number"),
        )
    }

    @Test
    fun `canceled calendar events are hidden while confirmed, tentative, and unknown statuses are shown`() {
        assertFalse(AndroidDeviceTools.isCalendarEventVisible(CalendarContract.Events.STATUS_CANCELED))
        assertTrue(AndroidDeviceTools.isCalendarEventVisible(CalendarContract.Events.STATUS_CONFIRMED))
        assertTrue(AndroidDeviceTools.isCalendarEventVisible(CalendarContract.Events.STATUS_TENTATIVE))
        assertTrue(AndroidDeviceTools.isCalendarEventVisible(null))
    }

    @Test
    fun `provider runtime failures fall back safely while permission and argument errors propagate`() {
        assertEquals(
            emptyList<String>(),
            AndroidDeviceTools.calendarProviderResult(emptyList<String>()) {
                throw IllegalStateException("provider unavailable")
            },
        )
        assertFailsWith<SecurityException> {
            AndroidDeviceTools.calendarProviderResult(emptyList<String>()) {
                throw SecurityException("revoked")
            }
        }
        assertFailsWith<IllegalArgumentException> {
            AndroidDeviceTools.calendarProviderResult(emptyList<String>()) {
                throw IllegalArgumentException("bad range")
            }
        }
    }
}
