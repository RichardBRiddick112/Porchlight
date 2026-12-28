package com.porchlightha.app

import android.content.Context
import android.webkit.CookieManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Being signed in belongs to a home, not to an address. */
@RunWith(AndroidJUnit4::class)
class HomesTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val maple = Home("maple", "Maple Street", "http://192.168.1.20:8300")
    private val lake = Home("lake", "Lake house", "http://192.168.1.20:8300")
    private lateinit var homes: Homes

    private fun onScreen(work: () -> Unit) = InstrumentationRegistry.getInstrumentation().runOnMainSync(work)
    private fun signIn(host: String, token: String) { CookieManager.getInstance().setCookie("https://$host:8343/", "porchlight=$token; Path=/; HttpOnly; SameSite=Lax; Max-Age=1000"); CookieManager.getInstance().flush() }
    private fun session(host: String) = CookieManager.getInstance().getCookie("https://$host:8343/")?.substringAfter("porchlight=").orEmpty()

    @Before fun start() {
        context.getSharedPreferences("homes", Context.MODE_PRIVATE).edit().clear().commit()
        onScreen { homes = Homes(context); CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush() }
    }

    @Test fun goesAlongToANewAddress() = onScreen {
        homes.enter(maple)
        signIn("192.168.1.20", "one")
        homes.enter(maple.copy(url = "http://192.168.1.77:8300"))
        assertEquals("one", session("192.168.1.77"))
        assertEquals("", session("192.168.1.20"))
        assertEquals("http://192.168.1.77:8300", homes.last?.url)
        assertEquals(1, homes.all.size)
    }

    @Test fun neverGoesToAnotherHomeAtTheSameAddress() = onScreen {
        homes.enter(maple)
        signIn("192.168.1.20", "one")
        homes.enter(lake)
        assertEquals("", session("192.168.1.20"))
        signIn("192.168.1.20", "two")
        homes.enter(maple)
        assertEquals("one", session("192.168.1.20"))
        homes.enter(lake)
        assertEquals("two", session("192.168.1.20"))
        homes.remove(lake)
        assertEquals("", session("192.168.1.20"))
        homes.enter(maple)
        assertEquals("one", session("192.168.1.20"))
    }
}
