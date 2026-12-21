package com.openmausbot.companion.core

import java.io.IOException
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

data class SSEEvent(val id: String? = null, val data: String)

/** One decode failure, reduced to fields that can never carry message content. */
data class SseDecodeFailure(val kind: String?, val errorType: String)

data class SseDiagnosticsSnapshot(
    val totalFailures: Long,
    val recent: List<SseDecodeFailure>,
)

/**
 * A transient resync hint from one failed SSE frame.
 *
 * [threadId] is only populated for trusted thread-bearing kinds and is never
 * stored in [SseDiagnostics], logged, or exposed to UI. It flows only through
 * the internal resync hook into [SseResyncGate] and Session's silent reload.
 */
data class SseResyncHint(val threadId: String?, val kind: String?)

/**
 * Deterministic rate limiter for silent resyncs after SSE decode failures.
 *
 * - same-thread resyncs are cooled down for [THREAD_COOLDOWN_MS] (10 s)
 * - any two resyncs are separated by [GLOBAL_INTERVAL_MS] (2 s)
 * - failures with an unknown/untrusted thread id use the fallback path:
 *   reload the currently open thread when there is one, otherwise hydrate,
 *   gated by [UNKNOWN_COOLDOWN_MS] (30 s)
 * - the per-thread timestamp map is capped at [MAX_TRACKED_THREADS] (64)
 */
class SseResyncGate(
    private val clock: () -> Long = { System.nanoTime() / 1_000_000L },
    private val maxTrackedThreads: Int = MAX_TRACKED_THREADS,
) {
    init {
        require(maxTrackedThreads > 0) { "maxTrackedThreads must be positive" }
    }

    sealed interface Decision {
        data class ReloadThread(val threadId: String) : Decision
        data object Hydrate : Decision
        data object Suppressed : Decision
    }

    private val lock = Any()
    private var lastResyncAt: Long? = null
    private var lastFallbackAt: Long? = null
    private val threadResyncAt = LinkedHashMap<String, Long>()

    internal val trackedThreadCount: Int
        get() = synchronized(lock) { threadResyncAt.size }

    fun decide(
        threadId: String?,
        openThreadId: String? = null,
        nowMs: Long = clock(),
    ): Decision = synchronized(lock) {
        val safeThread = threadId?.takeIf(::isValidThreadId)
        if (safeThread == null) {
            // Unknown or untrusted thread id: fallback resync.
            if (cooling(lastFallbackAt, nowMs, UNKNOWN_COOLDOWN_MS)) return@synchronized Decision.Suppressed
            if (cooling(lastResyncAt, nowMs, GLOBAL_INTERVAL_MS)) return@synchronized Decision.Suppressed
            val open = openThreadId?.takeIf(::isValidThreadId)
            if (open != null) {
                if (cooling(threadResyncAt[open], nowMs, THREAD_COOLDOWN_MS)) {
                    return@synchronized Decision.Suppressed
                }
                lastFallbackAt = nowMs
                lastResyncAt = nowMs
                recordThread(open, nowMs)
                Decision.ReloadThread(open)
            } else {
                lastFallbackAt = nowMs
                lastResyncAt = nowMs
                Decision.Hydrate
            }
        } else {
            if (cooling(lastResyncAt, nowMs, GLOBAL_INTERVAL_MS)) return@synchronized Decision.Suppressed
            if (cooling(threadResyncAt[safeThread], nowMs, THREAD_COOLDOWN_MS)) {
                return@synchronized Decision.Suppressed
            }
            lastResyncAt = nowMs
            recordThread(safeThread, nowMs)
            Decision.ReloadThread(safeThread)
        }
    }

    /** Forget all cooldowns, e.g. when the active computer changes. */
    fun reset() {
        synchronized(lock) {
            lastResyncAt = null
            lastFallbackAt = null
            threadResyncAt.clear()
        }
    }

    private fun cooling(since: Long?, nowMs: Long, windowMs: Long): Boolean =
        since != null && nowMs - since < windowMs

    private fun recordThread(threadId: String, nowMs: Long) {
        threadResyncAt.remove(threadId)
        threadResyncAt[threadId] = nowMs
        while (threadResyncAt.size > maxTrackedThreads) {
            val oldest = threadResyncAt.keys.firstOrNull() ?: break
            threadResyncAt.remove(oldest)
        }
    }

    companion object {
        const val THREAD_COOLDOWN_MS = 10_000L
        const val GLOBAL_INTERVAL_MS = 2_000L
        const val UNKNOWN_COOLDOWN_MS = 30_000L
        const val MAX_TRACKED_THREADS = 64
        const val MAX_THREAD_ID_LENGTH = 128

        private val THREAD_ID = Regex("^[A-Za-z0-9._:-]+$")

        fun isValidThreadId(threadId: String?): Boolean =
            threadId != null &&
                threadId.isNotEmpty() &&
                threadId.length <= MAX_THREAD_ID_LENGTH &&
                THREAD_ID.matches(threadId)
    }
}

/**
 * Process-wide, content-free diagnostics for frames the stream could not
 * decode. The raw JSON is only inspected for a safe `kind` token and is never
 * stored, logged, or exposed.
 */
object SseDiagnostics {
    const val MAX_RECENT = 20
    private val KNOWN_KINDS = setOf(
        "hello",
        "message",
        "message.patch",
        "thread",
        "bot",
        "bot.deleted",
        "bot.queued",
        "group",
        "group.deleted",
        "departmentMeta",
        "sections",
        "notify",
        "notifications.read",
        "screen",
        "computer",
        "config",
        "runtime",
        "device.tool_request",
    )
    private val SAFE_ERROR = Regex("^[A-Za-z0-9_.$]{1,80}$")
    private val RESYNC_THREAD_KINDS = setOf("message", "message.patch", "thread")

    /**
     * Frames larger than this are not parsed a second time just to name their
     * kind: a broken giant is already counted, and a second parse is the cost
     * the diagnostics must never add.
     */
    internal const val MAX_SAFE_KIND_JSON_CHARS = 65_536

    private val totalFailures = AtomicLong(0)
    private val recent = ArrayDeque<SseDecodeFailure>()
    private val lock = Any()

    @Volatile
    var observer: ((SseDecodeFailure) -> Unit)? = null

    /** The safe fields one failed frame may contribute, parsed at most once. */
    internal data class FrameMeta(val kind: String?, val threadId: String?)

    /**
     * Inspect a failed frame once, only while it is within
     * [MAX_SAFE_KIND_JSON_CHARS], to recover the safe `kind` and a resync-only
     * `threadId`. The thread id is kept only for the three thread-bearing
     * protocol kinds and only when it passes [SseResyncGate.isValidThreadId].
     */
    internal fun safeFrameMetaFrom(rawJson: String): FrameMeta? {
        if (rawJson.length > MAX_SAFE_KIND_JSON_CHARS) return null
        return runCatching {
            val objectValue = CompanionJson.parseToJsonElement(rawJson) as? JsonObject
                ?: return@runCatching null
            val primitive = objectValue["kind"] as? JsonPrimitive ?: return@runCatching null
            if (!primitive.isString) return@runCatching null
            val kind = primitive.content.takeIf(KNOWN_KINDS::contains) ?: return@runCatching null
            val threadPrimitive = objectValue["threadId"] as? JsonPrimitive
            val threadId = if (kind in RESYNC_THREAD_KINDS && threadPrimitive?.isString == true) {
                threadPrimitive.content.takeIf(SseResyncGate::isValidThreadId)
            } else {
                null
            }
            FrameMeta(kind = kind, threadId = threadId)
        }.getOrNull()
    }

    internal fun safeKindFrom(rawJson: String): String? = safeFrameMetaFrom(rawJson)?.kind

    fun recordFailure(kind: String?, error: Throwable?) {
        val safeKind = kind?.takeIf(KNOWN_KINDS::contains)
        val rawErrorType = error?.javaClass?.simpleName ?: "DecodeError"
        val safeErrorType = rawErrorType.takeIf(SAFE_ERROR::matches) ?: "DecodeError"
        val failure = SseDecodeFailure(kind = safeKind, errorType = safeErrorType)
        totalFailures.incrementAndGet()
        synchronized(lock) {
            recent.addLast(failure)
            while (recent.size > MAX_RECENT) recent.removeFirst()
        }
        runCatching { observer?.invoke(failure) }
    }

    fun snapshot(): SseDiagnosticsSnapshot {
        val copy = synchronized(lock) { recent.toList() }
        return SseDiagnosticsSnapshot(totalFailures.get(), copy)
    }

    fun reset() {
        totalFailures.set(0)
        synchronized(lock) { recent.clear() }
    }
}

/** A line-oriented parser whose empty input line is the SSE event terminator. */
class SSEParser {
    private val fields = mutableListOf<Pair<String, String>>()

    fun line(raw: String): SSEEvent? {
        val line = raw.removeSuffix("\r")
        if (line.isEmpty()) {
            val event = event(fields)
            fields.clear()
            return event
        }
        if (line.startsWith(':')) return null
        val colon = line.indexOf(':')
        if (colon < 0) return null
        var value = line.substring(colon + 1)
        if (value.startsWith(' ')) value = value.drop(1)
        fields += line.substring(0, colon) to value
        return null
    }

    /** Discards an event that never received its terminating blank line. */
    fun reset() {
        fields.clear()
    }

    companion object {
        internal fun event(fields: List<Pair<String, String>>): SSEEvent? {
            var id: String? = null
            val data = mutableListOf<String>()
            fields.forEach { (name, value) ->
                when (name) {
                    "id" -> id = value
                    "data" -> data += value
                }
            }
            return data.takeIf { it.isNotEmpty() }?.let { SSEEvent(id, it.joinToString("\n")) }
        }
    }
}

/**
 * Malformed JSON drops one frame; unknown frame kinds decode as [Frame.Unknown]
 * and keep the stream alive.
 */
fun eventStream(
    request: Request,
    client: OkHttpClient,
    onResyncHint: ((SseResyncHint) -> Unit)? = null,
): Flow<StreamFrame> = callbackFlow {
    val call = client.newCall(request)
    val responseRef = AtomicReference<Response?>(null)
    val reader = launch(Dispatchers.IO) {
        try {
            val response = call.execute()
            responseRef.set(response)
            if (response.code != 200) throw APIError.Status(response.code)
            val body = response.body ?: throw APIError.Transport("The computer sent an empty event stream.")
            val source = body.source()
            val parser = SSEParser()

            while (isActive) {
                val line = source.readUtf8Line() ?: break
                val event = parser.line(line) ?: continue
                val decoded = runCatching {
                    CompanionJson.decodeFromString<StreamFrame>(event.data)
                }
                val frame = decoded.getOrNull()
                if (frame == null) {
                    val meta = SseDiagnostics.safeFrameMetaFrom(event.data)
                    SseDiagnostics.recordFailure(
                        kind = meta?.kind,
                        error = decoded.exceptionOrNull(),
                    )
                    runCatching {
                        onResyncHint?.invoke(SseResyncHint(threadId = meta?.threadId, kind = meta?.kind))
                    }
                    continue
                }
                send(frame)
            }
            parser.reset()
            close()
        } catch (_: CancellationException) {
            // A collector leaving the flow deliberately tears down the call.
        } catch (error: APIError) {
            close(error)
        } catch (error: IOException) {
            close(APIError.Transport(error.message ?: "Could not reach the computer.", error))
        } finally {
            responseRef.getAndSet(null)?.close()
        }
    }

    awaitClose {
        responseRef.getAndSet(null)?.close()
        call.cancel()
        reader.cancel()
    }
}
