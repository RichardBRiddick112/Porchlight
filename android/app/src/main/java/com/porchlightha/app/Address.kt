package com.porchlightha.app

import java.net.URI

/** Where a Porchlight is, and the page to open there: `origin` is like http://192.168.1.20:8300, `page` like #/join/…, or empty. */
data class Address(val origin: String, val page: String = "") {
    val host: String get() = URI(origin).host

    companion object {
        private val HOME_NAMES = listOf("local", "lan", "home", "internal", "home.arpa")
        /** Pages that a link from an email, Porchlight Cloud or another home opens. See `entrance` in web/src/client.js. */
        private val ENTRANCE = Regex("^#/(join|link|reset|arrive|via|homes)/.+")

        fun isAtHome(host: String): Boolean {
            val ip = host.split('.').mapNotNull { it.toIntOrNull() }
            if (host.startsWith("[")) return true
            if (ip.size == 4) return ip[0] == 10 || ip[0] == 127 || (ip[0] == 172 && ip[1] in 16..31) || (ip[0] == 192 && ip[1] == 168) || (ip[0] == 169 && ip[1] == 254) || (ip[0] == 100 && ip[1] in 64..127)
            return !host.contains('.') || HOME_NAMES.any { host.endsWith(".$it") }
        }

        /** Understands what people type or paste, the same way as `cleanHome` in server/homes.js. Null if it isn't an address. */
        fun from(typed: String): Address? {
            val text = typed.trim()
            if (text.isEmpty() || text.length > 20_000 || text.contains(Regex("\\s"))) return null
            val complete = Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(text)
            if (!complete && text.contains("://")) return null
            val page = text.substringAfter('#', "").let { if (it.isEmpty()) "" else "#$it" }
            val uri = try { URI((if (complete) "" else "http://") + text.substringBefore('#')) } catch (e: Exception) { return null }
            val host = uri.host?.lowercase() ?: return null
            var scheme = uri.scheme.lowercase()
            var port = uri.port
            if (!complete) { if (isAtHome(host)) { if (port == -1) port = 8300 } else scheme = "https" }
            if ((scheme == "http" && port == 80) || (scheme == "https" && port == 443)) port = -1
            return Address("$scheme://$host${if (port == -1) "" else ":$port"}", page)
        }

        /** Whether a link in a page may go to a Porchlight, rather than to a website for the browser. */
        fun mayBeHome(url: String): Address? = from(url)?.takeIf { ENTRANCE.containsMatchIn(it.page) || (isAtHome(it.host) && URI(url.substringBefore('#')).path.let { p -> p.isNullOrEmpty() || p == "/" }) }
    }
}
