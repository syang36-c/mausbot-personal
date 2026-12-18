package com.openmausbot.companion.core.e2e

import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class YamuxTest {
    private class Recorder : YamuxListener {
        val sent = mutableListOf<String>()
        val events = mutableListOf<String>()
        var error: Int? = null
        override fun send(frame: ByteArray) { sent += frame.toHex() }
        override fun accepted(streamId: Int) { events += "accepted $streamId" }
        override fun data(streamId: Int, data: ByteArray) { events += "data $streamId ${data.size}" }
        override fun ended(streamId: Int) { events += "ended $streamId" }
        override fun reset(streamId: Int) { events += "reset $streamId" }
        override fun writable(streamId: Int) { events += "writable $streamId" }
        override fun goAway(code: Long) { events += "goAway $code" }
        override fun pong(value: Long) { events += "pong $value" }
        override fun sessionError(closeCode: Int, reason: String) { error = closeCode }
    }

    @Test
    fun `V5 frames encode and decode byte for byte`() {
        for (element in vectors.getValue("V5").jsonArray) {
            val case = element.jsonObject
            val hex = case.string("hex")
            val frame = YamuxFrame.decode(hex.hexToByteArray())
            val name = case.string("name")
            assertEquals(case.int("type"), frame.type, name)
            assertEquals(case.int("flags"), frame.flags, name)
            assertEquals(case.long("streamId"), frame.streamId, name)
            assertEquals(case.long("length"), frame.length, name)
            assertEquals(hex, frame.encode().toHex(), name)
        }
    }

    @Test
    fun `V6 frames are refused at decode`() {
        for (element in v6("frames")) {
            val case = element.jsonObject
            val error = assertFailsWith<YamuxException>(case.string("name")) { YamuxFrame.decode(case.string("hex").hexToByteArray()) }
            assertEquals(case.string("reason"), error.reason, case.string("name"))
        }
    }

    @Test
    fun `V6 phone session scripts`() {
        val phone = v6("sessions").map { it.jsonObject }.filter { it.string("role") == "phone" }
        assertTrue(phone.isNotEmpty())
        for (case in phone) {
            val name = case.string("name")
            val expect = case.getValue("expect").jsonObject
            val outcome = runScript(case.getValue("steps").jsonArray)
            if ("errorAt" in expect) {
                assertEquals(expect.int("errorAt"), outcome.errorAt, name)
            } else {
                assertNull(outcome.errorAt, name)
                assertEquals(expect.getValue("sent").jsonArray.map { it.jsonPrimitive.content }, outcome.sent, name)
            }
        }
    }

    @Test
    fun `write chunks to the max payload and stops at the send window until a grant`() {
        val recorder = Recorder()
        val mux = YamuxPhoneMux(recorder)
        val id = mux.open()!!
        val payload = ByteArray(300_000) { it.toByte() }
        assertEquals(256 * 1024, mux.write(id, payload))
        val frames = recorder.sent.drop(1).map { it.hexToByteArray() }
        assertEquals(listOf(65_507, 65_507, 65_507, 65_507, 116), frames.map { it.size - YamuxFrame.HEADER_BYTES })
        assertContentEquals(payload.copyOfRange(65_507, 2 * 65_507), YamuxFrame.decode(frames[1]).data)
        assertEquals(0, mux.write(id, payload, 256 * 1024))

        mux.receive(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.ACK, 1, 1_835_008).encode())
        assertEquals(listOf("accepted 1", "writable 1"), recorder.events)
        assertEquals(300_000 - 256 * 1024, mux.write(id, payload, 256 * 1024))
    }

    @Test
    fun `receive window grows by every grant`() {
        val recorder = Recorder()
        val mux = YamuxPhoneMux(recorder)
        mux.open()
        mux.receive(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.ACK, 1, 1_835_008).encode())
        receiveData(mux, 2 * 1024 * 1024)
        mux.consumed(1, 1024 * 1024 - 1)
        assertEquals(1, recorder.sent.size)
        mux.consumed(1, 3)
        assertEquals("000100000000000100100002", recorder.sent.last())
        receiveData(mux, 1024 * 1024 + 2)
        assertNull(recorder.error)
        receiveData(mux, 1)
        assertEquals(YamuxPhoneMux.PROTOCOL_CLOSE_CODE, recorder.error)
        assertEquals("000300000000000000000001", recorder.sent.last())
        assertEquals("reset 1", recorder.events.last())
    }

    @Test
    fun `late frames after a reset are ignored, data after FIN is refused`() {
        val recorder = Recorder()
        val mux = YamuxPhoneMux(recorder)
        mux.open()
        mux.open()
        mux.reset(1)
        mux.receive(YamuxFrame(YamuxFrame.DATA, 0, 1, 1, byteArrayOf(7)).encode())
        mux.receive(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.ACK, 1, 1_835_008).encode())
        assertNull(recorder.error)
        mux.receive(YamuxFrame(YamuxFrame.DATA, YamuxFrame.FIN, 3, 1, byteArrayOf(7)).encode())
        assertEquals(listOf("reset 1", "data 3 1", "ended 3"), recorder.events)
        mux.receive(YamuxFrame(YamuxFrame.DATA, 0, 3, 1, byteArrayOf(7)).encode())
        assertEquals(YamuxPhoneMux.PROTOCOL_CLOSE_CODE, recorder.error)
    }

    @Test
    fun `both FINs end a stream, a ping is answered and GoAway stops new streams`() {
        val recorder = Recorder()
        val mux = YamuxPhoneMux(recorder)
        mux.open()
        mux.finish(1)
        mux.receive(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.ACK or YamuxFrame.FIN, 1, 1_835_008).encode())
        assertEquals(0, mux.write(1, byteArrayOf(1)))
        mux.receive(YamuxFrame(YamuxFrame.DATA, 0, 1, 1, byteArrayOf(7)).encode())
        mux.receive("0002000100000000deadbeef".hexToByteArray())
        mux.receive(YamuxFrame(YamuxFrame.GO_AWAY, 0, 0, YamuxFrame.GO_AWAY_NORMAL).encode())
        assertNull(mux.open())
        assertNull(recorder.error)
        assertEquals(listOf("0001000100000001001c0000", "000100040000000100000000", "0002000200000000deadbeef"), recorder.sent)
        assertEquals(listOf("accepted 1", "writable 1", "ended 1", "goAway 0"), recorder.events)
    }

    private class Outcome(val errorAt: Int?, val sent: List<String>)

    /** Spec section 14, phone role: open, consume and in steps against a fresh mux. */
    private fun runScript(steps: JsonArray): Outcome {
        val recorder = Recorder()
        val mux = YamuxPhoneMux(recorder)
        for ((index, element) in steps.withIndex()) {
            val step = element.jsonObject
            when {
                "open" in step -> mux.open()
                "consume" in step -> step.getValue("consume").jsonObject.let { mux.consumed(it.int("stream"), it.int("bytes")) }
                else -> {
                    val frame = step.getValue("in").jsonObject
                    val header = frame.string("header").hexToByteArray()
                    val length = ((header[8].toInt() and 0xff) shl 24) or ((header[9].toInt() and 0xff) shl 16) or
                        ((header[10].toInt() and 0xff) shl 8) or (header[11].toInt() and 0xff)
                    val payload = if ("fill" in frame) ByteArray(length) { frame.int("fill").toByte() } else (frame["payload"]?.jsonPrimitive?.content ?: "").hexToByteArray()
                    mux.receive(header + payload)
                }
            }
            if (recorder.error != null) return Outcome(index, recorder.sent)
        }
        return Outcome(null, recorder.sent)
    }

    private fun receiveData(mux: YamuxPhoneMux, total: Int) {
        var left = total
        while (left > 0) {
            val size = minOf(left, YamuxFrame.MAX_DATA_PAYLOAD)
            mux.receive(YamuxFrame(YamuxFrame.DATA, 0, 1, size.toLong(), ByteArray(size)).encode())
            left -= size
        }
    }

    private companion object {
        val vectors: JsonObject by lazy {
            val json = YamuxTest::class.java.getResource("/e2e/v1.json")!!.readBytes()
            val pinned = YamuxTest::class.java.getResource("/e2e/v1.sha256")!!.readText().trim().substringBefore(' ')
            val actual = MessageDigest.getInstance("SHA-256").digest(json).toHex()
            assertEquals(pinned, actual, "stale v1.json copy")
            assertEquals("5471a0070ddbb69dca34dee6da550de4581e8e1a40e22e0f97873d539793bf4e", actual)
            Json.parseToJsonElement(json.decodeToString()).jsonObject
        }

        fun v6(section: String) = vectors.getValue("V6").jsonObject.getValue(section).jsonArray
        fun JsonObject.string(key: String) = getValue(key).jsonPrimitive.content
        fun JsonObject.int(key: String) = getValue(key).jsonPrimitive.int
        fun JsonObject.long(key: String) = getValue(key).jsonPrimitive.long
        fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }
        fun String.hexToByteArray() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    }
}
