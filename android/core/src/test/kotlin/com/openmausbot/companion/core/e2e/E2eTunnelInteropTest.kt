package com.openmausbot.companion.core.e2e

import com.openmausbot.companion.core.CompanionClient
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.E2ePin
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.jupiter.api.Assumptions.assumeTrue

/**
 * Runs the desktop's reference computer (companion/src/e2e/interop-server.ts) and drives real HTTP through the tunnel.
 * Skipped where that file is absent: the standalone Android repo has no companion beside it.
 */
class E2eTunnelInteropTest {
    private lateinit var server: Process
    private lateinit var ready: Map<String, String>
    private val tunnels = mutableListOf<E2eTunnel>()

    @BeforeTest
    fun start() {
        val path = java.io.File("../../companion/src/e2e/interop-server.ts")
        assumeTrue(path.isFile, "no companion beside this checkout")
        server = ProcessBuilder("node", path.path, "--exit-with-stdin").redirectErrorStream(true).start()
        val line = BufferedReader(InputStreamReader(server.inputStream)).readLine()
        ready = Json.parseToJsonElement(line).jsonObject.mapValues { it.value.jsonPrimitive.content }
    }

    @AfterTest
    fun stop() {
        tunnels.forEach { it.close() }
        if (::server.isInitialized) server.destroy()
    }

    private fun httpRoute(name: String) = ready.getValue(name).replaceFirst("ws://", "http://").toHttpUrl()

    private fun tunnel(route: String = "direct", token: String = ready.getValue("deviceToken")): E2eTunnel =
        E2eTunnel(fromB64u(ready.getValue("k"))!!, token, listOf(httpRoute(route)), OkHttpClient()).also { tunnels += it }

    private fun client(t: E2eTunnel) = t.client(OkHttpClient()).newBuilder()
        .readTimeout(20, TimeUnit.SECONDS).build()

    private fun url(t: E2eTunnel, path: String) = t.baseUrl.resolve(path)!!

    @Test
    fun healthAndConcurrentStreams() {
        val t = tunnel()
        val http = client(t)
        http.newCall(Request.Builder().url(url(t, "/api/health")).build()).execute().use {
            assertEquals(200, it.code)
            assertEquals(true, it.body!!.string().contains("\"ok\":true"))
        }
        val pool = Executors.newFixedThreadPool(8)
        val results = (1..8).map {
            pool.submit<Int> { http.newCall(Request.Builder().url(url(t, "/wait?ms=300")).build()).execute().use { r -> r.code } }
        }
        assertTrue(results.all { it.get(20, TimeUnit.SECONDS) == 200 })
        pool.shutdown()
    }

    @Test
    fun largeBodiesBothWays() {
        val t = tunnel()
        val http = client(t)
        val body = ByteArray(3 * 1024 * 1024 + 17) { (it * 31 % 256).toByte() }
        http.newCall(Request.Builder().url(url(t, "/echo")).post(body.toRequestBody("application/octet-stream".toMediaType())).build())
            .execute().use { assertContentEquals(body, it.body!!.bytes()) }
        val n = 5_000_000
        http.newCall(Request.Builder().url(url(t, "/bytes?n=$n")).build()).execute().use {
            val got = it.body!!.bytes()
            assertEquals(n, got.size)
            assertTrue(got.indices.all { i -> got[i] == (i % 251).toByte() })
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(body).joinToString("") { "%02x".format(it) }
        http.newCall(Request.Builder().url(url(t, "/upload")).post(body.toRequestBody()).build()).execute().use {
            assertTrue(it.body!!.string().contains(digest))
        }
    }

    @Test
    fun serverSentEventsStream() {
        val t = tunnel()
        client(t).newCall(Request.Builder().url(url(t, "/sse?events=25&size=2000&gapMs=20")).build()).execute().use {
            val text = it.body!!.string()
            assertEquals(25, Regex("^id: ", RegexOption.MULTILINE).findAll(text).count())
            assertTrue(text.contains("event: end"))
        }
    }

    @Test
    fun probeOfALiveSessionIsAnsweredByThePeer() {
        val t = tunnel()
        client(t).newCall(Request.Builder().url(url(t, "/api/health")).build()).execute().use { assertEquals(200, it.code) }
        assertEquals(true, t.probe(5_000).get(6, TimeUnit.SECONDS))
    }

    @Test
    fun wrongKeyIsAHardStopThatStaysStopped() {
        val t = tunnel(route = "wrongKey")
        val http = client(t)
        val first = assertFailsWith<E2eHardStop> { http.newCall(Request.Builder().url(url(t, "/api/health")).build()).execute() }
        assertTrue(first.message!!.contains("verify"))
        assertFailsWith<E2eHardStop> { http.newCall(Request.Builder().url(url(t, "/api/health")).build()).execute() }
    }

    @Test
    fun pairingTokenOpensItsOwnSessionAndAWrongTokenIsRefused() {
        client(tunnel(token = ready.getValue("pairingToken"))).let { http ->
            http.newCall(Request.Builder().url("http://${E2eTunnel.PLACEHOLDER_HOST}/api/health").build()).execute().use { assertEquals(200, it.code) }
        }
        val stranger = tunnel(token = "omb_" + "x".repeat(43))
        assertFailsWith<java.io.IOException> {
            client(stranger).newCall(Request.Builder().url(url(stranger, "/api/health")).build()).execute()
        }
    }

    @Test
    fun companionClientRoutesAPinnedConnectionThroughTheTunnel() = runBlocking {
        val port = ready.getValue("port").toInt()
        val connection = Connection(name = "fixture", host = "127.0.0.1", port = port, e2e = E2ePin(ready.getValue("k")))
        val health = CompanionClient(connection, ready.getValue("deviceToken")).health()
        assertEquals("true", health["ok"]?.jsonPrimitive?.content)
    }

    @Test
    fun aSystemHttpProxyDoesNotReachRequestsInsideTheTunnel() = runBlocking {
        val port = ready.getValue("port").toInt()
        val connection = Connection(name = "fixture", host = "127.0.0.1", port = port, e2e = E2ePin(ready.getValue("k")))
        val proxied = OkHttpClient.Builder().proxySelector(object : ProxySelector() {
            override fun select(uri: URI): List<Proxy> = listOf(
                if (uri.host == E2eTunnel.PLACEHOLDER_HOST) Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", 9)) else Proxy.NO_PROXY,
            )
            override fun connectFailed(uri: URI, address: SocketAddress, error: IOException) = Unit
        }).build()
        val health = CompanionClient(connection, ready.getValue("deviceToken"), proxied).health()
        assertEquals("true", health["ok"]?.jsonPrimitive?.content)
    }
}
