package com.porchlightha.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AddressTest {
    private fun origin(text: String) = Address.from(text)?.origin

    @Test fun `understands what people type`() {
        assertEquals("http://192.168.1.20:8300", origin(" 192.168.1.20 "))
        assertEquals("http://192.168.1.20:8300", origin("http://192.168.1.20:8300/"))
        assertEquals("http://192.168.1.20", origin("http://192.168.1.20"))
        assertEquals("http://nas.local:8300", origin("NAS.local"))
        assertEquals("http://nas:9000", origin("nas:9000"))
        assertEquals("https://home.example.com", origin("home.example.com"))
        assertEquals("https://home.example.com", origin("https://home.example.com:443/x"))
        for (wrong in listOf("", "my home", "ftp://192.168.1.20", "http://", "javascript://x")) assertNull(wrong, origin(wrong))
    }

    @Test fun `keeps the page of a link from an email`() {
        assertEquals(Address("http://192.168.1.20:8300", "#/join/abc_-1"), Address.from("http://192.168.1.20:8300/#/join/abc_-1"))
    }

    @Test fun `knows which links lead to a home and which to a website`() {
        assertEquals("#/arrive/a.b", Address.mayBeHome("http://192.168.1.20:8300/#/arrive/a.b")?.page)
        assertEquals("https://home.example.com", Address.mayBeHome("https://home.example.com/#/arrive/a.b")?.origin)
        assertEquals("http://10.0.0.5:8300", Address.mayBeHome("http://10.0.0.5:8300/")?.origin)
        for (site in listOf("https://ollama.com/download", "https://myaccount.google.com/apppasswords", "http://192.168.1.50/setup.html", "https://example.com/#/about", "mailto:a@example.com")) assertNull(site, Address.mayBeHome(site))
    }
}
