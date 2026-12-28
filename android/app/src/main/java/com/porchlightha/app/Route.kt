package com.porchlightha.app

import com.porchlightha.screens.CloudHome
import com.porchlightha.screens.HomeError
import com.porchlightha.screens.Kept
import com.porchlightha.screens.args
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory

/** One of the phone's own ways out. A phone on Wi-Fi without internet sends everything over mobile data, unless it's told to use the Wi-Fi. */
interface Out { val sockets: SocketFactory }

/** How the phone reaches a home right now. The address is the same at home and away, so being signed in works for both. */
class Route(val home: CloudHome, val host: String, val port: Int, val origin: String, val trust: Trust?, val out: Out?, val tunnel: Tunnel?, val http: OkHttpClient) { val isLocal get() = tunnel == null }

/** Finds the way to a home: directly when the phone is on the same network, and through Porchlight Cloud from anywhere else. */
class Finding(private val cloud: Cloud, private val plain: OkHttpClient, private val outs: () -> List<Out>, private val pins: Kept, private val token: () -> String?) {
    private fun isIp6(host: String) = host.contains(':')
    private fun origin(scheme: String, host: String, port: Int) = "$scheme://${if (isIp6(host)) "[$host]" else host}:$port"

    /** @param last the address that worked before: it goes first when there's a choice */
    suspend fun find(home: CloudHome, last: String? = null): Route = withContext(Dispatchers.IO) {
        if (!home.remote) return@withContext byAddress(home)
        val trust = Trust(home.certificate)
        val hosts = home.local.filter { it.isNotEmpty() }.sortedByDescending { it == last }
        val found = CompletableDeferred<Route>()
        var refused = 0
        var offline: HomeError? = null
        coroutineScope {
            // Everything at once: some of the addresses may never answer, such as those of other programs on the same computer.
            val near = if (home.port == 0) emptyList() else hosts.flatMap { h -> outs().map { h to it } }.map { (host, out) -> launch {
                val http = plain.newBuilder().proxy(Proxy.NO_PROXY).socketFactory(out.sockets).trusting(trust).connectTimeout(1500, TimeUnit.MILLISECONDS).build()
                val r = Route(home, host, home.port, origin("https", host, home.port), trust, out, null, http)
                if (answers(r)) found.complete(r)
            } }
            val far = launch {
                // At home the direct way answers right away, and nothing has to go through the cloud.
                withTimeoutOrNull(700) { near.joinAll() }
                if (found.isCompleted) return@launch
                val host = hosts.firstOrNull() ?: NOWHERE
                val port = if (home.port == 0) 8343 else home.port
                val target = if (isIp6(host)) "[$host]:$port" else "$host:$port"
                val ws = cloud.base.replaceFirst("http", "ws") + "/api/home.tunnel?id=" + java.net.URLEncoder.encode(home.id, "UTF-8")
                val tunnel = Tunnel(cloud.http, ws, token() ?: throw HomeError("Please sign in again.", "sign-in"), target) { refused = it }
                val http = plain.newBuilder().proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", tunnel.port))).proxyAuthenticator { _, response -> if (response.request.header("Proxy-Authorization") != null) null else response.request.newBuilder().header("Proxy-Authorization", okhttp3.Credentials.basic(tunnel.user, tunnel.password)).build() }
                    .trusting(trust).connectTimeout(15, TimeUnit.SECONDS).build()
                val r = Route(home, host, port, origin("https", host, port), trust, null, tunnel, http)
                var used = false
                try { if (answers(r)) used = found.complete(r) } finally { if (!used) tunnel.close() }
            }
            launch { near.joinAll(); far.join(); found.completeExceptionally(HomeError("none", "network")) }
            try { found.await() } catch (e: HomeError) { offline = e } finally { coroutineContext.job.cancelChildren() }
        }
        offline?.let { throw when (refused) {
            4401 -> HomeError("Please sign in again.", "sign-in")
            4403 -> HomeError("The subscription for ${home.name} has ended. At home, Porchlight still works in your browser.", "ended")
            4429 -> HomeError("Too many phones are using ${home.name} at once. Try again in a moment.", "network")
            4404 -> HomeError("${home.name} is offline. Check that the computer Porchlight runs on is on, and that your home has internet.", "network")
            else -> HomeError("${home.name} can’t be reached right now. Check that your phone has internet, then try again.", "network")
        } }
        found.await()
    }

    private suspend fun answers(r: Route): Boolean = try { ((r.http.newBuilder().callTimeout(if (r.isLocal) 4 else 20, TimeUnit.SECONDS).build().ask("${r.origin}/api/hello", args())) as? JsonObject)?.containsKey("homeId") == true } catch (e: CancellationException) { throw e } catch (e: Exception) { false }

    /** A home that was added at the website by its address, and isn't attached itself. It only opens on its own Wi-Fi, or where its address leads. */
    private suspend fun byAddress(home: CloudHome): Route = coroutineScope {
        val url = home.url.toHttpUrlOrNull() ?: throw HomeError("${home.name} has no address any more. Take it off your account and add it again.")
        val found = CompletableDeferred<Route>()
        val all = outs().map { out -> launch {
            val open = plain.newBuilder().proxy(Proxy.NO_PROXY).socketFactory(out.sockets).connectTimeout(4, TimeUnit.SECONDS).build()
            pin(home, url, open)
            // Its own certificate is remembered from the first time, so that nobody else at the same address gets to see who's signed in.
            val r = pins.get("pin ${home.id}")?.let { p -> val port = p.substringBefore('|').toInt(); val trust = Trust(p.substringAfter('|')); Route(home, url.host, port, origin("https", url.host, port), trust, out, null, open.newBuilder().trusting(trust).build()) }
                ?: Route(home, url.host, url.port, url.toString().trimEnd('/'), null, out, null, open)
            if (answers(r)) found.complete(r)
        } }
        launch { all.joinAll(); found.completeExceptionally(HomeError("${home.name} only opens on its own Wi-Fi. To open it from anywhere, sign in to Porchlight Cloud in its Settings, under Homes.", "network")) }
        try { found.await() } finally { coroutineContext.job.cancelChildren() }
    }

    private suspend fun pin(home: CloudHome, url: HttpUrl, open: OkHttpClient) {
        if (url.isHttps || pins.get("pin ${home.id}") != null) return
        val at = url.toString().trimEnd('/')
        try {
            val port = (open.ask("$at/api/hello", args()) as? JsonObject)?.string("secure")?.toIntOrNull() ?: return
            val pem = open.newCall(okhttp3.Request.Builder().url("$at/porchlight.crt").build()).answer().use { if (it.isSuccessful) it.body.string() else return }
            val trust = Trust(pem)
            // Its port may not be open, and then only the microphone doesn't work.
            if (answers(Route(home, url.host, port, origin("https", url.host, port), trust, null, null, open.newBuilder().trusting(trust).build()))) pins.put("pin ${home.id}", "$port|$pem")
        } catch (e: CancellationException) { throw e } catch (e: Exception) { /* not there right now */ }
    }

    private fun OkHttpClient.Builder.trusting(trust: Trust) = sslSocketFactory(trust.sockets, trust.manager).hostnameVerifier { _, _ -> true } // whose certificate it is has been checked already, and it's only for this one home

    private companion object { const val NOWHERE = "192.168.255.254" }
}

/** Where being signed in to a home is kept: the same place as for its web pages. */
interface Sessions { fun get(route: Route): String?; fun put(route: Route, setCookie: String) }

/** Comes in: with what's left from last time, or with a ticket from the account. */
suspend fun comeIn(route: Route, sessions: Sessions, ticket: suspend () -> String) {
    fun headers() = sessions.get(route)?.let { mapOf("Cookie" to it) } ?: emptyMap()
    try {
        val hello = route.http.ask("${route.origin}/api/hello", args(), headers()) as? JsonObject
        if (hello?.get("user").let { it != null && it !is JsonNull }) return
        route.http.ask("${route.origin}/api/home.arrive", args("ticket" to ticket())) { r -> r.headers("Set-Cookie").firstOrNull()?.let { sessions.put(route, it) } }
    } catch (e: java.io.IOException) { throw HomeError("${route.home.name} stopped answering. Try again in a moment.", "network") }
}
internal fun JsonObject.string(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
