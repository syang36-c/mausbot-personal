package com.openmausbot.companion.core

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.URI
import java.net.UnknownHostException
import java.util.Base64
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.future.await
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import com.openmausbot.companion.core.e2e.E2eTunnel
import okio.BufferedSink

internal data class ConnectionEndpoint(val baseUrl: HttpUrl, val dns: Dns)

/** One tunnel per pairing and credential, shared by every client the session builds for it; each lookup hands it the connection's current routes for its next dial. The lock covers map edits only. */
internal object E2eTunnels {
    private val open = HashMap<String, E2eTunnel>()

    fun forConnection(connection: Connection, token: String, outer: OkHttpClient): E2eTunnel? {
        val pin = connection.e2e ?: return null
        val key = com.openmausbot.companion.core.e2e.fromB64u(pin.key)
            ?: throw IllegalStateException("The pinned computer key is unreadable. Pair again.")
        val routes = connection.e2eRoutes
        val id = tunnelKey(pin.key, token)
        return synchronized(this) { open.getOrPut(id) { E2eTunnel(key, token, routes, outer) }.also { it.routes = routes } }
    }

    fun closeFor(connection: Connection?, token: String?) {
        val pin = connection?.e2e ?: return
        val id = token?.let { tunnelKey(pin.key, it) }
        val closing = synchronized(this) {
            val prefix = "${pin.key}|"
            val keys = open.keys.filter { if (id == null) it.startsWith(prefix) else it == id }
            keys.mapNotNull(open::remove)
        }
        closing.forEach { runCatching { it.close() } }
    }

    fun closeAll() {
        val closing = synchronized(this) { open.values.toList().also { open.clear() } }
        closing.forEach { runCatching { it.close() } }
    }

    internal fun openCount(): Int = synchronized(this) { open.size }

    private fun tunnelKey(pinKey: String, token: String): String =
        pinKey + "|" + com.openmausbot.companion.core.e2e.b64u(com.openmausbot.companion.core.e2e.credentialHash(token))
}

/** The durable pairing result together with the route that actually redeemed it. */
data class PairingOutcome(
    val response: PairResponse,
    val connection: Connection,
)

/** No automatically permitted route identified itself and completed the logical pairing. */
class PairingRouteError(val attemptedRoutes: List<String>) : IOException(
    "Couldn't reach this computer through any available route " +
        "(${attemptedRoutes.joinToString()}). Keep Phone access turned on in OpenMausBot, then try again.",
)

/** Keep the same code and request id after an uncertain redemption or rate-limit refusal. */
class ServerPairingRetryError(cause: IOException) : IOException(
    if (cause is APIError.Status && cause.code == 429) cause.message
    else "Could not finish connecting to the server. Try again with the same code.", cause,
)

internal const val SCOPED_IPV6_HTTP_HOST = "scoped-ipv6.openmausbot.invalid"

/**
 * OkHttp deliberately rejects RFC 6874 zone identifiers in HttpUrl hosts.
 * A bare IPv6 literal makes OkHttp bypass Dns entirely, so a zoned address
 * uses a private synthetic hostname in HttpUrl. ScopedIpv6Dns maps that name
 * straight to the scoped Inet6Address OkHttp passes to Socket.connect.
 */
internal fun Connection.httpEndpoint(fallbackDns: Dns): ConnectionEndpoint? {
    val dialingEndpoint = activeEndpoint
        ?: CompanionEndpoint.direct(host, port, priority = 0)
        ?: return null
    if (!allowsEndpoint(dialingEndpoint)) return null
    return runCatching {
        val dialingHost = dialingEndpoint.host
        val dialingPort = dialingEndpoint.port
        val dialingScheme = if (dialingEndpoint.isSecure) "https" else "http"
        val bareHost = if (dialingHost.startsWith('[') && dialingHost.endsWith(']')) {
            dialingHost.substring(1, dialingHost.length - 1)
        } else {
            dialingHost
        }
        val zoneAt = if (':' in bareHost) bareHost.indexOf('%') else -1
        require(zoneAt < 0 || zoneAt < bareHost.lastIndex) { "IPv6 zone identifier is empty" }
        val addressHost = if (zoneAt >= 0) bareHost.substring(0, zoneAt) else bareHost
        val httpHost = if (zoneAt >= 0) SCOPED_IPV6_HTTP_HOST else addressHost
        val zone = if (zoneAt >= 0) bareHost.substring(zoneAt + 1) else null
        val url = HttpUrl.Builder()
            .scheme(dialingScheme)
            .host(httpHost)
            .port(dialingPort)
            .build()
        val dns = if (zone == null) {
            fallbackDns
        } else {
            ScopedIpv6Dns(url.host, addressHost, zone, fallbackDns)
        }
        ConnectionEndpoint(url, dns)
    }.getOrNull()
}

internal class ScopedIpv6Dns(
    private val targetHost: String,
    private val addressHost: String,
    private val zone: String,
    private val fallback: Dns,
) : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        if (!hostname.equals(targetHost, ignoreCase = true)) return fallback.lookup(hostname)
        val unscoped = InetAddress.getByName(addressHost) as? Inet6Address
            ?: throw UnknownHostException("$addressHost is not an IPv6 address")
        val scoped = zone.toIntOrNull()?.let { scopeId ->
            if (scopeId <= 0) throw UnknownHostException("Invalid IPv6 scope id: $zone")
            Inet6Address.getByAddress(addressHost, unscoped.address, scopeId)
        } ?: run {
            val networkInterface = NetworkInterface.getByName(zone)
                ?: throw UnknownHostException("No network interface named $zone")
            Inet6Address.getByAddress(addressHost, unscoped.address, networkInterface)
        }
        return listOf(scoped)
    }
}

class CompanionClient(
    val connection: Connection,
    private val token: String?,
    private val baseClient: OkHttpClient = OkHttpClient(),
    private val tunnel: E2eTunnel? = token?.let { E2eTunnels.forConnection(connection, it, baseClient) },
) {
    private val base: OkHttpClient = tunnel?.client(baseClient) ?: baseClient
    private val endpoint = tunnel?.let { ConnectionEndpoint(it.baseUrl, it.dns) } ?: connection.httpEndpoint(base.dns)

    private val actionClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .connectTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    /**
     * Share uploads can be tens of MB. A wall-clock [callTimeout] would abort a
     * steady transfer; iOS uses an idle `timeoutInterval` that resets on bytes.
     * Connect/read/write idle limits, no overall call deadline.
     */
    private val uploadClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(UPLOAD_IO_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(UPLOAD_IO_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    suspend fun resetTransport() {
        tunnel?.reset()
        val pool = baseClient.connectionPool
        // Closing a TLS socket writes to it, which Android refuses on the main thread.
        if (pool.idleConnectionCount() > 0) withContext(Dispatchers.IO) { pool.evictAll() }
    }

    /** False only when the encrypted link missed a ping; a plain-HTTP pairing has no ping and relies on its read timeouts. */
    suspend fun probe(): Boolean = tunnel?.probe(PROBE_WINDOW_MS)?.await() ?: true

    @Volatile
    private var environmentVerifiedAtMs: Long = 0L

    private val streamingClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(STREAM_CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(STREAM_IDLE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    private val avatarGenerationClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(AVATAR_GENERATION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .connectTimeout(AVATAR_GENERATION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(AVATAR_GENERATION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(AVATAR_GENERATION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    /**
     * Claude Code's own updater can take minutes on the computer, so this
     * route gets its own deadline instead of the twenty-second action one.
     */
    private val claudeUpdateClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(CLAUDE_UPDATE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .connectTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(CLAUDE_UPDATE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    /** Long-polling client for `/api/phones/self/jobs` (server `PHONE_POLL_MS` is 20s). */
    private val phonePollClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(PHONE_POLL_CALL_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .connectTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(PHONE_POLL_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    private val downloadClient = base.newBuilder()
        .followRedirects(base.followRedirects && !connection.pairedWithServer)
        .followSslRedirects(base.followSslRedirects && !connection.pairedWithServer)
        .dns(endpoint?.dns ?: base.dns)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(DOWNLOAD_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(ACTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    /** Read identity without sending the saved bearer to a potentially replaced server. */
    suspend fun environment(): ServerEnvironment {
        connection.requireServerTransport()
        val publicClient = CompanionClient(connection, null, actionClient)
        return publicClient.send(
            publicClient.makeRequest("GET", "/.well-known/openmausbot/environment"),
            publicClient.actionClient.newBuilder().followRedirects(false).followSslRedirects(false).build(),
        )
    }

    /**
     * Verify the server environment matches [Connection.serverEnvironmentId], caching a
     * matching result for [ENVIRONMENT_CACHE_TTL_MS] so subsequent requests on the same
     * client skip redundant preflights.
     */
    internal suspend fun verifyServerEnvironment() {
        val expected = connection.serverEnvironmentId ?: return
        val now = System.currentTimeMillis()
        val verifiedAt = environmentVerifiedAtMs
        if (verifiedAt > 0L && now - verifiedAt < ENVIRONMENT_CACHE_TTL_MS) return
        if (environment().environmentId != expected) {
            environmentVerifiedAtMs = 0L
            throw APIError.Status(401, "This address belongs to a different server. Pair again to continue.")
        }
        environmentVerifiedAtMs = System.currentTimeMillis()
    }

    suspend fun health(): JsonObject = send(makeRequest("GET", "/api/health"))

    /** Wire support for P1-03; applying the snapshot to a live session is deliberately later. */
    suspend fun connectionMetadata(): CompanionConnectionMetadata =
        send(makeRequest("GET", "/api/companion/endpoints"))

    suspend fun fleet(messages: Int? = 50, soul: Boolean = true): Fleet = send(makeRequest(
        method = "GET",
        path = "/api/bots",
        query = messages?.let { listOf("messages" to it.toString()) }.orEmpty() + if (soul) emptyList() else listOf("soul" to "0"),
    ))

    /** [through] asks the computer to reach back at least to that message (it may return more than [limit] rows). */
    suspend fun messages(threadId: String, before: String? = null, limit: Int = 50, through: String? = null): ThreadPage {
        val query = buildList {
            add("limit" to limit.toString())
            before?.let { add("before" to it) }
            through?.let { add("through" to it) }
        }
        return send(makeRequest("GET", "/api/threads/${segment(threadId)}/messages", query))
    }

    suspend fun messagesAround(threadId: String, messageId: String, limit: Int = 50): ThreadPage = send(
        makeRequest(
            "GET",
            "/api/threads/${segment(threadId)}/messages",
            listOf("limit" to limit.toString(), "around" to messageId),
        ),
    )

    suspend fun search(query: String, limit: Int = 40): List<SearchHit> = send<SearchResponse>(
        makeRequest("GET", "/api/search", listOf("q" to query, "limit" to limit.toString())),
    ).hits

    suspend fun export(threadId: String, format: String): TranscriptExport {
        val raw = perform(makeRequest(
            "GET",
            "/api/threads/${segment(threadId)}/export",
            listOf("format" to format),
        ))
        check(raw)
        val fallback = "transcript.${if (format == "json") "json" else "md"}"
        val filename = raw.headers["Content-Disposition"]
            .orEmpty()
            .split(';')
            .map(String::trim)
            .firstOrNull { it.startsWith("filename=", ignoreCase = true) }
            ?.drop("filename=".length)
            ?.trim('"')
            ?: fallback
        return TranscriptExport(
            data = raw.data,
            filename = filename,
            contentType = raw.headers["Content-Type"] ?: "application/octet-stream",
        )
    }

    suspend fun instances(): List<Instance> = send<InstanceList>(
        makeRequest("GET", "/api/instances"),
    ).instances

    /** Missing capability data fails closed: image prompts must be readable by the selected model. */
    suspend fun imageCapableInstanceIds(): Set<String> = instances()
        .filter { it.capabilities?.images == true }
        .mapTo(mutableSetOf(), Instance::instanceId)

    suspend fun config(): ConfigStatus = send(makeRequest("GET", "/api/config"))

    /**
     * The engine is a setting, not a secret, so it rides the ordinary config
     * write — the same one `VoiceSettings.tsx` sends from its Voice engine
     * group. Only the provider field is written; keys and server addresses
     * stay on the computer.
     */
    suspend fun updateVoiceProvider(provider: VoiceProvider): ConfigStatus = send(
        makeRequest(
            "PUT",
            "/api/config",
            body = buildJsonObject {
                put("tts", buildJsonObject { put("provider", provider.wire) })
            },
        ),
    )

    suspend fun connectorCatalog(): ConnectorCatalog =
        send(makeRequest("GET", "/api/connectors/catalog"))

    suspend fun allConnectorStatuses(): ConnectorStatuses =
        send(makeRequest("GET", "/api/connectors/connected"))

    suspend fun image(threadId: String, messageId: String): ByteArray {
        val raw = perform(makeRequest("GET", "/api/threads/${segment(threadId)}/messages/${segment(messageId)}/image"))
        check(raw)
        return raw.data
    }

    /**
     * Fetch an app-owned file mentioned by one transcript message. The path
     * still names the file on the paired computer, so it is sent in an
     * authenticated JSON body rather than placed in the URL. The server
     * verifies both message provenance and its attachment roots.
     */
    suspend fun downloadFile(threadId: String, messageId: String, path: String, allowOutside: Boolean = false): DownloadedFile {
        val link = LocalMessageLink.resolve(path) as? LocalMessageLink.DesktopFile ?: throw APIError.BadUrl
        val raw = performBounded(
            makeRequest(
                "POST",
                "/api/threads/${safeRouteId(threadId)}/messages/${safeRouteId(messageId)}/file",
                body = buildJsonObject {
                    put("path", link.path)
                    if (allowOutside) put("allowOutsideWorkspace", true)
                },
            ),
            maxBytes = MAXIMUM_FILE_DOWNLOAD_BYTES,
            tooLargeMessage = "That file is larger than 25 MB.",
        )
        check(raw)
        return toDownloadedFile(raw, link.path)
    }

    private fun toDownloadedFile(raw: RawResponse, fallbackPath: String): DownloadedFile {
        val rawContentType = raw.headers["Content-Type"].orEmpty()
        val contentType = if (AttachmentPolicy.validMime(rawContentType)) {
            AttachmentPolicy.normalizedMime(rawContentType)
        } else {
            "application/octet-stream"
        }
        return DownloadedFile(
            data = raw.data,
            filename = downloadFilename(raw.headers["Content-Disposition"], fallbackPath),
            contentType = contentType,
        )
    }

    suspend fun avatar(path: String): ByteArray {
        if (!validAvatarPath(path)) throw APIError.BadUrl
        val raw = perform(makeRequest("GET", path))
        check(raw)
        return raw.data
    }

    suspend fun voices(): List<Voice> = send<VoiceListResponse>(
        makeRequest("GET", "/api/tts/voices"),
    ).voices

    suspend fun routines(sinceMs: Long): RoutinesResponse = send(makeRequest("GET", "/api/routines", query = listOf("since" to sinceMs.toString())))

    suspend fun externalAgents(): ExternalAgentList = send(makeRequest("GET", "/api/external-agents"))

    suspend fun herdrSpaces(): HerdrSpaces = send(makeRequest("GET", "/api/external-agents/spaces"))

    suspend fun externalMachines(): ExternalMachines = send(makeRequest("GET", "/api/external-agents/machines"))

    suspend fun externalScreen(
        agentId: String,
        after: Int? = null,
        limit: Int? = null,
        before: Int? = null,
        subagent: String? = null,
    ): ExternalAgentDetail =
        send(
            makeRequest(
                "GET",
                "/api/external-agents/${segment(agentId)}/screen",
                listOfNotNull(
                    after?.let { "after" to it.toString() },
                    limit?.let { "limit" to it.toString() },
                    before?.let { "before" to it.toString() },
                    subagent?.let { "subagent" to it },
                ),
            ),
        )

    /** 404 when the terminal is not a coordinator. */
    suspend fun coordinatorOverview(agentId: String): CoordinatorOverview =
        send(makeRequest("GET", "/api/external-agents/${segment(agentId)}/overview"))

    suspend fun coordinatorArchive(agentId: String): ArchivedOverview =
        send(makeRequest("GET", "/api/external-agents/${segment(agentId)}/overview", listOf("archived" to "1")))

    /** [action] is one of `OverviewAction` in `shared/coordinator-overview.ts`; [gone] are the ended terminals it is about, [keys] the rows. */
    suspend fun actOnOverview(agentId: String, action: String, gone: List<String>? = null, keys: List<String>? = null): OverviewActionResult {
        val body = buildJsonObject {
            put("action", action)
            if (gone != null) put("gone", JsonArray(gone.map(::JsonPrimitive)))
            if (keys != null) put("keys", JsonArray(keys.map(::JsonPrimitive)))
        }
        return send(makeRequest("POST", "/api/external-agents/${segment(agentId)}/overview", body = body), uploadClient)
    }

    suspend fun externalCommands(agentId: String): List<ExternalAgentCommand> =
        send<ExternalAgentCommands>(makeRequest("GET", "/api/external-agents/${segment(agentId)}/commands")).commands

    suspend fun externalImage(agentId: String, ref: String, subagent: String? = null): DownloadedFile =
        externalPicture(agentId, listOfNotNull("ref" to ref, subagent?.let { "subagent" to it }))

    /** A picture a worker handed in with its job; [path] as `report.shots` has it, 404 for any other. */
    suspend fun externalShot(agentId: String, path: String): DownloadedFile = externalPicture(agentId, listOf("shot" to path))

    private suspend fun externalPicture(agentId: String, query: List<Pair<String, String>>): DownloadedFile {
        val raw = performBounded(
            makeRequest("GET", "/api/external-agents/${segment(agentId)}/image", query),
            maxBytes = MAXIMUM_FILE_DOWNLOAD_BYTES,
            tooLargeMessage = "That image is larger than 25 MB.",
        )
        check(raw)
        val mime = AttachmentPolicy.normalizedMime(raw.headers["Content-Type"].orEmpty())
        return toDownloadedFile(raw, "image.${mime.substringAfter('/', "png")}")
    }

    /** Ends when the computer closes the stream; the caller reconnects and reloads the list. */
    fun externalAgentEvents(): Flow<ExternalAgentEvent> = callbackFlow {
        val call = streamingClient.newCall(
            makeRequest("GET", "/api/external-agents/events").newBuilder().header("Accept", "text/event-stream").build(),
        )
        launch(Dispatchers.IO) {
            try {
                call.execute().use { response ->
                    if (response.code != 200) throw APIError.Status(response.code)
                    val source = response.body?.source() ?: throw APIError.Transport("The computer sent an empty event stream.")
                    val parser = SSEParser()
                    while (isActive) {
                        val line = source.readUtf8Line() ?: break
                        val data = parser.line(line)?.data ?: continue
                        val frame = runCatching { CompanionJson.decodeFromString<ExternalAgentFrame>(data) }.getOrNull()
                        if (frame?.kind == "external_agent.updated") frame.event?.let { this@callbackFlow.send(it) }
                    }
                }
                close()
            } catch (error: IOException) {
                close(if (error is APIError) error else APIError.Transport(error.message ?: "Could not reach the computer.", error))
            }
        }
        awaitClose { call.cancel() }
    }

    /** [force]: the text answers what the terminal asks. [readWaiting]: it was sent before, and is to be read at once. [question]: the one of a coordinator's overview it answers, and [writtenAt] that of the overview it was read in. [leftover]: it tells a coordinator to go on with what an earlier one left. */
    suspend fun sendToExternal(agentId: String, text: String, force: Boolean = false, readWaiting: Boolean = false, question: String? = null, writtenAt: String? = null, leftover: Boolean = false) {
        val body = buildJsonObject {
            put("text", text)
            if (force) put("force", true)
            if (readWaiting) put("now", "waiting")
            if (question != null) putJsonObject("about") {
                put("question", question)
                if (writtenAt != null) put("writtenAt", writtenAt)
            }
            if (leftover) putJsonObject("about") { put("leftover", true) }
        }
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/send", body = body))
    }

    /** Puts a file where the terminal's own machine reads it; returns its path there. */
    suspend fun stageForExternal(agentId: String, data: ByteArray, name: String, mime: String): String {
        val head = jsonBody("mimeType" to mime, "fileName" to name).toString().dropLast(1) + ",\"dataBase64\":\""
        // Written in pieces: 25 MB of base64 as one JSON string would be held several times over.
        val body = object : RequestBody() {
            override fun contentType() = JSON_MEDIA_TYPE
            override fun contentLength() = head.toByteArray().size + (data.size + 2L) / 3 * 4 + 2
            override fun writeTo(sink: BufferedSink) {
                sink.writeUtf8(head)
                for (at in data.indices step BASE64_PIECE) {
                    sink.write(Base64.getEncoder().encode(data.copyOfRange(at, minOf(at + BASE64_PIECE, data.size))))
                }
                sink.writeUtf8("\"}")
            }
        }
        return send<StagedFile>(makeRequest("POST", "/api/external-agents/${segment(agentId)}/paste-image", rawBody = body), uploadClient).path
    }

    suspend fun externalTemplates(): ExternalAgentTemplatesResponse =
        send(makeRequest("GET", "/api/external-agents/templates"))

    suspend fun spawnExternalAgent(
        program: String,
        space: String? = null,
        cwd: String? = null,
        machine: String? = null,
        task: String? = null,
        template: String? = null,
        source: String? = null,
        name: String? = null,
        projectId: String? = null,
    ): ExternalAgentSpawnResult {
        val body = buildJsonObject {
            put("program", program)
            source?.takeIf { it.isNotBlank() }?.let { put("source", it) }
            val m = machine?.trim().orEmpty()
            when {
                m == "win32" || m == "wsl" -> put("machine", m)
                m.isNotEmpty() -> put("on", m)
            }
            task?.takeIf { it.isNotBlank() }?.let { put("task", it) }
            cwd?.takeIf { it.isNotBlank() }?.let { put("cwd", it) }
            name?.takeIf { it.isNotBlank() }?.let { put("name", it) }
            template?.takeIf { it.isNotBlank() }?.let { put("template", it) }
            space?.takeIf { it.isNotBlank() }?.let { put("space", it) }
            projectId?.takeIf { it.isNotBlank() }?.let { put("projectId", it) }
        }
        return send(makeRequest("POST", "/api/external-agents/spawn", body = body))
    }

    suspend fun closeExternalAgent(agentId: String) {
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/close"))
    }

    suspend fun labelExternalAgent(agentId: String, title: String) {
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/label", body = jsonBody("title" to title)))
    }

    suspend fun adoptExternalAgent(agentId: String, botId: String? = null, title: String? = null) {
        val body = buildJsonObject {
            botId?.takeIf { it.isNotBlank() }?.let { put("botId", it) }
            title?.takeIf { it.isNotBlank() }?.let { put("title", it) }
        }
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/adopt", body = body))
    }

    suspend fun fsTree(
        cwd: String,
        path: String? = null,
        machine: String? = null,
        includeHidden: Boolean = false,
    ): FsTreeResponse {
        val query = buildList {
            add("cwd" to cwd)
            path?.takeIf { it.isNotBlank() }?.let { add("path" to it) }
            machine?.takeIf { it.isNotBlank() }?.let { add("machine" to it) }
            if (includeHidden) add("includeHidden" to "1")
        }
        return send(makeRequest("GET", "/api/external-agents/fs/tree", query = query))
    }

    /** [threadId] looks in that bot chat's own machine and folder. */
    suspend fun fsResolve(rawRef: String, cwd: String? = null, machine: String? = null, threadId: String? = null): FsResolved =
        send(makeRequest("POST", "/api/external-agents/fs/resolve", body = jsonBody("rawRef" to rawRef, "cwd" to cwd, "machine" to machine, "threadId" to threadId)))

    suspend fun fsFile(path: String, cwd: String? = null, machine: String? = null): FsFileResponse {
        val query = buildList {
            add("path" to path)
            cwd?.takeIf { it.isNotBlank() }?.let { add("cwd" to it) }
            machine?.takeIf { it.isNotBlank() }?.let { add("machine" to it) }
        }
        return send(makeRequest("GET", "/api/external-agents/fs/file", query = query))
    }

    suspend fun fsRaw(path: String, cwd: String? = null, machine: String? = null): DownloadedFile {
        val query = buildList {
            add("path" to path)
            cwd?.takeIf { it.isNotBlank() }?.let { add("cwd" to it) }
            machine?.takeIf { it.isNotBlank() }?.let { add("machine" to it) }
        }
        val raw = performBounded(
            makeRequest("GET", "/api/external-agents/fs/raw", query = query),
            maxBytes = MAXIMUM_FILE_DOWNLOAD_BYTES,
            tooLargeMessage = "That file is larger than 25 MB.",
        )
        check(raw)
        return toDownloadedFile(raw, path)
    }

    suspend fun gitChanges(cwd: String, machine: String? = null): GitChangesResponse {
        val query = buildList {
            add("cwd" to cwd)
            machine?.takeIf { it.isNotBlank() }?.let { add("machine" to it) }
        }
        return send(makeRequest("GET", "/api/external-agents/git/changes", query = query))
    }

    suspend fun gitDiff(
        cwd: String,
        path: String,
        group: String? = null,
        machine: String? = null,
    ): GitDiffResponse {
        val query = buildList {
            add("cwd" to cwd)
            add("path" to path)
            group?.takeIf { it.isNotBlank() }?.let { add("group" to it) }
            machine?.takeIf { it.isNotBlank() }?.let { add("machine" to it) }
        }
        return send(makeRequest("GET", "/api/external-agents/git/diff", query = query))
    }

    /** Raw terminal input, as xterm hands it to the desktop: `"\r"` is Enter, `"\u001b"` Esc. */
    suspend fun sendExternalKeys(agentId: String, keys: List<String>) {
        val body = buildJsonObject { put("keys", JsonArray(keys.map(::JsonPrimitive))) }
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/keys", body = body))
    }

    suspend fun interruptExternal(agentId: String) {
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/interrupt"))
    }

    suspend fun markExternalSeen(agentId: String, turn: Int?) {
        val body = buildJsonObject { turn?.let { put("seenTurn", it) } }
        sendUnit(makeRequest("POST", "/api/external-agents/${segment(agentId)}/seen", body = body))
    }

    suspend fun overview(botId: String): BotOverview =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/overview"))

    suspend fun createBot(): Bot = send<CreatedBot>(makeRequest("POST", "/api/bots")).bot

    /**
     * Atomically file visible bots under one shared sidebar heading. This is
     * narrower than the desktop's general bot patch: pairing a phone grants
     * organization, never execution-policy edits.
     */
    suspend fun assignSection(name: String, botIds: List<String>): List<Bot> = send<SidebarSectionResponse>(
        makeRequest(
            "POST",
            "/api/sidebar-sections",
            body = buildJsonObject {
                put("name", name)
                put("botIds", JsonArray(botIds.map(::JsonPrimitive)))
            },
        ),
    ).bots

    suspend fun updateProfile(botId: String, patch: BotProfilePatch): Bot {
        val body = CompanionJson.encodeToJsonElement(BotProfilePatch.serializer(), patch).jsonObject
        return send<BotResponse>(
            makeRequest("PATCH", "/api/bots/${segment(botId)}/profile", body = body),
        ).bot
    }

    suspend fun patchBot(botId: String, body: JsonObject): Bot = send<BotResponse>(
        makeRequest("PATCH", "/api/bots/${segment(botId)}", body = body),
    ).bot

    suspend fun deleteBot(botId: String) {
        sendUnit(makeRequest("DELETE", "/api/bots/${segment(botId)}"))
    }

    /**
     * A captured task changes only that task's model. The optional legacy form
     * retains the narrow profile/default model route for older callers.
     */
    suspend fun updateModel(botId: String, selection: ModelSelection, threadId: String? = null): Bot {
        val model = CompanionJson.encodeToJsonElement(ModelSelection.serializer(), selection).jsonObject
        val path = if (threadId == null) "/api/bots/${segment(botId)}/model"
            else "/api/bots/${segment(botId)}/tasks/${segment(threadId)}"
        val body = if (threadId == null) model else buildJsonObject {
            put("modelSelection", model)
            put("requireAvailableModel", true)
        }
        return send<BotResponse>(
            makeRequest("PATCH", path, body = body),
        ).bot
    }

    /** Upload a shared image as raw bytes; [uploadId] makes an interrupted retry idempotent. */
    suspend fun uploadImage(data: ByteArray, mime: String, uploadId: String? = null): String {
        if (!validUploadId(uploadId)) throw APIError.BadUrl
        val normalized = mime.lowercase()
        if (normalized !in AVATAR_MIME_TYPES || data.size > AVATAR_MAX_BYTES) {
            throw APIError.Transport("Choose a PNG, JPEG, GIF, or WebP image up to 10 MB.")
        }
        val saved = send<AttachmentResponse>(
            makeRequest(
                "POST",
                "/api/attachments",
                query = uploadId?.let { listOf("uploadId" to it) }.orEmpty(),
                rawBody = data.toRequestBody(normalized.toMediaType()),
            ),
            uploadClient,
        )
        if (!validUploadedPath(saved.path)) {
            throw APIError.Transport("The uploaded image could not be used.")
        }
        return saved.path
    }

    suspend fun uploadAvatar(data: ByteArray, mime: String): String {
        val path = uploadImage(data, mime)
        val name = path.substringAfterLast('/')
        if (name.isEmpty() || '/' in name) throw APIError.Transport("The uploaded image could not be used.")
        return "/api/attachments/$name"
    }

    /** Upload a supported document. The server picks its storage path; [name] is display metadata. */
    suspend fun uploadFile(data: ByteArray, name: String, mime: String, uploadId: String? = null): UploadedFile {
        if (!validUploadId(uploadId)) throw APIError.BadUrl
        val displayName = name.substringAfterLast('/').substringAfterLast('\\').trim()
        val normalized = mime.lowercase()
        if (
            displayName.isEmpty() || displayName.toByteArray().size > 255 ||
            !validUploadMime(normalized) || data.size > SHARE_FILE_MAX_BYTES
        ) throw APIError.Transport("Choose a file up to 25 MB with a valid filename.")
        val saved = send<FileUploadResponse>(
            makeRequest(
                "POST",
                "/api/files",
                query = buildList {
                    add("name" to displayName)
                    uploadId?.let { add("uploadId" to it) }
                },
                rawBody = data.toRequestBody(normalized.toMediaType()),
            ),
            uploadClient,
        )
        val returnedName = saved.name.trim()
        if (!validUploadedPath(saved.path) || !validUploadedName(returnedName)) {
            throw APIError.Transport("The uploaded file could not be used.")
        }
        return UploadedFile(saved.path, returnedName)
    }

    suspend fun generateAvatar(botId: String, prompt: String): Bot =
        send<GeneratedAvatarResponse>(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/avatar/generate",
                body = jsonBody("prompt" to prompt.take(400)),
            ),
            avatarGenerationClient,
        ).bot

    /**
     * Run Claude Code's updater for one engine on the computer and return the
     * version it now reports. The harness refuses while a Claude turn is
     * running, and its refusal is already worded for a person.
     */
    suspend fun updateClaude(instanceId: String): String {
        if (!isSafeInstanceId(instanceId)) throw APIError.BadUrl
        return send<ClaudeUpdateResponse>(
            makeRequest(
                "POST",
                "/api/instances/$instanceId/claude-update",
                body = JsonObject(emptyMap()),
            ),
            claudeUpdateClient,
        ).version
    }

    suspend fun previewVoice(text: String, voiceId: String): ByteArray = speak(text, voiceId)

    /**
     * One utterance, synthesized on the paired computer. The server caps this
     * at 500 characters; [prepareSpeech] splits a reply into pieces that fit.
     * An empty [voiceId] means the workspace default.
     */
    suspend fun speak(text: String, voiceId: String?): ByteArray {
        val raw = perform(makeRequest(
            "POST",
            "/api/tts/speak",
            body = buildJsonObject {
                put("text", text.take(500))
                if (!voiceId.isNullOrEmpty()) put("voiceId", voiceId)
            },
        ))
        check(raw)
        return raw.data
    }

    /**
     * Split a reply into utterances the way the desktop does — on the server,
     * next to the transform that shapes replies — and learn whether the
     * computer can voice them at all.
     */
    suspend fun prepareSpeech(text: String, voiceId: String?): PreparedSpeech = send(
        makeRequest(
            "POST",
            "/api/tts/prepare",
            body = buildJsonObject {
                put("text", text)
                if (!voiceId.isNullOrEmpty()) put("voiceId", voiceId)
            },
        ),
    )

    suspend fun startLiveSession(botId: String, threadId: String): LiveSessionResponse = send(
        makeRequest(
            "POST",
            "/api/live/session",
            body = buildJsonObject {
                put("botId", botId)
                put("threadId", threadId)
                put("client", "android")
                put("relays", kotlinx.serialization.json.buildJsonArray {
                    add(kotlinx.serialization.json.JsonPrimitive("gemini"))
                })
            },
        ),
    )

    suspend fun endLiveCall(callId: String) {
        sendUnit(
            makeRequest(
                "POST",
                "/api/live/call/end",
                body = buildJsonObject { put("callId", callId) },
            ),
        )
    }

    suspend fun relayLive(
        sessionId: String,
        token: String,
        bodyFields: JsonObject = buildJsonObject {},
    ): LiveRelayResponse = send(
        makeRequest(
            "POST",
            "/api/live/relay",
            body = buildJsonObject {
                put("sessionId", sessionId)
                put("token", token)
                bodyFields.forEach { (k, v) -> put(k, v) }
            },
        ),
    )

    /**
     * Store (or, with an empty string, remove) the workspace's ElevenLabs key.
     * The companion forwards only this shape, and the server checks a
     * non-empty key against the provider before saving it; the key itself
     * never comes back in any response.
     */
    suspend fun updateVoiceKey(key: String) {
        val trimmed = key.trim()
        if (trimmed.toByteArray().size > 512 || trimmed.any(Char::isISOControl)) {
            throw APIError.Transport("That doesn't look like an API key.")
        }
        sendUnit(makeRequest("PUT", "/api/config", body = buildJsonObject {
            put("tts", buildJsonObject { put("key", trimmed) })
        }))
    }

    /** Pick the voice engine: "elevenlabs" or "system". */
    suspend fun updateVoiceProvider(provider: String) {
        sendUnit(makeRequest("PUT", "/api/config", body = buildJsonObject {
            put("tts", buildJsonObject { put("provider", provider) })
        }))
    }

    suspend fun createRoutine(input: RoutineInput): Routine {
        requireSupported(input.schedule)
        requireValidTimeout(input.timeoutMinutes)
        return send<RoutineResponse>(
            makeRequest("POST", "/api/routines", body = routineBody(input)),
        ).routine
    }

    suspend fun updateRoutine(id: String, input: RoutineInput): Routine {
        requireSupported(input.schedule)
        requireValidTimeout(input.timeoutMinutes)
        return send<RoutineResponse>(
            makeRequest("PATCH", "/api/routines/${segment(id)}", body = routineBody(input)),
        ).routine
    }

    suspend fun setRoutineEnabled(id: String, enabled: Boolean): Routine =
        send<RoutineResponse>(
            makeRequest("PATCH", "/api/routines/${segment(id)}", body = buildJsonObject { put("enabled", enabled) }),
        ).routine

    suspend fun runRoutine(id: String): RoutineRun = send<RoutineRunResponse>(
        makeRequest("POST", "/api/routines/${segment(id)}/run"),
    ).run

    suspend fun deleteRoutine(id: String) {
        sendUnit(makeRequest("DELETE", "/api/routines/${segment(id)}"))
    }

    suspend fun cancelRoutineRun(id: String): RoutineRun = send<RoutineRunResponse>(
        makeRequest("POST", "/api/routine-runs/${segment(id)}/cancel"),
    ).run

    suspend fun markRoutineRunSeen(id: String): RoutineRun = send<RoutineRunResponse>(
        makeRequest("POST", "/api/routine-runs/${segment(id)}/seen"),
    ).run

    suspend fun createRoom(name: String?, memberIds: List<String>): Room {
        val body = buildJsonObject {
            put("memberIds", JsonArray(memberIds.map(::JsonPrimitive)))
            name?.let { value ->
                val trimmed = value.trim { character ->
                    character == '\t' || character.category == CharCategory.SPACE_SEPARATOR
                }
                if (trimmed.isNotEmpty()) put("name", value)
            }
        }
        return send<CreatedRoom>(makeRequest("POST", "/api/groups", body = body)).group
    }

    suspend fun deleteRoom(groupId: String) {
        sendUnit(makeRequest("DELETE", "/api/groups/${segment(groupId)}"))
    }

    /**
     * Drop a message the harness is still holding, before the turn it is
     * waiting behind settles.
     *
     * An entry that drained a moment ago is not an error worth showing — that
     * is the outcome the caller wanted. But that is matched positively on the
     * harness's own wording and never on the status alone: the sidecar answers
     * 404 "no route" for a route it does not allow, so a computer too old to
     * have this route looks identical to a drained entry. Reading those as the
     * same thing takes the message off the phone while it is still queued on
     * the computer, and it then arrives anyway.
     */
    // A drained row can disappear, but only a confirmed cancellation permits Edit to restore it.
    suspend fun cancelQueued(queueId: String, to: MessageDestination): Boolean {
        if (!isSafeRouteId(queueId)) throw APIError.BadUrl
        val route = when (to) {
            is MessageDestination.Bot -> "/api/bots/${safeRouteId(to.id)}/queue/$queueId"
            is MessageDestination.Room -> "/api/groups/${safeRouteId(to.id)}/queue/$queueId"
        }
        try {
            sendUnit(makeRequest("DELETE", route, body = jsonBody("threadId" to to.threadId)))
            return true
        } catch (error: APIError.Status) {
            if (error.code != 404) throw error
            // The harness's own words, not Throwable.message, which falls
            // back to generic text for a 404 and would swallow everything.
            if (error.serverMessage?.contains(ALREADY_DRAINED, ignoreCase = true) == true) return false
            throw APIError.Status(
                404,
                "This computer is too old to take back a queued message. Update OpenMausBot on it.",
            )
        }
    }

    suspend fun steerQueued(queueId: String, to: MessageDestination): SteerResponse {
        if (!isSafeRouteId(queueId)) throw APIError.BadUrl
        val route = when (to) {
            is MessageDestination.Bot -> "/api/bots/${safeRouteId(to.id)}/queue/$queueId/steer"
            is MessageDestination.Room -> "/api/groups/${safeRouteId(to.id)}/queue/$queueId/steer"
        }
        return send(makeRequest("POST", route, body = jsonBody("threadId" to to.threadId)))
    }

    /** Retry-safe send: [threadId] is fixed at destination selection, never inferred on retry. */
    suspend fun send(text: String, to: MessageDestination, sendId: String): SendReceipt {
        val route = when (to) {
            is MessageDestination.Bot -> "/api/bots/${safeRouteId(to.id)}/messages"
            is MessageDestination.Room -> "/api/groups/${safeRouteId(to.id)}/messages"
        }
        if (!isSafeRouteId(to.threadId) || !isSafeSendId(sendId)) throw APIError.BadUrl
        return sendForReceipt(makeRequest(
            "POST",
            route,
            body = buildJsonObject {
                put("text", text)
                put("threadId", to.threadId)
                put("sendId", sendId)
            },
        ))
    }

    suspend fun sendWidgetAction(
        botId: String,
        threadId: String,
        sendId: String,
        widgetAction: WidgetActionRequest,
    ): SendReceipt {
        if (!isSafeRouteId(threadId) || !isSafeSendId(sendId)) throw APIError.BadUrl
        val body = buildJsonObject {
            put("threadId", threadId)
            put("sendId", sendId)
            put("widgetAction", CompanionJson.encodeToJsonElement(WidgetActionRequest.serializer(), widgetAction))
        }
        return sendForReceipt(
            makeRequest("POST", "/api/bots/${segment(botId)}/messages", body = body),
        )
    }

    suspend fun patchCard(
        botId: String,
        messageId: String,
        threadId: String,
        answered: String?,
        dismissed: Boolean,
    ) {
        val body = buildJsonObject {
            answered?.let { put("answered", it) }
            put("dismissed", dismissed)
            put("threadId", threadId)
        }
        sendUnit(
            makeRequest(
                "PATCH",
                "/api/bots/${segment(botId)}/cards/${segment(messageId)}",
                body = body,
            ),
        )
    }

    suspend fun saveSecretCard(
        botId: String,
        threadId: String,
        messageId: String,
        value: String,
        address: String? = null,
    ) {
        if (!isSafeRouteId(threadId)) throw APIError.BadUrl
        val body = buildJsonObject {
            put("threadId", threadId)
            put("value", value)
            address?.trim()?.takeIf { it.isNotEmpty() }?.let { put("address", it) }
        }
        sendUnit(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/secret-cards/${segment(messageId)}/save",
                body = body,
            ),
        )
    }

    suspend fun dismissSecretCard(
        botId: String,
        threadId: String,
        messageId: String,
    ) {
        if (!isSafeRouteId(threadId)) throw APIError.BadUrl
        val body = buildJsonObject {
            put("threadId", threadId)
        }
        sendUnit(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/secret-cards/${segment(messageId)}/dismiss",
                body = body,
            ),
        )
    }

    /** The person finished (or skipped) the step a sign-in or hand-off card waits on. */
    suspend fun settleSignInCard(botId: String, threadId: String, messageId: String, done: Boolean) {
        if (!isSafeRouteId(threadId)) throw APIError.BadUrl
        sendUnit(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/sign-in-cards/${segment(messageId)}/${if (done) "done" else "cancel"}",
                body = buildJsonObject { put("threadId", threadId) },
            ),
        )
    }

    /** [action] is `resume` once every requested app is connected, or `dismiss`. */
    suspend fun connectorCardAction(botId: String, threadId: String, messageId: String, action: String) {
        if (!isSafeRouteId(threadId)) throw APIError.BadUrl
        sendUnit(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/connector-cards/${segment(messageId)}/$action",
                body = buildJsonObject { put("threadId", threadId) },
            ),
        )
    }

    suspend fun respond(
        threadId: String,
        requestId: String,
        behavior: String,
        message: String? = null,
        reviewedSha256: String? = null,
    ) {
        val body = buildJsonObject {
            put("requestId", requestId)
            put("behavior", behavior)
            message?.let { put("message", it) }
            reviewedSha256?.let { put("reviewedSha256", it) }
        }
        sendUnit(makeRequest("POST", "/api/threads/${segment(threadId)}/respond", body = body))
    }

    suspend fun alwaysAllow(botId: String, key: String, threadId: String? = null) {
        sendUnit(makeRequest("POST", "/api/bots/${segment(botId)}/always-allow", body = jsonBody("allowKey" to key, "threadId" to threadId)))
    }

    suspend fun authorizeConnector(slug: String, alias: String?): URI {
        if (!validConnectorSlug(slug)) throw APIError.BadUrl
        val body = ConnectedAppsRules.trimmedAlias(alias)?.let { jsonBody("alias" to it) }
        val response = send<ConnectorAuthorizationResponse>(makeRequest(
            "POST",
            "/api/connectors/$slug/authorize",
            body = body,
        ))
        val url = runCatching { URI(response.url) }.getOrNull()
        if (url == null || !url.scheme.equals("https", ignoreCase = true) || url.host.isNullOrEmpty()) {
            throw APIError.BadUrl
        }
        return url
    }

    suspend fun toggleReaction(threadId: String, messageId: String, emoji: String): Message =
        send<MessageResponse>(makeRequest(
            "POST",
            "/api/threads/${segment(threadId)}/messages/${segment(messageId)}/reactions",
            body = jsonBody("emoji" to emoji),
        )).message

    /**
     * Fork the conversation at a user message. Returns the computer's new
     * message when the response carries one. [sendId] makes a retry of the same
     * edit answer with the existing fork instead of forking twice.
     */
    suspend fun edit(
        botId: String,
        messageId: String,
        text: String,
        threadId: String? = null,
        sendId: String? = null,
    ): Message? {
        val raw = perform(makeRequest(
            "POST",
            "/api/bots/${segment(botId)}/messages/${segment(messageId)}/edit",
            body = jsonBody("text" to text, "threadId" to threadId, "sendId" to sendId),
        ))
        check(raw)
        // The fork already happened; an unreadable body only costs the early
        // swap, and the event stream still delivers the same fork.
        return runCatching {
            CompanionJson.decodeFromString<EditResponse>(raw.data.toString(Charsets.UTF_8)).message
        }.getOrNull()
    }

    suspend fun setActiveBranch(botId: String, messageId: String, threadId: String? = null): String =
        send<ActiveBranchResponse>(makeRequest(
            "POST",
            "/api/bots/${segment(botId)}/active-branch",
            body = jsonBody("messageId" to messageId, "threadId" to threadId),
        )).activeLeafId

    suspend fun createTask(botId: String, title: String? = null, sendId: String? = null): Bot {
        val body = buildJsonObject {
            title?.takeIf(String::isNotEmpty)?.let { put("title", it) }
            sendId?.let { put("sendId", it) }
        }
        return send<BotResponse>(makeRequest("POST", "/api/bots/${segment(botId)}/tasks", body = body)).bot
    }

    suspend fun switchTask(botId: String, threadId: String): Bot = send<BotResponse>(
        makeRequest("POST", "/api/bots/${segment(botId)}/tasks/${segment(threadId)}", listOf("messages" to SWITCH_PAGE.toString())),
    ).bot

    suspend fun renameTask(botId: String, threadId: String, title: String): Bot = send<BotResponse>(makeRequest(
        "PATCH",
        "/api/bots/${segment(botId)}/tasks/${segment(threadId)}",
        body = jsonBody("title" to title),
    )).bot

    /**
     * 0 sleeps until new activity, a timestamp until it passes, and null — a
     * real JSON null, not an omitted field — wakes the thread now. Long
     * milliseconds, never Double: the stamp must not travel in scientific
     * notation, and an omitted field would leave the snooze untouched.
     */
    suspend fun snoozeTask(botId: String, threadId: String, snoozedUntil: Long?): Bot = send<BotResponse>(makeRequest(
        "PATCH",
        "/api/bots/${segment(botId)}/tasks/${segment(threadId)}",
        body = buildJsonObject { put("snoozedUntil", JsonPrimitive(snoozedUntil)) },
    )).bot

    /** The unarchive PATCH carries an explicit null, so jsonBody's skip-nulls
     * rule cannot be used here. Stamps are whole milliseconds: a Double would
     * serialize large ones in scientific notation. */
    suspend fun setTaskPinned(botId: String, threadId: String, pinned: Boolean): Bot = send<BotResponse>(makeRequest(
        "PATCH",
        "/api/bots/${segment(botId)}/tasks/${segment(threadId)}",
        body = buildJsonObject { put("pinned", pinned) },
    )).bot

    suspend fun setRoomTaskPinned(groupId: String, threadId: String, pinned: Boolean) {
        sendUnit(makeRequest(
            "PATCH",
            "/api/groups/${segment(groupId)}/tasks/${segment(threadId)}",
            body = buildJsonObject { put("pinned", pinned) },
        ))
    }

    suspend fun setTaskArchived(botId: String, threadId: String, archivedAt: Double?): Bot = send<BotResponse>(makeRequest(
        "PATCH",
        "/api/bots/${segment(botId)}/tasks/${segment(threadId)}",
        body = buildJsonObject { put("archivedAt", JsonPrimitive(archivedAt?.toLong())) },
    )).bot

    suspend fun deleteTask(botId: String, threadId: String): Bot = send<BotResponse>(
        makeRequest("DELETE", "/api/bots/${segment(botId)}/tasks/${segment(threadId)}"),
    ).bot

    suspend fun createRoomTask(groupId: String, title: String? = null, sendId: String? = null): Room {
        val body = buildJsonObject {
            title?.takeIf(String::isNotEmpty)?.let { put("title", it) }
            sendId?.let { put("sendId", it) }
        }
        return send<RoomResponse>(
            makeRequest("POST", "/api/groups/${segment(groupId)}/tasks", body = body),
        ).group
    }

    suspend fun switchRoomTask(groupId: String, threadId: String): Room = send<RoomResponse>(
        makeRequest("POST", "/api/groups/${segment(groupId)}/tasks/${segment(threadId)}", listOf("messages" to SWITCH_PAGE.toString())),
    ).group

    suspend fun renameRoomTask(groupId: String, threadId: String, title: String) {
        sendUnit(makeRequest(
            "PATCH",
            "/api/groups/${segment(groupId)}/tasks/${segment(threadId)}",
            body = jsonBody("title" to title),
        ))
    }

    suspend fun deleteRoomTask(groupId: String, threadId: String): Room = send<RoomResponse>(
        makeRequest("DELETE", "/api/groups/${segment(groupId)}/tasks/${segment(threadId)}"),
    ).group

    suspend fun roomThreadsSummary(groupId: String, archived: Boolean = false): RoomThreadsSummaryResponse = send(
        makeRequest(
            "GET",
            "/api/groups/${segment(groupId)}/threads/summary",
            query = if (archived) listOf("archived" to "1") else emptyList(),
        ),
    )

    suspend fun interrupt(botId: String, threadId: String? = null, turnId: String? = null) {
        sendUnit(makeRequest("POST", "/api/bots/${segment(botId)}/interrupt", body = jsonBody("threadId" to threadId, "turnId" to turnId)))
    }

    /** Stops the room's whole turn in [threadId]: every member speaking there and what is queued behind it. */
    suspend fun interruptRoom(groupId: String, threadId: String, turnId: String? = null) {
        sendUnit(makeRequest("POST", "/api/groups/${segment(groupId)}/interrupt", body = jsonBody("threadId" to threadId, "turnId" to turnId)))
    }

    suspend fun toolOutput(threadId: String, messageId: String): String = send<ToolOutputResponse>(
        makeRequest("GET", "/api/threads/${segment(threadId)}/messages/${segment(messageId)}/tool"),
    ).output

    suspend fun paused(): PausedState = send(makeRequest("GET", "/api/paused"))

    suspend fun setEveryBotPaused(paused: Boolean): PausedState = send(
        makeRequest("POST", "/api/paused", body = buildJsonObject {
            put("kind", "all")
            put("paused", paused)
        }),
    )

    suspend fun planUsage(): PlanUsageReport = send(makeRequest("GET", "/api/plan-usage"))

    suspend fun usageInsights(from: String, to: String, timeZone: String): UsageInsights = send(
        makeRequest("GET", "/api/usage/insights", query = listOf("from" to from, "to" to to, "tz" to timeZone)),
    )

    suspend fun cloudDesktop(botId: String): CloudDesktopSession = send(
        makeRequest("POST", "/api/bots/${segment(botId)}/computer/join"),
    )

    suspend fun markBotRead(botId: String, threadId: String? = null) {
        sendUnit(makeRequest("POST", "/api/bots/${segment(botId)}/read", body = jsonBody("threadId" to threadId)))
    }

    /** The person has this conversation open (`typing`: a key in its composer); the computer starts its engine ahead. */
    suspend fun presence(threadId: String, typing: Boolean) {
        sendUnit(
            makeRequest(
                "POST",
                "/api/presence/active",
                body = buildJsonObject {
                    put("source", "phone")
                    put("threadId", threadId)
                    put("typing", typing)
                },
            ),
        )
    }

    suspend fun markRoomRead(roomId: String, threadId: String? = null) {
        sendUnit(makeRequest("POST", "/api/groups/${segment(roomId)}/read", body = jsonBody("threadId" to threadId)))
    }

    suspend fun inbox(): InboxView = send(makeRequest("GET", "/api/inbox"))

    suspend fun markInboxDone(id: String): InboxView =
        send(makeRequest("POST", "/api/inbox/${segment(id)}/done"))

    suspend fun markAllInboxRead(): InboxView =
        send(makeRequest("POST", "/api/inbox/read-all"))

    suspend fun cards(): List<PendingCard> = send<CardsView>(makeRequest("GET", "/api/cards")).cards

    /** [action]: done, deleted or reopen. Returns the list as it is after the press. */
    suspend fun changeCard(id: String, action: String): List<PendingCard> = send<CardsView>(
        makeRequest("POST", "/api/cards/${segment(id)}", body = buildJsonObject { put("action", action) }),
    ).cards

    /** Done, or once more in [snoozeMinutes]; a ring already answered elsewhere counts as answered. */
    suspend fun answerReminder(reminder: ReminderRef, snoozeMinutes: Int?) {
        val now = System.currentTimeMillis()
        val op = buildJsonObject {
            put("opId", UUID.randomUUID().toString())
            put("at", now)
            put("kind", if (snoozeMinutes == null) "done" else "snooze")
            put("target", buildJsonObject {
                put("id", reminder.todoId)
                put("ringId", reminder.ringId)
                put("attempt", reminder.attempt)
            })
            snoozeMinutes?.let { put("fields", buildJsonObject { put("minutes", it) }) }
        }
        val body = buildJsonObject {
            put("sentAt", now)
            put("ops", JsonArray(listOf(op)))
        }
        val result = send<TodoOpsResponse>(makeRequest("POST", "/api/todos/ops", body = body)).results.firstOrNull()
        if (result?.status == "rejected") throw APIError.Status(409, result.text)
    }

    suspend fun quickActions(botId: String): QuickActionsResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/quick-actions"))

    suspend fun compact(botId: String, threadId: String? = null) {
        sendUnit(makeRequest("POST", "/api/bots/${segment(botId)}/compact", body = jsonBody("threadId" to threadId)))
    }

    suspend fun limitResets(refresh: Boolean = false): EngineLimitsReport = send(
        makeRequest(
            "GET",
            "/api/limit-resets",
            query = if (refresh) listOf("refresh" to "1") else emptyList(),
        ),
    )

    suspend fun continueAfterLimitReset(botId: String, threadId: String) {
        sendUnit(
            makeRequest(
                "POST",
                "/api/limit-resets/continue",
                body = jsonBody("botId" to botId, "threadId" to threadId),
            ),
        )
    }

    suspend fun botSkills(botId: String): BotSkillsResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/skills"))

    suspend fun deleteBotSkill(botId: String, name: String) {
        sendUnit(makeRequest("DELETE", "/api/bots/${segment(botId)}/skills/${segment(name)}"))
    }

    suspend fun botMemoryFile(botId: String, path: String = "MEMORY.md"): BotMemoryFileResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/memory/file", listOf("path" to path)))

    suspend fun saveBotMemoryFile(botId: String, path: String, content: String) {
        sendUnit(
            makeRequest(
                "PUT",
                "/api/bots/${segment(botId)}/memory/file",
                body = jsonBody("path" to path, "text" to content),
            ),
        )
    }

    suspend fun botThreadMemory(botId: String, threadId: String): BotMemoryFileResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/memory/thread/${segment(threadId)}"))

    suspend fun saveBotThreadMemory(botId: String, threadId: String, content: String) {
        sendUnit(
            makeRequest(
                "PUT",
                "/api/bots/${segment(botId)}/memory/thread/${segment(threadId)}",
                body = jsonBody("text" to content),
            ),
        )
    }

    suspend fun botMemoryMine(botId: String): BotMemoryMineResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/memory/mine"))

    suspend fun botActivity(botId: String, limit: Int = 300): BotActivityResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/activity", listOf("limit" to limit.toString())))

    suspend fun botLibrary(botId: String): BotLibraryResponse =
        send(makeRequest("GET", "/api/bots/${segment(botId)}/library"))

    suspend fun browserSites(botId: String): BrowserSitesResponse =
        send(makeRequest("GET", "/api/browser-sites", listOf("bot" to botId)))

    suspend fun startFresh(botId: String, threadId: String? = null) {
        sendUnit(
            makeRequest(
                "POST",
                "/api/bots/${segment(botId)}/start-fresh",
                body = jsonBody("threadId" to threadId),
            ),
        )
    }

    suspend fun shareTask(botId: String, threadId: String): ShareTaskResponse =
        send(makeRequest("POST", "/api/bots/${segment(botId)}/tasks/${segment(threadId)}/share"))

    suspend fun submitDeviceToolResult(result: DeviceToolResult) {
        val body = CompanionJson.encodeToJsonElement(DeviceToolResult.serializer(), result).jsonObject
        sendUnit(makeRequest("POST", "/api/device/tool-result", body = body))
    }

    suspend fun putPhoneSelf(registration: PhoneRegistration) {
        val body = CompanionJson.encodeToJsonElement(PhoneRegistration.serializer(), registration).jsonObject
        sendUnit(makeRequest("PUT", "/api/phones/self", body = body))
    }

    suspend fun deletePhoneSelf() {
        sendUnit(makeRequest("DELETE", "/api/phones/self"))
    }

    suspend fun pollPhoneJob(): PhoneJob? =
        send<PhoneJobPollResponse>(
            makeRequest("GET", "/api/phones/self/jobs"),
            phonePollClient,
        ).job

    suspend fun leasePhoneJob(jobId: String): Boolean =
        send<PhoneJobLeaseResponse>(
            makeRequest("POST", "/api/phones/self/jobs/${segment(jobId)}/lease"),
        ).active

    suspend fun submitPhoneJobResult(jobId: String, result: PhoneJobResult) {
        val body = CompanionJson.encodeToJsonElement(PhoneJobResult.serializer(), result).jsonObject
        sendUnit(makeRequest("POST", "/api/phones/self/jobs/${segment(jobId)}/result", body = body))
    }

    fun events(
        since: String?,
        screens: Boolean = false,
        onResyncHint: ((SseResyncHint) -> Unit)? = null,
    ): Flow<StreamFrame> {
        val query = buildList {
            add("screens" to if (screens) "on" else "off")
            add("frames" to "thread")
            since?.let { add("since" to it) }
        }
        val request = makeRequest("GET", "/api/events", query).newBuilder()
            .header("Accept", "text/event-stream")
            .build()
        return eventStream(request, streamingClient, onResyncHint)
    }

    private fun makeRequest(
        method: String,
        path: String,
        query: List<Pair<String, String>> = emptyList(),
        body: JsonObject? = null,
        rawBody: RequestBody? = null,
    ): Request {
        require(body == null || rawBody == null)
        if (connection.pairedWithServer) connection.requireServerTransport()
        val base = endpoint?.baseUrl ?: throw APIError.BadUrl
        val url = base.newBuilder().encodedPath(path).apply {
            query.forEach { (name, value) -> addQueryParameter(name, value) }
        }.build()
        val requestBody = when {
            rawBody != null -> rawBody
            body != null -> CompanionJson.encodeToString(JsonObject.serializer(), body)
                .toRequestBody(JSON_MEDIA_TYPE)
            method == "POST" || method == "PATCH" -> EMPTY_BODY
            else -> null
        }
        return Request.Builder()
            .url(url)
            .method(method, requestBody)
            // This app shuts itself at bedtime; the computer turns away one that does not (companion/src/sleep-hours.ts).
            .header("X-OpenMausBot-Bedtime", "1")
            .apply { token?.let { header("Authorization", "Bearer $it") } }
            .build()
    }

    private suspend inline fun <reified T> send(
        request: Request,
        requestClient: OkHttpClient = actionClient,
    ): T {
        val raw = perform(request, requestClient)
        check(raw)
        return try {
            withContext(Dispatchers.Default) {
                CompanionJson.decodeFromString(raw.data.toString(Charsets.UTF_8))
            }
        } catch (error: SerializationException) {
            throw APIError.Transport("The computer sent something this app couldn't read.", error)
        }
    }

    private suspend fun sendUnit(request: Request) {
        val raw = perform(request)
        check(raw)
    }

    /**
     * A send, and what the harness did with it. Unlike [send] an unreadable
     * body is not an error here: the request succeeded, and an older harness
     * answering with a shape this build has never seen still made a plain
     * send. Only the extra mid-turn detail is lost.
     */
    private suspend fun sendForReceipt(request: Request): SendReceipt {
        val raw = perform(request)
        check(raw)
        return try {
            withContext(Dispatchers.Default) {
                CompanionJson
                    .decodeFromString<SendReceiptBody>(raw.data.toString(Charsets.UTF_8))
                    .receipt()
            }
        } catch (_: SerializationException) {
            SendReceipt.Sent(threadId = null, steered = false)
        }
    }

    /** Every authenticated action, including shares to inactive saved servers, checks identity. */
    private suspend fun perform(
        request: Request,
        requestClient: OkHttpClient = actionClient,
    ): RawResponse {
        if (token != null && connection.serverEnvironmentId != null) {
            verifyServerEnvironment()
        }
        return performUnchecked(request, requestClient)
    }

    private suspend fun performUnchecked(
        request: Request,
        requestClient: OkHttpClient = actionClient,
    ): RawResponse = suspendCancellableCoroutine { continuation ->
        val call = requestClient.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (continuation.isActive) {
                    continuation.resumeWithException(
                        APIError.Transport(e.message ?: "Could not reach the computer.", e),
                    )
                }
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    response.use {
                        val result = RawResponse(
                            code = response.code,
                            headers = response.headers,
                            data = response.body?.bytes() ?: ByteArray(0),
                        )
                        if (continuation.isActive) continuation.resume(result)
                    }
                } catch (error: IOException) {
                    if (continuation.isActive) {
                        continuation.resumeWithException(
                            APIError.Transport(error.message ?: "Could not reach the computer.", error),
                        )
                    }
                }
            }
        })
    }

    private suspend fun performBounded(
        request: Request,
        maxBytes: Int,
        tooLargeMessage: String,
        requestClient: OkHttpClient = downloadClient,
    ): RawResponse {
        if (token != null && connection.serverEnvironmentId != null) {
            verifyServerEnvironment()
        }
        return suspendCancellableCoroutine { continuation ->
            val call = requestClient.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isActive) {
                        continuation.resumeWithException(
                            APIError.Transport(e.message ?: "Could not reach the computer.", e),
                        )
                    }
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        response.use { resp ->
                            val declared = resp.headers["Content-Length"]?.trim()?.toLongOrNull() ?: -1L
                            if (resp.code in 200..299 && declared > maxBytes) {
                                call.cancel()
                                if (continuation.isActive) {
                                    continuation.resumeWithException(APIError.Transport(tooLargeMessage))
                                }
                                return
                            }
                            val cap = if (resp.code in 200..299) maxBytes else 64 * 1_024
                            val stream = resp.body?.byteStream()
                            val bytes = if (stream == null) {
                                ByteArray(0)
                            } else {
                                val out = ByteArrayOutputStream(minOf(cap, 65_536))
                                val buf = ByteArray(16 * 1_024)
                                var total = 0
                                while (true) {
                                    val read = stream.read(buf)
                                    if (read < 0) break
                                    if (total + read > cap) {
                                        if (resp.code in 200..299) {
                                            call.cancel()
                                            if (continuation.isActive) {
                                                continuation.resumeWithException(APIError.Transport(tooLargeMessage))
                                            }
                                            return
                                        }
                                        val keep = cap - total
                                        if (keep > 0) out.write(buf, 0, keep)
                                        break
                                    }
                                    out.write(buf, 0, read)
                                    total += read
                                }
                                out.toByteArray()
                            }
                            val result = RawResponse(
                                code = resp.code,
                                headers = resp.headers,
                                data = bytes,
                            )
                            if (continuation.isActive) continuation.resume(result)
                        }
                    } catch (error: IOException) {
                        if (continuation.isActive) {
                            continuation.resumeWithException(
                                APIError.Transport(error.message ?: "Could not reach the computer.", error),
                            )
                        }
                    }
                }
            })
        }
    }

    private fun check(response: RawResponse) {
        if (response.code in 200..299) return
        val body = runCatching {
            CompanionJson.decodeFromString<APIErrorBody>(response.data.toString(Charsets.UTF_8))
        }.getOrNull()
        throw APIError.Status(response.code, body?.error, body?.canOpenOutside == true)
    }

    private data class RawResponse(val code: Int, val headers: Headers, val data: ByteArray)

    companion object {
        /**
         * The harness's own answer when the entry is not in its queue.
         * Matched positively, never by status alone — see [cancelQueued].
         */
        const val ALREADY_DRAINED = "no such queued message"

        private const val ACTION_TIMEOUT_SECONDS = 20L
        /** A multiple of three, so the pieces join into one base64 text. */
        private const val BASE64_PIECE = 3 * 16_384
        private const val PROBE_WINDOW_MS = 5_000L
        private const val UPLOAD_IO_TIMEOUT_SECONDS = 60L
        private const val DOWNLOAD_READ_TIMEOUT_SECONDS = 60L
        private const val STREAM_CONNECT_TIMEOUT_SECONDS = 15L
        private const val ENVIRONMENT_CACHE_TTL_MS = 5 * 60 * 1_000L
        private const val AVATAR_GENERATION_TIMEOUT_SECONDS = 150L
        /** The harness allows the updater three minutes; leave room to hear back. */
        private const val CLAUDE_UPDATE_TIMEOUT_SECONDS = 200L
        private const val PHONE_POLL_READ_TIMEOUT_SECONDS = 35L
        private const val PHONE_POLL_CALL_TIMEOUT_SECONDS = 45L
        private const val STREAM_IDLE_TIMEOUT_SECONDS = 65L
        private const val AVATAR_MAX_BYTES = 10 * 1_024 * 1_024
        const val SHARE_FILE_MAX_BYTES = 25 * 1_024 * 1_024
        const val MAXIMUM_FILE_DOWNLOAD_BYTES = AttachmentPolicy.MAXIMUM_FILE_BYTES

        /**
         * The name to show a downloaded file under: `filename*=` first, then
         * `filename=`, then the last segment of the requested path — reduced to
         * a basename, with control and bidi-override characters blanked so a
         * server-chosen name cannot disguise itself.
         */
        internal fun downloadFilename(disposition: String?, fallbackPath: String): String {
            val parameters = disposition.orEmpty().split(';').map(String::trim)
            val encoded = parameters.firstOrNull { it.startsWith("filename*=", ignoreCase = true) }
                ?.drop("filename*=".length)
            val ordinary = parameters.firstOrNull { it.startsWith("filename=", ignoreCase = true) }
                ?.drop("filename=".length)
            val decodedEncoded = encoded?.let { value ->
                val unquoted = value.trim('"')
                val payload = unquoted.split('\'', limit = 3)
                val encodedValue = if (payload.size == 3) payload[2] else unquoted
                runCatching { java.net.URLDecoder.decode(encodedValue.replace("+", "%2B"), "UTF-8") }.getOrNull()
            }
            val candidate = decodedEncoded
                ?: ordinary?.trim('"')
                ?: fallbackPath.split('/', '\\').lastOrNull { it.isNotEmpty() }
                ?: "file"
            return sanitisePortableFilename(candidate, "file")
        }
        private val AVATAR_MIME_TYPES = setOf("image/png", "image/jpeg", "image/gif", "image/webp")
        private val JSON_MEDIA_TYPE = "application/json".toMediaType()
        private val EMPTY_BODY: RequestBody = ByteArray(0).toRequestBody(null)
        private const val HEX_DIGITS = "0123456789ABCDEF"

        /**
         * Escape one opaque id so it can only ever be a single path segment.
         *
         * [makeRequest] hands the finished string to `encodedPath`, which reads
         * it as already-encoded path syntax: an id holding `/` splits into extra
         * segments, and an id that is `.` or `..` is resolved away against the
         * segments before it. Percent-escaping alone cannot save a dot segment —
         * OkHttp resolves `%2e` and `%2e%2e` the same way — so those two ids are
         * refused outright, as is the empty id that would collapse the route.
         * Ids the sidecar issues carry no path syntax, so nothing valid changes.
         */
        private fun segment(value: String): String {
            if (value.isEmpty() || value == "." || value == "..") throw APIError.BadUrl
            val escaped = StringBuilder(value.length)
            for (byte in value.toByteArray(Charsets.UTF_8)) {
                val code = byte.toInt() and 0xFF
                val character = code.toChar()
                val unreserved = character in '0'..'9' ||
                    character in 'A'..'Z' ||
                    character in 'a'..'z' ||
                    character == '-' ||
                    character == '.' ||
                    character == '_' ||
                    character == '~'
                if (unreserved) {
                    escaped.append(character)
                } else {
                    escaped.append('%')
                        .append(HEX_DIGITS[code shr 4])
                        .append(HEX_DIGITS[code and 0x0F])
                }
            }
            return escaped.toString()
        }

        private fun validAvatarPath(path: String): Boolean {
            val prefix = "/api/attachments/"
            if (!path.startsWith(prefix)) return false
            val name = path.removePrefix(prefix)
            val dot = name.lastIndexOf('.')
            if (dot <= 0) return false
            val stem = name.substring(0, dot)
            val extension = name.substring(dot + 1)
            return stem.all { it in '0'..'9' || it in 'A'..'Z' || it in 'a'..'z' || it == '-' } &&
                extension in setOf("png", "jpg", "gif", "webp")
        }

        private fun validUploadMime(value: String): Boolean =
            value.isNotEmpty() && value.toByteArray().size <= 127 && '/' in value && value.all {
                it.isLetterOrDigit() || it in "!#$&+-. /^_".filterNot(Char::isWhitespace)
            }

        private fun validUploadId(value: String?): Boolean = value == null || runCatching {
            UUID.fromString(value).toString().equals(value, ignoreCase = true)
        }.getOrDefault(false)

        private fun validUploadedPath(value: String): Boolean =
            value.isNotEmpty() && value.toByteArray().size <= 4_096 && '\u0000' !in value

        private fun validUploadedName(value: String): Boolean =
            value.isNotEmpty() && value.toByteArray().size <= 255 && '/' !in value && '\\' !in value &&
                value.none(Char::isISOControl)

        private fun isSafeRouteId(value: String): Boolean =
            value.isNotEmpty() && value.all { it.isLetterOrDigit() || it == '-' || it == '_' }

        private fun safeRouteId(value: String): String = if (isSafeRouteId(value)) value else throw APIError.BadUrl

        /**
         * Engine instance ids are `[\w.-]+` on the harness — dots allowed, which
         * [isSafeRouteId] rightly refuses everywhere else. ASCII only, and never
         * a bare dot segment.
         */
        private fun isSafeInstanceId(value: String): Boolean =
            value != "." && value != ".." && INSTANCE_ID.matches(value)

        private val INSTANCE_ID = Regex("^[A-Za-z0-9_.-]+$")

        private fun isSafeSendId(value: String): Boolean = value.length in 16..80 && isSafeRouteId(value)

        private fun validConnectorSlug(value: String): Boolean =
            value.isNotEmpty() && value.all {
                it in '0'..'9' || it in 'A'..'Z' || it in 'a'..'z' || it == '_' || it == '-'
            }

        private fun requireSupported(schedule: RoutineSchedule) {
            if (schedule.type == RoutineSchedule.Kind.UNKNOWN) {
                throw APIError.Transport("Choose a supported schedule before saving this routine.")
            }
            if (
                schedule.type == RoutineSchedule.Kind.INTERVAL &&
                ((schedule.everyMinutes ?: 0) !in 5..1_440 || schedule.anchorAt == null)
            ) {
                throw APIError.Transport(
                    "Choose an interval from 5 to 1,440 minutes and an alignment time.",
                )
            }
        }

        private fun requireValidTimeout(timeoutMinutes: Int?) {
            if (timeoutMinutes != null && timeoutMinutes !in 5..240) {
                throw APIError.Transport("Choose no timeout or a whole number from 5 to 240 minutes.")
            }
        }

        private fun routineBody(input: RoutineInput): JsonObject = buildJsonObject {
            put("name", input.name)
            put("prompt", input.prompt)
            put("botId", input.botId)
            put("runOn", input.runOn)
            put("schedule", buildJsonObject {
                put("type", input.schedule.type.name.lowercase())
                input.schedule.at?.let { put("at", it) }
                input.schedule.time?.let { put("time", it) }
                input.schedule.weekdays?.let { days ->
                    put("weekdays", JsonArray(days.map(::JsonPrimitive)))
                }
                input.schedule.everyMinutes?.let { put("everyMinutes", it) }
                input.schedule.anchorAt?.let { put("anchorAt", it) }
            })
            put("durationMinutes", input.durationMinutes)
            if (input.timeoutMinutes != null) put("timeoutMinutes", input.timeoutMinutes)
            else if (input.clearTimeout) put("timeoutMinutes", JsonNull)
        }

        suspend fun pairWithServer(
            connection: Connection,
            code: String,
            label: String,
            attemptId: String,
            client: OkHttpClient = OkHttpClient(),
        ): ServerPairResponse {
            connection.requireServerTransport()
            val companion = CompanionClient(connection, token = null, baseClient = client)
            val pairClient = client.newBuilder()
                .dns(companion.endpoint?.dns ?: client.dns)
                .followRedirects(false)
                .followSslRedirects(false)
                .callTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .connectTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .readTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .writeTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .build()
            return companion.send(companion.makeRequest(
                "POST", "/api/auth/pair",
                body = jsonBody("code" to code, "label" to label, "attemptId" to attemptId),
            ), pairClient)
        }

        suspend fun pair(
            connection: Connection,
            credential: String,
            deviceName: String,
            pairRequestId: String? = null,
            client: OkHttpClient = OkHttpClient(),
            tunnel: E2eTunnel? = null,
            replacesToken: String? = null,
        ): PairResponse {
            val field = if (credential.length == 6 && credential.all { it in '0'..'9' }) {
                "code"
            } else {
                "credential"
            }
            val companion = CompanionClient(connection, token = null, baseClient = client, tunnel = tunnel)
            val body = buildList {
                add(field to credential)
                add("deviceName" to deviceName)
                pairRequestId?.let { add("pairRequestId" to it) }
                replacesToken?.let { add("replacesToken" to it) }
            }
            val pairClient = (tunnel?.client(client) ?: client).newBuilder()
                .dns(companion.endpoint?.dns ?: client.dns)
                .callTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .connectTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .readTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .writeTimeout(PAIR_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .build()
            return companion.send(companion.makeRequest(
                "POST",
                "/api/pair",
                body = jsonBody(*body.toTypedArray()),
            ), pairClient)
        }

        /**
         * Source-compatible entry point for callers written before request ids existed.
         *
         * This overload sends the credential directly to [connection], without a health/identity
         * preflight or request id. It is not safe for new multi-route pairing invitations; those
         * callers must use [pairFirstReachable].
         */
        suspend fun pair(
            connection: Connection,
            credential: String,
            deviceName: String,
            client: OkHttpClient,
        ): PairResponse = pair(
            connection,
            credential,
            deviceName,
            pairRequestId = null,
            client = client,
        )

        /**
         * Identify every automatically permitted route before presenting the one-time credential.
         * Probes run together, but the advertised order wins rather than response speed.
         */
        suspend fun pairFirstReachable(
            connection: Connection,
            credential: String,
            deviceName: String,
            pairRequestId: String = UUID.randomUUID().toString(),
            client: OkHttpClient = OkHttpClient(),
            replacesToken: String? = null,
        ): PairingOutcome {
            connection.e2e?.let { pin ->
                // An encrypted pairing never touches a plain route: the pairing credential keys the handshake itself.
                val key = com.openmausbot.companion.core.e2e.fromB64u(pin.key) ?: throw APIError.BadUrl
                val tunnel = E2eTunnel(key, credential, connection.e2eRoutes, client)
                try {
                    // Nothing has reached the computer until the handshake finishes, so a failure here keeps the credential usable.
                    try {
                        tunnel.connect()
                    } catch (error: com.openmausbot.companion.core.e2e.E2eHardStop) {
                        throw error
                    } catch (_: IOException) {
                        throw PairingRouteError(tunnel.routes.map { it.toString() })
                    }
                    val response = pair(connection, credential, deviceName, pairRequestId, client, tunnel, replacesToken)
                    return PairingOutcome(response, connection)
                } catch (error: APIError.Transport) {
                    // A dropped dial or a lost reply does not show whether the computer redeemed; the same request id replays safely.
                    throw PairingRouteError(connection.e2eRoutes.map { it.toString() })
                } finally {
                    tunnel.close()
                }
            }
            val endpoints = connection.automaticEndpoints
            val attemptedRoutes = endpoints.map(CompanionEndpoint::url)
            val remaining = endpoints.map(connection::dialing).toMutableList()

            while (remaining.isNotEmpty()) {
                val winnerIndex = firstHealthy(remaining, client)
                    ?: throw PairingRouteError(attemptedRoutes)
                val winner = remaining.removeAt(winnerIndex)
                try {
                    val response = pair(
                        connection = winner,
                        credential = credential,
                        deviceName = deviceName,
                        pairRequestId = pairRequestId,
                        client = client,
                    )
                    return PairingOutcome(response, winner)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: APIError) {
                    if (ConnectionAdvice.shouldRetryPairingOnAnotherRoute(error)) continue
                    throw error
                } catch (_: Exception) {
                    // An unreadable/lost response is ambiguous. A newer sidecar replays the
                    // result for this exact request id through the next verified route.
                    continue
                }
            }
            throw PairingRouteError(attemptedRoutes)
        }

        private suspend fun firstHealthy(
            candidates: List<Connection>,
            client: OkHttpClient,
        ): Int? = coroutineScope {
            val probes = candidates.map { candidate ->
                async { healthy(candidate, client) }
            }
            try {
                for (index in probes.indices) {
                    if (probes[index].await()) {
                        probes.forEachIndexed { offset, probe ->
                            if (offset != index) probe.cancel()
                        }
                        return@coroutineScope index
                    }
                }
                null
            } finally {
                probes.forEach { it.cancel() }
            }
        }

        private suspend fun healthy(connection: Connection, client: OkHttpClient): Boolean {
            val companion = CompanionClient(connection, token = null, baseClient = client)
            val probeClient = client.newBuilder()
                .dns(companion.endpoint?.dns ?: client.dns)
                .callTimeout(PROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .connectTimeout(PROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .readTimeout(PROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .writeTimeout(PROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .build()
            return try {
                val identity = companion.send<HealthIdentity>(
                    companion.makeRequest("GET", "/api/health"),
                    probeClient,
                )
                identity.app == "openmausbot"
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                false
            }
        }

        @Serializable
        private data class HealthIdentity(val app: String)

        private fun jsonBody(vararg values: Pair<String, String?>): JsonObject = buildJsonObject {
            values.forEach { (name, value) -> value?.let { put(name, it) } }
        }

        /** A switch answers with this many newest rows, as the page it opens on; the server's reply to none is the whole transcript. */
        private const val SWITCH_PAGE = 50
        private const val PROBE_TIMEOUT_SECONDS = 4L
        private const val PAIR_TIMEOUT_SECONDS = 8L
    }
}
