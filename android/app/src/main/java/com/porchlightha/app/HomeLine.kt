package com.porchlightha.app

import com.porchlightha.screens.HomeError
import com.porchlightha.screens.Line
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * What the native screens use to talk to a home. When the way there stops working, such as when someone leaves the house, it finds
 * another one by itself: the screens only notice that it took a moment.
 * @param find finds a way, and comes in @param onRoute hears about every new way, so that the web pages take the same one
 */
class HomeLine(private var route: Route?, private val sessions: Sessions, private val find: suspend (last: String?) -> Route, private val onRoute: (Route) -> Unit) : Line, AutoCloseable {
    private val finding = Mutex()
    @Volatile private var live: WebSocket? = null
    private var last = route?.host

    private suspend fun way(): Route = finding.withLock { route ?: find(last).also { route = it; last = it.host; onRoute(it) } }
    private fun lost(r: Route) { if (route === r) { route = null; r.tunnel?.close() } }
    /** The phone is on another network, so there may be a better way, or this one is gone. */
    fun lookAgain() { val r = route; route = null; live?.cancel(); r?.tunnel?.close(); r?.http?.let { thread(name = "goodbye") { it.connectionPool.evictAll() } } } // saying goodbye is network traffic too
    private fun headers(r: Route) = sessions.get(r)?.let { mapOf("Cookie" to it) } ?: emptyMap()
    private fun away(r: Route) = HomeError("${r.home.name} isn’t answering. It keeps trying.", "network")

    override suspend fun ask(name: String, args: JsonObject): JsonElement { val r = way(); return try { r.http.ask("${r.origin}/api/$name", args, headers(r)) } catch (e: IOException) { lost(r); throw away(r) } }
    override suspend fun picture(path: String): ByteArray { val r = way(); return try { withContext(Dispatchers.IO) { r.http.newCall(Request.Builder().url(r.origin + path).apply { for ((k, v) in headers(r)) header(k, v) }.build()).answer().use { if (!it.isSuccessful) throw HomeError("No picture"); it.body.bytes() } } } catch (e: IOException) { throw away(r) } }

    override suspend fun listen(onOpen: suspend () -> Unit, onEvent: suspend (JsonObject) -> Unit) {
        val r = way()
        val news = Channel<JsonObject?>(Channel.UNLIMITED) // null when it's open
        // A phone that loses its Wi-Fi doesn't hear that the connection is gone, so it keeps asking.
        val http = r.http.newBuilder().pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
        val ws = http.newWebSocket(Request.Builder().url("${r.origin}/live").apply { for ((k, v) in headers(r)) header(k, v) }.build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { news.trySend(null) }
            override fun onMessage(webSocket: WebSocket, text: String) { (runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject)?.let { news.trySend(it) } }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); news.close() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { if (response == null) lost(r); news.close() }
        })
        live = ws
        try { for (n in news) if (n == null) onOpen() else onEvent(n) } finally { ws.cancel(); if (live === ws) live = null }
    }

    override fun close() { live?.cancel(); route?.tunnel?.close(); route = null }
}
