package com.openmausbot.companion.core.e2e

import java.nio.ByteBuffer

class YamuxException(val reason: String) : Exception("yamux: $reason")

/** One yamux frame (wire spec section 7). [length] is the Data payload size, the WindowUpdate delta, the Ping value or the GoAway code. */
class YamuxFrame(val type: Int, val flags: Int, val streamId: Long, val length: Long, val data: ByteArray = EMPTY) {
    init {
        require(type == DATA || data.isEmpty()) { "only Data carries a payload" }
        require(type != DATA || length == data.size.toLong()) { "Data length must match its payload" }
        require(data.size <= MAX_DATA_PAYLOAD) { "Data payload above $MAX_DATA_PAYLOAD bytes" }
    }

    fun encode(): ByteArray =
        ByteBuffer.allocate(HEADER_BYTES + data.size)
            .put(VERSION.toByte())
            .put(type.toByte())
            .putShort(flags.toShort())
            .putInt(streamId.toInt())
            .putInt(length.toInt())
            .put(data)
            .array()

    companion object {
        const val DATA = 0
        const val WINDOW_UPDATE = 1
        const val PING = 2
        const val GO_AWAY = 3

        const val SYN = 0x1
        const val ACK = 0x2
        const val FIN = 0x4
        const val RST = 0x8

        const val GO_AWAY_NORMAL = 0L
        const val GO_AWAY_PROTOCOL = 1L
        const val GO_AWAY_INTERNAL = 2L
        /** Only the computer sends it: this device was removed, and a 4001 close follows. */
        const val GO_AWAY_REMOVED = 3L

        const val HEADER_BYTES = 12
        const val MAX_DATA_PAYLOAD = 65_507
        private const val VERSION = 0
        private const val KNOWN_FLAGS = 0xf
        private val EMPTY = ByteArray(0)

        /** One record's plaintext is exactly one frame; every check that needs no stream state is made here (spec section 13). */
        fun decode(bytes: ByteArray): YamuxFrame {
            if (bytes.size < HEADER_BYTES) throw YamuxException("short_frame")
            val buffer = ByteBuffer.wrap(bytes)
            if (buffer.get().toInt() != VERSION) throw YamuxException("version")
            val type = buffer.get().toInt() and 0xff
            if (type > GO_AWAY) throw YamuxException("type")
            val flags = buffer.getShort().toInt() and 0xffff
            if (flags and KNOWN_FLAGS.inv() != 0) throw YamuxException("flags")
            val streamId = buffer.getInt().toLong() and 0xffffffffL
            val length = buffer.getInt().toLong() and 0xffffffffL
            if (type == DATA) {
                if (length > MAX_DATA_PAYLOAD) throw YamuxException("data_too_large")
                if (bytes.size.toLong() != HEADER_BYTES + length) throw YamuxException("data_length")
                if (streamId == 0L) throw YamuxException("stream_zero")
                return YamuxFrame(type, flags, streamId, length, bytes.copyOfRange(HEADER_BYTES, bytes.size))
            }
            if (bytes.size != HEADER_BYTES) throw YamuxException("trailing_bytes")
            if (type == WINDOW_UPDATE) {
                if (streamId == 0L) throw YamuxException("stream_zero")
            } else {
                if (streamId != 0L) throw YamuxException("session_frame_stream")
                if (type == PING && flags != SYN && flags != ACK) throw YamuxException("ping_flags")
                if (type == GO_AWAY && flags != 0) throw YamuxException("goaway_flags")
            }
            return YamuxFrame(type, flags, streamId, length)
        }
    }
}

/** What the phone-side mux asks its transport to do or tells it. Every call happens inside a [YamuxPhoneMux] method. */
interface YamuxListener {
    /** One encoded frame to seal into one record, in order. */
    fun send(frame: ByteArray)
    fun accepted(streamId: Int)
    fun data(streamId: Int, data: ByteArray)
    /** The computer sent FIN: no more data on this stream. */
    fun ended(streamId: Int)
    /** The stream is gone: refused, RST either way, or the session failed. */
    fun reset(streamId: Int)
    /** The computer granted more send window; [YamuxPhoneMux.write] may take more. */
    fun writable(streamId: Int)
    fun goAway(code: Long)
    fun pong(value: Long)
    /** The computer broke the profile. GoAway(1) has been sent and every stream reset; close the WebSocket with [closeCode]. */
    fun sessionError(closeCode: Int, reason: String)
}

/** The phone role of the yamux profile: the phone opens every stream, the computer only accepts. Does no I/O and is not thread-safe. */
class YamuxPhoneMux(private val listener: YamuxListener) {
    private class Stream {
        var established = false
        var receiveWindow = STREAM_WINDOW
        var sendWindow = INITIAL_WINDOW
        var uncredited = 0L
        var localFin = false
        var remoteFin = false
    }

    private val streams = HashMap<Int, Stream>()
    private var highestId = 0L
    private var goneAway = false

    /** The new stream's ID, or null when this session takes no more streams (GoAway either way, 64 open, or IDs used up); dial a new session then. Data may follow at once, within 256 KiB. */
    fun open(): Int? {
        val id = if (highestId == 0L) 1L else highestId + 2
        if (goneAway || streams.size >= MAX_STREAMS || id > MAX_STREAM_ID) return null
        highestId = id
        streams[id.toInt()] = Stream()
        send(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.SYN, id, OPEN_WINDOW_DELTA))
        return id.toInt()
    }

    /** Sends as much as the window allows, in frames of at most 65,507 bytes; returns the bytes taken. Wait for [YamuxListener.writable] to send the rest. */
    fun write(streamId: Int, data: ByteArray, offset: Int = 0, length: Int = data.size - offset): Int {
        val stream = streams[streamId] ?: return 0
        if (stream.localFin) return 0
        var taken = 0
        while (taken < length && stream.sendWindow > 0) {
            val size = minOf(length - taken, YamuxFrame.MAX_DATA_PAYLOAD, stream.sendWindow.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
            val start = offset + taken
            send(YamuxFrame(YamuxFrame.DATA, 0, streamId.toLong(), size.toLong(), data.copyOfRange(start, start + size)))
            stream.sendWindow -= size
            taken += size
        }
        return taken
    }

    fun finish(streamId: Int) {
        val stream = streams[streamId] ?: return
        if (stream.localFin) return
        stream.localFin = true
        send(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.FIN, streamId.toLong(), 0))
        closeIfDone(streamId, stream)
    }

    fun reset(streamId: Int) {
        streams.remove(streamId) ?: return
        send(YamuxFrame(YamuxFrame.WINDOW_UPDATE, YamuxFrame.RST, streamId.toLong(), 0))
        listener.reset(streamId)
    }

    /** The HTTP stack read [bytes]; they are granted back once at least 1 MiB is owed, as one WindowUpdate. */
    fun consumed(streamId: Int, bytes: Int) {
        val stream = streams[streamId] ?: return
        if (stream.remoteFin) return
        stream.uncredited += bytes
        if (stream.uncredited < WINDOW_UPDATE_AFTER) return
        val delta = stream.uncredited
        stream.uncredited = 0
        stream.receiveWindow += delta
        send(YamuxFrame(YamuxFrame.WINDOW_UPDATE, 0, streamId.toLong(), delta))
    }

    fun ping(value: Long) = send(YamuxFrame(YamuxFrame.PING, YamuxFrame.SYN, 0, value))

    /** Before a planned close: no stream opens after it. */
    fun goAway(code: Long = YamuxFrame.GO_AWAY_NORMAL) {
        goneAway = true
        send(YamuxFrame(YamuxFrame.GO_AWAY, 0, 0, code))
    }

    /** One record's plaintext. */
    fun receive(plaintext: ByteArray) {
        try {
            handle(YamuxFrame.decode(plaintext))
        } catch (error: YamuxException) {
            goAway(YamuxFrame.GO_AWAY_PROTOCOL)
            val ids = streams.keys.toList()
            streams.clear()
            ids.forEach(listener::reset)
            listener.sessionError(PROTOCOL_CLOSE_CODE, error.reason)
        }
    }

    private fun handle(frame: YamuxFrame) {
        when {
            frame.type == YamuxFrame.PING ->
                if (frame.flags == YamuxFrame.SYN) send(YamuxFrame(YamuxFrame.PING, YamuxFrame.ACK, 0, frame.length)) else listener.pong(frame.length)
            frame.type == YamuxFrame.GO_AWAY -> {
                goneAway = true
                listener.goAway(frame.length)
            }
            frame.flags and YamuxFrame.SYN != 0 -> throw YamuxException("computer_opened_stream")
            frame.flags and YamuxFrame.ACK != 0 -> {
                if (frame.type != YamuxFrame.WINDOW_UPDATE) throw YamuxException("ack_flags")
                val stream = known(frame.streamId) ?: return
                if (stream.established) throw YamuxException("duplicate_ack")
                stream.established = true
                listener.accepted(frame.streamId.toInt())
                onStream(frame.streamId.toInt(), stream, frame)
            }
            else -> onStream(frame.streamId.toInt(), known(frame.streamId) ?: return, frame)
        }
    }

    /** Null for an ended stream: an RST and the computer's last frames cross. */
    private fun known(streamId: Long): Stream? {
        if (streamId % 2 == 0L || streamId > highestId) throw YamuxException("unknown_stream")
        return streams[streamId.toInt()]
    }

    private fun onStream(streamId: Int, stream: Stream, frame: YamuxFrame) {
        if (frame.flags and YamuxFrame.RST != 0) {
            streams.remove(streamId)
            listener.reset(streamId)
            return
        }
        val fin = frame.flags and YamuxFrame.FIN != 0
        if (frame.type == YamuxFrame.DATA) {
            if (stream.remoteFin && (frame.length > 0 || fin)) throw YamuxException("data_after_fin")
            if (frame.length > stream.receiveWindow) throw YamuxException("window_exceeded")
            stream.receiveWindow -= frame.length
            if (frame.length > 0) listener.data(streamId, frame.data)
        } else if (frame.length > 0) {
            stream.sendWindow += frame.length
            listener.writable(streamId)
        }
        if (fin) {
            if (stream.remoteFin) throw YamuxException("data_after_fin")
            stream.remoteFin = true
            listener.ended(streamId)
            closeIfDone(streamId, stream)
        }
    }

    private fun closeIfDone(streamId: Int, stream: Stream) {
        if (stream.localFin && stream.remoteFin) streams.remove(streamId)
    }

    private fun send(frame: YamuxFrame) = listener.send(frame.encode())

    companion object {
        const val PROTOCOL_CLOSE_CODE = 4000
        private const val INITIAL_WINDOW = 256 * 1024L
        private const val STREAM_WINDOW = 2 * 1024 * 1024L
        private const val OPEN_WINDOW_DELTA = STREAM_WINDOW - INITIAL_WINDOW
        private const val WINDOW_UPDATE_AFTER = 1024 * 1024L
        private const val MAX_STREAMS = 64
        private const val MAX_STREAM_ID = Int.MAX_VALUE.toLong()
    }
}
