package com.openmausbot.companion.connector

import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.PhoneJob
import com.openmausbot.companion.core.PhoneJobErrorCode
import com.openmausbot.companion.storage.ConnectorToolKind
import java.time.ZoneOffset
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class DeviceToolDispatcherTest {

    private class FakeExecutor : DeviceToolExecutor {
        var called = false
        var lastMethod: String? = null
        var throwSecurity: Boolean = false
        var response: JsonObject = buildJsonObject { put("status", "ok") }

        override suspend fun calendarList(args: JsonObject): JsonObject = execute("calendarList")
        override suspend fun phoneListEvents(args: JsonObject): JsonObject = execute("phoneListEvents")
        override suspend fun contactsSearch(args: JsonObject): JsonObject = execute("contactsSearch")
        override suspend fun phoneSearchContacts(args: JsonObject): JsonObject = execute("phoneSearchContacts")
        override suspend fun notificationsRecent(args: JsonObject): JsonObject = execute("notificationsRecent")
        override suspend fun phoneDial(args: JsonObject): JsonObject = execute("phoneDial")

        private fun execute(method: String): JsonObject {
            called = true
            lastMethod = method
            if (throwSecurity) throw SecurityException("denied")
            return response
        }
    }

    @Test
    fun `toggle OFF returns error without calling provider`() = runTest {
        val executor = FakeExecutor()
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { false },
            isAppInForeground = { true },
            executor = executor,
        )

        val result = dispatcher.dispatch(
            Frame.DeviceToolRequest(requestId = "r1", tool = "android_calendar_list"),
        )

        assertEquals("r1", result.requestId)
        assertFalse(result.ok)
        assertFalse(executor.called)
        assertEquals("Tool 'android_calendar_list' is disabled in Android settings", result.error)
    }

    @Test
    fun `unknown tool returns error without calling provider`() = runTest {
        val executor = FakeExecutor()
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { true },
            isAppInForeground = { true },
            executor = executor,
        )

        val result = dispatcher.dispatch(
            Frame.DeviceToolRequest(requestId = "r2", tool = "android_unknown_tool"),
        )

        assertEquals("r2", result.requestId)
        assertFalse(result.ok)
        assertFalse(executor.called)
        assertEquals("Unknown tool: android_unknown_tool", result.error)
    }

    @Test
    fun `SecurityException is caught cleanly and returns safe error`() = runTest {
        val executor = FakeExecutor().apply { throwSecurity = true }
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { true },
            isAppInForeground = { true },
            executor = executor,
        )

        val result = dispatcher.dispatch(
            Frame.DeviceToolRequest(requestId = "r3", tool = "android_contacts_search"),
        )

        assertEquals("r3", result.requestId)
        assertFalse(result.ok)
        assertTrue(executor.called)
        assertNull(result.result)
        assertEquals("Permission denied for android_contacts_search", result.error)
    }

    @Test
    fun `background android_phone_dial is blocked by BAL guard`() = runTest {
        val executor = FakeExecutor()
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { kind -> kind == ConnectorToolKind.PHONE_DIAL },
            isAppInForeground = { false },
            executor = executor,
        )

        val result = dispatcher.dispatch(
            Frame.DeviceToolRequest(
                requestId = "r4",
                tool = "android_phone_dial",
                args = buildJsonObject { put("phoneNumber", "12345") },
            ),
        )

        assertEquals("r4", result.requestId)
        assertFalse(result.ok)
        assertFalse(executor.called)
        assertEquals("Cannot open dialer while app is in background", result.error)
    }

    @Test
    fun `toggle ON returns ok true with provider result`() = runTest {
        val expected = buildJsonObject { put("opened", true) }
        val executor = FakeExecutor().apply { response = expected }
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { true },
            isAppInForeground = { true },
            executor = executor,
        )

        val result = dispatcher.dispatch(
            Frame.DeviceToolRequest(
                requestId = "r5",
                tool = "android_phone_dial",
                args = buildJsonObject { put("phoneNumber", "12345") },
            ),
        )

        assertEquals("r5", result.requestId)
        assertTrue(result.ok)
        assertTrue(executor.called)
        assertNotNull(result.result)
        assertEquals(expected, result.result)
        assertNull(result.error)
    }

    @Test
    fun `dispatchPhoneJob routes PHONE_LIST_EVENTS and PHONE_SEARCH_CONTACTS when enabled`() = runTest {
        val executor = FakeExecutor()
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { true },
            isAppInForeground = { false },
            executor = executor,
        )

        val calResult = dispatcher.dispatchPhoneJob(
            PhoneJob(
                id = "j1",
                tool = "PHONE_LIST_EVENTS",
                arguments = buildJsonObject {
                    put("from", "2026-12-13T00:00:00Z")
                    put("to", "2026-12-14T00:00:00Z")
                },
            ),
        )
        assertTrue(calResult.ok)
        assertEquals("phoneListEvents", executor.lastMethod)

        val contactsResult = dispatcher.dispatchPhoneJob(
            PhoneJob(
                id = "j2",
                tool = "PHONE_SEARCH_CONTACTS",
                arguments = buildJsonObject { put("query", "Bob") },
            ),
        )
        assertTrue(contactsResult.ok)
        assertEquals("phoneSearchContacts", executor.lastMethod)
    }

    @Test
    fun `dispatchPhoneJob returns denied when toggle OFF and unsupported for unknown tool`() = runTest {
        val executor = FakeExecutor()
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { false },
            isAppInForeground = { true },
            executor = executor,
        )

        val denied = dispatcher.dispatchPhoneJob(PhoneJob(id = "j3", tool = "PHONE_LIST_EVENTS"))
        assertFalse(denied.ok)
        assertEquals(PhoneJobErrorCode.DENIED, denied.code)
        assertFalse(executor.called)

        val unsupported = dispatcher.dispatchPhoneJob(PhoneJob(id = "j4", tool = "PHONE_UNKNOWN"))
        assertFalse(unsupported.ok)
        assertEquals(PhoneJobErrorCode.UNSUPPORTED, unsupported.code)
        assertFalse(executor.called)
    }

    @Test
    fun `dispatchPhoneJob returns foreground_required for background dial and denied on SecurityException`() = runTest {
        val executor = FakeExecutor().apply { throwSecurity = true }
        val dispatcher = DeviceToolDispatcher(
            isToolEnabled = { true },
            isAppInForeground = { false },
            executor = executor,
        )

        val bgDial = dispatcher.dispatchPhoneJob(
            PhoneJob(
                id = "j5",
                tool = "android_phone_dial",
                arguments = buildJsonObject { put("phoneNumber", "12345") },
            ),
        )
        assertFalse(bgDial.ok)
        assertEquals(PhoneJobErrorCode.FOREGROUND_REQUIRED, bgDial.code)

        val secErr = dispatcher.dispatchPhoneJob(
            PhoneJob(id = "j6", tool = "PHONE_SEARCH_CONTACTS"),
        )
        assertFalse(secErr.ok)
        assertEquals(PhoneJobErrorCode.DENIED, secErr.code)
    }

    @Test
    fun `AndroidDeviceTools parses ISO 8601 and epoch timestamps`() {
        val offsetMs = AndroidDeviceTools.parseEpochMillis(
            JsonPrimitive("2026-12-13T09:00:00+09:00"),
            "from",
        )
        val utcMs = AndroidDeviceTools.parseEpochMillis(
            JsonPrimitive("2026-12-13T00:00:00Z"),
            "from",
        )
        assertEquals(utcMs, offsetMs)
        assertEquals(utcMs, AndroidDeviceTools.parseEpochMillis(JsonPrimitive(utcMs), "from"))
        assertEquals("2026-12-13T00:00Z", AndroidDeviceTools.formatIso8601(utcMs, ZoneOffset.UTC))

        assertFailsWith<IllegalArgumentException> {
            AndroidDeviceTools.parseEpochMillis(null, "from")
        }
        assertFailsWith<IllegalArgumentException> {
            AndroidDeviceTools.parseEpochMillis(JsonPrimitive("not-a-date"), "from")
        }
    }
}
