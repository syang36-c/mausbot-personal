package com.openmausbot.companion.core.e2e

import java.util.HexFormat
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.TestFactory

private val HEX = HexFormat.of()
private fun bytes(hex: String): ByteArray = HEX.parseHex(hex)
private fun hex(bytes: ByteArray): String = HEX.formatHex(bytes)

private fun resource(name: String): ByteArray =
    checkNotNull(VectorsTest::class.java.getResourceAsStream("/e2e/$name")) { "missing e2e/$name" }.use { it.readBytes() }

private val TEXT = resource("v1.json")
private val V: JsonObject = Json.parseToJsonElement(TEXT.decodeToString()).jsonObject

private fun JsonElement.str(name: String): String = jsonObject.getValue(name).jsonPrimitive.content
private fun JsonElement.list(name: String) = jsonObject.getValue(name).jsonArray
private fun JsonElement.obj(name: String) = jsonObject.getValue(name).jsonObject

class VectorsTest {
    private val inputs = V.obj("inputs")
    private val v1 = V.obj("V1")
    private val transportPublic = bytes(v1.str("transportPublic"))
    private fun pskOf(name: String) = bytes(v1.list("credentials").first { it.str("name") == name }.str("psk"))
    private val phoneE = P256.keyPair(bytes(inputs.str("phoneEphemeralPrivate")), bytes(v1.str("phoneEphemeralPublic")))
    private val computerE = P256.keyPair(bytes(inputs.str("computerEphemeralPrivate")), bytes(v1.str("computerEphemeralPublic")))
    private val transportKeyPair = P256.keyPair(bytes(inputs.str("transportPrivate")), transportPublic)
    private val payload1 = inputs.str("payload1").toByteArray()
    private val conn = inputs.str("connB64u")

    private fun phone(transport: Transport, pskName: String, trace: MutableList<TraceStep>? = null) =
        PhoneHandshake(transportPublic, pskOf(pskName), transport, payload1, conn, phoneE, trace)

    private fun v2Session(): SessionKeys = phone(Transport.RELAY, "device").finish(bytes(V.obj("V2").str("message2")))

    @Test
    fun `vectors match their pinned SHA-256`() {
        val (digest, name) = resource("v1.sha256").decodeToString().trim().split(Regex("\\s+"))
        assertEquals("v1.json", name)
        assertEquals("5471a0070ddbb69dca34dee6da550de4581e8e1a40e22e0f97873d539793bf4e", digest)
        assertEquals(digest, hex(sha256(TEXT)))
    }

    @Test
    fun `V1 derives keyId and every credential value`() {
        assertEquals(v1.str("transportPublicB64u"), b64u(transportPublic))
        assertContentEquals(transportPublic, fromB64u(v1.str("transportPublicB64u")))
        assertEquals(v1.str("keyId"), hex(keyId(transportPublic)))
        assertEquals(v1.str("hostIdB64u"), b64u(bytes(inputs.str("hostId"))))
        for (credential in v1.list("credentials")) {
            val hash = credentialHash(credential.str("token"))
            assertEquals(credential.str("credHash"), hex(hash))
            assertEquals(credential.str("psk"), hex(psk(hash, keyId(transportPublic))))
            val adm = admission(hash, bytes(inputs.str("hostId")))
            assertEquals(credential.str("adm"), hex(adm))
            assertEquals(credential.str("admB64u"), b64u(adm))
            assertEquals(credential.str("admHash"), b64u(sha256(adm)))
        }
    }

    @Test
    fun `V1 DH outputs are the X coordinate`() {
        val es = v1.obj("dh").str("es")
        assertEquals(es, hex(P256.dh(phoneE.privateKey, transportPublic)))
        assertEquals(es, hex(P256.dh(transportKeyPair.privateKey, phoneE.publicKey)))
        assertEquals(v1.obj("dh").str("ee"), hex(P256.dh(phoneE.privateKey, computerE.publicKey)))
    }

    @TestFactory
    fun `V1 accepts only the canonical uncompressed point`() = v1.list("points").map { point ->
        DynamicTest.dynamicTest(point.str("name")) {
            val valid = point.jsonObject.getValue("valid").jsonPrimitive.content.toBoolean()
            assertEquals(valid, P256.isPublicKey(bytes(point.str("hex"))))
            if (!valid) assertFailsWith<NoiseException> { P256.dh(phoneE.privateKey, bytes(point.str("hex"))) }
        }
    }

    @TestFactory
    fun `V2 and V3 initiator matches every step`() = listOf("V2" to Transport.RELAY, "V3" to Transport.DIRECT).map { (name, transport) ->
        DynamicTest.dynamicTest(name) {
            val vector = V.obj(name)
            assertEquals(transport.byte.toInt(), vector.jsonObject.getValue("transport").jsonPrimitive.int)
            assertEquals(vector.str("prologue"), hex(prologue(transport)))
            assertEquals(vector.str("payload1"), hex(payload1))
            assertEquals(vector.str("payload2"), hex(inputs.str("payload2").toByteArray()))
            val trace = mutableListOf<TraceStep>()
            val hello = phone(transport, vector.str("psk"), trace)
            assertEquals(vector.str("message1"), hex(hello.message1))
            val keys = hello.finish(bytes(vector.str("message2")))
            val expected = vector.list("trace")
            assertEquals(expected.map { it.str("step") }, trace.map { it.step })
            for ((want, got) in expected.zip(trace)) {
                assertEquals(want.str("h"), hex(got.h), want.str("step"))
                assertEquals(want.str("ck"), hex(got.ck), want.str("step"))
                val k = want.jsonObject.getValue("k").jsonPrimitive
                assertEquals(if (k.isString) k.content else null, got.k?.let(::hex), want.str("step"))
            }
            assertEquals(vector.str("kPc"), hex(keys.kPc))
            assertEquals(vector.str("kCp"), hex(keys.kCp))
            assertEquals(vector.str("handshakeHash"), hex(keys.handshakeHash))
        }
    }

    @Test
    fun `payload1 builder writes the vector bytes`() {
        assertContentEquals(payload1, payload1(bytes(inputs.str("conn")), "vector/1"))
        assertEquals(conn, b64u(bytes(inputs.str("conn"))))
    }

    @Test
    fun `V4 records seal and open byte for byte in both directions`() {
        val keys = v2Session()
        val v4 = V.obj("V4")
        assertEquals(v4.str("kPc"), hex(keys.kPc))
        assertEquals(v4.str("kCp"), hex(keys.kCp))
        val phoneSend = keys.sender()
        val phoneReceive = keys.receiver()
        val computerSend = RecordCipher(keys.kCp)
        val computerReceive = RecordCipher(keys.kPc)
        for (record in v4.list("records")) {
            val (sender, receiver) = if (record.str("direction") == "pc") phoneSend to computerReceive else computerSend to phoneReceive
            val n = record.jsonObject.getValue("n").jsonPrimitive.int.toLong()
            assertEquals(n, sender.nonce)
            assertEquals(n, receiver.nonce)
            assertEquals(record.str("record"), hex(sender.seal(bytes(record.str("frame")))))
            assertEquals(record.str("frame"), hex(receiver.open(bytes(record.str("record")))))
        }
    }

    @TestFactory
    fun `V6 phone hard-stops on a bad message 2`() =
        V.obj("V6").list("handshake").filter { it.str("side") == "phone" }.map { case ->
            DynamicTest.dynamicTest(case.str("name")) {
                assertEquals("hard_stop", case.str("expect"))
                assertEquals("V2", case.str("session"))
                val hello = phone(Transport.RELAY, "device")
                val error = assertFailsWith<NoiseException> { hello.finish(bytes(case.str("message2"))) }
                val payloadReason = mapOf("payload2_wrong_conn" to "payload2_conn", "payload2_v2" to "payload2_version")
                payloadReason[case.str("name")]?.let { assertEquals(it, error.reason) }
            }
        }

    @TestFactory
    fun `V6 records fail at the pinned index`() = V.obj("V6").list("records").map { case ->
        DynamicTest.dynamicTest(case.str("name")) {
            assertEquals("V2", case.str("session"))
            val keys = v2Session()
            val receiver = if (case.str("receiver") == "computer") RecordCipher(keys.kPc) else keys.receiver()
            val failsAt = case.list("records").indexOfFirst { record ->
                runCatching { receiver.open(bytes(record.jsonPrimitive.content)) }
                    .onFailure { assertIs<NoiseException>(it) }
                    .isFailure
            }
            assertEquals(case.jsonObject.getValue("failsAt").jsonPrimitive.int, failsAt)
        }
    }

    @TestFactory
    fun `V7 accepts every valid descriptor`() = V.obj("V7").list("valid").map { case ->
        DynamicTest.dynamicTest(case.str("name")) {
            val value = case.str("value")
            assertEquals(case.jsonObject.getValue("chars").jsonPrimitive.int, value.length)
            val parsed = case.obj("parsed")
            val result = assertIs<Descriptor.Valid>(parseDescriptor(value))
            assertEquals(parsed.str("k"), b64u(result.transportKey))
            assertEquals(parsed["h"]?.jsonPrimitive?.content, result.hostId?.let(::b64u))
            assertEquals(parsed["r"]?.jsonArray?.map { it.jsonPrimitive.content }, result.relays)
            assertEquals(parsed["routes"]?.jsonPrimitive?.content ?: "any", result.routes.name.lowercase())
        }
    }

    @TestFactory
    fun `V7 refuses or asks for an update on every invalid descriptor`() = V.obj("V7").list("invalid").map { case ->
        DynamicTest.dynamicTest(case.str("name")) {
            assertEquals(case.jsonObject.getValue("chars").jsonPrimitive.int, case.str("value").length)
            when (case.str("outcome")) {
                "reject" -> assertIs<Descriptor.Reject>(parseDescriptor(case.str("value")))
                "update" -> assertEquals(Descriptor.Update, parseDescriptor(case.str("value")))
                else -> error("unknown outcome")
            }
        }
    }
}
