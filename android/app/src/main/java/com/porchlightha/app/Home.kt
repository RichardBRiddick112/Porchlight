package com.porchlightha.app

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * A home this phone knows.
 * `url` is its plain address. `securePort` and `certificate` are for the secure one, which the microphone needs; without them there's none.
 */
data class Home(val id: String, val name: String, val url: String, val securePort: Int = 0, val certificate: String = "") {
    val host: String get() = URI(url).host
    val isSecure: Boolean get() = certificate.isNotEmpty()
    val trust: Trust? by lazy { if (isSecure) Trust(certificate) else null }
    /** The address its pages are opened at. */
    val origin: String get() = if (isSecure) "https://$host:$securePort" else url

    fun toJson(): JSONObject = JSONObject().put("id", id).put("name", name).put("url", url).put("securePort", securePort).put("certificate", certificate)

    companion object {
        fun from(o: JSONObject) = Home(o.getString("id"), o.getString("name"), o.getString("url"), o.optInt("securePort"), o.optString("certificate"))
        fun list(json: String): List<Home> = JSONArray(json).let { a -> (0 until a.length()).map { from(a.getJSONObject(it)) } }
    }
}
