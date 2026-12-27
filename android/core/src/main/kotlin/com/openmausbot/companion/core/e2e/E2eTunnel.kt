package com.openmausbot.companion.core.e2e

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.SocketAddress
import java.net.SocketException
import java.net.SocketTimeoutException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import javax.net.SocketFactory
import com.openmausbot.companion.core.APIError
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

/** The computer could not prove it holds the pinned key, or this phone was removed. Never retried automatically. */
class E2eHardStop(message: String) : IOException(message)

/**
 * One pairing's end-to-end encrypted link (companion/src/e2e/README.md). Every HTTP connection OkHttp opens through
 * [socketFactory] becomes one yamux stream inside a Noise session carried by a WebSocket to one of [routes].
 */
class E2eTunnel(
    private val transportKey: ByteArray,
    credential: String,
    routes: List<HttpUrl>,
    outer: OkHttpClient,
    private val app: String = "android",
) {
    private val psk = psk(credentialHash(credential), keyId(transportKey))
    private val outer = outer.newBuilder().pingInterval(0, TimeUnit.SECONDS).build()
    @Volatile var routes: List<HttpUrl> = routes
    private val connectLock = Any()
    @Volatile private var current: Session? = null
    private var dialing: Dial? = null
    @Volatile private var hardStop: E2eHardStop? = null
    private val _activeRoute = MutableStateFlow<HttpUrl?>(null)
    val activeRoute: StateFlow<HttpUrl?> = _activeRoute.asStateFlow()

    val baseUrl: HttpUrl = "http://$PLACEHOLDER_HOST/".toHttpUrl()
    val dns: Dns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> =
            if (hostname == PLACEHOLDER_HOST) listOf(InetAddress.getByAddress(PLACEHOLDER_HOST, byteArrayOf(0, 0, 0, 0)))
            else throw java.net.UnknownHostException(hostname)
    }
    val socketFactory: SocketFactory = object : SocketFactory() {
        override fun createSocket(): Socket = StreamSocket()
        override fun createSocket(host: String, port: Int): Socket = unsupported()
        override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket = unsupported()
        override fun createSocket(host: InetAddress, port: Int): Socket = unsupported()
        override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket = unsupported()
        private fun unsupported(): Socket = throw SocketException("connect through createSocket()")
    }

    /** [base] sending through this link. The system's HTTP proxy is for the link itself: a request inside it that OkHttp words for a proxy has no route on the computer. */
    fun client(base: OkHttpClient): OkHttpClient = base.newBuilder().socketFactory(socketFactory).dns(dns).proxy(Proxy.NO_PROXY).build()

    /** Never waits on a dial: [connectLock] only guards the two fields, so the main thread may call this. */
    fun close() {
        val (session, pending) = synchronized(connectLock) {
            val taken = current to dialing
            current = null
            dialing = null
            _activeRoute.value = null
            taken
        }
        session?.shutDown(1000, YamuxFrame.GO_AWAY_NORMAL)
        pending?.winner?.completeExceptionally(SocketException("Socket closed"))
    }

    /** Drop the active socket/session without setting [hardStop] so the next call redials immediately. */
    fun reset() = close()

    /**
     * Ping now and complete true on any reply within [windowMs]; a miss drops the session (false), so its streams fail
     * and the caller reconnects. No session means nothing is open to go stale.
     */
    fun probe(windowMs: Long): CompletableFuture<Boolean> =
        current?.probe(windowMs) ?: CompletableFuture.completedFuture(true)

    /** Dial and finish the handshake now, so a caller can tell a route that never answered from a request that was lost. */
    fun connect() {
        session(0)
    }

    private fun session(timeoutMs: Int): Session {
        hardStop?.let { throw it }
        if (routes.isEmpty()) throw IOException("This pairing has no encrypted route to your computer.")
        var fresh = false
        val pending = synchronized(connectLock) {
            current?.takeIf { it.usable }?.let { return it }
            hardStop?.let { throw it }
            dialing ?: Dial().also { dialing = it; fresh = true }
        }
        if (fresh) pending.start()
        val wait = if (timeoutMs <= 0) HANDSHAKE_MS else minOf(timeoutMs.toLong(), HANDSHAKE_MS)
        try {
            return pending.winner.get(wait, TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            throw pending.timeoutError()
        } catch (error: ExecutionException) {
            val cause = error.cause
            throw cause as? IOException ?: IOException(cause)
        }
    }

    /** Every route races; the first finished handshake wins and the rest are closed. Concurrent callers share one. */
    private inner class Dial {
        val winner = CompletableFuture<Session>()
        val failures = mutableListOf<Throwable>()

        fun start() {
            val attempts = routes.map { url -> Attempt(url, this) }
            val timeout = TIMER.schedule(Runnable { winner.completeExceptionally(timeoutError()) }, HANDSHAKE_MS, TimeUnit.MILLISECONDS)
            winner.whenComplete { session, error ->
                timeout.cancel(false)
                attempts.forEach { it.abandonUnless(session) }
                if (error is E2eHardStop) hardStop = error
                val installed = synchronized(connectLock) {
                    if (dialing !== this) return@synchronized false
                    dialing = null
                    if (session != null) {
                        current = session
                        _activeRoute.value = session.route
                    }
                    true
                }
                if (session != null && !installed) session.shutDown(1000, YamuxFrame.GO_AWAY_NORMAL)
            }
        }

        fun timeoutError(): IOException {
            val gatewayError = synchronized(failures) {
                failures.firstOrNull { generateSequence(it) { c -> c.cause }.any { cause -> cause is APIError.Status && cause.code in 500..599 } }
            }
            return gatewayError as? IOException
                ?: SocketTimeoutException("Couldn't reach your computer over an encrypted route.")
        }
    }

    private inner class Attempt(
        private val url: HttpUrl,
        private val dial: Dial,
    ) : WebSocketListener() {
        private val winner get() = dial.winner
        private val failures get() = dial.failures
        private val conn = newConn()
        private val handshake = PhoneHandshake(transportKey, psk, Transport.DIRECT, payload1(conn, app.take(MAX_APP_CHARS)), b64u(conn))
        @Volatile private var session: Session? = null
        private val socket: WebSocket = outer.newWebSocket(
            Request.Builder().url(url).header("Sec-WebSocket-Protocol", PROTOCOL).build(),
            this,
        )

        fun abandonUnless(winning: Session?) {
            val mine = session
            if (mine == null) socket.cancel() else if (mine !== winning) mine.shutDown(1000, YamuxFrame.GO_AWAY_NORMAL)
        }

        override fun onOpen(webSocket: WebSocket, response: Response) {
            webSocket.send(handshake.message1.toByteString())
        }

        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            val live = session
            if (live != null) return live.received(bytes.toByteArray())
            val keys = try {
                handshake.finish(bytes.toByteArray())
            } catch (error: NoiseException) {
                webSocket.cancel()
                return fail(E2eHardStop("Couldn't verify your computer. Pair again from your computer's Settings."))
            }
            val created = Session(webSocket, keys, url)
            session = created
            if (!winner.complete(created)) created.shutDown(1000, YamuxFrame.GO_AWAY_NORMAL)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            session?.fatal(4000) ?: webSocket.cancel()
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            closed(code)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val failure = if (response != null && response.code in 500..599) {
                IOException("Gateway returned HTTP ${response.code}.", APIError.Status(response.code, null))
            } else {
                t
            }
            session?.lost(IOException("The encrypted connection dropped.", t)) ?: fail(failure)
        }

        private fun closed(code: Int) {
            val live = session
            if (live != null) return live.lost(IOException("The encrypted connection closed ($code)."))
            // A direct route reaches the computer itself, so 4001 there is its answer (spec section 12).
            fail(if (code == 4001) E2eHardStop("This phone was removed from your computer. Pair again.") else IOException("closed $code"))
        }

        private fun fail(error: Throwable) {
            synchronized(failures) {
                failures += error
                val hard = failures.firstOrNull { it is E2eHardStop }
                if (hard != null) winner.completeExceptionally(hard)
                else if (failures.size == routes.size) winner.completeExceptionally(error)
            }
        }
    }

    private inner class Session(private val socket: WebSocket, keys: SessionKeys, val route: HttpUrl) : YamuxListener {
        private val sender = keys.sender()
        private val receiver = keys.receiver()
        private val mux = YamuxPhoneMux(this)
        private val streams = HashMap<Int, StreamState>()
        private var dead: IOException? = null
        private var draining = false
        private var pingValue = 0L
        private var lastActivityAt = clockNanos()
        /** Set while a ping is unanswered; any inbound record answers it. */
        private var pongDeadline: Long? = null
        private val probes = mutableListOf<CompletableFuture<Boolean>>()
        private var idleSince = clockNanos()
        private val ticker = TIMER.scheduleWithFixedDelay(::tick, TICK_MS, TICK_MS, TimeUnit.MILLISECONDS)

        val usable: Boolean get() = synchronized(this) { dead == null && !draining }

        fun open(): StreamState = synchronized(this) {
            dead?.let { throw it }
            val id = if (draining) null else mux.open()
            if (id == null) {
                draining = true
                throw IOException("The encrypted session is closing.")
            }
            StreamState(this, id).also { streams[id] = it }
        }

        fun received(record: ByteArray) = synchronized(this) {
            if (dead != null) return
            val plaintext = try {
                receiver.open(record)
            } catch (_: NoiseException) {
                return fatal(4000)
            }
            lastActivityAt = clockNanos()
            pongDeadline = null
            settleProbes(true)
            mux.receive(plaintext)
        }

        fun probe(windowMs: Long): CompletableFuture<Boolean> {
            val result = CompletableFuture<Boolean>()
            synchronized(this) {
                if (dead != null) return result.apply { complete(false) }
                probes += result
                if (pongDeadline == null) mux.ping(++pingValue)
                pongDeadline = probeDeadline(clockNanos(), windowMs, pongDeadline)
            }
            return result
        }

        private fun settleProbes(alive: Boolean) {
            probes.forEach { it.complete(alive) }
            probes.clear()
        }

        fun write(stream: StreamState, data: ByteArray, offset: Int, length: Int, timeoutMs: Int) {
            var at = offset
            val end = offset + length
            val deadline = if (timeoutMs > 0) System.nanoTime() + timeoutMs * 1_000_000L else Long.MAX_VALUE
            while (at < end) {
                while (socket.queueSize() > MAX_QUEUED_BYTES) {
                    synchronized(this) { stream.check() }
                    if (System.nanoTime() > deadline) throw SocketTimeoutException("write timed out")
                    Thread.sleep(5)
                }
                synchronized(this) {
                    stream.check()
                    val accepted = mux.write(stream.id, data, at, minOf(end - at, YamuxFrame.MAX_DATA_PAYLOAD))
                    at += accepted
                    if (accepted == 0) {
                        val left = (deadline - System.nanoTime()) / 1_000_000
                        if (left <= 0) throw SocketTimeoutException("write timed out")
                        (this as Object).wait(minOf(left, 1_000L))
                    }
                }
            }
        }

        fun consumed(stream: StreamState, bytes: Int) = synchronized(this) {
            if (dead == null && !stream.over) mux.consumed(stream.id, bytes)
        }

        fun finish(stream: StreamState) = synchronized(this) {
            if (dead == null && !stream.localFin && !stream.over) {
                stream.localFin = true
                mux.finish(stream.id)
            }
        }

        fun release(stream: StreamState) = synchronized(this) {
            if (dead == null && !stream.over) mux.reset(stream.id)
            stream.over = true
            streams.remove(stream.id)
            if (streams.isEmpty()) idleSince = clockNanos()
        }

        fun fatal(code: Int) = shutDown(code, null)

        fun lost(error: IOException) = synchronized(this) {
            if (dead != null) return
            dead = error
            ticker.cancel(false)
            settleProbes(false)
            streams.values.forEach { it.over = true }
            if (current === this) _activeRoute.value = null
            (this as Object).notifyAll()
        }

        fun shutDown(code: Int, goAway: Long?) {
            synchronized(this) {
                if (dead != null) return
                if (goAway != null) mux.goAway(goAway)
            }
            socket.close(code, null)
            lost(IOException("The encrypted connection closed."))
        }

        private fun tick() {
            val idle: Boolean
            synchronized(this) {
                if (dead != null) return
                val now = clockNanos()
                when (keepaliveStep(now, lastActivityAt, pongDeadline)) {
                    KeepaliveStep.DEAD -> {
                        socket.cancel()
                        return lost(SocketTimeoutException("Your computer stopped answering."))
                    }
                    KeepaliveStep.PING -> {
                        pongDeadline = now + PONG_MS * 1_000_000L
                        mux.ping(++pingValue)
                    }
                    KeepaliveStep.WAIT -> Unit
                }
                idle = streams.isEmpty() && now - idleSince > IDLE_MS * 1_000_000L
            }
            if (idle) shutDown(1000, YamuxFrame.GO_AWAY_NORMAL)
        }

        override fun send(frame: ByteArray) {
            val record = try {
                sender.seal(frame)
            } catch (_: NoiseException) {
                socket.close(1000, null)
                return lost(IOException("The encrypted session reached its limit."))
            }
            if (!socket.send(record.toByteString())) {
                socket.cancel()
                lost(IOException("Encrypted socket queue closed."))
            }
        }

        override fun accepted(streamId: Int) = Unit
        override fun data(streamId: Int, data: ByteArray) {
            streams[streamId]?.incoming?.addLast(data)
            (this as Object).notifyAll()
        }
        override fun ended(streamId: Int) {
            streams[streamId]?.remoteFin = true
            (this as Object).notifyAll()
        }
        override fun reset(streamId: Int) {
            streams[streamId]?.let { it.wasReset = true; it.over = true }
            (this as Object).notifyAll()
        }
        override fun writable(streamId: Int) = (this as Object).notifyAll()
        override fun goAway(code: Long) {
            draining = true
            if (code == YamuxFrame.GO_AWAY_REMOVED) hardStop = E2eHardStop("This phone was removed from your computer. Pair again.")
        }
        override fun pong(value: Long) = Unit
        override fun sessionError(closeCode: Int, reason: String) {
            socket.close(closeCode, null)
            lost(IOException("Encrypted session error: $reason"))
        }

        fun read(stream: StreamState, into: ByteArray, offset: Int, length: Int, timeoutMs: Int): Int {
            val taken: Int
            synchronized(this) {
                val deadline = if (timeoutMs > 0) System.nanoTime() + timeoutMs * 1_000_000L else Long.MAX_VALUE
                while (stream.incoming.isEmpty()) {
                    if (stream.remoteFin) return -1
                    if (stream.wasReset) throw SocketException("Connection reset")
                    dead?.let { throw it }
                    if (stream.closedLocally) throw SocketException("Socket closed")
                    val left = (deadline - System.nanoTime()) / 1_000_000
                    if (left <= 0) throw SocketTimeoutException("Read timed out")
                    (this as Object).wait(minOf(left, 1_000L))
                }
                val head = stream.incoming.first()
                val from = stream.headOffset
                taken = minOf(length, head.size - from)
                System.arraycopy(head, from, into, offset, taken)
                if (from + taken == head.size) {
                    stream.incoming.removeFirst()
                    stream.headOffset = 0
                } else {
                    stream.headOffset = from + taken
                }
            }
            consumed(stream, taken)
            return taken
        }
    }

    private class StreamState(val session: Session, val id: Int) {
        val incoming = ArrayDeque<ByteArray>()
        var headOffset = 0
        var remoteFin = false
        var wasReset = false
        var localFin = false
        var over = false
        var closedLocally = false

        fun check() {
            if (closedLocally) throw SocketException("Socket closed")
            if (wasReset) throw SocketException("Connection reset")
            if (over || localFin) throw SocketException("Broken pipe")
        }
    }

    /** What OkHttp sees as a TCP socket: one yamux stream. Its read timeout is honoured, as OkHttp relies on it. */
    private inner class StreamSocket : Socket() {
        private var stream: StreamState? = null
        @Volatile private var timeoutMs = 0
        @Volatile private var closed = false
        private var remote: InetSocketAddress? = null

        override fun connect(endpoint: SocketAddress) = connect(endpoint, 0)

        override fun connect(endpoint: SocketAddress, timeout: Int) {
            if (closed) throw SocketException("Socket closed")
            remote = endpoint as? InetSocketAddress
            val first = session(timeout)
            stream = try {
                first.open()
            } catch (_: IOException) {
                session(timeout).open()
            }.also { opened ->
                if (closed) {
                    opened.session.release(opened)
                    throw SocketException("Socket closed")
                }
            }
        }

        private fun live(): StreamState = stream ?: throw SocketException("Socket is not connected")

        private val input = object : InputStream() {
            override fun read(): Int {
                val one = ByteArray(1)
                return if (read(one, 0, 1) == -1) -1 else one[0].toInt() and 0xff
            }
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (len == 0) return 0
                val s = live()
                return s.session.read(s, b, off, len, timeoutMs)
            }
        }

        private val output = object : OutputStream() {
            override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
            override fun write(b: ByteArray, off: Int, len: Int) {
                if (len == 0) return
                val s = live()
                s.session.write(s, b, off, len, WRITE_TIMEOUT_MS)
            }
        }

        override fun getInputStream(): InputStream = input
        override fun getOutputStream(): OutputStream = output
        override fun setSoTimeout(timeout: Int) { timeoutMs = timeout }
        override fun getSoTimeout(): Int = timeoutMs
        override fun isConnected(): Boolean = stream != null
        override fun isClosed(): Boolean = closed
        override fun isInputShutdown(): Boolean = closed || stream?.let { it.remoteFin || it.over } == true
        override fun isOutputShutdown(): Boolean = closed || stream?.let { it.localFin || it.over } == true
        override fun shutdownInput() = Unit
        override fun shutdownOutput() { stream?.let { it.session.finish(it) } }
        override fun close() {
            if (closed) return
            closed = true
            stream?.let {
                synchronized(it.session) {
                    it.closedLocally = true
                    (it.session as Object).notifyAll()
                }
                it.session.release(it)
            }
        }
        override fun getInetAddress(): InetAddress? = remote?.address
        override fun getPort(): Int = remote?.port ?: 0
        override fun getRemoteSocketAddress(): SocketAddress? = remote
        override fun getLocalPort(): Int = -1
        override fun getLocalAddress(): InetAddress = InetAddress.getByAddress(byteArrayOf(0, 0, 0, 0))
        override fun getLocalSocketAddress(): SocketAddress? = null
        override fun setTcpNoDelay(on: Boolean) = Unit
        override fun setKeepAlive(on: Boolean) = Unit
        override fun setSendBufferSize(size: Int) = Unit
        override fun setReceiveBufferSize(size: Int) = Unit
        override fun toString(): String = "E2eStream(${stream?.id})"
    }

    companion object {
        const val PLACEHOLDER_HOST = "computer.e2e.invalid"
        const val PROTOCOL = "omb-e2e.v1"
        private const val HANDSHAKE_MS = 15_000L
        /** companion/src/e2e/yamux.ts: ping after 20 s of silence, give up 10 s later. */
        private const val PING_MS = 20_000L
        private const val PONG_MS = 10_000L
        private const val TICK_MS = 1_000L
        private const val IDLE_MS = 60_000L
        private const val WRITE_TIMEOUT_MS = 30_000
        private const val MAX_QUEUED_BYTES = 1L shl 20

        private val TIMER: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor(
            ThreadFactory { task -> Thread(task, "e2e-keepalive").apply { isDaemon = true } },
        )

        /** Keepalive clock in nanoseconds. Android sets elapsedRealtimeNanos so time asleep counts toward a dead link. */
        @Volatile var clockNanos: () -> Long = System::nanoTime

        internal enum class KeepaliveStep { WAIT, PING, DEAD }

        internal fun keepaliveStep(now: Long, lastActivityAt: Long, pongDeadline: Long?): KeepaliveStep = when {
            pongDeadline != null -> if (now - pongDeadline >= 0) KeepaliveStep.DEAD else KeepaliveStep.WAIT
            now - lastActivityAt >= PING_MS * 1_000_000L -> KeepaliveStep.PING
            else -> KeepaliveStep.WAIT
        }

        /** A probe may shorten an outstanding ping's deadline, never extend it. */
        internal fun probeDeadline(now: Long, windowMs: Long, pongDeadline: Long?): Long =
            (now + windowMs * 1_000_000L).let { if (pongDeadline == null) it else minOf(it, pongDeadline) }

        /** ws(s)://<authority>/v1/e2e for each advertised route; a hosted HTTPS route carries the same sealed bytes. */
        fun routeUrl(origin: String): HttpUrl? {
            val parsed = runCatching { origin.toHttpUrl() }.getOrNull() ?: return null
            return parsed.newBuilder().encodedPath("/v1/e2e").query(null).fragment(null).build()
        }
    }
}
