package com.porchlightha.app

import android.content.Context
import android.webkit.CookieManager
import com.porchlightha.screens.Kept

/** What the app remembers. Only this app can read it, and it's left out of backups. */
class PhoneKept(context: Context) : Kept {
    private val saved = context.getSharedPreferences("account", Context.MODE_PRIVATE)
    override fun get(key: String): String? = saved.getString(key, null)
    override fun put(key: String, value: String?) = saved.edit().putString(key, value).apply()
}

/** Being signed in to each home, in the same place where its web pages look for it. */
class PhoneSessions(context: Context) : Sessions {
    private val saved = context.getSharedPreferences("sessions", Context.MODE_PRIVATE)
    private val cookies = CookieManager.getInstance()

    /**
     * Call right before using a home. A browser keeps one session for each address, but two homes can have the same address, each on its own Wi-Fi,
     * and a home can get another address. So the session goes along with the home, and never to another one.
     */
    fun enter(id: String, host: String) {
        val there = saved.getString("at $host", null)
        if (there == id) return
        val before = saved.getString("host $id", null)?.takeIf { it != host && saved.getString("at $it", null) == id }
        val edit = saved.edit()
        if (there != null) edit.putString("session $there", token(host))
        put(host, if (before != null) token(before) else saved.getString("session $id", null))
        if (before != null) { put(before, null); edit.remove("at $before") }
        edit.remove("session $id").putString("at $host", id).putString("host $id", host).apply()
        cookies.flush()
    }

    /** After signing out of the app, nobody can open a home with this phone any more. */
    fun forget() { cookies.removeAllCookies(null); cookies.flush(); saved.edit().clear().apply() }

    override fun get(route: Route): String? { enter(route.home.id, route.host); return token(route.host)?.takeIf { it.isNotEmpty() }?.let { "$COOKIE=$it" } }
    override fun put(route: Route, setCookie: String) { enter(route.home.id, route.host); put(route.host, setCookie.substringBefore(';').substringAfter('=')); cookies.flush() }

    // The name and the lifetime are those of `setCookie` in server/index.js. Cookies don't look at the port, or at http or https.
    private fun url(host: String) = "http://${if (host.contains(':')) "[$host]" else host}/"
    private fun token(host: String) = cookies.getCookie(url(host))?.split(';')?.map { it.trim() }?.find { it.startsWith("$COOKIE=") }?.substringAfter('=')
    private fun put(host: String, token: String?) = cookies.setCookie(url(host), "$COOKIE=${token ?: ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${if (token.isNullOrEmpty()) 0 else 90 * 86400}")

    private companion object { const val COOKIE = "porchlight" }
}
