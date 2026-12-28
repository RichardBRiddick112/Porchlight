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

    @Test fun findsTheHomeSignsInAndTheMicrophoneWorks() {
        start()
        val row = device.wait(Until.findObject(By.text("Maple Street")), patience)
        assertNotNull("found on the network by itself", row)
        row.click()
        until("the sign-in page", "document.querySelector('input[type=password]')")
        // The secure address, with a certificate that only this app knows about. Subresources and the live connection use it as well.
        assertEquals("\"https://10.0.2.2:8343\"", js("location.origin"))
        assertEquals("true", js("isSecureContext"))
        assertEquals("true", js("navigator.userAgent.includes('PorchlightApp/')"))
        js("fetch('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Alex', password: 'password1' }) }).then(() => location.reload())")
        until("the home page", "document.querySelector('.shell h1')?.textContent.includes('Maple Street')")
        js("window.live = ''; { const s = new WebSocket('wss://' + location.host + '/live'); s.onopen = () => { live = 'open' }; s.onerror = () => { live = 'error' } }")
        until("the live connection", "window.live === 'open'")

        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.RECORD_AUDIO)
        js("window.mic = ''; navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { mic = s.getAudioTracks().length + ' track'; s.getTracks().forEach((t) => t.stop()) }, (e) => { mic = e.name })")
        until("the microphone", "window.mic")
        assertEquals("\"1 track\"", js("window.mic"))

        // Back closes what's on top first, then goes back a page.
        js("location.hash = '#/settings/backup'")
        until("the settings", "document.body.innerText.includes('Save a backup')")
        js("{ const d = document.createElement('dialog'); document.body.append(d); d.showModal() }")
        device.pressBack()
        until("the sheet to close", "!document.querySelector('dialog[open]')")
        assertEquals("\"#/settings/backup\"", js("location.hash"))
        device.pressBack()
        until("the page before", "!location.hash.includes('backup')")

        // Opened again: straight to the home, still signed in.
        activity.runOnUiThread { activity.finish() }
        activity = InstrumentationRegistry.getInstrumentation().startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) as MainActivity
        until("the home page again", "document.querySelector('.shell h1')?.textContent.includes('Maple Street')")
    }

    @Test fun saysWhatToDoWhenThereIsNoPorchlight() {
        start()
        device.wait(Until.findObject(By.res(context.packageName, "address")), patience).text = "10.0.2.2:9"
        device.findObject(By.res(context.packageName, "open")).click()
        assertNotNull(device.wait(Until.findObject(By.textStartsWith("There’s no Porchlight at 10.0.2.2:9")), patience))
        device.findObject(By.res(context.packageName, "choose")).click()
        assertNotNull(device.wait(Until.findObject(By.text("Find your home")), patience))
    }
}
