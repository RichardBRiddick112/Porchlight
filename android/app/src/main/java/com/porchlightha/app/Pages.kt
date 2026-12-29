package com.porchlightha.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.util.Base64
import android.view.View
import android.view.ViewGroup.LayoutParams
import android.webkit.CookieManager
import android.webkit.HttpAuthHandler
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import okhttp3.Request
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.concurrent.Executor
import kotlin.concurrent.thread

/**
 * Shows the home's own web pages, for everything that isn't a native screen yet, and does for them what a browser would: files, the microphone,
 * a voice and links to elsewhere. The page stays loaded behind the native screens, so it opens right away.
 * @param isNative whether a page of the home has a native screen @param toNative someone went to one of those, or back
 */
@SuppressLint("SetJavaScriptEnabled")
class Pages(private val activity: Activity, private val networks: Networks, private val isNative: (String) -> Boolean, private val toNative: (String?) -> Unit, private val failed: () -> Unit, private val paint: (Int) -> Unit, private val chooseHome: () -> Unit, private val onTheme: (String) -> Unit, private val notices: ForPages) {
    /** Notifications of the home that's open. `on` says what went wrong, or "". */
    interface ForPages { fun id(home: String): String; fun on(done: (String) -> Unit); fun off() }
    @Volatile private var route: Route? = null
    val view = FrameLayout(activity)
    private val web = WebView(activity)
    private val voice = Voice(activity) { id, what -> activity.runOnUiThread { web.evaluateJavascript("window.porchlightSaid?.($id, '$what')", null) } }
    private var color = activity.getColor(R.color.bg)
    private var enlarged: Pair<View, WebChromeClient.CustomViewCallback>? = null
    private var choosing: ValueCallback<Array<Uri>>? = null
    private var asking: PermissionRequest? = null
    private var keeping: ByteArray? = null

    var isShown = false
        private set
    private var isLoaded = false
    private var broken = false
    private var trail = listOf<String>() // the pages since it came up, to go back through
    private var held: String? = null // a page that has a native screen as well, but was opened here to change something
    private var after: String? = null // a script for as soon as the page is there
    private var watching: Runnable? = null

    init {
        view.addView(web, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        view.visibility = View.INVISIBLE
        view.setBackgroundColor(color)
        web.setBackgroundColor(color)
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false // the picture and sound of a door that rings
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            setSupportMultipleWindows(false)
            userAgentString = "$userAgentString PorchlightApp/${BuildConfig.VERSION_NAME}"
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.addJavascriptInterface(Bridge(), "PorchlightApp")
        web.setDownloadListener { url, _, disposition, type, _ -> download(url, disposition, type) }
    }

    /** The way to the home, now or from now on. Pages that are open keep going, unless the home is at another address. */
    fun take(r: Route) {
        val moved = route?.origin != r.origin || route?.home?.id != r.home.id
        route = r
        networks.use(r.out as? PhoneOut)
        val then = Runnable { if (route === r && (moved || !isLoaded)) load() }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) { then.run(); return }
        val now = Executor { activity.runOnUiThread(it) }
        if (r.tunnel != null) ProxyController.getInstance().setProxyOverride(ProxyConfig.Builder().addProxyRule("http://127.0.0.1:${r.tunnel.port}").build(), now, then)
        else ProxyController.getInstance().clearProxyOverride(now, then)
    }
    private fun load() { isLoaded = false; web.loadUrl("${route!!.origin}/#/${trail.lastOrNull().orEmpty()}") }

    /** Brings up a page. @param from the native screen it was opened from, where the page's own arrow goes back to @param click something to press there right away @param until goes back by itself when this isn't on the page any more */
    fun show(page: String, from: String, click: String? = null, until: String? = null) {
        trail = listOf(page)
        held = page.takeIf(isNative)
        val press = click?.let { "(() => { let n = 0; const t = setInterval(() => { const b = document.querySelector(${quote(it)}); if (b || ++n > 80) { clearInterval(t); b?.click(); } }, 60); })();" }.orEmpty()
        val go = "location.hash = ${quote("#/$page")}; globalThis.porchlightFrom?.(${quote(from)}); scrollTo(0, 0); $press"
        if (isLoaded) web.evaluateJavascript(go) { web.postDelayed(::reveal, 80) }
        else { after = go; if (route != null && broken) load(); web.postDelayed(::reveal, 500) }
        watching = until?.let { Watch(it).also { w -> web.postDelayed(w, 500) } }
    }
    private fun quote(text: String) = JSONObject.quote(text)
    private inner class Watch(private val what: String) : Runnable {
        private var seen = false
        private var tries = 0
        override fun run() {
            if (watching !== this) return
            web.evaluateJavascript("Boolean(document.querySelector(${quote(what)}))") { there ->
                if (watching !== this) return@evaluateJavascript
                if (there == "true") seen = true
                if (seen && there != "true") hide(null) else if (seen || ++tries < 30) web.postDelayed(this, 400)
            }
        }
    }

    private fun reveal() {
        if (isShown || trail.isEmpty()) return
        isShown = true
        view.alpha = 0f
        view.visibility = View.VISIBLE
        view.animate().alpha(1f).setDuration(220).start()
        paint(color)
    }
    /** Back to the native screens. @param page which one, or null for the one that was there */
    fun hide(page: String?) {
        trail = emptyList(); held = null; watching = null; after = null
        voice.hush()
        if (isLoaded) web.evaluateJavascript("(localStorage.getItem('porchlight-theme') ?? 'night') + (localStorage.getItem('porchlight-still') === '1' ? ' still' : '')") { if (it.startsWith("\"")) onTheme(it.trim('"')) }
        toNative(page)
        if (!isShown) return
        isShown = false
        view.animate().alpha(0f).setDuration(200).withEndAction { if (!isShown) view.visibility = View.INVISIBLE }.start()
    }
    fun leave() { hide(null); route = null; isLoaded = false; web.loadUrl("about:blank"); web.clearHistory() }

    private fun moved(url: String) {
        if (!isShown || !url.startsWith("${route?.origin}/")) return
        val page = url.substringAfter('#', "").removePrefix("/")
        if (page == trail.lastOrNull()) return
        held = null
        if (isNative(page)) { hide(page); return }
        trail = if (page in trail) trail.take(trail.indexOf(page) + 1) else trail + page
    }

    private fun paintPage(now: Int) { color = now; web.setBackgroundColor(now); view.setBackgroundColor(now); if (isShown) paint(now) }

    // Not pauseTimers: that stops every page in the app, also the one of a screen that's just opening.
    fun resume() = web.onResume()
    fun pause() { voice.hush(); web.onPause(); CookieManager.getInstance().flush() }
    fun close() { voice.close(); view.removeAllViews(); web.destroy() }

    /** Closes what's open, or goes to the page before this one. */
    fun back() {
        enlarged?.let { it.second.onCustomViewHidden(); shrink(); return }
        web.evaluateJavascript(CLOSE_SHEET) { closed ->
            if (closed == "true") return@evaluateJavascript
            if (trail.size > 1) web.evaluateJavascript("location.replace(${quote("#/${trail[trail.size - 2]}")})", null) else hide(null)
        }
    }

    // ---- where pages may go ----------------------------------------------------

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (!request.isForMainFrame) return false
            val at = route?.origin ?: return true
            if (url == at || url.startsWith("$at/")) return false
            if (url.startsWith(BuildConfig.CLOUD)) chooseHome() else outside(request.url)
            return true
        }

        /** Every home has a certificate of its own, which no phone knows. See Trust. */
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            val at = route
            if (at?.trust != null && error.url.startsWith(at.origin) && at.trust.accepts(certificateOf(error))) handler.proceed()
            else { handler.cancel(); if (error.url.substringBefore('#') == view.url?.substringBefore('#')) lost() }
        }

        /** The door to the tunnel only opens for this app. */
        override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String, realm: String) {
            val t = route?.tunnel
            if (t != null && host.substringAfter("//").startsWith("127.0.0.1")) handler.proceed(t.user, t.password) else handler.cancel()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) lost() }
        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) { broken = false; voice.hush() }
        override fun onPageFinished(view: WebView, url: String) {
            if (isLoaded || broken || !url.startsWith("${route?.origin}/")) return
            isLoaded = true
            view.clearHistory()
            after?.let { view.evaluateJavascript(it, null) }
            after = null
        }
        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = moved(url)
        // Android stopped the page, usually because it needed the memory. Starting over is better than an empty screen.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { activity.recreate(); return true }
    }
    private fun lost() { broken = true; isLoaded = false; if (trail.isNotEmpty()) { hide(null); failed() } }

    private fun certificateOf(error: SslError): X509Certificate? {
        if (Build.VERSION.SDK_INT >= 29) return error.certificate.x509Certificate
        val bytes = android.net.http.SslCertificate.saveState(error.certificate)?.getByteArray("x509-certificate") ?: return null
        return CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(bytes)) as X509Certificate
    }

    private fun outside(uri: Uri) {
        if (uri.scheme !in listOf("https", "http", "mailto", "tel")) return
        try { activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (e: ActivityNotFoundException) { say(R.string.no_app) }
    }
    private fun say(text: Int) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    // ---- what pages ask of the phone -----------------------------------------------

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            val at = route
            if (at == null || request.origin.toString().trimEnd('/') != at.origin || request.resources.toList() != listOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) { request.deny(); return }
            voice.prepare() // whoever talks gets an answer
            asking?.deny()
            asking = request
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) microphoneAnswered()
            else activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MICROPHONE)
        }
        override fun onPermissionRequestCanceled(request: PermissionRequest) { asking = null }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            choosing?.onReceiveValue(null)
            choosing = callback
            // Phones don't know every kind of file by its name, so only a choice of pictures is narrowed down.
            val pictures = params.acceptTypes.any { it.startsWith("image/") }
            val intent = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(if (pictures) "image/*" else "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            try { @Suppress("DEPRECATION") activity.startActivityForResult(intent, CHOOSE) } catch (e: ActivityNotFoundException) { choosing = null; say(R.string.no_files); return false }
            return true
        }

        override fun onShowCustomView(full: View, callback: CustomViewCallback) {
            shrink()
            full.setBackgroundColor(Color.BLACK)
            enlarged = Pair(full, callback)
            view.addView(full, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
            paint(Color.BLACK)
        }
        override fun onHideCustomView() = shrink()
    }
    private fun shrink() { enlarged?.let { view.removeView(it.first); enlarged = null; paint(color) } }

    fun microphoneAnswered() {
        val request = asking ?: return
        asking = null
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request.deny()
    }

    fun answered(request: Int, data: Intent?) {
        if (request == CHOOSE) {
            val several = data?.clipData?.let { c -> Array(c.itemCount) { c.getItemAt(it).uri } }
            choosing?.onReceiveValue(several ?: data?.data?.let { arrayOf(it) })
            choosing = null
        }
        if (request == KEEP) {
            val bytes = keeping
            val to = data?.data
            keeping = null
            if (bytes == null || to == null) return
            thread {
                val ok = runCatching { activity.contentResolver.openOutputStream(to)!!.use { it.write(bytes) } }.isSuccess
                activity.runOnUiThread { say(if (ok) R.string.saved else R.string.not_saved) }
            }
        }
    }

    private fun keep(name: String, type: String, bytes: ByteArray) {
        keeping = bytes
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type.ifEmpty { "application/octet-stream" }).putExtra(Intent.EXTRA_TITLE, name)
        try { @Suppress("DEPRECATION") activity.startActivityForResult(intent, KEEP) } catch (e: ActivityNotFoundException) { keeping = null; say(R.string.not_saved) }
    }

    /** A file the home sends, such as the software for a board. The phone's own downloads don't know the home's certificate, or who's signed in. */
    private fun download(url: String, disposition: String?, type: String?) {
        val at = route
        if (at == null || !url.startsWith("${at.origin}/")) return
        val session = CookieManager.getInstance().getCookie(url)
        thread {
            val bytes = runCatching { at.http.newCall(Request.Builder().url(url).header("Cookie", session.orEmpty()).build()).execute().use { if (it.isSuccessful) it.body.bytes() else null } }.getOrNull()
            activity.runOnUiThread { if (bytes == null) say(R.string.not_saved) else keep(URLUtil.guessFileName(url, disposition, type), type.orEmpty(), bytes) }
        }
    }

    /** What `web/src/native.js` calls. Only pages of a home get anything done with it. */
    private inner class Bridge {
        private fun forHome(work: () -> Unit) { activity.runOnUiThread { val at = route; if (at != null && web.url?.startsWith("${at.origin}/") == true) work() } }
        @JavascriptInterface fun homes() = forHome(chooseHome)
        @JavascriptInterface fun color(value: String) = forHome { runCatching { Color.parseColor(value) }.onSuccess(::paintPage) }
        @JavascriptInterface fun save(name: String, type: String, base64: String) = forHome { runCatching { Base64.decode(base64, Base64.DEFAULT) }.onSuccess { keep(name, type, it) } }
        @JavascriptInterface fun say(id: Int, text: String) = forHome { voice.say(id, text) }
        @JavascriptInterface fun notifyId(): String = route?.let { notices.id(it.home.id) }.orEmpty() // the page waits for this one, and an id is no secret
        @JavascriptInterface fun notifyOn() = forHome { notices.on { problem -> activity.runOnUiThread { web.evaluateJavascript("window.porchlightNotified?.(${quote(problem)})", null) } } }
        @JavascriptInterface fun notifyOff() = forHome(notices::off)
        @JavascriptInterface fun hush() = forHome { voice.hush() }
    }

    private companion object {
        const val MICROPHONE = 1
        const val CHOOSE = 2
        const val KEEP = 3
        /** The same as the Escape key on a computer, for the sheet that's on top. */
        const val CLOSE_SHEET = "(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return false; if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close(); return true; })()"
    }
}
