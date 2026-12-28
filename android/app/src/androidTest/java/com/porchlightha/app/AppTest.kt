package com.porchlightha.app

import android.content.Context
import android.content.Intent
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The whole app on a phone. An emulator finds a Porchlight on its computer at 10.0.2.2: start `node android/test-home.mjs` there first. */
@RunWith(AndroidJUnit4::class)
class AppTest {
    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: MainActivity
    private val patience = InstrumentationRegistry.getArguments().getString("patience", "60").toLong() * 1000 // an emulator can be very slow

    private fun start() {
        context.getSharedPreferences("homes", Context.MODE_PRIVATE).edit().clear().commit()
        activity = InstrumentationRegistry.getInstrumentation().startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) as MainActivity
    }

    private fun web(): WebView {
        fun find(v: android.view.View): WebView? = v as? WebView ?: (v as? android.view.ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { find(g.getChildAt(it)) } }
        return find(activity.window.decorView)!!
    }
    private fun js(code: String): String {
        val done = CountDownLatch(1)
        var answer = ""
        activity.runOnUiThread { web().evaluateJavascript(code) { answer = it; done.countDown() } }
        assertTrue("the page answers", done.await(patience, TimeUnit.MILLISECONDS))
        return answer
    }
    private fun until(what: String, code: String) {
        val end = System.currentTimeMillis() + patience
        while (js("Boolean($code)") != "true") { assertTrue("Timed out waiting for $what: ${js("location.href + ' ' + document.body.innerText.slice(0, 300)")}", System.currentTimeMillis() < end); Thread.sleep(300) }
    }

    private fun tap(text: String) {
        val it = device.wait(Until.findObject(By.pkg(context.packageName).textStartsWith(text)), patience)
        assertNotNull("$text is on the screen", it)
        it.click()
    }
    private fun picture(name: String) { Thread.sleep(1500); device.executeShellCommand("screencap -p /data/local/tmp/porchlight-$name.png") }

    @Test fun findsTheHomeSignsInAndTheMicrophoneWorks() {
        start()
        val row = device.wait(Until.findObject(By.text("Maple Street")), patience)
        assertNotNull("found on the network by itself", row)
        picture("1-list")
        row.click()
        until("the sign-in page", "document.querySelector('input[type=password]')")
        picture("2-sign-in")
        // The secure address, with a certificate that only this app knows about. Subresources and the live connection use it as well.
        assertEquals("\"https://10.0.2.2:8343\"", js("location.origin"))
        assertEquals("true", js("isSecureContext"))
        assertEquals("true", js("navigator.userAgent.includes('PorchlightApp/')"))
        js("fetch('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Alex', password: 'password1' }) }).then(() => location.reload())")
        until("the home page", "document.querySelector('.shell h1')?.textContent.includes('Maple Street')")
        picture("3-home")
        js("window.live = ''; { const s = new WebSocket('wss://' + location.host + '/live'); s.onopen = () => { live = 'open' }; s.onerror = () => { live = 'error' } }")
        until("the live connection", "window.live === 'open'")

        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.RECORD_AUDIO)
        js("window.mic = ''; navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { mic = s.getAudioTracks().length + ' track'; s.getTracks().forEach((t) => t.stop()) }, (e) => { mic = e.name })")
        until("the microphone", "window.mic")
        assertEquals("\"1 track\"", js("window.mic"))

        // The phone's own voice tells when it's done, or that it can't speak.
        js("window.said = ''; window.porchlightSaid = (id, what) => { said += id + what + ' ' }; PorchlightApp.say(7, 'Good evening')")
        until("the voice", "/7end|7error/.test(window.said)")

        // With real taps, because going back skips pages that opened by themselves.
        tap("Settings")
        until("the settings", "location.hash === '#/settings'")
        js("[...document.querySelectorAll('a')].find((a) => a.hash === '#/settings/backup').scrollIntoView({ block: 'center' })")
        tap("Backup")
        until("the page about backups", "document.body.innerText.includes('Save a backup')")
        picture("4-settings")
        tap("Save backup file")
        assertNotNull("the phone asks where to put the file", device.wait(Until.findObject(By.textStartsWith("porchlight-backup-")), patience))
        picture("5-save")
        device.pressBack()
        assertNotNull("back in the app", device.wait(Until.findObject(By.pkg(context.packageName).text("Save backup file")), patience))

        // Back closes what's on top first, then goes back a page.
        js("{ const d = document.createElement('dialog'); document.body.append(d); d.showModal() }")
        device.pressBack()
        until("the sheet to close", "!document.querySelector('dialog[open]')")
        assertEquals("\"#/settings/backup\"", js("location.hash"))
        device.pressBack()
        until("the page before", "location.hash === '#/settings'")

        js("localStorage.setItem('porchlight-theme', 'day'); location.hash = '#/rooms'; location.reload()")
        until("the rooms", "document.body.innerText.includes('Living room')")
        picture("6-rooms-by-day")

        // Opened again: straight to the home, still signed in.
        activity.runOnUiThread { activity.finish() }
        activity = InstrumentationRegistry.getInstrumentation().startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) as MainActivity
        until("the home page again", "document.querySelector('.shell h1')?.textContent.includes('Maple Street')")
    }

    @Test fun fitsTheScreenWithLargerText() {
        device.executeShellCommand("settings put system font_scale 1.5")
        try {
            // The phone tells apps about it a moment later.
            val end = System.currentTimeMillis() + patience
            while (context.resources.configuration.fontScale < 1.4f) { assertTrue("Timed out waiting for the larger text", System.currentTimeMillis() < end); Thread.sleep(200) }
            start()
            tap("Maple Street")
            until("the home", "location.protocol === 'https:' && document.querySelector('input[type=password], .shell h1')")
            js("fetch('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Alex', password: 'password1' }) }).then(() => { location.hash = '#/'; location.reload() })")
            until("the home page", "document.querySelector('.shell h1')?.textContent.includes('Maple Street')")
            picture("8-larger-text")
            var zoom = 0
            InstrumentationRegistry.getInstrumentation().runOnMainSync { zoom = web().settings.textZoom }
            assertTrue("the page follows the size of the phone's text: $zoom", zoom > 100)
            assertEquals("the page is as wide as the screen", "0", js("document.documentElement.scrollWidth - document.documentElement.clientWidth"))
            assertEquals("the whole menu is on the screen", "true", js("[...document.querySelectorAll('.top nav a')].every((a) => a.getBoundingClientRect().right <= innerWidth + 1)"))
        } finally { device.executeShellCommand("settings put system font_scale 1.0") }
    }

    @Test fun saysWhatToDoWhenThereIsNoPorchlight() {
        start()
        device.wait(Until.findObject(By.res(context.packageName, "address")), patience).text = "10.0.2.2:9"
        device.findObject(By.res(context.packageName, "open")).click()
        assertNotNull(device.wait(Until.findObject(By.textStartsWith("There’s no Porchlight at 10.0.2.2:9")), patience))
        picture("7-notice")
        device.findObject(By.res(context.packageName, "choose")).click()
        assertNotNull(device.wait(Until.findObject(By.text("Find your home")), patience))
    }
}
