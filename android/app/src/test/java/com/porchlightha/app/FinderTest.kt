package com.porchlightha.app

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL

/** Against real Porchlights: test-home.mjs, which needs Node and the app's own packages (npm ci). */
class FinderTest {
    private val way = object : Way {
        override fun open(url: URL) = url.openConnection(Proxy.NO_PROXY) as HttpURLConnection
        override fun socket() = Socket(Proxy.NO_PROXY)
    }
    private val running = mutableListOf<Process>()

    private fun porchlight(port: Int = 0, secure: Int = 0): Pair<Int, Int> {
        val script = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "test-home.mjs") }.first { it.exists() }
        val p = ProcessBuilder("node", script.path, "$port", "$secure").redirectError(ProcessBuilder.Redirect.INHERIT).start().also { running += it }
        val said = p.inputStream.bufferedReader().lineSequence().first { it.startsWith("ready") }.split(' ')
        return Pair(said[1].toInt(), said[2].toInt())
    }
    @After fun stop() = running.forEach { it.destroy(); it.waitFor() }

    @Test fun `meets a home, and only accepts that one from then on`() {
        val (port, secure) = porchlight()
        val home = Finder.meet(way, "http://127.0.0.1:$port")
        assertEquals("Maple Street", home.name)
        assertEquals("https://127.0.0.1:$secure", home.origin)
        assertEquals(home, Finder.check(way, home))
        assertEquals(home, Home.from(home.toJson()))

        // Another Porchlight at the address of the first one.
        val (otherPort, otherSecure) = porchlight()
        val other = Finder.meet(way, "http://127.0.0.1:$otherPort")
        val wrong = assertThrows(IOException::class.java) { Finder.check(way, home.copy(url = other.url, securePort = otherSecure)) }
        assertFalse("just another home", wrong is OtherHome)
        assertThrows("it says it's the first one", OtherHome::class.java) { Finder.check(way, home.copy(id = other.id, url = other.url, securePort = otherSecure)) }
        assertThrows("never falls back to the plain address", IOException::class.java) { Finder.check(way, home.copy(securePort = 1)) }
    }

    @Test fun `a home without a secure address works too`() {
        val (port, _) = porchlight(secure = -1)
        val home = Finder.meet(way, "http://127.0.0.1:$port")
        assertFalse(home.isSecure)
        assertEquals(home.url, home.origin)
        assertEquals(home, Finder.check(way, home))
    }

    @Test fun `isn't fooled by other things that answer`() {
        val server = ServerSocket(0)
        val t = Thread { runCatching { while (true) server.accept().use { it.getInputStream().read(ByteArray(4096)); it.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}".toByteArray()) } } }.apply { isDaemon = true; start() }
        assertThrows(IOException::class.java) { Finder.meet(way, "http://127.0.0.1:${server.localPort}") }
        server.close()
        t.join(1000)
    }

    @Test fun `finds homes on the network`() {
        porchlight(port = Finder.PORT)
        val found = java.util.Collections.synchronizedList(mutableListOf<Home>())
        Finder.scan(way, "127.0.0.9") { found += it }
        assertTrue(found.any { it.url == "http://127.0.0.1:8300" && it.name == "Maple Street" && it.isSecure })
    }
}
