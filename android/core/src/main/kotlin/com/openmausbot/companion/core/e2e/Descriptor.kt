package com.openmausbot.companion.core.e2e

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

const val MAX_DESCRIPTOR_CHARS = 1024
const val MAX_RELAY_NODES = 4
private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0
private val RELAY_HOST = Regex("^relay[1-9][0-9]?\\.openmausbot\\.com$")

enum class DescriptorRoutes { ANY, LOCAL }

/** The `e2e` pairing descriptor (spec section 3). */
sealed interface Descriptor {
    /** `hostId` and `relays` are both null or both set. */
    class Valid(
        val transportKey: ByteArray,
        val hostId: ByteArray?,
        val relays: List<String>?,
        val routes: DescriptorRoutes,
    ) : Descriptor

    /** A newer descriptor version: "Update the MausBot app"; never fall back to plain pairing. */
    data object Update : Descriptor

    /** Refuses the whole invite. */
    data class Reject(val reason: String) : Descriptor
}

/** `text` is the b64u of the descriptor JSON, as in the QR link's `e2e` parameter. */
fun parseDescriptor(text: String): Descriptor {
    if (text.length > MAX_DESCRIPTOR_CHARS) return Descriptor.Reject("too_long")
    val bytes = fromB64u(text) ?: return Descriptor.Reject("base64")
    val json = try {
        Json.parseToJsonElement(bytes.decodeToString())
    } catch (e: IllegalArgumentException) {
        return Descriptor.Reject("json")
    }
    val fields = json as? JsonObject ?: return Descriptor.Reject("json")

    val v = (fields["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
    if (v == null || v != Math.floor(v) || v < 1 || v > MAX_SAFE_INTEGER) return Descriptor.Reject("version")
    if (v > 1) return Descriptor.Update

    val transportKey = stringField(fields, "k")?.let(::fromB64u)
    if (transportKey == null || !P256.isPublicKey(transportKey)) return Descriptor.Reject("key")
    if (("h" in fields) != ("r" in fields)) return Descriptor.Reject("relay_pair")
    val routes = when {
        "routes" !in fields -> DescriptorRoutes.ANY
        else -> when (stringField(fields, "routes")) {
            "any" -> DescriptorRoutes.ANY
            "local" -> DescriptorRoutes.LOCAL
            else -> return Descriptor.Reject("routes")
        }
    }
    if ("h" !in fields) return Descriptor.Valid(transportKey, null, null, routes)

    val hostId = stringField(fields, "h")?.let(::fromB64u)
    if (hostId == null || hostId.size != HOST_ID_BYTES) return Descriptor.Reject("host_id")
    val relays = (fields["r"] as? JsonArray) ?: return Descriptor.Reject("relays")
    if (relays.size !in 1..MAX_RELAY_NODES) return Descriptor.Reject("relays")
    val hosts = relays.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
    if (!hosts.all { it != null && RELAY_HOST.matches(it) }) return Descriptor.Reject("relay_host")
    return Descriptor.Valid(transportKey, hostId, hosts.map { it!! }, routes)
}

private fun stringField(fields: JsonObject, name: String): String? =
    (fields[name] as? JsonPrimitive)?.takeIf { it.isString }?.content
