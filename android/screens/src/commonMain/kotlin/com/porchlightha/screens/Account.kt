package com.porchlightha.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** A home that belongs to someone's account at Porchlight Cloud. */
class CloudHome(val json: JsonObject) {
    val id = json.text("id").orEmpty()
    val name = json.text("name")?.ifEmpty { null } ?: "Your home"
    /** Its plain address. The only way in when it isn't attached to the cloud itself. */
    val url = json.text("url").orEmpty()
    /** Whether the cloud hears from it right now. */
    val online = json.has("online")
    /** Whether it can be opened from elsewhere. Without that it only opens on its own Wi-Fi. */
    val remote = json.has("remote")
    val access = json.text("access").orEmpty()
    /** Where it may be on its own network. */
    val local = json.texts("local")
    val port = json.number("port")?.toInt() ?: 0
    val certificate = json.text("certificate").orEmpty()
}

/**
 * The app belongs to the subscription: without one it opens no home, not even on the home's own Wi-Fi. The web version at home always works.
 * It's open to everyone while the app is being tested. This is the only place that decides.
 */
object Subscription {
    const val CHECKED = false
    fun allows(home: CloudHome, checked: Boolean = CHECKED) = !checked || home.access == "open"
}

/** What the phone remembers between two times that someone uses the app. */
interface Kept { fun get(key: String): String?; fun put(key: String, value: String?) }

/** Someone's account, and the homes that come with it. @param ask a call to Porchlight Cloud: its name, what goes along, and the token */
class Account(private val scope: CoroutineScope, private val kept: Kept, private val ask: suspend (String, JsonObject, String?) -> JsonElement) {
    var token by mutableStateOf(kept.get("token")); private set
    var name by mutableStateOf(kept.get("name").orEmpty()); private set
    var email by mutableStateOf(kept.get("email").orEmpty()); private set
    var homes by mutableStateOf(read(kept.get("homes"))); private set
    var error by mutableStateOf("")
    var busy by mutableStateOf(false); private set
    val signedIn get() = token != null && name.isNotEmpty()

    private fun read(text: String?): List<CloudHome> = runCatching { (kotlinx.serialization.json.Json.parseToJsonElement(text!!) as kotlinx.serialization.json.JsonArray).map { CloudHome(it as JsonObject) } }.getOrDefault(emptyList())
    private fun take(o: JsonObject) {
        name = o.text("name").orEmpty(); email = o.text("email") ?: email; homes = o.objects("homes").map(::CloudHome)
        kept.put("name", name); kept.put("email", email); kept.put("homes", kotlinx.serialization.json.JsonArray(homes.map { it.json }).toString())
    }
    private fun run(work: suspend () -> Unit) { if (busy) return; busy = true; error = ""; scope.launch { try { work() } catch (e: HomeError) { error = e.message!! } finally { busy = false } } }

    fun sendCode(to: String, then: () -> Unit) = run { ask("code.send", args("email" to to), null); then() }
    fun checkCode(to: String, code: String) = run {
        val o = ask("code.check", args("email" to to, "code" to code.filter { it.isDigit() }, "app" to true), null) as JsonObject
        take(o); token = o.text("token"); kept.put("token", token)
    }
    fun rename(to: String) = run { ask("account.name", args("name" to to), token); name = to.trim(); kept.put("name", name) }

    /** Looks how the homes are doing. Being out of reach isn't worth a word here: homes on this Wi-Fi still open. */
    suspend fun refresh() {
        val with = token ?: return
        val o = try { ask("hello", args(), with) } catch (e: HomeError) { if (e.code == "sign-in") forget(); return }
        if (with != token) return
        if (o is JsonObject) take(o) else forget()
    }
    /** What lets someone in to a home, once. */
    suspend fun ticket(home: CloudHome): String = try { (ask("home.connect", args("id" to home.id), token) as JsonObject).text("ticket")!! } catch (e: HomeError) { if (e.code == "sign-in") forget(); throw e }

    fun signOut() { val old = token; forget(); if (old != null) scope.launch { runCatching { ask("sign-out", args(), old) } } }
    private fun forget() { token = null; name = ""; homes = emptyList(); for (k in listOf("token", "name", "homes", "last")) kept.put(k, null) }
}

/** What's going on with the home that someone wants to open. */
@Stable class Going { var to by mutableStateOf<CloudHome?>(null); var problem by mutableStateOf("") }

/** Signing in, and choosing a home. It never asks where a home is: the account knows. */
@Composable fun AccountApp(account: Account, going: Going, motion: Boolean = true, onConnect: (CloudHome) -> Unit) = Themed(true) {
    CompositionLocalProvider(LocalMotion provides motion) {
        BoxWithConstraints(Modifier.fillMaxSize().background(look.bg)) { CompositionLocalProvider(LocalWidth provides maxWidth) {
            HousePicture()
            var sentTo by remember { mutableStateOf("") }
            LaunchedEffect(account.token) { sentTo = ""; account.error = "" }
            val step = when { account.signedIn -> 3; account.token != null -> 2; sentTo.isNotEmpty() -> 1; else -> 0 }
            AnimatedContent(step, Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime)), transitionSpec = {
                val by = if (targetState > initialState) 1 else -1
                if (!motion) fadeIn(tween(0)) togetherWith fadeOut(tween(0)) else (fadeIn(tween(280, 60)) + slideInHorizontally { by * it / 9 }) togetherWith (fadeOut(tween(140)) + slideOutHorizontally { -by * it / 14 })
            }) { at ->
                BoxWithConstraints(Modifier.fillMaxSize()) {
                    Column(Modifier.align(Alignment.TopCenter).fillMaxSize().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = 20.dp, vertical = 24.dp), if (LocalWidth.current > 600.dp) Arrangement.Center else Arrangement.Bottom, Alignment.CenterHorizontally) {
                        Column(Modifier.widthIn(max = 480.dp).fillMaxWidth()) {
                            when (at) {
                                0 -> Email(account) { sentTo = it }
                                1 -> Code(account, sentTo) { sentTo = "" }
                                2 -> Name(account)
                                else -> YourHomes(account, going, onConnect)
                            }
                        }
                    }
                }
            }
        } }
    }
}

@Composable private fun Head(title: String, text: String) {
    Mark(Modifier.size(52.dp))
    Words(title, Modifier.padding(top = 16.dp), size = 40.sp, weight = Light, tall = 1.1f, shadow = true)
    if (text.isNotEmpty()) Words(text, Modifier.padding(top = 8.dp), size = 18.sp, color = Color(0xFFDDD6CB), shadow = true)
    Spacer(Modifier.size(22.dp))
}
@Composable private fun Problem(text: String) = AnimatedVisibility(text.isNotEmpty()) { Notice(text, Modifier.padding(top = 12.dp).semantics { liveRegion = LiveRegionMode.Assertive }) }

@Composable private fun Email(account: Account, onSent: (String) -> Unit) {
    var email by remember { mutableStateOf(account.email) }
    val go = { val to = email.trim(); if (!to.contains('@')) account.error = "Type your email address, such as name@example.com." else account.sendCode(to) { onSent(to) } }
    Head("Welcome home", "Sign in with your email address. You get a code, so there’s no password to remember.")
    Input("Your email address", email, { email = it }, "name@example.com", KeyboardType.Email, ContentType.EmailAddress, onDone = go)
    Problem(account.error)
    Btn(if (account.busy) "One moment…" else "Send me a code", Modifier.fillMaxWidth().padding(top = 16.dp), tone = Tone.Primary, enabled = !account.busy, onClick = go)
}

@Composable private fun Code(account: Account, email: String, onBack: () -> Unit) {
    var code by remember { mutableStateOf("") }
    val go = { if (code.count { it.isDigit() } < 6) account.error = "Type all 6 digits of the code." else account.checkCode(email, code) }
    Head("Check your email", "A code of 6 digits is on its way to $email. It works for 10 minutes.")
    // Six digits are enough to go on, so nobody has to look for a button.
    Input("Code", code, { val now = it.filter { c -> c.isDigit() }.take(6); val more = now.length > code.length; code = now; if (more && now.length == 6) account.checkCode(email, now) }, "", KeyboardType.NumberPassword, ContentType.SmsOtpCode, big = true, now = true, onDone = go)
    Problem(account.error)
    Row(Modifier.fillMaxWidth().padding(top = 16.dp), Arrangement.spacedBy(10.dp)) {
        Btn("Back", Modifier.weight(1f), onClick = onBack)
        Btn(if (account.busy) "One moment…" else "Sign in", Modifier.weight(1f), tone = Tone.Primary, enabled = !account.busy, onClick = go)
    }
}

@Composable private fun Name(account: Account) {
    var name by remember { mutableStateOf("") }
    val go = { if (name.isBlank()) account.error = "Type your name." else account.rename(name) }
    Head("What’s your name?", "The people you live with see it.")
    Input("Your name", name, { name = it }, "", KeyboardType.Text, ContentType.PersonFullName, now = true, onDone = go)
    Problem(account.error)
    Btn("Continue", Modifier.fillMaxWidth().padding(top = 16.dp), tone = Tone.Primary, enabled = !account.busy, onClick = go)
}

@Composable private fun YourHomes(account: Account, going: Going, onConnect: (CloudHome) -> Unit) {
    // A home that was just attached shows up by itself.
    LaunchedEffect(Unit) { while (true) { account.refresh(); delay(if (account.homes.isEmpty()) 5000 else 15_000) } }
    val homes = account.homes
    if (homes.isEmpty()) {
        Head("Hello, ${account.name}", "Your home isn’t in your account yet.")
        Column(Modifier.fillMaxWidth().background(Color(0xE61D1A17), Corner).padding(20.dp), Arrangement.spacedBy(14.dp)) {
            for ((i, step) in listOf("Open Porchlight at home, in the browser you always use for it.", "Go to Settings, then Homes.", "Choose Sign in next to Porchlight Cloud, and use ${account.email}.").withIndex()) Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(30.dp).background(look.sunk, CircleShape), Alignment.Center) { Words("${i + 1}", weight = Medium, color = look.lamp) }
                Words(step, Modifier.weight(1f).padding(top = 3.dp))
            }
            Words("It shows up here by itself after that.", color = look.muted)
        }
    } else {
        Head(if (homes.size == 1) "Your home" else "Your homes", "")
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (h in homes) HomeCard(h, going, onConnect) }
    }
    Row(Modifier.fillMaxWidth().padding(top = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Words(account.email, Modifier.weight(1f), color = look.muted, lines = 1)
        Btn("Sign out", icon = "LogOut", tone = Tone.Quiet) { account.signOut() }
    }
}

@Composable private fun HomeCard(h: CloudHome, going: Going, onConnect: (CloudHome) -> Unit) {
    val open = Subscription.allows(h)
    val here = going.to?.id == h.id
    val busy = here && going.problem.isEmpty()
    val says = when { busy -> "Connecting…"; !open -> "The subscription for this home has ended"; !h.remote -> "Opens on its own Wi-Fi"; h.online -> "Ready"; else -> "Offline right now" }
    Column(Modifier.fillMaxWidth().background(Color(0xE61D1A17), Corner).padding(18.dp, 16.dp)) {
        // With large text the button goes below, so that the name of the home stays in one piece.
        val slim = LocalWidth.current / androidx.compose.ui.platform.LocalDensity.current.fontScale < 330.dp
        val connect = @Composable { m: Modifier -> if (open) Btn("Connect", m, tone = Tone.Primary, enabled = going.to == null || going.problem.isNotEmpty()) { onConnect(h) } }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Disc("House", open && (h.online || !h.remote))
            Column(Modifier.weight(1f)) { Words(h.name, size = 20.sp, weight = Medium, lines = 2, tall = 1.2f); Words(says, size = 16.sp, color = look.muted) }
            if (!slim) connect(Modifier)
        }
        if (slim) connect(Modifier.fillMaxWidth().padding(top = 12.dp))
        if (!open) Words("The app opens it again as soon as the subscription is renewed. At home, Porchlight always works in your browser.", Modifier.padding(top = 12.dp), color = look.muted)
        Problem(if (here) going.problem else "")
    }
}

@Composable private fun Input(label: String, value: String, onChange: (String) -> Unit, hint: String, type: KeyboardType, fills: ContentType, big: Boolean = false, now: Boolean = false, onDone: () -> Unit) {
    val focus = remember { FocusRequester() }
    if (now) LaunchedEffect(Unit) { delay(350); runCatching { focus.requestFocus() } }
    Words(label, Modifier.padding(bottom = 8.dp), weight = Medium, shadow = true)
    BasicTextField(value, onChange, Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = label; contentType = fills }, singleLine = true, textStyle = wordStyle(if (big) 28.sp else 19.sp, look.ink, if (big) 10.sp else 0.sp), cursorBrush = SolidColor(look.lamp),
        keyboardOptions = KeyboardOptions(if (fills == ContentType.PersonFullName) KeyboardCapitalization.Words else KeyboardCapitalization.None, fills == ContentType.PersonFullName, type, ImeAction.Go), keyboardActions = KeyboardActions(onGo = { onDone() })) { inside ->
        Box(Modifier.background(Color(0xE61D1A17), RoundedCornerShape(16.dp)).border(1.5.dp, look.rail, RoundedCornerShape(16.dp)).heightIn(min = 58.dp).padding(18.dp, 12.dp), Alignment.CenterStart) {
            if (value.isEmpty() && hint.isNotEmpty()) Words(hint, size = 19.sp, color = look.muted)
            inside()
        }
    }
}
