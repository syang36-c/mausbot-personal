package com.openmausbot.companion.audio

import com.openmausbot.companion.core.UiLanguage
import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.util.Base64
import com.openmausbot.companion.core.LiveGeminiSession
import com.openmausbot.companion.core.LiveRelayCommand
import com.openmausbot.companion.core.Session
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * Native Android client for Gemini Live (`BidiGenerateContent` WebSocket +
 * `/api/live/relay`), matching the desktop app's `Ii` + `De` protocol.
 */
internal class GeminiLiveClient(
    private val session: Session,
    private val liveSession: LiveGeminiSession,
    private val relayToken: String?,
    private val onConnected: () -> Unit,
    private val onSpeakingChanged: (Boolean) -> Unit,
    private val onHeard: (String) -> Unit,
    private val onSaid: (String) -> Unit,
    private val onNotice: (String) -> Unit,
    private val onEnded: (String) -> Unit,
    private val lang: UiLanguage,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true }
    private val httpClient = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private val closed = AtomicBoolean(false)
    private val ready = AtomicBoolean(false)
    private val muted = AtomicBoolean(false)

    private var socket: WebSocket? = null
    private var audioRecord: AudioRecord? = null
    private var audioTrack: AudioTrack? = null
    private var micJob: Job? = null
    private var pollJob: Job? = null

    private var heardBuffer = StringBuilder()
    private var saidBuffer = StringBuilder()
    private var speaking = false
    private var speakingSinceMs: Long? = null
    private val startedAtMs = System.currentTimeMillis()
    private val stateLock = Any()
    private val audioLock = Any()
    private val relayMutex = Mutex()
    private val relayOutbox = mutableListOf<JsonObject>()
    private var relayDelivered = 0
    private var flushJob: Job? = null
    private data class PendingDelegation(val callId: String, val name: String, val timeoutJob: Job)
    private val waitingDelegations = mutableMapOf<String, PendingDelegation>()

    fun start() {
        val wsUrl = liveSession.ws_url?.trim()
        val token = liveSession.token
        val model = liveSession.model
        val parsedUri = wsUrl?.let { runCatching { java.net.URI(it) }.getOrNull() }
        val validEndpoint = parsedUri != null &&
            parsedUri.scheme.equals("wss", ignoreCase = true) &&
            parsedUri.host.equals("generativelanguage.googleapis.com", ignoreCase = true) &&
            parsedUri.userInfo == null
        if (wsUrl.isNullOrBlank() || !validEndpoint || token.isNullOrBlank() || model.isNullOrBlank()) {
            dispatchEnded("missing_session")
            return
        }
        val encoded = URLEncoder.encode(token, "UTF-8")
        val sep = if ('?' in wsUrl) "&" else "?"
        val request = Request.Builder().url("$wsUrl${sep}access_token=$encoded").build()
        socket = httpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val setup = buildJsonObject {
                    putJsonObject("setup") {
                        put("model", model)
                        putJsonObject("sessionResumption") {}
                    }
                }
                webSocket.send(setup.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handleServerText(text)
            }

            override fun onMessage(webSocket: WebSocket, bytes: okio.ByteString) {
                handleServerText(bytes.utf8())
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (closed.compareAndSet(false, true)) {
                    ready.set(false)
                    micJob?.cancel()
                    pollJob?.cancel()
                    cleanupAudio()
                    shutdownHttp()
                    // Never expose raw URL/token in error notices.
                    val safeMsg = t.message?.takeIf { !it.contains("access_token") } ?: lang.pick(en = "Live connection failed.", zh = "实时连接失败。")
                    dispatchNotice(safeMsg)
                    dispatchEnded("connection_lost")
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (closed.compareAndSet(false, true)) {
                    ready.set(false)
                    micJob?.cancel()
                    pollJob?.cancel()
                    cleanupAudio()
                    shutdownHttp()
                    dispatchEnded("connection_lost")
                }
            }
        })
    }

    private val mutedFlow = MutableStateFlow(false)

    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())

    private fun dispatchNotice(msg: String) {
        mainHandler.post { onNotice(msg) }
    }

    private fun dispatchEnded(reason: String) {
        mainHandler.post { onEnded(reason) }
    }

    private fun shutdownHttp() {
        runCatching { httpClient.dispatcher.executorService.shutdown() }
        runCatching { httpClient.connectionPool.evictAll() }
    }

    fun setMuted(mute: Boolean) {
        val prev = muted.getAndSet(mute)
        mutedFlow.value = mute
        synchronized(audioLock) {
            val rec = audioRecord
            if (rec != null && rec.state == AudioRecord.STATE_INITIALIZED) {
                runCatching {
                    if (mute) rec.stop() else rec.startRecording()
                }
            }
        }
        if (mute && !prev && ready.get()) {
            sendJson(buildJsonObject {
                putJsonObject("realtimeInput") {
                    put("audioStreamEnd", true)
                }
            })
        }
    }

    fun close() {
        if (!closed.compareAndSet(false, true)) return
        ready.set(false)
        micJob?.cancel()
        pollJob?.cancel()
        flushJob?.cancel()
        synchronized(stateLock) {
            waitingDelegations.values.forEach { it.timeoutJob.cancel() }
            waitingDelegations.clear()
        }
        socket?.close(1000, "hangup")
        socket = null
        cleanupAudio()
        shutdownHttp()
        scope.cancel()
    }

    private fun handleServerText(raw: String) {
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
        if (obj.containsKey("setupComplete") && !ready.getAndSet(true)) {
            startAudioPipeline()
            relayEvent(buildJsonObject { put("type", "connected") })
            startRelayPollLoop()
            scope.launch(Dispatchers.Main) { onConnected() }
            return
        }

        val serverContent = obj["serverContent"]?.jsonObject
        if (serverContent != null) {
            val heardDelta = serverContent["inputTranscription"]?.jsonObject?.get("text")?.jsonPrimitive?.content
            if (!heardDelta.isNullOrEmpty()) {
                heardBuffer.append(heardDelta)
                val text = heardBuffer.toString()
                scope.launch(Dispatchers.Main) { onHeard(text.takeLast(160)) }
            }

            val parts = serverContent["modelTurn"]?.jsonObject?.get("parts")?.jsonArray
            parts?.forEach { elem ->
                val inline = elem.jsonObject["inlineData"]?.jsonObject ?: return@forEach
                val mime = inline["mimeType"]?.jsonPrimitive?.content ?: return@forEach
                val data = inline["data"]?.jsonPrimitive?.content ?: return@forEach
                if (mime.startsWith("audio/")) {
                    flushHeard()
                    if (!speaking) {
                        speaking = true
                        speakingSinceMs = nowMs()
                        scope.launch(Dispatchers.Main) { onSpeakingChanged(true) }
                    }
                    playPcmBase64(data)
                }
            }

            val saidDelta = serverContent["outputTranscription"]?.jsonObject?.get("text")?.jsonPrimitive?.content
            if (!saidDelta.isNullOrEmpty()) {
                flushHeard()
                saidBuffer.append(saidDelta)
                val text = saidBuffer.toString()
                scope.launch(Dispatchers.Main) { onSaid(text.takeLast(240)) }
            }

            val interrupted = serverContent["interrupted"]?.jsonPrimitive?.content == "true"
            val turnComplete = serverContent["turnComplete"]?.jsonPrimitive?.content == "true"
            if (interrupted) {
                saidBuffer.clear()
                flushAudioTrack()
                endSpeaking()
            } else if (turnComplete) {
                flushHeard()
                saidBuffer.clear()
                endSpeaking()
            }
        }

        val functionCalls = obj["toolCall"]?.jsonObject?.get("functionCalls")?.jsonArray
        if (functionCalls != null && functionCalls.isNotEmpty()) {
            val hadHeard = flushHeard()
            functionCalls.forEach { callEl ->
                val callObj = callEl.jsonObject
                val callId = callObj["id"]?.jsonPrimitive?.content ?: return@forEach
                val name = callObj["name"]?.jsonPrimitive?.content ?: "delegate"
                val delegationId = callId.replace(Regex("[^\\w.:-]"), "").take(120)
                    .ifEmpty { "d${nowMs()}" }
                if (!hadHeard) {
                    val reqText = callObj["args"]?.jsonObject?.get("request")?.jsonPrimitive?.contentOrNull?.trim()
                    if (!reqText.isNullOrEmpty()) {
                        val endMs = nowMs()
                        val startMs = (endMs - 1500L).coerceAtLeast(0L)
                        relayEvent(buildJsonObject {
                            put("type", "heard")
                            put("text", reqText.take(2000))
                            put("startMs", startMs)
                            put("endMs", endMs)
                        })
                    }
                }
                val timeoutJob = scope.launch {
                    delay(DELEGATE_TIMEOUT_MS)
                    val removed = synchronized(stateLock) { waitingDelegations.remove(delegationId) }
                    if (removed != null && !closed.get()) {
                        sendToolResponse(
                            callId = removed.callId,
                            name = removed.name,
                            result = "I am working on it; the result will follow as an update.",
                        )
                    }
                }
                synchronized(stateLock) {
                    waitingDelegations[delegationId] = PendingDelegation(callId, name, timeoutJob)
                }
                relayEvent(buildJsonObject {
                    put("type", "delegate")
                    put("id", delegationId)
                    put("atMs", nowMs())
                })
            }
        }

        val cancelledIds = obj["toolCallCancellation"]?.jsonObject?.get("ids")?.jsonArray
        if (cancelledIds != null && cancelledIds.isNotEmpty()) {
            synchronized(stateLock) {
                cancelledIds.forEach { elem ->
                    val cid = elem.jsonPrimitive.contentOrNull ?: return@forEach
                    val key = cid.replace(Regex("[^\\w.:-]"), "").take(120)
                    waitingDelegations.remove(key)?.timeoutJob?.cancel()
                }
            }
        }
    }

    private fun flushHeard(): Boolean {
        val text = heardBuffer.toString().trim()
        if (text.isEmpty()) return false
        heardBuffer.clear()
        val endMs = nowMs()
        val startMs = (endMs - 1500L).coerceAtLeast(0L)
        relayEvent(buildJsonObject {
            put("type", "heard")
            put("text", text.take(2000))
            put("startMs", startMs)
            put("endMs", endMs)
        })
        return true
    }

    private fun endSpeaking() {
        if (!speaking) return
        speaking = false
        val since = speakingSinceMs
        speakingSinceMs = null
        if (since != null) {
            relayEvent(buildJsonObject {
                put("type", "spoke")
                put("startMs", since)
                put("endMs", nowMs())
            })
        }
        scope.launch(Dispatchers.Main) { onSpeakingChanged(false) }
    }

    @SuppressLint("MissingPermission")
    private fun startAudioPipeline() {
        val outMin = AudioTrack.getMinBufferSize(
            OUTPUT_SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(OUTPUT_SAMPLE_RATE / 5 * 2)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setSampleRate(OUTPUT_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .build(),
            )
            .setBufferSizeInBytes(outMin)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        track.play()
        audioTrack = track

        val inMin = AudioRecord.getMinBufferSize(
            INPUT_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(MIC_CHUNK_BYTES * 2)
        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            INPUT_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            inMin,
        )
        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            scope.launch(Dispatchers.Main) { onNotice(lang.pick(en = "Microphone unavailable.", zh = "无法使用麦克风。")) }
            return
        }
        record.startRecording()
        audioRecord = record

        micJob = scope.launch {
            val buf = ByteArray(MIC_CHUNK_BYTES)
            while (isActive && !closed.get()) {
                if (muted.get()) {
                    mutedFlow.first { !it }
                    continue
                }
                val read = synchronized(audioLock) {
                    val rec = audioRecord ?: return@synchronized -1
                    runCatching { rec.read(buf, 0, buf.size) }.getOrDefault(-1)
                }
                if (read > 0 && ready.get() && !muted.get() && !closed.get()) {
                    val b64 = Base64.encodeToString(buf, 0, read, Base64.NO_WRAP)
                    sendJson(buildJsonObject {
                        putJsonObject("realtimeInput") {
                            putJsonObject("audio") {
                                put("mimeType", "audio/pcm;rate=16000")
                                put("data", b64)
                            }
                        }
                    })
                }
            }
        }
    }

    private fun playPcmBase64(b64: String) {
        val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return
        synchronized(audioLock) {
            audioTrack?.let { track ->
                if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
                    runCatching { track.write(bytes, 0, bytes.size) }
                }
            }
        }
    }

    private fun flushAudioTrack() {
        synchronized(audioLock) {
            audioTrack?.let { track ->
                runCatching {
                    track.pause()
                    track.flush()
                    track.play()
                }
            }
        }
    }

    private fun cleanupAudio() {
        synchronized(audioLock) {
            runCatching { audioRecord?.stop() }
            runCatching { audioRecord?.release() }
            audioRecord = null
            runCatching { audioTrack?.stop() }
            runCatching { audioTrack?.release() }
            audioTrack = null
        }
    }

    private fun sendJson(obj: JsonObject) {
        if (!closed.get()) {
            socket?.send(obj.toString())
        }
    }

    private fun sendToolResponse(callId: String, name: String, result: String) {
        sendJson(buildJsonObject {
            putJsonObject("toolResponse") {
                putJsonArray("functionResponses") {
                    addJsonObject {
                        put("id", callId)
                        put("name", name)
                        putJsonObject("response") {
                            put("result", result)
                        }
                    }
                }
            }
        })
    }

    private fun relayEvent(event: JsonObject) {
        val token = relayToken ?: return
        if (closed.get()) return
        scope.launch {
            relayMutex.withLock {
                relayOutbox.add(event)
                if (flushJob?.isActive != true) {
                    flushJob = scope.launch { flushRelayOutbox(token) }
                }
            }
        }
    }

    private suspend fun flushRelayOutbox(token: String) {
        while (scope.isActive && !closed.get()) {
            val batch: List<JsonObject>
            val fromIndex: Int
            relayMutex.withLock {
                if (relayOutbox.isEmpty()) return
                batch = relayOutbox.take(MAX_RELAY_BATCH)
                fromIndex = relayDelivered
            }
            try {
                val res = session.relayLive(
                    sessionId = liveSession.session_id,
                    token = token,
                    bodyFields = buildJsonObject {
                        putJsonArray("events") { batch.forEach { add(it) } }
                        put("from", fromIndex)
                    },
                )
                relayMutex.withLock {
                    val count = minOf(batch.size, relayOutbox.size)
                    repeat(count) { relayOutbox.removeAt(0) }
                    relayDelivered += count
                }
                applyCommands(res.commands)
                if (res.closed) return
            } catch (_: Throwable) {
                delay(1000L)
            }
        }
    }

    private fun applyCommands(commands: List<LiveRelayCommand>) {
        for (cmd in commands) {
            if (closed.get()) return
            if (cmd.type == "close") {
                close()
                dispatchEnded("ended")
                return
            }
            val delegId = cmd.delegationId
            if (delegId != null) {
                val pending = synchronized(stateLock) { waitingDelegations.remove(delegId) }
                if (pending != null) {
                    pending.timeoutJob.cancel()
                    sendToolResponse(
                        callId = pending.callId,
                        name = pending.name,
                        result = cmd.content ?: "",
                    )
                    continue
                }
            }
            val content = cmd.content
            if (!content.isNullOrBlank()) {
                sendJson(buildJsonObject {
                    putJsonObject("clientContent") {
                        putJsonArray("turns") {
                            addJsonObject {
                                put("role", "user")
                                putJsonArray("parts") {
                                    addJsonObject { put("text", "$DESKTOP_COMMAND_PREFIX $content") }
                                }
                            }
                        }
                        put("turnComplete", cmd.kind != "thinking")
                    }
                })
            }
        }
    }

    private fun startRelayPollLoop() {
        val token = relayToken ?: return
        pollJob = scope.launch {
            var failures = 0
            while (isActive && !closed.get()) {
                try {
                    val res = session.relayLive(
                        sessionId = liveSession.session_id,
                        token = token,
                        bodyFields = buildJsonObject { put("wait", true) },
                    )
                    failures = 0
                    applyCommands(res.commands)
                    if (res.closed) return@launch
                } catch (_: Throwable) {
                    failures += 1
                    if (failures >= 5) {
                        close()
                        dispatchEnded("relay_unavailable")
                        return@launch
                    }
                    delay(1000L * failures)
                }
            }
        }
    }

    private fun nowMs(): Long = (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L)

    companion object {
        private const val INPUT_SAMPLE_RATE = 16000
        private const val OUTPUT_SAMPLE_RATE = 24000
        private const val MIC_CHUNK_BYTES = 3200 // 100ms of 16kHz 16-bit mono PCM
        private const val DELEGATE_TIMEOUT_MS = 8_000L
        private const val MAX_RELAY_BATCH = 20
        private const val DESKTOP_COMMAND_PREFIX = "[OpenMausBot]"
    }
}
