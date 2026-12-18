package com.openmausbot.companion.core.e2e

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull

class NoiseRulesTest {
    private val key = ByteArray(32) { it.toByte() }

    @Test
    fun `strict base64url refuses padding, the standard alphabet and non-canonical text`() {
        assertContentEquals(byteArrayOf(0xfb.toByte(), 0xff.toByte()), fromB64u("-_8"))
        assertNull(fromB64u("-_8="))
        assertNull(fromB64u("+/8"))
        assertNull(fromB64u("-_9"))
        assertNull(fromB64u("A"))
        assertNull(fromB64u("a b"))
    }

    @Test
    fun `message 2 outside 81 to 593 bytes is refused before any crypto`() {
        val t = P256.generate()
        for (size in listOf(0, MIN_HANDSHAKE_MESSAGE - 1, MAX_HANDSHAKE_MESSAGE + 1)) {
            val hello = PhoneHandshake(t.publicKey, key, Transport.DIRECT, payload1(newConn(), "a/1"), "x")
            val error = assertFailsWith<NoiseException> { hello.finish(ByteArray(size)) }
            assertEquals("message2_size", error.reason)
        }
    }

    @Test
    fun `a handshake finishes once`() {
        val hello = PhoneHandshake(P256.generate().publicKey, key, Transport.RELAY, payload1(newConn(), "a/1"), "x")
        assertFailsWith<NoiseException> { hello.finish(ByteArray(10)) }
        assertEquals("finished", assertFailsWith<NoiseException> { hello.finish(ByteArray(10)) }.reason)
    }

    @Test
    fun `payload1 builder refuses a long app name`() {
        assertFailsWith<IllegalArgumentException> { payload1(newConn(), "a".repeat(MAX_APP_CHARS + 1)) }
    }

    @Test
    fun `records outside 16 to 65535 bytes are refused`() {
        assertEquals("record_size", assertFailsWith<NoiseException> { RecordCipher(key).open(ByteArray(15)) }.reason)
        assertEquals("record_size", assertFailsWith<NoiseException> { RecordCipher(key).open(ByteArray(MAX_RECORD_BYTES + 1)) }.reason)
        assertFailsWith<NoiseException> { RecordCipher(key).seal(ByteArray(MAX_RECORD_PLAINTEXT + 1)) }
        val largest = RecordCipher(key).seal(ByteArray(MAX_RECORD_PLAINTEXT))
        assertEquals(MAX_RECORD_BYTES, largest.size)
        assertEquals(MAX_RECORD_PLAINTEXT, RecordCipher(key).open(largest).size)
    }

    @Test
    fun `a sender refuses once n would reach 2^32`() {
        val last = RecordCipher(key, NONCE_LIMIT - 1)
        val record = last.seal(byteArrayOf(1))
        assertEquals(NONCE_LIMIT, last.nonce)
        assertEquals("nonce_exhausted", assertFailsWith<NoiseException> { last.seal(byteArrayOf(1)) }.reason)
        assertContentEquals(byteArrayOf(1), RecordCipher(key, NONCE_LIMIT - 1).open(record))
    }

    @Test
    fun `a generated key pair is a valid point that agrees with its peer`() {
        val a = P256.generate()
        val b = P256.generate()
        assertEquals(PUBLIC_KEY_BYTES, a.publicKey.size)
        assertContentEquals(P256.dh(a.privateKey, b.publicKey), P256.dh(b.privateKey, a.publicKey))
        assertEquals(32, P256.dh(a.privateKey, b.publicKey).size)
    }

    @Test
    fun `descriptor v as a whole float is still an integer version`() {
        val k = b64u(P256.generate().publicKey)
        assertIs<Descriptor.Valid>(parseDescriptor(b64u("""{"v":1.0,"k":"$k"}""".toByteArray())))
        assertIs<Descriptor.Reject>(parseDescriptor(b64u("""{"v":1.5,"k":"$k"}""".toByteArray())))
        assertIs<Descriptor.Reject>(parseDescriptor(b64u("""{"v":null,"k":"$k"}""".toByteArray())))
    }
}
