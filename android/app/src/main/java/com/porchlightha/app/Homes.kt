package com.porchlightha.app

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONArray

/** The homes on this phone, and being signed in to each of them. */
class Homes(context: Context) {
    private val saved = context.getSharedPreferences("homes", Context.MODE_PRIVATE)
    private val cookies = CookieManager.getInstance()

    val all: List<Home> get() = try { Home.list(saved.getString("homes", "[]")!!) } catch (e: Exception) { emptyList() }
    val last: Home? get() = saved.getString("last", null).let { id -> all.find { it.id == id } }

    private fun save(list: List<Home>) = saved.edit().putString("homes", JSONArray(list.map { it.toJson() }).toString()).apply()

    fun add(home: Home) = save(all.filter { it.id != home.id } + home)

    fun remove(home: Home) {
        save(all.filter { it.id != home.id })
        if (saved.getString("at ${home.host}", null) == home.id) { put(home.host, null); saved.edit().remove("at ${home.host}").apply() }
        saved.edit().remove("session ${home.id}").apply()
    }

    /**
     * Call right before opening a home. A browser keeps one session for each address, but two homes can have the same address, each on its own Wi-Fi,
     * and a home can get another address. So the session goes along with the home, and never to another one.
     */
    fun enter(home: Home) {
        val old = all.find { it.id == home.id }
        val there = saved.getString("at ${home.host}", null)
        val edit = saved.edit()
        if (there != null && there != home.id) edit.putString("session $there", session(home.host))
        if (there != home.id) {
            val moved = old?.takeIf { it.host != home.host && saved.getString("at ${it.host}", null) == home.id }
            put(home.host, if (moved != null) session(moved.host) else saved.getString("session ${home.id}", null))
            if (moved != null) { put(moved.host, null); edit.remove("at ${moved.host}") }
            edit.remove("session ${home.id}").putString("at ${home.host}", home.id)
        }
        edit.putString("last", home.id).apply()
        add(home)
        cookies.flush()
    }

    // The name and the lifetime are those of `setCookie` in server/index.js. Cookies don't look at the port, so this is for both addresses.
    private fun session(host: String) = cookies.getCookie("http://$host/")?.split(';')?.map { it.trim() }?.find { it.startsWith("$COOKIE=") }?.substringAfter('=')
    private fun put(host: String, token: String?) = cookies.setCookie("http://$host/", "$COOKIE=${token ?: ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${if (token.isNullOrEmpty()) 0 else 90 * 86400}")

    private companion object { const val COOKIE = "porchlight" }
}
