package com.openmausbot.companion.core

import java.net.InetAddress
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import javax.net.SocketFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class ClientResetTransportTest {
    /** Closing a TLS socket writes to it, which Android refuses on the main thread. */
    @Test
    fun resetClosesPooledSocketsOffTheCallingThread() = runBlocking<Unit> {
        val closedOn = CopyOnWriteArrayList<Thread>()
        val sockets = object : SocketFactory() {
            override fun createSocket() = object : Socket() {
                override fun close() { closedOn += Thread.currentThread(); super.close() }
            }
            override fun createSocket(host: String, port: Int) = throw UnsupportedOperationException()
            override fun createSocket(host: String, port: Int, local: InetAddress, localPort: Int) = throw UnsupportedOperationException()
            override fun createSocket(host: InetAddress, port: Int) = throw UnsupportedOperationException()
            override fun createSocket(host: InetAddress, port: Int, local: InetAddress, localPort: Int) = throw UnsupportedOperationException()
        }
        val http = OkHttpClient.Builder().socketFactory(sockets).build()
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("ok"))
            server.start()
            http.newCall(Request.Builder().url(server.url("/")).build()).execute().use { it.body!!.string() }
            assertEquals(1, http.connectionPool.idleConnectionCount())
            val client = CompanionClient(requireNotNull(Connection.parse(server.url("/").toString())), "fixture-token", http)
            Executors.newSingleThreadExecutor().asCoroutineDispatcher().use { main ->
                val caller = withContext(main) { client.resetTransport(); Thread.currentThread() }
                assertEquals(0, http.connectionPool.connectionCount())
                assertEquals(1, closedOn.size)
                assertFalse(caller in closedOn, "pooled socket closed on the calling thread")
            }
        }
        http.dispatcher.executorService.shutdown()
    }
}
