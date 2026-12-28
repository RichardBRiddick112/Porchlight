package com.porchlightha.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import java.util.concurrent.Executors

/**
 * Finds a home and shows its pages. The home itself has all the screens (`web/src`), so the app never has to be updated along with it.
 * It has three things to show: the list of homes, a notice such as "Can't reach…", and the pages of a home (or of Porchlight Cloud).
 */
class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private lateinit var homes: Homes
    private lateinit var networks: Networks
    private lateinit var pages: Pages
    private lateinit var list: View
    private lateinit var notice: View
    private val work = Executors.newCachedThreadPool()
    @Volatile private var job = 0 // goes up with everything new, so an answer that comes too late is ignored
    private var again: (() -> Unit)? = null // what "Try again" does, and a change of network too
    private var unwatch: (() -> Unit)? = null
    private var leftAt = 0L
    private val found = LinkedHashMap<String, Home>()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        stayUpright(resources.configuration)
        homes = Homes(this)
        networks = Networks(this)
        root = FrameLayout(this)
        list = layoutInflater.inflate(R.layout.homes, root, false)
        notice = layoutInflater.inflate(R.layout.notice, root, false)
        pages = Pages(this, ::goTo, ::cantLoad, ::paint) { showHomes() }
        root.addView(pages.view)
        root.addView(list)
        root.addView(notice)
        setContentView(root)
        fitTheScreen()
        setUpList()
        notice.findViewById<View>(R.id.try_again).setOnClickListener { again?.invoke() }
        notice.findViewById<View>(R.id.choose).setOnClickListener { showHomes() }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::back)
        if (!wantsList(intent)) homes.last?.let { open(it, state?.getString("page").orEmpty()) } ?: showHomes() else showHomes()
    }

    /** Phones stay upright, like in web/src/main.jsx. Tablets turn freely, and so does a phone that's folded open. */
    private fun stayUpright(now: Configuration) { requestedOrientation = if (now.smallestScreenWidthDp < 500) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    override fun onConfigurationChanged(now: Configuration) { super.onConfigurationChanged(now); stayUpright(now) }

    private fun wantsList(intent: Intent?) = intent?.action == "com.porchlightha.app.HOMES"
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); if (wantsList(intent)) showHomes() }
    override fun onSaveInstanceState(state: Bundle) { super.onSaveInstanceState(state); if (pages.home != null) state.putString("page", pages.page) }

    override fun onStart() {
        super.onStart()
        pages.resume()
        unwatch = networks.watch { gone -> runOnUiThread {
            if (gone != null && gone == networks.using) networks.use(null)
            // Something changed, so what didn't work a moment ago may work now.
            if (gone == null && notice.visibility == View.VISIBLE) again?.invoke()
        } }
        val home = pages.home
        if (home != null && showing(pages.view) && leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > 30_000) lookAgain(home)
    }

    override fun onStop() { super.onStop(); leftAt = SystemClock.elapsedRealtime(); unwatch?.invoke(); unwatch = null; pages.pause() }
    override fun onDestroy() { job++; pages.close(); work.shutdown(); super.onDestroy() }

    // ---- what's on the screen ------------------------------------------------

    private fun showing(view: View) = view.visibility == View.VISIBLE
    private fun show(view: View) {
        for (v in listOf(pages.view, list, notice)) v.visibility = if (v === view) View.VISIBLE else View.GONE
        if (view !== pages.view) paint(getColor(R.color.bg))
    }

    private fun showNotice(title: String, text: String = "", retry: (() -> Unit)? = null) {
        again = retry
        notice.findViewById<TextView>(R.id.notice_title).text = title
        notice.findViewById<TextView>(R.id.notice_text).apply { this.text = text; visibility = if (text.isEmpty()) View.GONE else View.VISIBLE }
        notice.findViewById<View>(R.id.notice_buttons).visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
        notice.findViewById<View>(R.id.try_again).visibility = if (retry == null) View.GONE else View.VISIBLE
        show(notice)
    }

    /** The strips behind the clock and the phone's own buttons have the color of the page. */
    private fun paint(color: Int) {
        root.setBackgroundColor(color)
        val light = Color.luminance(color) > 0.5
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (light) bars else 0, bars)
        } else @Suppress("DEPRECATION") {
            window.statusBarColor = color
            window.navigationBarColor = color
            window.decorView.systemUiVisibility = if (light) View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0
        }
    }

    private fun fitTheScreen() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            @Suppress("DEPRECATION") run { window.statusBarColor = Color.TRANSPARENT; window.navigationBarColor = Color.TRANSPARENT; window.isNavigationBarContrastEnforced = false }
            root.setOnApplyWindowInsetsListener { v, insets ->
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            }
        }
        val column = list.findViewById<View>(R.id.column)
        root.addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
            val most = (480 * resources.displayMetrics.density).toInt()
            val width = if (right - left > most) most else ViewGroup.LayoutParams.MATCH_PARENT
            if (column.layoutParams.width != width) column.post { column.layoutParams = column.layoutParams.apply { this.width = width } }
        }
    }

    private fun back() {
        when {
            showing(pages.view) -> pages.back { if (pages.home == null) showHomes() else moveTaskToBack(true) }
            showing(notice) && homes.all.isNotEmpty() && again != null -> showHomes()
            // Someone who only had a look at the list goes back to where they were.
            showing(list) && pages.home != null -> { job++; show(pages.view); pages.repaint() }
            else -> moveTaskToBack(true)
        }
    }
    @SuppressLint("GestureBackNavigation") @Deprecated("Deprecated in Java") override fun onBackPressed() = back() // only before Android 13

    // ---- the list of homes -----------------------------------------------------

    private fun setUpList() {
        val address = list.findViewById<EditText>(R.id.address)
        list.findViewById<View>(R.id.open).setOnClickListener { openTyped(address.text.toString()) }
        address.setOnEditorActionListener { _, action, key -> (action == EditorInfo.IME_ACTION_GO || key?.keyCode == KeyEvent.KEYCODE_ENTER).also { if (it && key?.action != KeyEvent.ACTION_UP) openTyped(address.text.toString()) } }
        list.findViewById<View>(R.id.look_again).setOnClickListener { showHomes() }
        list.findViewById<View>(R.id.cloud).setOnClickListener { openCloud() }
    }

    private fun showHomes() {
        val mine = ++job
        again = null
        found.clear()
        show(list)
        val local = networks.hasLocal
        drawList(looking = local)
        if (!local) return
        work.execute {
            runCatching { networks.scan({ job != mine }) { home, _ -> runOnUiThread { if (job == mine) { found[home.id] = home; drawList(looking = true) } } } }
            runOnUiThread { if (job == mine) drawList(looking = false) }
        }
    }

    private fun drawList(looking: Boolean) {
        val known = homes.all
        val fresh = found.values.filter { f -> known.none { it.id == f.id } }
        val all = known + fresh
        list.findViewById<TextView>(R.id.homes_title).setText(if (known.isEmpty()) R.string.find_home else R.string.choose_home)
        list.findViewById<TextView>(R.id.homes_status).apply {
            setText(when { all.isNotEmpty() -> R.string.tap_home; looking -> R.string.looking; networks.hasLocal -> R.string.none_found; else -> R.string.no_wifi })
        }
        list.findViewById<View>(R.id.homes_busy).visibility = if (looking) View.VISIBLE else View.GONE
        list.findViewById<View>(R.id.look_again).visibility = if (looking) View.GONE else View.VISIBLE
        val rows = list.findViewById<LinearLayout>(R.id.homes_list)
        // Only when something changed, or a tap at that very moment gets lost.
        if (rows.childCount == all.size && rows.tag == all) return
        rows.tag = all
        rows.removeAllViews()
        for (home in all) {
            val row = layoutInflater.inflate(R.layout.home_row, rows, false)
            val name = home.name.ifEmpty { getString(R.string.new_home) }
            row.findViewById<TextView>(R.id.name).text = name
            row.findViewById<TextView>(R.id.where).text = if (home.name.isEmpty()) getString(R.string.not_set_up) else home.url.substringAfter("://")
            row.setOnClickListener { open(home) }
            row.findViewById<ImageButton>(R.id.remove).apply {
                visibility = if (home in known) View.VISIBLE else View.GONE
                contentDescription = getString(R.string.remove_label, name)
                setOnClickListener { askToRemove(home, name) }
            }
            rows.addView(row)
        }
    }

    private fun askToRemove(home: Home, name: String) {
        AlertDialog.Builder(this).setTitle(getString(R.string.remove_title, name)).setMessage(R.string.remove_help)
            .setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.remove) { _, _ -> homes.remove(home); if (pages.home?.id == home.id) pages.leave(); showHomes() }.show()
    }

    private fun openTyped(text: String) {
        val help = list.findViewById<TextView>(R.id.address_help)
        val address = Address.from(text)
        help.setText(if (address == null) R.string.address_wrong else R.string.address_help)
        help.setTextColor(getColor(if (address == null) R.color.bad else R.color.muted))
        if (address == null) return
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(list.windowToken, 0)
        if (address.origin == CLOUD) openCloud() else goTo(address)
    }

    // ---- going somewhere ---------------------------------------------------------

    private fun name(home: Home) = home.name.ifEmpty { getString(R.string.your_home) }

    /** Opens a home that this phone knows, or just found. If it moved to another address in the meantime, it's found there. */
    private fun open(home: Home, page: String = "") {
        val mine = ++job
        showNotice(getString(R.string.opening, name(home)))
        work.execute {
            val result = runCatching { reach(home) { job != mine } }
            runOnUiThread { if (job == mine) result.fold({ (now, way) -> enter(now, way, page) }, { cantReach(home, it) { open(home, page) } }) }
        }
    }

    private fun reach(home: Home, stopped: () -> Boolean): Pair<Home, PhoneWay> = try { networks.anyWay { Finder.check(it, home) } } catch (e: Exception) {
        var moved: Pair<Home, PhoneWay>? = null
        if (e !is OtherHome) networks.scan({ stopped() || moved != null }) { f, way ->
            // Being at a new address, it has to prove again who it is.
            if (f.id == home.id && f.url != home.url) runCatching { Finder.check(way, if (home.isSecure) home.copy(url = f.url) else f) }.onSuccess { moved = Pair(it, way) }
        }
        moved ?: throw e
    }

    /** Opens an address: one that someone typed, or a link that Porchlight Cloud, another home or an email leads to. */
    private fun goTo(address: Address) {
        val mine = ++job
        val where = address.origin.substringAfter("://")
        showNotice(getString(R.string.one_moment))
        work.execute {
            val known = homes.all
            val result = runCatching {
                // The secure address only shows a certificate the phone doesn't know yet, so ask at the plain one of the same home.
                val url = known.find { it.origin == address.origin }?.url ?: address.origin.replace(Regex("^https://([^:]+):8343$"), "http://$1:${Finder.PORT}")
                try {
                    val (met, way) = networks.anyWay { way -> Finder.meet(way, url) }
                    val old = known.find { it.id == met.id }
                    if (old == null || !old.isSecure) Pair(met, way) else Pair(Finder.check(way, old.copy(url = url)), way)
                } catch (e: OtherHome) { throw e } catch (e: Exception) { reach(known.find { it.url == url } ?: throw e) { job != mine } }
            }
            runOnUiThread {
                if (job == mine) result.fold({ (home, way) -> enter(home, way, address.page) }, { e ->
                    val home = known.find { it.url == address.origin || it.origin == address.origin }
                    if (home != null || e is OtherHome) cantReach(home ?: Home("", where, address.origin), e) { goTo(address) }
                    else showNotice(getString(R.string.not_porchlight, where), getString(R.string.not_porchlight_help)) { goTo(address) }
                })
            }
        }
    }

    private fun enter(home: Home, way: PhoneWay, page: String) {
        again = null
        networks.use(way)
        homes.enter(home)
        pages.open(home, page)
        show(pages.view)
        pages.repaint()
    }

    private fun openCloud() {
        job++
        again = null
        networks.use(null)
        pages.openCloud()
        show(pages.view)
        pages.repaint()
    }

    private fun cantReach(home: Home, why: Throwable, retry: () -> Unit) {
        if (why is OtherHome) showNotice(getString(R.string.other_home, name(home)), getString(R.string.other_home_help))
        else showNotice(getString(R.string.cant_reach, name(home)), getString(R.string.cant_reach_help), retry)
    }

    /** A page couldn't be loaded after all. */
    private fun cantLoad() {
        job++
        val home = pages.home
        if (home == null) showNotice(getString(R.string.cloud_away), getString(R.string.cloud_away_help)) { openCloud() }
        else cantReach(home, java.io.IOException()) { open(home, pages.page) }
    }

    /** After a while in the background: the phone may be on another network, or the home may have moved. If all is well, nobody notices. */
    private fun lookAgain(home: Home) {
        val mine = ++job
        work.execute {
            val result = runCatching { reach(home) { job != mine } }
            runOnUiThread {
                val (now, way) = result.getOrNull() ?: return@runOnUiThread // the page itself says that it lost touch
                if (job != mine || !showing(pages.view)) return@runOnUiThread
                if (now.origin != home.origin) enter(now, way, pages.page) else networks.use(way)
            }
        }
    }

    // ---- questions to the phone, for the pages ----------------------------------------

    @Deprecated("Deprecated in Java") override fun onActivityResult(request: Int, result: Int, data: Intent?) = pages.answered(request, if (result == RESULT_OK) data else null)
    override fun onRequestPermissionsResult(request: Int, permissions: Array<out String>, results: IntArray) { super.onRequestPermissionsResult(request, permissions, results); pages.microphoneAnswered() }

    companion object { const val CLOUD = "https://users.porchlightha.com" }
}
