package com.openmausbot.companion.core.e2e

import java.security.SecureRandom
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

const val PROTOCOL_NAME = "Noise_NKpsk0_P256_AESGCM_SHA256"
const val MAX_HANDSHAKE_PAYLOAD = 512
const val MIN_HANDSHAKE_MESSAGE = PUBLIC_KEY_BYTES + TAG_BYTES
const val MAX_HANDSHAKE_MESSAGE = PUBLIC_KEY_BYTES + MAX_HANDSHAKE_PAYLOAD + TAG_BYTES
const val CONN_BYTES = 16
const val MAX_APP_CHARS = 40

/** The prologue's transport byte (spec section 4). */
enum class Transport(val byte: Byte) { RELAY(0x01), DIRECT(0x02) }

fun prologue(transport: Transport): ByteArray = "omb-e2e/1".toByteArray() + byteArrayOf(0x00, transport.byte)

fun newConn(): ByteArray = ByteArray(CONN_BYTES).also { SecureRandom().nextBytes(it) }

/** `{"v":1,"conn":"<b64u>","app":"<app>"}` as UTF-8. */
fun payload1(conn: ByteArray, app: String): ByteArray {
    require(conn.size == CONN_BYTES) { "conn is $CONN_BYTES bytes" }
    require(app.length <= MAX_APP_CHARS) { "app is at most $MAX_APP_CHARS characters" }
    return buildJsonObject {
        put("v", 1)
        put("conn", b64u(conn))
        put("app", app)
    }.toString().toByteArray()
}

/** The symmetric state after one handshake step; `k` is null before the first MixKey. */
class TraceStep(val step: String, val h: ByteArray, val ck: ByteArray, val k: ByteArray?)

/** `kPc` keys phone-to-computer records, `kCp` computer-to-phone. `handshakeHash` is the final `h`. */
class SessionKeys(val kPc: ByteArray, val kCp: ByteArray, val handshakeHash: ByteArray) {
    fun sender(): RecordCipher = RecordCipher(kPc)
    fun receiver(): RecordCipher = RecordCipher(kCp)
}

/**
 * The phone side (initiator) of Noise_NKpsk0_P256_AESGCM_SHA256 (spec section 5). `payload1` is exact bytes so
 * vectors can pin them; `conn` is its b64u conn, which message 2 must echo. Every failure throws NoiseException
 * and is a hard stop.
 */
class PhoneHandshake(
    remoteStatic: ByteArray,
    psk: ByteArray,
    transport: Transport,
    payload1: ByteArray,
    private val conn: String,
    private val ephemeral: P256KeyPair = P256.generate(),
    private val trace: MutableList<TraceStep>? = null,
) {
    private var h: ByteArray
    private var ck: ByteArray
    private var cipher = CipherState(null)
    private var finished = false

    val message1: ByteArray

    init {
        if (!P256.isPublicKey(remoteStatic)) throw NoiseException("bad_point")
        if (psk.size != 32) throw NoiseException("bad_psk")
        if (payload1.size > MAX_HANDSHAKE_PAYLOAD) throw NoiseException("payload_too_large")
        h = PROTOCOL_NAME.toByteArray().copyOf(32)
        ck = h.copyOf()
        mark("init")
        mixHash(prologue(transport))
        mark("prologue")
        mixHash(remoteStatic)
        mark("s")
        mixKeyAndHash(psk)
        mark("msg1.psk")
        mixHash(ephemeral.publicKey)
        mixKey(ephemeral.publicKey)
        mark("msg1.e")
        mixKey(P256.dh(ephemeral.privateKey, remoteStatic))
        mark("msg1.es")
        message1 = ephemeral.publicKey + encryptAndHash(payload1)
        mark("msg1.payload")
    }

    fun finish(message2: ByteArray): SessionKeys {
        if (finished) throw NoiseException("finished")
        finished = true
        if (message2.size !in MIN_HANDSHAKE_MESSAGE..MAX_HANDSHAKE_MESSAGE) throw NoiseException("message2_size")
        val re = message2.copyOf(PUBLIC_KEY_BYTES)
        val ee = P256.dh(ephemeral.privateKey, re)
        mixHash(re)
        mixKey(re)
        mark("msg2.e")
        mixKey(ee)
        mark("msg2.ee")
        val payload2 = decryptAndHash(message2.copyOfRange(PUBLIC_KEY_BYTES, message2.size))
        mark("msg2.payload")
        checkPayload2(payload2)
        val (kPc, kCp) = hkdf(ck, ByteArray(0), 2)
        return SessionKeys(kPc, kCp, h)
    }

    private fun checkPayload2(bytes: ByteArray) {
        val value = try {
            Json.parseToJsonElement(bytes.decodeToString()) as? JsonObject
        } catch (e: IllegalArgumentException) {
            null
        }
        val v = value?.get("v") as? JsonPrimitive
        if (v == null || v.isString || v.doubleOrNull != 1.0) throw NoiseException("payload2_version")
        val echoed = value["conn"] as? JsonPrimitive
        if (echoed == null || !echoed.isString || echoed.content != conn) throw NoiseException("payload2_conn")
    }

    private fun mark(step: String) {
        trace?.add(TraceStep(step, h, ck, cipher.key))
    }

    private fun mixHash(data: ByteArray) {
        h = sha256(h + data)
    }

    private fun mixKey(ikm: ByteArray) {
        val (nextCk, key) = hkdf(ck, ikm, 2)
        ck = nextCk
        cipher = CipherState(key)
    }

    private fun mixKeyAndHash(ikm: ByteArray) {
        val (nextCk, tempH, key) = hkdf(ck, ikm, 3)
        ck = nextCk
        mixHash(tempH)
        cipher = CipherState(key)
    }

    private fun encryptAndHash(plaintext: ByteArray): ByteArray = cipher.encrypt(h, plaintext).also { mixHash(it) }

    private fun decryptAndHash(ciphertext: ByteArray): ByteArray = cipher.decrypt(h, ciphertext).also { mixHash(ciphertext) }
}

/** Noise HKDF: `temp = HMAC(ck, ikm)`, `out_i = HMAC(temp, out_{i-1} || byte(i))`. */
private fun hkdf(ck: ByteArray, ikm: ByteArray, outputs: Int): List<ByteArray> {
    val temp = hmacSha256(ck, ikm)
    val out = ArrayList<ByteArray>(outputs)
    for (i in 1..outputs) out += hmacSha256(temp, (out.lastOrNull() ?: ByteArray(0)) + byteArrayOf(i.toByte()))
    return out
}
