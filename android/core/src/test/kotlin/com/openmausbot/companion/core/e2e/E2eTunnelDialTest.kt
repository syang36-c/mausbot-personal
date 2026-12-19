package com.openmausbot.companion.core.e2e

import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.E2ePin
import com.openmausbot.companion.core.E2eTunnels
import com.openmausbot.companion.core.e2e.E2eTunnel.Companion.KeepaliveStep
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import okhttp3.OkHttpClient

class E2eTunnelDialTest {
    /** Accepts TCP and never answers the WebSocket upgrade, so a dial stays in flight. */
    private val silent = ServerSocket(0)
    private val accepted = AtomicInteger()
    private val held = CopyOnWriteArrayList<Socket>()
    private val pool = Executors.newCachedThreadPool()

    init {
        Thread {
            while (!silent.isClosed) {
                runCatching { held += silent.accept(); accepted.incrementAndGet() }
            }
        }.apply { isDaemon = true }.start()
    }

    @AfterTest
    fun tearDown() {
        pool.shutdownNow()
        held.forEach { it.close() }
        silent.close()
    }

    private fun tunnel() = E2eTunnel(
        P256.generate().publicKey,
        "tok",
        listOf(E2eTunnel.routeUrl("http://127.0.0.1:${silent.localPort}")!!),
        OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build(),
    )

    private fun connect(t: E2eTunnel): Future<Throwable?> = pool.submit<Throwable?> {
        try {
            t.socketFactory.createSocket().connect(InetSocketAddress("127.0.0.1", 80), 0)
            null
        } catch (error: IOException) {
            error
        }
    }

    private fun awaitAccepted(count: Int) {
        val until = System.nanoTime() + 5_000_000_000L
        while (accepted.get() < count && System.nanoTime() < until) Thread.sleep(10)
        assertEquals(count, accepted.get())
    }

    @Test
    fun closeForReturnsAtOnceWhileADialIsBlockedAndFailsItsCaller() {
        val connection = Connection(name = "PC", host = "127.0.0.1", port = silent.localPort, e2e = E2ePin(b64u(P256.generate().publicKey)))
        val t = E2eTunnels.forConnection(connection, "tok", OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build())!!
        val caller = connect(t)
        awaitAccepted(1)

        val started = System.nanoTime()
        E2eTunnels.closeFor(connection, "tok")
        assertTrue(System.nanoTime() - started < 500_000_000L, "closeFor() waited on the dial")
        assertTrue(caller.get(2, TimeUnit.SECONDS) is IOException)
    }

    @Test
    fun concurrentCallersShareOneDial() {
        val t = tunnel()
        val first = connect(t)
        val second = connect(t)
        awaitAccepted(1)
        Thread.sleep(300)
        assertEquals(1, accepted.get(), "the second caller opened its own dial")

        t.close()
        assertTrue(first.get(2, TimeUnit.SECONDS) is IOException)
        assertTrue(second.get(2, TimeUnit.SECONDS) is IOException)
        assertEquals(1, accepted.get())
    }

    @Test
    fun keepalivePingsAfterTwentySecondsOfSilenceAndGivesUpTenSecondsLater() {
        val s = 1_000_000_000L
        val last = 100 * s
        assertEquals(KeepaliveStep.WAIT, E2eTunnel.keepaliveStep(last + 20 * s - 1, last, null))
        assertEquals(KeepaliveStep.PING, E2eTunnel.keepaliveStep(last + 20 * s, last, null))
        val deadline = last + 30 * s
        assertEquals(KeepaliveStep.WAIT, E2eTunnel.keepaliveStep(deadline - 1, last, deadline))
        assertEquals(KeepaliveStep.DEAD, E2eTunnel.keepaliveStep(deadline, last, deadline))
        // A clock that counted deep sleep shows the whole gap on the first tick after waking.
        assertEquals(KeepaliveStep.PING, E2eTunnel.keepaliveStep(last + 1_800 * s, last, null))
    }

    @Test
    fun aProbeShortensAnOutstandingPingButNeverExtendsIt() {
        val s = 1_000_000_000L
        assertEquals(15 * s, E2eTunnel.probeDeadline(10 * s, 5_000, null))
        assertEquals(15 * s, E2eTunnel.probeDeadline(10 * s, 5_000, 18 * s))
        assertEquals(12 * s, E2eTunnel.probeDeadline(10 * s, 5_000, 12 * s))
    }

    @Test
    fun probeWithoutAnOpenSessionReportsAlive() {
        assertEquals(true, tunnel().probe(5_000).get(1, TimeUnit.SECONDS))
    }
}
