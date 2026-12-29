package com.porchlightha.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.porchlightha.screens.Account
import com.porchlightha.screens.AccountApp
import com.porchlightha.screens.CloudHome
import com.porchlightha.screens.Going
import com.porchlightha.screens.HomeApp
import com.porchlightha.screens.HomeError
import com.porchlightha.screens.Sheets
import com.porchlightha.screens.Store
import com.porchlightha.screens.Subscription
import com.porchlightha.screens.Way
import com.porchlightha.screens.isNative
import com.porchlightha.screens.someoneAtTheDoor
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Someone signs in, picks a home from the list, and the app connects to it. The screens are in the `screens` module; this brings them together with
 * the phone: its networks, its back button, and the home's own web pages for what isn't native yet.
 */
class MainActivity : ComponentActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var kept: PhoneKept
    private lateinit var networks: Networks
    private lateinit var sessions: PhoneSessions
    private lateinit var account: Account
    private lateinit var finding: Finding
    private lateinit var notices: Notices
    lateinit var pages: Pages
        private set

    /** A home that's open: its data, the way there, and where someone is in it. */
    class Opened(val home: CloudHome, val line: HomeLine, val store: Store, val way: Way, val sheets: Sheets)
    var opened by mutableStateOf<Opened?>(null)
        private set
    private var choosing by mutableStateOf(false)
    private var look by mutableStateOf("night")
    private val going = Going()
    private var trying: Job? = null
    private var unwatch: (() -> Unit)? = null
    private var isStarted = false
    private var leftAt = 0L
    private var allowing: CompletableDeferred<Unit>? = null // the phone is asking whether notifications are fine
    private var tapped by mutableStateOf<String?>(null) // the page of a notification, for as soon as its home is there

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        stayUpright(resources.configuration)
        deleteSharedPreferences("homes") // of the first version of the app, which looked for homes itself
        kept = PhoneKept(this)
        networks = Networks(this)
        sessions = PhoneSessions(this)
        notices = Notices(this)
        look = kept.get("look") ?: "night"
        val plain = OkHttpClient()
        val base = if (BuildConfig.DEBUG) kept.get("cloud") ?: BuildConfig.CLOUD else BuildConfig.CLOUD // the tests bring their own
        val cloud = Cloud(base, plain.newBuilder().socketFactory(networks.own).dns(networks.dns).pingInterval(25, TimeUnit.SECONDS).build())
        account = Account(scope, kept, cloud::ask)
        finding = Finding(cloud, plain, networks::outs, kept) { account.token }

        val root = FrameLayout(this)
        pages = Pages(this, networks, { page -> opened?.store?.home?.let { isNative(page, it) } == true }, ::toNative, { opened?.store?.tell("This page didn’t open. Try again in a moment.", bad = true) }, ::paint, { choosing = true }, ::onTheme, object : Pages.ForPages {
            override fun id(home: String) = notices.idFor(home)
            override fun on(done: (String) -> Unit) { scope.launch { done(notify()) } }
            override fun off() { opened?.let { notices.turnOff(it.home.id) } }
        })
        ViewCompat.setOnApplyWindowInsetsListener(pages.view) { v, insets ->
            val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(i.left, i.top, i.right, i.bottom)
            insets
        }
        initializeViewTreeOwners()
        root.addView(ComposeView(this).apply { setContent { Screens() } })
        root.addView(pages.view)
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) { override fun handleOnBackPressed() = back() })

        val last = kept.get("last")?.let { id -> account.homes.find { it.id == id } }
        if (account.signedIn && last != null && Subscription.allows(last)) open(last, null, savedInstanceState?.getString("page").orEmpty())
        choosing = wantsList(intent)
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) openTapped(intent)
    }

    @Composable private fun Screens() {
        val o = opened
        val motion = Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0 && !look.endsWith("still")
        val night = when { look.startsWith("day") -> false; look.startsWith("auto") -> o?.store?.home?.isDark ?: true; else -> true }
        Crossfade(if (choosing) null else o, animationSpec = tween(if (motion) 350 else 0)) { at ->
            if (at == null) AccountApp(account, going, motion, ::connect)
            else HomeApp(at.store, at.way, night, at.sheets, motion, { pages.show("", from, click = ".voice-button", until = ".voice-stage[open]") }) { page, edit -> toWeb(page, edit) }
        }
        LaunchedEffect(o, choosing, night, o?.way?.page) { if (!pages.isShown) light(!night && !choosing && o != null && o.way.page.isNotEmpty()) }
        LaunchedEffect(account.homes) { notices.keepOnly(account.homes.map { it.id }) }
        // A notification leads to a page, and which pages are native depends on the home.
        val there = o?.store?.home != null
        LaunchedEffect(o, there, tapped) { val page = tapped; if (there && page != null) { tapped = null; goTo(page) } }
        // Once each time the app opens a home: the phone may have got another address.
        LaunchedEffect(o, there) { if (there && notices.idFor(o!!.home.id).isNotEmpty()) runCatching { notices.turnOn(o.home.id, o.line, again = true) } }
        // Signed out, here or from somewhere else.
        LaunchedEffect(account.token) { if (account.token == null) { leave(); sessions.forget(); filesDir.listFiles { f -> f.name.startsWith("home-") }?.forEach { it.delete() } } }
        // A door that rings is on the web page, with the picture and the buttons to talk and open.
        val rings = o?.store?.home?.someoneAtTheDoor == true
        LaunchedEffect(rings) { if (rings && !choosing && !pages.isShown) pages.show("", from, until = ".door-call") }
    }

    // ---- opening a home -----------------------------------------------------------

    /** Someone pressed Connect. */
    private fun connect(home: CloudHome) {
        if (!Subscription.allows(home)) return
        if (opened?.home?.id == home.id && opened?.store?.connected == true) { choosing = false; return }
        going.to = home
        going.problem = ""
        trying?.cancel()
        trying = scope.launch {
            try { val route = reach(home, kept.get("host ${home.id}")); leave(); open(home, route); choosing = false; going.to = null } catch (e: HomeError) { going.problem = e.message!! }
        }
    }

    private suspend fun reach(home: CloudHome, last: String?): Route {
        // Its addresses may have changed since the list was made.
        val now = account.homes.find { it.id == home.id } ?: home
        if (!Subscription.allows(now)) throw HomeError("The subscription for ${now.name} has ended. At home, Porchlight still works in your browser.", "ended")
        val route = finding.find(now, last)
        try { comeIn(route, sessions) { account.ticket(home) } } catch (e: Throwable) { route.tunnel?.close(); throw e }
        kept.put("host ${home.id}", route.host)
        return route
    }

    private fun open(home: CloudHome, route: Route?, page: String = "") {
        kept.put("last", home.id)
        val memory = File(filesDir, "home-${home.id.filter { it.isLetterOrDigit() }}.json")
        val line = HomeLine(route, sessions, { last ->
            account.refresh()
            try { reach(home, last ?: kept.get("host ${home.id}")) } catch (e: HomeError) { if (e.code == "ended") { leave(); going.to = home; going.problem = e.message!! }; throw e }
        }, { if (opened?.home?.id == home.id) pages.take(it) })
        val store = Store(line, scope, { line.lookAgain() }, runCatching { memory.readText() }.getOrNull(), { text -> scope.launch(Dispatchers.IO) { runCatching { memory.writeText(text) } } },
            kept.get("recent").orEmpty().split('\n').filter { it.isNotEmpty() }) { kept.put("recent", it.joinToString("\n")) }
        opened = Opened(home, line, store, Way(page), Sheets())
        route?.let(pages::take)
        if (isStarted) store.start()
    }

    private fun leave() { val o = opened ?: return; opened = null; o.store.stop(); o.line.close(); pages.leave(); networks.use(null) }

    // ---- native screens and web pages --------------------------------------------------

    private fun toWeb(page: String, edit: Boolean) = when {
        page == "homes" -> choosing = true
        edit && page.isEmpty() -> pages.show("", from, click = ".zone-button[aria-label=Edit], .front-add", until = ".is-editing")
        else -> pages.show(page, from)
    }
    private fun toNative(page: String?) { page?.let { opened?.way?.go(it) } }
    private fun onTheme(now: String) { look = now; kept.put("look", now) }

    /** The clock and the phone's own buttons have to be readable on what's behind them. */
    private fun light(on: Boolean) = WindowCompat.getInsetsController(window, window.decorView).run { isAppearanceLightStatusBars = on; isAppearanceLightNavigationBars = on }
    private fun paint(color: Int) = light(Color.luminance(color) > .5)

    private fun back() {
        val o = opened
        when {
            choosing && o != null -> { choosing = false; trying?.cancel(); going.to = null }
            o == null -> moveTaskToBack(true)
            pages.isShown -> pages.back()
            o.sheets.any -> o.sheets.closeTop()
            !o.way.back() -> moveTaskToBack(true)
        }
    }

    // ---- notifications ------------------------------------------------------------------

    /** Someone turned them on, on the page of the home that's open. @return what went wrong, or "" */
    private suspend fun notify(): String {
        val o = opened ?: return "Open your home first."
        if (Notices.asksFirst && !notices.allowed) {
            allowing = CompletableDeferred()
            requestPermissions(arrayOf(Notices.PERMISSION), NOTIFICATIONS)
            allowing?.await()
        }
        if (!notices.allowed) {
            // After saying no twice the phone doesn't ask again. Then it's only possible in its settings.
            if (!Notices.asksFirst || !shouldShowRequestPermissionRationale(Notices.PERMISSION)) runCatching { startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)) }
            return "Your phone doesn’t let Porchlight show notifications. Allow it in the phone’s settings, then turn it on again here."
        }
        return try { notices.turnOn(o.home.id, o.line); "" } catch (e: HomeError) { e.message!! }
    }

    /** Someone tapped a notification: to its home, and to the page about it. */
    private fun openTapped(intent: Intent?) {
        if (intent?.action != Notices.OPEN) return
        val home = account.homes.find { it.id == intent.getStringExtra("home") } ?: return
        val page = intent.getStringExtra("page").orEmpty().takeIf { PAGE.matches(it) } ?: return
        if (!Subscription.allows(home)) { choosing = true; return }
        trying?.cancel(); going.to = null
        if (opened?.home?.id != home.id) { leave(); open(home, null) }
        choosing = false
        tapped = page
    }
    /** The native screen that's there now, for the arrow back on a web page. */
    private val from get() = opened?.way?.page.orEmpty()
    private fun goTo(page: String) { val o = opened ?: return; if (isNative(page, o.store.home!!)) { if (pages.isShown) pages.hide(page) else o.way.go(page) } else pages.show(page, from) }

    // ---- the phone ------------------------------------------------------------------------

    /** Phones stay upright, like in web/src/main.jsx. Tablets turn freely, and so does a phone that's folded open. */
    private fun stayUpright(now: Configuration) { requestedOrientation = if (now.smallestScreenWidthDp < 500) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); stayUpright(newConfig) }

    private fun wantsList(intent: Intent?) = intent?.action == "com.porchlightha.app.HOMES"
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); if (wantsList(intent)) choosing = true else openTapped(intent) }
    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); opened?.let { outState.putString("page", it.way.page) } }

    override fun onStart() {
        super.onStart()
        isStarted = true
        pages.resume()
        unwatch = networks.watch { runOnUiThread { opened?.line?.lookAgain() } }
        // After a while away the phone may be somewhere else.
        if (leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > 30_000) opened?.line?.lookAgain()
        opened?.store?.start()
    }
    override fun onStop() { super.onStop(); isStarted = false; leftAt = SystemClock.elapsedRealtime(); unwatch?.invoke(); unwatch = null; opened?.store?.stop(); pages.pause() }
    override fun onDestroy() { scope.cancel(); opened?.line?.close(); pages.close(); super.onDestroy() }

    @Suppress("DEPRECATION") @Deprecated("Deprecated in Java") override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) { super.onActivityResult(requestCode, resultCode, data); pages.answered(requestCode, if (resultCode == RESULT_OK) data else null) }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) { super.onRequestPermissionsResult(requestCode, permissions, grantResults); if (requestCode == NOTIFICATIONS) allowing?.complete(Unit) else pages.microphoneAnswered() }

    private companion object {
        const val NOTIFICATIONS = 10
        val PAGE = Regex("[\\w%/-]{0,120}")
    }
}
