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
import java.io.ByteArrayInputStream
import java.net.URL
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/** Shows the pages of a home, and does for them what a browser would: files, the microphone, a voice and links to elsewhere. */
@SuppressLint("SetJavaScriptEnabled")
class Pages(private val activity: Activity, private val goTo: (Address) -> Unit, private val failed: () -> Unit, private val paint: (Int) -> Unit, private val chooseHome: () -> Unit) {
    /** The home on the screen. Null for Porchlight Cloud, and before anything is opened. */
    var home: Home? = null
        private set
    val view = FrameLayout(activity)
    private val web = WebView(activity)
    private val voice = Voice(activity) { id, what -> activity.runOnUiThread { web.evaluateJavascript("window.porchlightSaid?.($id, '$what')", null) } }
    private var color = activity.getColor(R.color.bg)
    private var forget = false // the pages of the place before this one, so that going back doesn't lead there
    private var enlarged: Pair<View, WebChromeClient.CustomViewCallback>? = null
    private var choosing: ValueCallback<Array<Uri>>? = null
    private var asking: PermissionRequest? = null
    private var keeping: ByteArray? = null

    /** What comes after the #, to come back to. */
    val page: String get() = web.url?.substringAfter('#', "")?.let { if (it.isEmpty()) "" else "#$it" }.orEmpty()

    init {
        view.addView(web, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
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

    fun open(to: Home, page: String) {
        val same = home?.id == to.id && home?.origin == to.origin && web.url?.substringBefore('#') == "${to.origin}/"
        home = to
        val url = "${to.origin}/${page.ifEmpty { if (same) this.page else "" }}"
        if (same && url == web.url) web.reload() else { forget = !same; web.loadUrl(url) }
    }
    fun openCloud() { home = null; forget = true; paintPage(activity.getColor(R.color.bg)); web.loadUrl("${MainActivity.CLOUD}/") }
    fun leave() { home = null; web.loadUrl("about:blank"); forget = true }
    fun repaint() = paint(color)
    private fun paintPage(now: Int) { color = now; web.setBackgroundColor(now); if (view.visibility == View.VISIBLE) paint(now) }

    // Not pauseTimers: that stops every page in the app, also the one of a screen that's just opening.
    fun resume() = web.onResume()
    fun pause() { voice.hush(); web.onPause(); CookieManager.getInstance().flush() }
    fun close() { voice.close(); view.removeAllViews(); web.destroy() }

    /** Closes what's open, or goes to the page before this one. `nothing` runs if there's nowhere to go. */
    fun back(nothing: () -> Unit) {
        enlarged?.let { it.second.onCustomViewHidden(); shrink(); return }
        web.evaluateJavascript(CLOSE_SHEET) { closed -> if (closed != "true") { if (web.canGoBack()) web.goBack() else nothing() } }
    }

    // ---- where pages may go ----------------------------------------------------

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (!request.isForMainFrame) return false
            val at = home?.origin ?: MainActivity.CLOUD
            if (url == at || url.startsWith("$at/")) return false
            val address = Address.mayBeHome(url)
            if (address != null) goTo(address) else outside(request.url)
            return true
        }

        /** Every home has a certificate of its own, which no phone knows. See Trust. */
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            val at = home
            if (at?.trust != null && error.url.startsWith(at.origin) && at.trust!!.accepts(certificateOf(error))) handler.proceed()
            else { handler.cancel(); if (error.url.substringBefore('#') == view.url?.substringBefore('#')) failed() }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) failed() }
        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) { voice.hush() }
        override fun onPageFinished(view: WebView, url: String) { if (forget) { forget = false; view.clearHistory() } }
        // Android stopped the page, usually because it needed the memory. Starting over is better than an empty screen.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { activity.recreate(); return true }
    }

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
            val at = home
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
    private fun shrink() { enlarged?.let { view.removeView(it.first); enlarged = null; repaint() } }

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
        val at = home
        if (at == null || !url.startsWith("${at.origin}/")) return
        val session = CookieManager.getInstance().getCookie(url)
        thread {
            val bytes = runCatching {
                val c = URL(url).openConnection()
                at.trust?.let { t -> (c as HttpsURLConnection).apply { sslSocketFactory = t.sockets; hostnameVerifier = HostnameVerifier { _, _ -> true } } }
                c.setRequestProperty("Cookie", session.orEmpty())
                c.getInputStream().use { it.readBytes() }
            }.getOrNull()
            activity.runOnUiThread { if (bytes == null) say(R.string.not_saved) else keep(URLUtil.guessFileName(url, disposition, type), type.orEmpty(), bytes) }
        }
    }

    /** What `web/src/native.js` calls. Only pages of a home get anything done with it. */
    private inner class Bridge {
        private fun forHome(work: () -> Unit) { activity.runOnUiThread { val at = home; if (at != null && web.url?.startsWith("${at.origin}/") == true) work() } }
        @JavascriptInterface fun homes() = forHome(chooseHome)
        @JavascriptInterface fun color(value: String) = forHome { runCatching { Color.parseColor(value) }.onSuccess(::paintPage) }
        @JavascriptInterface fun save(name: String, type: String, base64: String) = forHome { runCatching { Base64.decode(base64, Base64.DEFAULT) }.onSuccess { keep(name, type, it) } }
        @JavascriptInterface fun say(id: Int, text: String) = forHome { voice.say(id, text) }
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
