package com.openmausbot.companion.core.e2e

import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Every handshake or record failure. Each one ends the session; `reason` is for logs and never goes on the wire. */
class NoiseException(val reason: String) : Exception("e2e: $reason")

const val TAG_BYTES = 16
const val MAX_RECORD_BYTES = 65_535
const val MAX_RECORD_PLAINTEXT = MAX_RECORD_BYTES - TAG_BYTES

/** A sender closes the session (1000) before a direction's counter reaches this (spec section 6). */
const val NONCE_LIMIT = 1L shl 32

private val EMPTY = ByteArray(0)

/** AES-256-GCM with nonce `0x00000000 || uint64_be(n)`. */
internal fun aead(mode: Int, key: ByteArray, n: Long, ad: ByteArray, input: ByteArray): ByteArray {
    val nonce = ByteArray(12)
    for (i in 0 until 8) nonce[11 - i] = (n ushr (8 * i)).toByte()
    return Cipher.getInstance("AES/GCM/NoPadding").run {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        updateAAD(ad)
        doFinal(input)
    }
}

/** Noise CipherState: one key and its counter. With no key yet it passes bytes through, as Noise defines. */
internal class CipherState(val key: ByteArray?, n: Long = 0) {
    var n: Long = n
        private set

    fun encrypt(ad: ByteArray, plaintext: ByteArray): ByteArray {
        if (key == null) return plaintext.copyOf()
        if (n >= NONCE_LIMIT) throw NoiseException("nonce_exhausted")
        return aead(Cipher.ENCRYPT_MODE, key, n, ad, plaintext).also { n += 1 }
    }

    fun decrypt(ad: ByteArray, ciphertext: ByteArray): ByteArray {
        if (key == null) return ciphertext.copyOf()
        if (n >= NONCE_LIMIT) throw NoiseException("nonce_exhausted")
        if (ciphertext.size < TAG_BYTES) throw NoiseException("short_ciphertext")
        val out = try {
            aead(Cipher.DECRYPT_MODE, key, n, ad, ciphertext)
        } catch (e: java.security.GeneralSecurityException) {
            throw NoiseException("aead")
        }
        n += 1
        return out
    }
}

/** One direction's transport records; each binary WebSocket message after the handshake is exactly one. */
class RecordCipher internal constructor(key: ByteArray, n: Long) {
    constructor(key: ByteArray) : this(key, 0)

    private val state = CipherState(key.copyOf(), n)

    val nonce: Long get() = state.n

    fun seal(plaintext: ByteArray): ByteArray {
        if (plaintext.size > MAX_RECORD_PLAINTEXT) throw NoiseException("record_too_large")
        return state.encrypt(EMPTY, plaintext)
    }

    fun open(record: ByteArray): ByteArray {
        if (record.size < TAG_BYTES || record.size > MAX_RECORD_BYTES) throw NoiseException("record_size")
        return state.decrypt(EMPTY, record)
    }
}
