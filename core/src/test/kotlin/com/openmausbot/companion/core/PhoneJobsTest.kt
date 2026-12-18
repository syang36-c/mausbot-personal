package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

class PhoneJobsTest {

    @Test
    fun `PhoneRegistration always encodes platform and capabilities even when empty`() {
        val reg = PhoneRegistration(
            installId = "inst-12345678",
            name = "Pixel 9",
            appVersion = "0.11.18",
            timeZone = "Asia/Tokyo",
        )
        val encoded = CompanionJson.encodeToString(reg)
        val obj = CompanionJson.parseToJsonElement(encoded).jsonObject
        assertEquals("inst-12345678", obj["installId"]?.jsonPrimitive?.content)
        assertEquals("Pixel 9", obj["name"]?.jsonPrimitive?.content)
        assertEquals("android", obj["platform"]?.jsonPrimitive?.content)
        assertEquals("0.11.18", obj["appVersion"]?.jsonPrimitive?.content)
        assertEquals("Asia/Tokyo", obj["timeZone"]?.jsonPrimitive?.content)
        assertTrue(obj["capabilities"]?.jsonObject?.isEmpty() == true)
    }

    @Test
    fun `PhoneRegistration encodes populated capabilities`() {
        val reg = PhoneRegistration(
            installId = "inst-12345678",
            name = "Pixel 9",
            capabilities = mapOf("calendar" to "full", "contacts" to "full"),
        )
        val obj = CompanionJson.parseToJsonElement(CompanionJson.encodeToString(reg)).jsonObject
        val caps = obj["capabilities"]?.jsonObject
        assertEquals("full", caps?.get("calendar")?.jsonPrimitive?.content)
        assertEquals("full", caps?.get("contacts")?.jsonPrimitive?.content)
    }

    @Test
    fun `PhoneJobPollResponse decodes null job and populated job`() {
        val emptyPoll = CompanionJson.decodeFromString<PhoneJobPollResponse>("""{"job":null}""")
        assertNull(emptyPoll.job)

        val jobPoll = CompanionJson.decodeFromString<PhoneJobPollResponse>(
            """
            {
              "job": {
                "id": "job-42",
                "tool": "PHONE_LIST_EVENTS",
                "arguments": {
                  "from": "2026-12-13T00:00:00+09:00",
                  "to": "2026-12-14T00:00:00+09:00",
                  "calendar": "Work"
                },
                "expiresAt": 1797200000000
              }
            }
            """.trimIndent(),
        )
        val job = jobPoll.job!!
        assertEquals("job-42", job.id)
        assertEquals("PHONE_LIST_EVENTS", job.tool)
        assertEquals("Work", job.arguments["calendar"]?.jsonPrimitive?.content)
        assertEquals(1797200000000L, job.expiresAt)
    }

    @Test
    fun `PhoneJobResult encodes success, failure codes, and truncates long errors`() {
        val ok = PhoneJobResult.success(buildJsonObject { put("events", 1) })
        val okObj = CompanionJson.parseToJsonElement(CompanionJson.encodeToString(ok)).jsonObject
        assertEquals("true", okObj["ok"]?.jsonPrimitive?.content)
        assertEquals("1", okObj["result"]?.jsonObject?.get("events")?.jsonPrimitive?.content)
        assertFalse("error" in okObj)
        assertFalse("code" in okObj)

        val longError = "x".repeat(2500)
        val err = PhoneJobResult.failure(longError, PhoneJobErrorCode.DENIED)
        val errObj = CompanionJson.parseToJsonElement(CompanionJson.encodeToString(err)).jsonObject
        assertEquals("false", errObj["ok"]?.jsonPrimitive?.content)
        assertEquals(2000, errObj["error"]?.jsonPrimitive?.content?.length)
        assertEquals("denied", errObj["code"]?.jsonPrimitive?.content)

        val expectedCodes = listOf(
            PhoneJobErrorCode.DENIED to "denied",
            PhoneJobErrorCode.FOREGROUND_REQUIRED to "foreground_required",
            PhoneJobErrorCode.NOT_FOUND to "not_found",
            PhoneJobErrorCode.TOO_LARGE to "too_large",
            PhoneJobErrorCode.UNSUPPORTED to "unsupported",
            PhoneJobErrorCode.OFFLINE to "offline",
            PhoneJobErrorCode.TIMEOUT to "timeout",
            PhoneJobErrorCode.TURN_ENDED to "turn_ended",
        )
        expectedCodes.forEach { (code, wire) ->
            val encoded = CompanionJson.encodeToString(PhoneJobResult.failure("err", code))
            assertTrue(encoded.contains(""""code":"$wire""""))
        }
    }
}
