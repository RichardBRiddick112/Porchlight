package com.porchlightha.app

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLException

/** One way out of the phone. A phone on Wi-Fi without internet sends everything over mobile data, unless it's told to use the Wi-Fi. */
interface Way {
    fun open(url: URL): HttpURLConnection
    fun socket(): Socket
}

/** What a Porchlight says about itself before anyone signs in. */
data class Hello(val id: String, val name: String, val securePort: Int)

/** Something at the address says it's this home, but can't prove it. */
class OtherHome : IOException()

/** Finds homes, and makes sure they are who they say they are. Has nothing of Android in it, so it can be tested on any computer. */
object Finder {
    const val PORT = 8300
    private const val AT_ONCE = 100
    private const val KNOCK = 1200

    private fun request(way: Way, url: String, trust: Trust?, body: String?): String {
        val c = way.open(URL(url))
        try {
            // Whoever the certificate belongs to has been checked already, and it's only for this one home.
            if (trust != null) (c as HttpsURLConnection).apply { sslSocketFactory = trust.sockets; hostnameVerifier = HostnameVerifier { _, _ -> true } }
            c.connectTimeout = 3000
            c.readTimeout = 6000
            c.instanceFollowRedirects = false
            c.useCaches = false
            if (body != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toByteArray()) }
            }
            if (c.responseCode != 200) throw IOException("Answered ${c.responseCode}")
            // Whatever is there could be anything, so don't read on forever.
            val bytes = c.inputStream.use { input -> val out = java.io.ByteArrayOutputStream(); val part = ByteArray(8192); while (out.size() < 200_000) { val n = input.read(part); if (n < 0) break; out.write(part, 0, n) }; out.toByteArray() }
            return String(bytes)
        } finally { c.disconnect() }
    }

    /** Asks who's there. Fails if it isn't a Porchlight. */
    fun hello(way: Way, origin: String, trust: Trust? = null): Hello {
        val o = try { JSONObject(request(way, "$origin/api/hello", trust, "{}")) } catch (e: org.json.JSONException) { throw IOException("Not a Porchlight") }
        val id = o.optString("homeId")
        if (id.isEmpty() || !o.has("needsOwner")) throw IOException("Not a Porchlight")
        return Hello(id, o.optString("homeName"), o.optInt("secure"))
    }

    /** Meets the Porchlight at a plain address, and remembers its certificate if it has a secure one. */
    fun meet(way: Way, url: String): Home {
        val hello = hello(way, url)
        val plain = Home(hello.id, hello.name, url)
        if (hello.securePort == 0 || !url.startsWith("http:")) return plain
        return try {
            val secure = plain.copy(securePort = hello.securePort, certificate = request(way, "$url/porchlight.crt", null, null))
            if (hello(way, secure.origin, secure.trust).id == hello.id) secure else plain
        } catch (e: Exception) { plain } // its port isn't open, so only the microphone doesn't work
    }

    /** Checks that a home is still at its address. A home that was secure once is never opened in any other way. */
    fun check(way: Way, home: Home): Home {
        if (!home.isSecure) return meet(way, home.url).also { if (it.id != home.id) throw IOException("Another home") }
        try {
            val hello = hello(way, home.origin, home.trust)
            if (hello.id != home.id) throw IOException("Another home")
            return home.copy(name = hello.name.ifEmpty { home.name })
        } catch (e: SSLException) {
            // Someone else's computer may simply have this address now. Only if it claims to be this home there's something to tell.
            if (hello(way, home.url).id == home.id) throw OtherHome()
            throw e
        }
    }

    /** Every Porchlight on the same network as this phone: one knock on the usual door of each address. */
    fun scan(way: Way, ownAddress: String, stopped: () -> Boolean = { false }, found: (Home) -> Unit) {
        val prefix = ownAddress.substringBeforeLast('.')
        val hosts = ConcurrentLinkedQueue((1..254).map { "$prefix.$it" })
        val pool = Executors.newFixedThreadPool(AT_ONCE)
        repeat(AT_ONCE) {
            pool.execute {
                while (!stopped()) {
                    val host = hosts.poll() ?: break
                    try {
                        way.socket().use { it.connect(InetSocketAddress(host, PORT), KNOCK) }
                        found(meet(way, "http://$host:$PORT"))
                    } catch (e: Exception) { /* nobody there, or something else */ }
                }
            }
        }
        pool.shutdown()
        pool.awaitTermination(60, TimeUnit.SECONDS)
    }
}
