package com.openmausbot.companion.core

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Registration payload for `PUT /api/phones/self`.
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class PhoneRegistration(
    val installId: String,
    val name: String,
    @EncodeDefault
    val platform: String = "android",
    val appVersion: String? = null,
    val timeZone: String? = null,
    @EncodeDefault
    val capabilities: Map<String, String> = emptyMap(),
    /** The tools this phone implements; the computer offers a bot no others of its apps. */
    val tools: List<String>? = null,
)

/**
 * Job payload returned inside `GET /api/phones/self/jobs`.
 */
@Serializable
data class PhoneJob(
    val id: String,
    val tool: String,
    val arguments: JsonObject = JsonObject(emptyMap()),
    val expiresAt: Long? = null,
)

/**
 * Response envelope for `GET /api/phones/self/jobs`.
 */
@Serializable
data class PhoneJobPollResponse(
    val job: PhoneJob? = null,
)

/**
 * Response envelope for `POST /api/phones/self/jobs/{id}/lease`.
 */
@Serializable
data class PhoneJobLeaseResponse(
    val active: Boolean = false,
)

/**
 * Allowed error codes for `POST /api/phones/self/jobs/{id}/result`.
 */
@Serializable
enum class PhoneJobErrorCode {
    @SerialName("denied")
    DENIED,

    @SerialName("foreground_required")
    FOREGROUND_REQUIRED,

    @SerialName("not_found")
    NOT_FOUND,

    @SerialName("too_large")
    TOO_LARGE,

    @SerialName("unsupported")
    UNSUPPORTED,

    @SerialName("offline")
    OFFLINE,

    @SerialName("timeout")
    TIMEOUT,

    @SerialName("turn_ended")
    TURN_ENDED,
}

/**
 * Result payload for `POST /api/phones/self/jobs/{id}/result`.
 */
@Serializable
data class PhoneJobResult(
    val ok: Boolean,
    val result: JsonObject? = null,
    val error: String? = null,
    val code: PhoneJobErrorCode? = null,
) {
    companion object {
        const val MAX_ERROR_LENGTH = 2000

        fun success(result: JsonObject): PhoneJobResult =
            PhoneJobResult(ok = true, result = result)

        fun failure(
            error: String,
            code: PhoneJobErrorCode? = null,
        ): PhoneJobResult = PhoneJobResult(
            ok = false,
            error = error.take(MAX_ERROR_LENGTH),
            code = code,
        )
    }
}
