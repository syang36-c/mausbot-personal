package com.openmausbot.companion.core.e2e

import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private val B64U_ALPHABET = Regex("^[A-Za-z0-9_-]*$")
private val B64U_ENCODER = Base64.getUrlEncoder().withoutPadding()

fun b64u(bytes: ByteArray): String = B64U_ENCODER.encodeToString(bytes)

/** Strict base64url: URL-safe alphabet only, no padding, canonical (re-encoding gives the same text). Null otherwise. */
fun fromB64u(text: String): ByteArray? {
    if (!B64U_ALPHABET.matches(text) || text.length % 4 == 1) return null
    val bytes = Base64.getUrlDecoder().decode(text)
    return if (b64u(bytes) == text) bytes else null
}

fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

fun hmacSha256(key: ByteArray, message: ByteArray): ByteArray =
    Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(key, "HmacSHA256"))
        doFinal(message)
    }

/** Full-length and constant-time; different lengths are simply unequal. */
fun sameBytes(a: ByteArray, b: ByteArray): Boolean = MessageDigest.isEqual(a, b)

const val KEY_ID_BYTES = 16
const val HOST_ID_BYTES = 16

private val PSK_LABEL = "omb-e2e psk v1".toByteArray()
private val ADMISSION_LABEL = "omb-relay admission v1".toByteArray()

/** `SHA256(cred)`: the raw digest of the token's UTF-8 bytes. */
fun credentialHash(token: String): ByteArray = sha256(token.toByteArray())

fun keyId(transportPublicKey: ByteArray): ByteArray = sha256(transportPublicKey).copyOf(KEY_ID_BYTES)

fun psk(credHash: ByteArray, transportKeyId: ByteArray): ByteArray = hmacSha256(credHash, PSK_LABEL + transportKeyId)

/** The relay admission value `adm` the phone sends with its relay `phone` message. */
fun admission(credHash: ByteArray, hostId: ByteArray): ByteArray = hmacSha256(credHash, ADMISSION_LABEL + hostId)
