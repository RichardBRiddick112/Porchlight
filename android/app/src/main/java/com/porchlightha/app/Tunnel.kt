package com.porchlightha.app

import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The way to a home from far away. Everything that wants to go there, the native screens and the web pages alike, asks for a connection at a
 * little door on the phone itself (an ordinary HTTP proxy), and each one goes through a WebSocket of its own to Porchlight Cloud, which passes it
 * on to the home. What goes through is already encrypted for the home: the cloud can't read it, and this class doesn't need to.
 *
 * Other apps can knock on the door too, so it only opens for the password that was made for this one time.
 * @param target host and port of the home, the only place this leads to
 */
class Tunnel(private val http: OkHttpClient, private val url: String, private val token: String, private val target: String, private val refused: (code: Int) -> Unit = {}) : AutoCloseable {
    private val door = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val port: Int = door.localPort
    val user = "porchlight"
    val password: String = ByteArray(24).also { SecureRandom().nextBytes(it) }.toByteString().base64Url()
    private val key = Credentials.basic(user, password)
    private val open: MutableSet<Socket> = ConcurrentHashMap.newKeySet()

    init { thread(isDaemon = true, name = "tunnel") { while (true) { val s = try { door.accept() } catch (e: IOException) { break }; thread(isDaemon = true, name = "tunnel-in") { serve(s) } } } }

    private fun serve(socket: Socket) {
        open += socket
        try {
            socket.soTimeout = 15_000
            socket.tcpNoDelay = true
            val input = socket.getInputStream().buffered()
            while (true) {
                val lines = head(input)
                fun say(text: String) { socket.getOutputStream().apply { write("HTTP/1.1 $text\r\n\r\n".toByteArray()); flush() } }
                val (method, to) = lines.first().split(' ').let { it[0] to it.getOrElse(1) { "" } }
                val pass = lines.find { it.startsWith("Proxy-Authorization:", ignoreCase = true) }?.substringAfter(':')?.trim()
                // Kept open, because whoever asks comes back with the password on the same connection.
                if (pass != key) { say("407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Porchlight\"\r\nContent-Length: 0"); if (method != "CONNECT") return; continue }
                if (method != "CONNECT" || !to.equals(target, ignoreCase = true)) { say("403 Forbidden\r\nContent-Length: 0"); return }
                val way = Through(socket)
                if (!way.ready()) { say("502 Bad Gateway\r\nContent-Length: 0"); return }
                say("200 OK")
                socket.soTimeout = 0
                way.carry(input)
                return
            }
        } catch (e: Exception) { /* whoever asked went away */ } finally { open -= socket; runCatching { socket.close() } }
    }

    private fun head(input: InputStream): List<String> {
        val text = StringBuilder()
        while (!text.endsWith("\r\n\r\n")) { val b = input.read(); if (b < 0 || text.length > 8192) throw IOException("Not a request"); text.append(b.toChar()) }
        return text.toString().trim().split("\r\n")
    }

    /** One connection. Neither side sends more than [WINDOW] ahead of what the other says it has, so a slow phone doesn't fill anyone's memory. */
    private inner class Through(private val socket: Socket) : WebSocketListener() {
        private val answered = CountDownLatch(1)
        @Volatile private var isReady = false
        @Volatile private var ended = false
        private val lock = Object()
        private var sent = 0L
        private var confirmed = 0L
        private var taken = 0L
        private var told = 0L
        private val out = socket.getOutputStream()
        private val ws = http.newWebSocket(Request.Builder().url(url).header("Authorization", "Bearer $token").build(), this)

        /** A home that just lost its power still counts as online for a while. Then nothing comes, and this gives up. */
        fun ready(): Boolean { answered.await(12, TimeUnit.SECONDS); if (!isReady) ws.cancel(); return isReady }

        fun carry(input: InputStream) {
            val piece = ByteArray(PIECE)
            try {
                while (true) {
                    val n = input.read(piece)
                    if (n < 0) break
                    synchronized(lock) { while (!ended && sent + n - confirmed > WINDOW) lock.wait(); sent += n }
                    if (ended || !ws.send(piece.toByteString(0, n))) break
                }
            } finally { if (!ws.close(1000, null)) ws.cancel() }
        }
        private fun end() { ended = true; answered.countDown(); synchronized(lock) { lock.notifyAll() }; runCatching { socket.close() } }

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (text.contains("\"ready\"")) { isReady = true; answered.countDown(); return }
            val got = Regex("\"got\"\\s*:\\s*(\\d+)").find(text)?.groupValues?.get(1)?.toLongOrNull() ?: return
            synchronized(lock) { if (got > confirmed) { confirmed = minOf(got, sent); lock.notifyAll() } }
        }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            // Only says it has it once the phone took it, which is what makes the home wait for a slow phone.
            try { out.write(bytes.toByteArray()); out.flush() } catch (e: IOException) { webSocket.cancel(); end(); return }
            taken += bytes.size
            if (taken - told >= PIECE) { told = taken; webSocket.send("{\"got\":$taken}") }
        }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); if (code in 4400..4499) refused(code); if (isReady) end() else { ended = true; answered.countDown() } }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { if (isReady) end() else { ended = true; answered.countDown() } }
    }

    override fun close() { runCatching { door.close() }; for (s in open) runCatching { s.close() } }

    private companion object { const val PIECE = 64 * 1024; const val WINDOW = 256 * 1024L }
}
