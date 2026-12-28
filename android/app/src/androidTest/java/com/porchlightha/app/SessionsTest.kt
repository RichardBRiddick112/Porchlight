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
class SessionsTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var sessions: PhoneSessions

    private fun onScreen(work: () -> Unit) = InstrumentationRegistry.getInstrumentation().runOnMainSync(work)
    private fun signIn(host: String, token: String) { CookieManager.getInstance().setCookie("https://$host:8343/", "porchlight=$token; Path=/; HttpOnly; SameSite=Lax; Max-Age=1000"); CookieManager.getInstance().flush() }
    private fun session(host: String) = CookieManager.getInstance().getCookie("https://$host:8343/")?.substringAfter("porchlight=").orEmpty()

    @Before fun start() = onScreen { sessions = PhoneSessions(context); sessions.forget() }

    @Test fun goesAlongToANewAddress() = onScreen {
        sessions.enter("maple", "192.168.1.20")
        signIn("192.168.1.20", "one")
        sessions.enter("maple", "192.168.1.77")
        assertEquals("one", session("192.168.1.77"))
        assertEquals("", session("192.168.1.20"))
    }

    @Test fun neverGoesToAnotherHomeAtTheSameAddress() = onScreen {
        sessions.enter("maple", "192.168.1.20")
        signIn("192.168.1.20", "one")
        sessions.enter("lake", "192.168.1.20")
        assertEquals("", session("192.168.1.20"))
        signIn("192.168.1.20", "two")
        sessions.enter("maple", "192.168.1.20")
        assertEquals("one", session("192.168.1.20"))
        sessions.enter("lake", "192.168.1.20")
        assertEquals("two", session("192.168.1.20"))
        sessions.forget()
        assertEquals("", session("192.168.1.20"))
    }
}
