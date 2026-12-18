package com.openmausbot.companion.core.e2e

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.security.spec.ECFieldFp
import javax.crypto.KeyAgreement

const val PUBLIC_KEY_BYTES = 65
private const val COORDINATE_BYTES = 32

/** `publicKey` is the 65-byte uncompressed SEC1 encoding. */
class P256KeyPair(val privateKey: ECPrivateKey, val publicKey: ByteArray)

object P256 {
    private val params: ECParameterSpec = AlgorithmParameters.getInstance("EC").run {
        init(ECGenParameterSpec("secp256r1"))
        getParameterSpec(ECParameterSpec::class.java)
    }
    private val p = (params.curve.field as ECFieldFp).p

    fun generate(): P256KeyPair {
        val pair = KeyPairGenerator.getInstance("EC").run {
            initialize(params)
            generateKeyPair()
        }
        val w = (pair.public as ECPublicKey).w
        return P256KeyPair(pair.private as ECPrivateKey, byteArrayOf(0x04) + fixed(w.affineX) + fixed(w.affineY))
    }

    /** For fixed keys (test vectors); the caller vouches that `publicKey` belongs to `privateKey`. */
    fun keyPair(privateKey: ByteArray, publicKey: ByteArray): P256KeyPair {
        requireNotNull(parsePublic(publicKey)) { "not a P-256 public key" }
        val spec = ECPrivateKeySpec(BigInteger(1, privateKey), params)
        return P256KeyPair(KeyFactory.getInstance("EC").generatePrivate(spec) as ECPrivateKey, publicKey.copyOf())
    }

    /** Only the 65-byte uncompressed form with both coordinates below p and the point on the curve (spec section 1). */
    fun parsePublic(bytes: ByteArray): ECPublicKey? {
        if (bytes.size != PUBLIC_KEY_BYTES || bytes[0] != 0x04.toByte()) return null
        val x = BigInteger(1, bytes.copyOfRange(1, 1 + COORDINATE_BYTES))
        val y = BigInteger(1, bytes.copyOfRange(1 + COORDINATE_BYTES, PUBLIC_KEY_BYTES))
        if (x >= p || y >= p) return null
        val rhs = x.pow(3).add(params.curve.a.multiply(x)).add(params.curve.b).mod(p)
        if (y.multiply(y).mod(p) != rhs) return null
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), params)) as ECPublicKey
    }

    fun isPublicKey(bytes: ByteArray): Boolean = parsePublic(bytes) != null

    /** The 32-byte X coordinate of the shared point. */
    fun dh(privateKey: ECPrivateKey, publicKey: ByteArray): ByteArray {
        val peer = parsePublic(publicKey) ?: throw NoiseException("bad_point")
        return KeyAgreement.getInstance("ECDH").run {
            init(privateKey)
            doPhase(peer, true)
            generateSecret()
        }
    }

    private fun fixed(value: BigInteger): ByteArray {
        val raw = value.toByteArray()
        return if (raw.size >= COORDINATE_BYTES) raw.copyOfRange(raw.size - COORDINATE_BYTES, raw.size)
        else ByteArray(COORDINATE_BYTES - raw.size) + raw
    }
}
