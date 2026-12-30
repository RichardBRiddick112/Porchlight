package com.porchlightha.app

import android.content.Context
import android.content.Intent
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The whole app on a phone, with a real Porchlight and a pretend Porchlight Cloud. An emulator finds its computer at 10.0.2.2: start `node android/test-cloud.mjs` there first. */
@RunWith(AndroidJUnit4::class)
class AppTest {
    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: MainActivity
    private val patience = InstrumentationRegistry.getArguments().getString("patience", "60").toLong() * 1000 // an emulator can be very slow

    /** Where the cloud says that the home is. From an address where nobody answers, the phone has to go through the cloud. */
    private fun homeIsAt(host: String) = OkHttpClient().newCall(Request.Builder().url("$CLOUD/api/test.set").post("{\"local\":[\"$host\"],\"access\":\"open\",\"code\":0}".toRequestBody("application/json".toMediaType())).build()).execute().use { assertEquals(200, it.code) }
    private fun launch() { activity = InstrumentationRegistry.getInstrumentation().startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) as MainActivity }
    @Before fun fresh() {
        homeIsAt("10.0.2.2")
        context.getSharedPreferences("account", Context.MODE_PRIVATE).edit().clear().putString("cloud", CLOUD).commit()
        context.getSharedPreferences("notices", Context.MODE_PRIVATE).edit().clear().commit()
        context.getSharedPreferences("sessions", Context.MODE_PRIVATE).edit().clear().commit()
    }
    @After fun usualScreen() { for (c in listOf("wm size reset", "wm density reset", "settings put system font_scale 1.0")) device.executeShellCommand(c) }

    private fun web(): WebView = activity.pages.view.getChildAt(0) as WebView
    private fun js(code: String): String {
        val done = CountDownLatch(1)
        var answer = ""
        activity.runOnUiThread { web().evaluateJavascript(code) { answer = it; done.countDown() } }
        assertTrue("the page answers", done.await(patience, TimeUnit.MILLISECONDS))
        return answer
    }
    private fun until(what: String, check: () -> Boolean) {
        val end = System.currentTimeMillis() + patience
        while (!check()) { if (System.currentTimeMillis() > end) { throw lost("Timed out waiting for $what") }; Thread.sleep(300) }
    }
    /** Says what was on the screen instead, because the pictures aren't always at hand. */
    private fun lost(what: String): AssertionError {
        picture("failed")
        val focus = device.executeShellCommand("dumpsys window").lines().filter { "mCurrentFocus" in it || "mFocusedApp" in it }.joinToString { it.trim() }
        val seen = runCatching { device.findObjects(By.textContains("")).mapNotNull { runCatching { it.text }.getOrNull() }.filter { it.isNotBlank() }.joinToString(" | ").take(2500) }.getOrElse { it.toString() }
        var page = "no answer"
        val done = CountDownLatch(1)
        activity.runOnUiThread { val o = activity.opened; page = "native page '${o?.way?.page}', connected ${o?.store?.connected}, web shown ${activity.pages.isShown}, at ${web().url}, loaded ${web().progress}%"; done.countDown() }
        done.await(5, TimeUnit.SECONDS)
        return AssertionError("$what\n  Focus: $focus\n  On the screen: $seen\n  The app: $page")
    }
    private fun untilPage(what: String, code: String) = until(what) { js("Boolean($code)") == "true" }

    /** Android keeps a copy of what's on the screen for tests, and on a slow phone a web page's part of it can stay behind. So it looks afresh every few seconds. */
    private fun find(by: BySelector, what: String): UiObject2 {
        val end = System.currentTimeMillis() + patience
        while (true) {
            device.wait(Until.findObject(by), 5000)?.let { return it }
            if (System.currentTimeMillis() > end) throw lost("$what isn't on the screen")
            if (android.os.Build.VERSION.SDK_INT >= 34) InstrumentationRegistry.getInstrumentation().uiAutomation.clearCache()
        }
    }
    private fun see(text: String) = find(By.pkg(context.packageName).textStartsWith(text), text)
    /** Pages slide in and out, so what was found can be replaced before it's touched. Then it's looked up again. */
    private fun touch(by: BySelector, what: String, act: (UiObject2) -> Unit) {
        val end = System.currentTimeMillis() + patience
        while (true) try { return act(find(by, what)) } catch (e: StaleObjectException) { if (System.currentTimeMillis() > end) throw e }
    }
    private fun tap(text: String) = touch(By.pkg(context.packageName).textStartsWith(text), text) { it.click() }
    /** For a button that moves up with the keyboard: a tap can land where it was a moment ago. So it's tapped until its page is gone. */
    private fun tapPast(button: String, page: String) = until("$page to go away") {
        try { device.findObject(By.pkg(context.packageName).textStartsWith(button))?.click() } catch (e: StaleObjectException) { /* moved */ }
        device.wait(Until.gone(By.pkg(context.packageName).textStartsWith(page)), 5000)
    }
    /** On a phone these are in the side bar. */
    private fun fromMenu(text: String) { press("Menu"); tap(text) }
    private fun press(says: String) = touch(By.pkg(context.packageName).descStartsWith(says), says) { it.click() }
    private fun type(text: String) = touch(By.pkg(context.packageName).clazz("android.widget.EditText"), "a field to type in") { it.text = text }
    private fun gone(text: String) = until("$text to go away") { !device.hasObject(By.pkg(context.packageName).textStartsWith(text)) }
    /** They still move while they come in, so a tap can miss. */
    private fun tapNotification(text: String) = until("$text to open") { try { device.findObject(By.text(text))?.click() } catch (e: StaleObjectException) { /* moved */ }; device.wait(Until.gone(By.text(text)), 3000) }
    private fun picture(name: String) { Thread.sleep(1500); device.executeShellCommand("screencap -p /data/local/tmp/porchlight-$name.png") }

    private fun signIn() {
        launch()
        see("Welcome home")
        type("alex@example.com")
        tapPast("Send me a code", "Welcome home")
        see("Check your email")
        gone("Welcome home") // with its field, which is not the one for the code
        type("123456")
        until("the name or the list") { device.hasObject(By.text("What’s your name?")) || device.hasObject(By.text("Connect")) }
        if (device.hasObject(By.text("What’s your name?"))) { gone("Check your email"); type("Alex"); tapPast("Continue", "What’s your name?") }
        see("Ready")
    }
    private fun connect() { signIn(); tap("Connect"); see("3 lights on") }

    @Test fun signsInConnectsAndControlsTheHome() {
        launch()
        see("Welcome home")
        picture("1-sign-in")
        signIn()
        picture("2-homes")
        tap("Connect")
        see("3 lights on")
        picture("3-home")

        // Native: a room, a lamp, and its color.
        tap("Rooms")
        tap("Living room")
        see("Corner lamp")
        picture("4-room")
        press("Corner lamp on or off")
        see("1 light on")
        press("Corner lamp on or off")
        see("2 lights on")
        tap("Corner lamp")
        see("Brightness")
        picture("5-lamp")
        device.pressBack() // closes the lamp
        until("the lamp to close") { !device.hasObject(By.text("Brightness")) }
        see("Corner lamp")

        // Everything else is the home's own page, at the secure address that only this app trusts, and signed in already.
        fromMenu("Settings")
        untilPage("the settings", "location.hash === '#/settings' && document.body.innerText.includes('Backup')")
        until("the page to show") { activity.pages.isShown }
        assertEquals("\"https://10.0.2.2:8343\"", js("location.origin"))
        assertEquals("true", js("isSecureContext && navigator.userAgent.includes('PorchlightApp/')"))
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.RECORD_AUDIO)
        js("window.mic = ''; navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { mic = s.getAudioTracks().length + ' track'; s.getTracks().forEach((t) => t.stop()) }, (e) => { mic = e.name })")
        untilPage("the microphone", "window.mic")
        assertEquals("\"1 track\"", js("window.mic"))
        // The phone's own voice tells when it's done, or that it can't speak.
        js("window.said = ''; window.porchlightSaid = (id, what) => { said += id + what + ' ' }; PorchlightApp.say(7, 'Good evening')")
        untilPage("the voice", "/7end|7error/.test(window.said)")
        js("[...document.querySelectorAll('a')].find((a) => a.hash === '#/settings/backup').scrollIntoView({ block: 'center' })")
        tap("Backup")
        untilPage("the page about backups", "document.body.innerText.includes('Save a backup')")
        tap("Save backup file")
        assertNotNull("the phone asks where to put the file", device.wait(Until.findObject(By.textStartsWith("porchlight-backup-")), patience))
        device.pressBack()
        see("Save backup file")

        // Back closes what's on top first, then goes back a page, and then to the native screen from before.
        js("{ const d = document.createElement('dialog'); document.body.append(d); d.showModal() }")
        device.pressBack()
        untilPage("the sheet to close", "!document.querySelector('dialog[open]')")
        assertEquals("\"#/settings/backup\"", js("location.hash"))
        device.pressBack()
        untilPage("the page before", "location.hash === '#/settings'")
        device.pressBack()
        until("the native screen") { !activity.pages.isShown }
        see("Corner lamp")
        // The menu of a web page leads to native screens too.
        fromMenu("Automations")
        until("the automations") { activity.pages.isShown }
        js("location.hash = '#/scenes'")
        until("the native scenes") { !activity.pages.isShown }
        see("Movie night")

        // A speaker's page goes back to the screen it was opened from, also when it was opened from somewhere else before.
        val speaker = activity.opened!!.store.home!!.devices.first { "volume" in it.caps }.id
        for (from in listOf("see/music", "scenes", "see/music")) {
            activity.runOnUiThread { activity.opened!!.way.go(from) }
            until("the screen before the speaker") { activity.opened!!.way.page == from }
            activity.runOnUiThread { activity.pages.show("play/$speaker", from) }
            until("the speaker") { activity.pages.isShown }
            untilPage("the way back", "document.querySelector('.zone-head a')?.hash === '#/$from'")
            js("document.querySelector('.zone-head a').click()")
            until("the screen it was opened from") { !activity.pages.isShown && activity.opened!!.way.page == from }
        }

        // Opened again: straight to the home.
        activity.runOnUiThread { activity.finish() }
        launch()
        see("3 lights on")
    }

    @Test fun worksFromElsewhereThroughTheCloud() {
        homeIsAt("10.255.255.1")
        connect()
        assertTrue("through the cloud", activity.opened!!.store.connected)
        tap("Rooms")
        tap("Living room")
        press("Corner lamp on or off")
        see("1 light on")
        press("Corner lamp on or off")
        see("2 lights on")
        // The web pages take the same way.
        fromMenu("Settings")
        untilPage("the settings", "location.hash === '#/settings' && document.body.innerText.includes('Backup')")
        assertEquals("\"https://10.255.255.1:8343\"", js("location.origin"))
        js("window.live = ''; { const s = new WebSocket('wss://' + location.host + '/live'); s.onopen = () => { live = 'open' }; s.onerror = () => { live = 'error' } }")
        untilPage("the live connection", "window.live === 'open'")
        picture("6-away-settings")
        device.pressBack()

        // Home again: the same screens, directly.
        homeIsAt("10.0.2.2")
        activity.runOnUiThread { activity.opened!!.line.lookAgain() }
        until("the way at home") { activity.opened!!.store.connected && js("location.origin") == "\"https://10.0.2.2:8343\"" }
        see("Corner lamp")
    }

    /** All the way: the home encrypts one, Google brings it to the phone, and it opens the right page. */
    @Test fun showsNotificationsAlsoWhenTheAppIsClosed() {
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        connect()
        fromMenu("Settings")
        untilPage("the settings", "document.body.innerText.includes('Backup')")
        js("location.hash = '#/settings/notifications'")
        val switch = "document.querySelector('.notify-here .switch')"
        untilPage("the switch", switch)
        assertEquals("\"\"", js("PorchlightApp.notifyId()"))
        js("$switch.click()")
        untilPage("an answer", "$switch.getAttribute('aria-checked') === 'true' || document.querySelector('.toast')")
        picture("9-notifications")
        assertEquals("notifications are on: " + js("document.querySelector('.toast')?.innerText"), "\"true\"", js("$switch.getAttribute('aria-checked')"))
        device.openNotification()
        assertNotNull("the first one arrives", device.wait(Until.findObject(By.text("Notifications work on this device.")), patience))
        picture("10-notification")
        // It isn't about a page, so it opens the front page of the home. With two of them, Android puts them in one group that opens first.
        tapNotification("Notifications work on this device.")
        until("the front page") { !activity.pages.isShown && activity.opened?.way?.page == "" }
        activity.runOnUiThread { activity.pages.show("settings/notifications", "") }
        until("the page to show") { activity.pages.isShown }

        // One of their own, about a lamp. The page is closed when it comes.
        js("fetch('/api/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json()).then(async (h) => { const d = h.devices.find((x) => x.name === 'Corner lamp'); const go = (name, args) => fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) }); await go('notice.save', { trigger: { type: 'device', deviceId: d.id, prop: 'on', op: 'is', value: !d.state.on, minutes: 0 }, condition: { type: 'always' }, every: 0, step: { type: 'notify', people: [h.user.id], title: 'Lamp in {room}', message: 'It is {value} now', quiet: false } }); setTimeout(() => go('device.command', { id: d.id, set: { on: !d.state.on } }), 1500); window.saved = !d.state.on ? 'on' : 'off' })")
        untilPage("it to be saved", "window.saved")
        val now = js("window.saved").trim('"')
        device.pressHome()
        device.openNotification()
        assertNotNull("their own arrives", device.wait(Until.findObject(By.text("Lamp in Living room")), patience))
        assertNotNull("in their own words", device.findObject(By.text("It is $now now")))
        picture("11-own-notification")
        tapNotification("Lamp in Living room")
        until("the page of the room") { activity.opened?.way?.page?.startsWith("rooms/") == true && !activity.pages.isShown }
        see("Corner lamp")
        press("Corner lamp on or off") // as it was, for the other tests
        // Off again, and off the list of the home.
        activity.runOnUiThread { activity.pages.show("settings/notifications", "") }
        untilPage("the switch", "$switch?.getAttribute('aria-checked') === 'true'")
        js("$switch.click()")
        untilPage("it to be off", "$switch?.getAttribute('aria-checked') === 'false' && PorchlightApp.notifyId() === ''")
    }

    /** A Fold that opens and closes, a tablet, and large text. The app keeps its place. */
    @Test fun fitsEveryScreen() {
        connect()
        tap("Rooms")
        tap("Living room")
        for ((name, size, density) in listOf(Triple("fold-closed", "968x2376", 420), Triple("fold-open", "1968x2184", 420), Triple("tablet", "2560x1600", 320))) {
            device.executeShellCommand("wm size $size")
            device.executeShellCommand("wm density $density")
            see("Corner lamp")
            picture("7-$name")
        }
        device.executeShellCommand("wm size reset"); device.executeShellCommand("wm density reset")
        device.executeShellCommand("settings put system font_scale 1.5")
        val end = System.currentTimeMillis() + patience // the phone tells apps about it a moment later
        while (context.resources.configuration.fontScale < 1.4f) { assertTrue("Timed out waiting for the larger text", System.currentTimeMillis() < end); Thread.sleep(200) }
        activity.runOnUiThread { activity.finish() }
        launch()
        see("3 lights on")
        picture("8-larger-text")
        assertTrue("the whole menu is on the screen", find(By.pkg(context.packageName).descStartsWith("Menu"), "Menu").visibleBounds.right <= device.displayWidth)
        fromMenu("Settings")
        untilPage("the settings", "location.hash === '#/settings' && document.body.innerText.includes('Backup')")
        var zoom = 0
        InstrumentationRegistry.getInstrumentation().runOnMainSync { zoom = web().settings.textZoom }
        assertTrue("the page follows the size of the phone's text: $zoom", zoom > 100)
        assertEquals("the page is as wide as the screen", "0", js("document.documentElement.scrollWidth - document.documentElement.clientWidth"))
    }

    private companion object { const val CLOUD = "http://10.0.2.2:8500" }
}
