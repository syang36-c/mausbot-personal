package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

class DeviceToolFramesTest {

    @Test
    fun `deserializes device tool request with args`() {
        val raw = """
            {
              "kind": "device.tool_request",
              "requestId": "req-1",
              "tool": "android_calendar_list",
              "args": { "limit": 10 },
              "seq": 42
            }
        """.trimIndent()

        val streamFrame = CompanionJson.decodeFromString(StreamFrame.serializer(), raw)
        assertEquals(42, streamFrame.seq)
        val frame = assertIs<Frame.DeviceToolRequest>(streamFrame.frame)
        assertEquals("req-1", frame.requestId)
        assertEquals("android_calendar_list", frame.tool)
        assertEquals("10", frame.args["limit"]?.jsonPrimitive?.content)
    }

    @Test
    fun `deserializes device tool request without args defaulting to empty JsonObject`() {
        val raw = """
            {
              "kind": "device.tool_request",
              "requestId": "req-2",
              "tool": "android_notifications_recent"
            }
        """.trimIndent()

        val frame = assertIs<Frame.DeviceToolRequest>(
            CompanionJson.decodeFromString(FrameSerializer, raw),
        )
        assertEquals("req-2", frame.requestId)
        assertEquals("android_notifications_recent", frame.tool)
        assertEquals(JsonObject(emptyMap()), frame.args)
    }

    @Test
    fun `serializes device tool request with expected kind`() {
        val frame: Frame = Frame.DeviceToolRequest(
            requestId = "req-3",
            tool = "android_phone_dial",
            args = buildJsonObject { put("phoneNumber", "+81-90-1234-5678") },
        )

        val encoded = CompanionJson.encodeToString(FrameSerializer, frame)
        val obj = CompanionJson.parseToJsonElement(encoded).jsonObject
        assertEquals("device.tool_request", obj["kind"]?.jsonPrimitive?.content)
        assertEquals("req-3", obj["requestId"]?.jsonPrimitive?.content)
        assertEquals("android_phone_dial", obj["tool"]?.jsonPrimitive?.content)
        assertEquals(
            "+81-90-1234-5678",
            obj["args"]?.jsonObject?.get("phoneNumber")?.jsonPrimitive?.content,
        )
    }

    @Test
    fun `serializes and deserializes device tool result`() {
        val okResult = DeviceToolResult(
            requestId = "req-4",
            ok = true,
            result = buildJsonObject { put("opened", JsonPrimitive(true)) },
        )
        val okJson = CompanionJson.encodeToString(okResult)
        val decodedOk = CompanionJson.decodeFromString<DeviceToolResult>(okJson)
        assertEquals("req-4", decodedOk.requestId)
        assertTrue(decodedOk.ok)
        assertEquals("true", decodedOk.result?.get("opened")?.jsonPrimitive?.content)
        assertNull(decodedOk.error)

        val errResult = DeviceToolResult(
            requestId = "req-5",
            ok = false,
            error = "Permission denied",
        )
        val errJson = CompanionJson.encodeToString(errResult)
        val decodedErr = CompanionJson.decodeFromString<DeviceToolResult>(errJson)
        assertEquals("req-5", decodedErr.requestId)
        assertFalse(decodedErr.ok)
        assertNull(decodedErr.result)
        assertEquals("Permission denied", decodedErr.error)
    }
}
