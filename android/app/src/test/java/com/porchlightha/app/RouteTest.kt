package com.porchlightha.app

import com.porchlightha.screens.Account
import com.porchlightha.screens.CloudHome
import com.porchlightha.screens.HomeError
import com.porchlightha.screens.Kept
import com.porchlightha.screens.args
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.util.Collections
import javax.net.SocketFactory

/** The way to a real Porchlight, at home and through a pretend Porchlight Cloud: test-cloud.mjs, which needs Node and the app's own packages (npm ci). */
class RouteTest {
    private class Memory : Kept { val all = mutableMapOf<String, String>(); override fun get(key: String) = all[key]; override fun put(key: String, value: String?) { if (value == null) all.remove(key) else all[key] = value } }
    private class Cookies : Sessions { val all = mutableMapOf<String, String>(); override fun get(route: Route) = all[route.home.id]; override fun put(route: Route, setCookie: String) { all[route.home.id] = setCookie.substringBefore(';') } }
    private val plain = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).build()
    private val cloud = Cloud("http://127.0.0.1:$port", plain)
    private val out = object : Out { override val sockets: SocketFactory = SocketFactory.getDefault() }
    private val kept = Memory()
    private val sessions = Cookies()
    private val account = Account(CoroutineScope(SupervisorJob() + Dispatchers.IO), kept, cloud::ask)
    private val finding = Finding(cloud, plain, { listOf(out) }, kept) { account.token }

    private fun pretend(vararg what: Pair<String, Any?>) = runBlocking { cloud.ask("test.set", args(*what), null) as JsonObject }
    private suspend fun until(what: String, check: () -> Boolean) { withTimeout(15_000) { while (!check()) delay(20) }; assertTrue(what, check()) }
    private suspend fun signedIn(): CloudHome { account.checkCode("alex@example.com", "123 456"); until("signed in") { account.token != null }; account.refresh(); return account.homes.single() }
    private suspend fun come(home: CloudHome) = finding.find(home).also { r -> comeIn(r, sessions) { account.ticket(home) } }
    private fun line(r: Route) = HomeLine(r, sessions, { throw HomeError("There was no reason to look again") }) {}
    @Before fun fresh() { pretend("access" to "open", "local" to listOf("127.0.0.1"), "code" to 0, "tunnels" to 0) }

    @Test fun `on the Wi-Fi it goes straight to the home`() = runBlocking<Unit> {
        pretend("local" to listOf(NOBODY, "127.0.0.1"))
        val r = come(signedIn())
        assertTrue(r.isLocal); assertEquals("127.0.0.1", r.host)
        assertEquals("nothing went through the cloud", "0", pretend()["tunnels"].toString())
        assertTrue((line(r).ask("snapshot", args()) as JsonObject).containsKey("devices"))
        assertTrue(line(r).picture("/porchlight.crt").decodeToString().contains("BEGIN CERTIFICATE"))
    }

    /** Android stops an app that reads from the network on the screen's own thread, which only shows with an answer that is large enough. */
    @Test fun `answers are never read on the thread of the screen`() = runBlocking<Unit> {
        val r = come(signedIn())
        val screen = Thread.currentThread()
        val readOn = Collections.synchronizedList(mutableListOf<Thread>())
        val watched = r.http.newBuilder().eventListener(object : okhttp3.EventListener() { override fun responseBodyEnd(call: okhttp3.Call, byteCount: Long) { readOn += Thread.currentThread() } }).build()
        val line = line(Route(r.home, r.host, r.port, r.origin, r.trust, r.out, r.tunnel, watched))
        line.ask("snapshot", args()); line.picture("/porchlight.crt")
        assertEquals(2, readOn.size); assertFalse(screen in readOn)
    }

    @Test fun `from elsewhere it goes through the cloud, and everything works the same`() = runBlocking<Unit> {
        pretend("local" to listOf(NOBODY))
        val r = come(signedIn())
        assertFalse(r.isLocal); assertTrue(r.origin.startsWith("https://$NOBODY:"))
        val line = line(r)
        val before = line.ask("snapshot", args()) as JsonObject
        // Live news, a lot at the same time, and something large in both directions.
        val news = Collections.synchronizedList(mutableListOf<String>())
        val listening = launch(Dispatchers.IO) { line.listen({ news += "open" }) { e -> news += e["type"].toString() } }
        until("live") { "open" in news }
        List(12) { async(Dispatchers.IO) { line.ask("snapshot", args()) } }.awaitAll().forEach { assertEquals(before["home"], (it as JsonObject)["home"]) }
        val photo = ByteArray(1_500_000) { (it % 251).toByte() }.also { it[0] = -1; it[1] = 0xD8.toByte(); it[2] = -1 }
        line.ask("photo.save", args("image" to java.util.Base64.getEncoder().encodeToString(photo)))
        assertTrue(photo.contentEquals(line.picture("/photo.jpg")))
        until("news of the photo") { "\"data\"" in news }
        listening.cancel()
    }

    @Test fun `the door to the tunnel stays shut for others`() = runBlocking<Unit> {
        pretend("local" to listOf(NOBODY))
        val r = come(signedIn())
        fun knock(request: String) = Socket(Proxy.NO_PROXY).use { s -> s.connect(InetSocketAddress("127.0.0.1", r.tunnel!!.port)); s.soTimeout = 3000; s.getOutputStream().write("$request\r\n\r\n".toByteArray()); s.getInputStream().bufferedReader().readLine() }
        val pass = "Proxy-Authorization: ${okhttp3.Credentials.basic(r.tunnel!!.user, r.tunnel!!.password)}"
        assertTrue(knock("CONNECT ${r.host}:${r.port} HTTP/1.1").contains("407"))
        assertTrue(knock("GET http://${r.host}/ HTTP/1.1\r\n$pass").contains("403"))
        assertTrue(knock("CONNECT example.com:443 HTTP/1.1\r\n$pass").contains("403"))
    }

    @Test fun `when the way is gone, it finds another by itself`() = runBlocking<Unit> {
        val home = signedIn()
        val taken = mutableListOf<Boolean>()
        val line = HomeLine(come(home), sessions, { account.refresh(); come(account.homes.single()) }) { taken += it.isLocal }
        line.ask("snapshot", args())
        pretend("local" to listOf(NOBODY)) // left the house
        line.lookAgain(); line.ask("snapshot", args())
        pretend("local" to listOf("127.0.0.1")) // and back
        line.lookAgain(); line.ask("snapshot", args())
        assertEquals(listOf(false, true), taken)
    }

    @Test fun `it says why it can't`() = runBlocking<Unit> {
        pretend("local" to emptyList<String>())
        val home = signedIn()
        suspend fun problem(code: Int): HomeError { pretend("code" to code); return try { finding.find(home); throw AssertionError("found a way with $code") } catch (e: HomeError) { e } }
        assertTrue(problem(4404).message!!.contains("Maple Street is offline"))
        problem(4403).let { assertEquals("ended", it.code); assertTrue(it.message!!.contains("in your browser")) }
        assertEquals("sign-in", problem(4401).code)
    }

    @Test fun `only accepts the certificate of the home itself`() = runBlocking<Unit> {
        val other = CloudHome(JsonObject(signedIn().json + ("certificate" to JsonPrimitive(OTHER))))
        try { finding.find(other); throw AssertionError("opened another home") } catch (e: HomeError) { assertEquals("network", e.code) }
    }

    @Test fun `a home that was only added by its address still opens on its Wi-Fi`() = runBlocking<Unit> {
        val added = CloudHome(args("id" to "old", "name" to "Cabin", "url" to signedIn().url.replace(Regex("//[^/]+:"), "//127.0.0.1:"), "remote" to false, "access" to "open"))
        val r = finding.find(added)
        assertTrue(r.origin, r.origin.startsWith("https://127.0.0.1:")); assertTrue("remembers its certificate", kept.all.containsKey("pin old"))
        assertTrue(finding.find(added).origin.startsWith("https://"))
        assertNull(r.tunnel)
    }

    companion object {
        /** An address that never answers. */
        private const val NOBODY = "10.255.255.1"
        private var port = 0
        private lateinit var running: Process
        @BeforeClass @JvmStatic fun start() {
            val script = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "test-cloud.mjs") }.first { it.exists() }
            running = ProcessBuilder("node", script.path, "0", "0", "0").redirectError(ProcessBuilder.Redirect.INHERIT).start()
            port = running.inputStream.bufferedReader().lineSequence().first { it.startsWith("cloud") }.substringAfter(' ').toInt()
        }
        @AfterClass @JvmStatic fun stop() { running.destroy(); running.waitFor() }
        /** Of some other home. */
        private val OTHER by lazy { ProcessBuilder("openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", "/dev/null", "-subj", "/CN=Other", "-days", "2").start().inputStream.bufferedReader().readText() }
    }
}
