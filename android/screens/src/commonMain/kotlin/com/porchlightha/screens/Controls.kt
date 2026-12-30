package com.porchlightha.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin

val LocalStore = staticCompositionLocalOf<Store> { error("No store") }
/** Goes to another page, by the same address as on the web: "rooms/living". */
val LocalGo = staticCompositionLocalOf<(String) -> Unit> { {} }

// ---- the one button on a tile ----------------------------------------------

private fun oneButton(d: Device) = !d.can("coverMove")
fun askGarage(sheets: Sheets, store: Store, d: Device) {
    if (oneButton(d)) sheets.confirm("Press the button of ${d.name}?", "The door opens, stops or closes. Make sure nobody is in the way.", "Press") { d.keys.firstOrNull()?.let { store.command(d, "key" to it.id) } }
    else sheets.confirm("Open ${d.name}?", "Anyone outside will be able to come in.", "Open") { store.command(d, "move" to "open") }
}
fun askUnlock(sheets: Sheets, store: Store, d: Device) = sheets.confirm("Unlock ${d.name}?", "Anyone at the door will be able to open it.", "Unlock") { store.command(d, "locked" to false) }

/** Whether a tile has something to tap besides the tile itself. */
fun hasTileControl(d: Device) = d.online && (d.kind in listOf("lock", "cover", "vacuum") || d.isGarage || (d.kind == "climate" && d.can("target")) || (d.kind == "switch" && !d.can("on") && d.keys.size == 1) || d.can("on") || d.can("playback"))

@Composable fun TileControl(d: Device, small: Boolean = false) {
    if (!hasTileControl(d)) return
    val store = LocalStore.current
    val sheets = LocalSheets.current
    val s = d.state
    when {
        d.kind == "lock" -> Pill(if (s.has("locked")) "Unlock" else "Lock", says = "${if (s.has("locked")) "Unlock" else "Lock"} ${d.name}", small = small) { if (s.has("locked")) askUnlock(sheets, store, d) else store.command(d, "locked" to true) }
        d.isGarage -> { val closed = s.number("position") == 0.0; Pill(if (oneButton(d)) "Press" else if (closed) "Open" else "Close", small = small) { if (oneButton(d) || closed) askGarage(sheets, store, d) else store.command(d, "move" to "close") } }
        d.kind == "cover" -> { val closed = s.number("position") == 0.0; Pill(if (closed) "Open" else "Close", says = "${if (closed) "Open" else "Close"} ${d.name}", small = small) { store.command(d, "move" to if (closed) "open" else "close") } }
        d.kind == "vacuum" -> Pill(if (d.isOn) "Dock" else "Clean", small = small) { store.command(d, "clean" to if (d.isOn) "dock" else "start") }
        d.kind == "climate" && d.can("target") -> Words(aim(d, store.home!!.fahrenheit), size = 22.sp, weight = Medium, lines = 1)
        d.kind == "switch" && !d.can("on") && d.keys.size == 1 -> Pill(d.keys[0].name, says = "${d.keys[0].name} ${d.name}", small = small) { store.command(d, "key" to d.keys[0].id) }
        d.can("on") -> Toggle(s.has("on"), "${d.name} on or off") { store.command(d, "on" to it) }
        else -> { val playing = s.text("playback") == "playing"; Round(if (playing) "Pause" else "Play", "${if (playing) "Pause" else "Play"} ${d.name}", filled = true) { store.command(d, "playback" to if (playing) "pause" else "play") } }
    }
}

// ---- color -------------------------------------------------------------------

private val WARM = Color(255, 180, 94)
private val PLAIN = Color(255, 241, 220)
private val COOL = Color(190, 217, 255)
private fun whiteLook(ct: Double) = if (ct < 4300) WARM.mix(PLAIN, ((ct - 2200) / 2100).toFloat().coerceIn(0f, 1f)) else PLAIN.mix(COOL, ((ct - 4300) / 2200).toFloat().coerceIn(0f, 1f))
private fun colorLook(h: Double, s: Double) = Color.hsl(h.toFloat().mod(360f), 1f, (1 - s / 200).toFloat().coerceIn(0f, 1f))
/** The color a light has now, or null for one that can't change it. */
fun lightLook(d: Device): Color? {
    val c = d.state.child("color")
    if (d.can("color") && c != null && (d.state.text("colorMode") != "white" || !d.can("ct"))) return colorLook(c.number("h") ?: 0.0, c.number("s") ?: 0.0)
    return if (d.can("ct") || d.can("color")) whiteLook(d.state.number("ct") ?: 2700.0) else null
}

/** A round field to drag a dot in, from -1 to 1 both ways. */
@Composable private fun Wheel(says: String, name: String, back: List<Brush>, dot: Color, spot: Offset, onMove: (Offset, Boolean) -> Unit) {
    val move by rememberUpdatedState(onMove)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { Words(says, weight = Medium); Words(name, color = look.muted) }
        Box(Modifier.size(212.dp).semantics { contentDescription = says; stateDescription = name }.pointerInput(Unit) {
            awaitEachGesture {
                fun at(p: Offset): Offset { val x = p.x / size.width * 2 - 1; val y = p.y / size.height * 2 - 1; val far = max(1f, hypot(x, y)); return Offset(x / far, y / far) }
                val first = awaitFirstDown(); first.consume()
                var last = at(first.position); move(last, false)
                drag(first.id) { it.consume(); last = at(it.position); move(last, false) }
                move(last, true)
            }
        }.clip(CircleShape).let { m -> back.fold(m) { x, b -> x.background(b) } })  {
            Box(Modifier.align(Alignment.Center).offset(x = 88.dp * spot.x, y = 88.dp * spot.y).size(36.dp).shadow(4.dp, CircleShape).background(dot, CircleShape).border(4.dp, Color.White, CircleShape))
        }
    }
}

/** What a finger is doing right now, until the device has caught up. */
@Composable private fun <T : Any> held(send: (T) -> Unit): Pair<T?, (T, Boolean) -> Unit> {
    var now by remember { mutableStateOf<T?>(null) }
    var letGo by remember { mutableLongStateOf(0L) }
    val scope = rememberCoroutineScope()
    val pace = remember { Pace() }
    val latest by rememberUpdatedState(send)
    LaunchedEffect(letGo) { if (letGo > 0) { delay(1200); now = null } }
    return now to { v, done -> now = v; pace.send(scope, { latest(v) }, done); if (done) letGo++ }
}

@Composable fun LightColor(d: Device) {
    val store = LocalStore.current
    val both = d.can("color") && d.can("ct")
    var tab by remember(d.id) { mutableStateOf(if (d.state.text("colorMode") == "white" || !d.can("color")) "white" else "color") }
    if (both) Choose(listOf("white" to "White", "color" to "Color"), tab, says = "Light type") { tab = it }
    if (d.can("ct") && (!both || tab == "white")) {
        val range = d.meta.list("ctRange").mapNotNull { plain(it).toDoubleOrNull() }
        val (min, max) = if (range.size == 2) range[0] to range[1] else 2200.0 to 6500.0
        val (now, move) = held<Double> { store.command(d, "ct" to it.roundToInt()) }
        val ct = (now ?: d.state.number("ct") ?: min).coerceIn(min, max)
        Wheel("White", if (ct < 3000) "Cozy" else if (ct < 4300) "Neutral" else "Daylight", listOf(Brush.horizontalGradient(listOf(WARM, PLAIN, COOL))), whiteLook(ct), Offset(((ct - min) / (max - min) * 2 - 1).toFloat(), 0f)) { p, done -> move((min + (p.x + 1) / 2 * (max - min)).let { (it / 10).roundToInt() * 10.0 }.coerceIn(min, max), done) }
    }
    if (d.can("color") && (!both || tab == "color")) {
        val saved = d.state.child("color")
        val (now, move) = held<Pair<Double, Double>> { store.command(d, "color" to args("h" to it.first.roundToInt(), "s" to it.second.roundToInt())) }
        val (h, s) = now ?: ((saved?.number("h") ?: 35.0) to (saved?.number("s") ?: 60.0))
        val angle = h * PI / 180
        // The gradient starts on the right, and red belongs at the top.
        val around = (0..12).map { Color.hsv((it * 30f + 90f).mod(360f), 1f, 1f) }
        Wheel("Color", colorName(h, s), listOf(Brush.sweepGradient(around), Brush.radialGradient(listOf(Color.White, Color.White.copy(0f)))), colorLook(h, s), Offset((sin(angle) * s / 100).toFloat(), (-cos(angle) * s / 100).toFloat())) { p, done ->
            val strong = (hypot(p.x, p.y) * 100).toDouble()
            move((if (strong < 1) h else (atan2(p.x.toDouble(), -p.y.toDouble()) * 180 / PI + 360).mod(360.0)) to strong, done)
        }
    }
    if (d.kind == "light" && d.keys.isNotEmpty()) More("Saved looks") { Chips(d.keys) { store.command(d, "key" to it.id) } }
}

@Composable fun Chips(keys: List<Named>, now: String? = null, onClick: (Named) -> Unit) = FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) { for (k in keys) Chip(k.name, k.id == now) { onClick(k) } }

/** Something that's only there for who wants it. */
@Composable private fun More(title: String, content: @Composable () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().tap { open = !open }.padding(vertical = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Words(title, Modifier.weight(1f), color = look.accent); Icon(if (open) "ChevronUp" else "ChevronDown", size = 20.dp, color = look.accent) }
        androidx.compose.animation.AnimatedVisibility(open) { Box(Modifier.padding(top = 6.dp)) { content() } }
    }
}

// ---- everything a device can do ------------------------------------------------

@Composable private fun Key(icon: String, says: String, enabled: Boolean = true, main: Boolean = false, onClick: () -> Unit) = Round(icon, says, size = if (main) 70.dp else 56.dp, filled = true, main = main, enabled = enabled, onClick = onClick)
@Composable private fun Line(gap: Int = 12, content: @Composable () -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(gap.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { content() }

@Composable private fun Dial(label: String, value: Double?, onChange: (Double) -> Unit) {
    val f = LocalStore.current.home!!.fahrenheit
    var asked by remember { mutableStateOf<Double?>(null) }
    LaunchedEffect(value) { asked = null }
    LaunchedEffect(asked) { if (asked != null) { delay(4000); asked = null } }
    val now = asked ?: value
    // Several taps after each other count from what the last one asked for, and are sent as one.
    val scope = rememberCoroutineScope()
    val pace = remember { Pace(500) }
    fun nudge(by: Double) { val v = fromUnit(toUnit(now ?: 20.0, f) + by * (if (f) 1.0 else .5), f); asked = v; pace.send(scope, { onChange(v) }) }
    Line(26) {
        Round("Minus", "Cooler, ${label.lowercase()}", size = 60.dp, filled = true) { nudge(-1.0) }
        Column(horizontalAlignment = Alignment.CenterHorizontally) { Words(label, color = look.muted); Words(now?.let { temp(it, f) } ?: "…", size = 50.sp, weight = Medium, tall = 1.05f) }
        Round("Plus", "Warmer, ${label.lowercase()}", size = 60.dp, filled = true) { nudge(1.0) }
    }
}

@Composable private fun MediaControls(d: Device) {
    val store = LocalStore.current
    val go = LocalGo.current
    val s = d.state
    if (s.has("title") || s.has("artist")) Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) { Words(s.text("title").orEmpty(), size = 19.sp, weight = Medium, align = TextAlign.Center); s.text("artist")?.let { Words(it, color = look.muted, align = TextAlign.Center) } }
    fun key(id: String): () -> Unit = { store.command(d, "key" to id) }
    if (d.meta.has("toggle")) Line { Key("SkipBack", "Previous", onClick = key("previous")); Key("Play", "Play or pause", main = true, onClick = key("playPause")); Key("SkipForward", "Next", onClick = key("next")) }
    if (d.can("playback")) Line {
        val playing = s.text("playback") == "playing"
        if (d.can("skip")) Key("SkipBack", "Previous") { store.command(d, "playback" to "previous") }
        Key(if (playing) "Pause" else "Play", if (playing) "Pause" else "Play", main = true) { store.command(d, "playback" to if (playing) "pause" else "play") }
        if (d.can("skip")) Key("SkipForward", "Next") { store.command(d, "playback" to "next") }
    }
    if (d.can("volume")) Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) { Volume(d, "Volume", Modifier.weight(1f)); if (d.can("mute")) Round(if (s.has("muted")) "VolumeX" else "Volume2", if (s.has("muted")) "Turn sound back on" else "Mute", filled = s.has("muted")) { store.command(d, "muted" to !s.has("muted")) } }
    if (d.meta.has("browse")) Btn("Browse music", Modifier.fillMaxWidth(), "Music") { go("play/${d.id}") }
    else if (d.can("source") && d.sources.isNotEmpty()) More(when { d.meta.has("music") -> "Music"; d.kind == "light" -> "Scenes and effects"; d.isBox && !d.meta.knows("keys") -> "Apps"; d.kind == "receiver" || d.meta.knows("keys") -> "Inputs"; else -> "Apps and inputs" }) { Chips(d.sources, s.text("source")) { store.command(d, "source" to it.id) } }
    val partners = d.meta.objects("partners").map { Named(it.text("id").orEmpty(), it.text("name").orEmpty()) }
    if (d.can("group") && partners.isNotEmpty()) {
        val now = s.texts("with")
        More(partners.filter { it.id in now }.let { if (it.isEmpty()) "Play together with other speakers" else "Playing together with ${it.joinToString(", ") { p -> p.name }}" }) { FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { for (p in partners) Chip(p.name, p.id in now) { store.command(d, "with" to if (p.id in now) now - p.id else now + p.id) } } }
    }
    if (d.can("keys")) {
        if (d.canPress("up", "down", "left", "right", "select")) Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            Key("ArrowUp", "Up", d.canPress("up"), onClick = key("up"))
            Line(8) { Key("ArrowLeft", "Left", d.canPress("left"), onClick = key("left")); Box(Modifier.size(56.dp).alpha(if (d.canPress("select")) 1f else .5f).tap(shape = CircleShape, enabled = d.canPress("select"), onClick = key("select")).background(look.accent), Alignment.Center) { Words("OK", weight = Medium, color = look.onAccent) }; Key("ArrowRight", "Right", d.canPress("right"), onClick = key("right")) }
            Key("ArrowDown", "Down", d.canPress("down"), onClick = key("down"))
        }
        Line {
            if (d.canPress("back")) Key("Undo2", "Back", onClick = key("back"))
            if (d.canPress("home")) Key("House", "Home", onClick = key("home"))
            if (!d.can("volume")) { if (d.canPress("volumeDown")) Key("Volume1", "Quieter", onClick = key("volumeDown")); if (d.canPress("volumeUp")) Key("Volume2", "Louder", onClick = key("volumeUp")); if (d.canPress("mute") && (d.meta.knows("keys") || !d.isBox)) Key("VolumeX", "Mute", onClick = key("mute")) }
        }
        if (d.meta.knows("keys") && d.canPress("channelUp", "channelDown")) Line { Pill("Channel down", onClick = key("channelDown")); Pill("Channel up", onClick = key("channelUp")) }
    }
}

@Composable fun Volume(d: Device, label: String, modifier: Modifier = Modifier, onLabel: (() -> Unit)? = null) {
    val store = LocalStore.current
    val most = d.meta.number("maxVolume")
    Slide(label, d.state.number("volume") ?: 0.0, modifier, max = most ?: 100.0, show = { "${it.roundToInt()}${if (most == null) "%" else ""}" }, says = "Volume, ${d.name}", onLabel = onLabel) { store.command(d, "volume" to it) }
}

@Composable private fun Controls(d: Device, home: Home) {
    val store = LocalStore.current
    val sheets = LocalSheets.current
    val go = LocalGo.current
    val s = d.state
    val both = d.can("range") && s.text("mode") == "auto"
    if (d.can("on")) Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Words(if (s.has("on")) "On" else "Off", size = 21.sp); Toggle(s.has("on"), "${d.name} on or off") { store.command(d, "on" to it) } }
    if (d.can("brightness")) Slide("Brightness", s.number("brightness") ?: 100.0, min = 1.0) { store.command(d, "brightness" to it) }
    if (d.can("color") || d.can("ct")) LightColor(d)
    if (s.has("on")) d.daylight?.let { Daylight(d, it, home) }
    if (d.can("speed")) Choose(speedSteps(d.speeds).map { it.value to it.name }, if (s.has("on")) nearestStep(s.number("speed") ?: 0.0, d.speeds).value else null, says = "Fan speed") { store.command(d, "speed" to it) }
    if (d.kind in listOf("tv", "media", "receiver") || d.can("playback")) MediaControls(d)
    if (d.isGarage) { if (oneButton(d)) Btn("Open or close", Modifier.fillMaxWidth(), tone = Tone.Primary) { askGarage(sheets, store, d) } else Three(Triple("ChevronUp", "Open", { askGarage(sheets, store, d) }), Triple("Square", "Stop", { store.command(d, "move" to "stop") }), Triple("ChevronDown", "Close", { store.command(d, "move" to "close") })) }
    if (d.kind == "switch" && !d.isGarage && d.keys.isNotEmpty()) { if ("active" in s) Choose(d.keys.map { it.id to it.name }, s.texts("active").firstOrNull(), says = d.name) { store.command(d, "key" to it) } else for (k in d.keys) Btn(k.name, Modifier.fillMaxWidth(), tone = if (d.keys.size > 1) Tone.Plain else Tone.Primary) { store.command(d, "key" to k.id) } }
    if (d.can("coverMove") && !d.isGarage) Three(Triple("ChevronUp", "Open", { store.command(d, "move" to "open") }), Triple("Square", "Stop", { store.command(d, "move" to "stop") }), Triple("ChevronDown", "Close", { store.command(d, "move" to "close") }))
    if (d.can("clean")) Three(Triple("Play", "Clean", { store.command(d, "clean" to "start") }), Triple("Pause", "Pause", { store.command(d, "clean" to "pause") }), Triple("House", "Dock", { store.command(d, "clean" to "dock") }))
    if (d.can("position") && !d.isGarage) Slide("How far open", s.number("position") ?: 0.0) { store.command(d, "position" to it) }
    if (both) { Dial("Heat to", s.number("heatTo")) { store.command(d, "heatTo" to it) }; Dial("Cool to", s.number("coolTo")) { store.command(d, "coolTo" to it) } }
    else if (d.can("target") && !(d.can("range") && s.text("mode") == "off")) Dial("Set to", s.number("target")) { store.command(d, "target" to it) }
    if (d.can("mode")) Choose(d.meta.texts("modes").map { it to it.replace('_', ' ').capital() }, s.text("mode"), says = "Mode") { store.command(d, "mode" to it) }
    if (d.kind == "climate" || d.kind == "vacuum") {
        for ((group, keys) in d.keys.filter { it.group != null }.groupBy { it.group!! }) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { Words(group, color = look.muted, size = 15.sp); Choose(keys.map { it.id to it.name }, keys.find { it.id in s.texts("active") }?.id, says = group) { store.command(d, "key" to it) } }
        for (k in d.keys.filter { it.group == null }) Btn(k.name, Modifier.fillMaxWidth()) { store.command(d, "key" to k.id) }
    }
    if (d.can("locked")) { val locked = s.has("locked"); Btn(if (locked) "Unlock the door" else "Lock the door", Modifier.fillMaxWidth(), if (locked) "LockOpen" else "Lock", if (locked) Tone.Plain else Tone.Primary) { if (locked) askUnlock(sheets, store, d) else store.command(d, "locked" to true) } }
    if (d.isCamera) Btn("See the camera", Modifier.fillMaxWidth(), "Cctv", Tone.Primary) { go("see/security/${d.id}") }
    if (d.caps.isEmpty() && !d.isCamera && (d.keys.isEmpty() || s.has("alarm") || ("alarm" in s && s.has("text")))) Words(status(d, home), size = 21.sp)
    s.number("battery")?.let { Words("Battery ${it.roundToInt()}%${if (it >= 20) "" else if (d.meta.has("charges") || d.kind == "vacuum") ". Time to charge it." else ". Time to change it soon."}", color = if (it < 20) look.bad else look.muted, size = 15.sp) }
}

/** Whether a light follows the day now, and the way back when someone changed it: Daylight in web/src/natural-light.jsx. */
@Composable private fun Daylight(d: Device, now: JsonObject, home: Home) {
    val store = LocalStore.current
    val held = now.number("held")?.toLong()
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Words(if (held != null) "Set by hand" else if (now.has("asleep")) "Sleep" else "Follows the day", weight = Medium)
            Words(if (held != null) (if (now.has("untilOff")) "Until it goes off, or until morning." else "Follows the day again at ${timeAt(held, home)}.") else if (now.has("asleep")) "Dim and warm until morning." else "Bright by day, dim and warm at night.", size = 15.sp, color = look.muted)
        }
        if (held != null) Btn("Follow again") { store.followAgain(d) }
    }
}

@Composable private fun Three(vararg buttons: Triple<String, String, () -> Unit>) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) { for ((icon, name, press) in buttons) Btn(name, Modifier.weight(1f), icon, onClick = press) }

private val KIND_NAMES = mapOf("alarm" to "Alarm", "button" to "Wireless button", "vacuum" to "Robot vacuum", "light" to "Light", "switch" to "Plug or switch", "fan" to "Fan", "tv" to "TV", "receiver" to "AV receiver", "media" to "Speaker", "cover" to "Blinds", "lock" to "Lock", "climate" to "Thermostat", "sensor" to "Sensor", "camera" to "Camera")

fun Sheets.device(id: String) = show {
    val home = LocalStore.current.home ?: return@show null
    val d = home.device(id) ?: return@show null
    SheetInfo(d.name, listOfNotNull(home.room(d.roomId)?.name, status(d, home)).joinToString(", ")) {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(20.dp)) {
            if (d.online) Controls(d, home) else Notice(home.json.objects("connections").find { it.text("id") == d.json.text("connId") }?.text("message")?.ifEmpty { null } ?: "${d.name} isn't responding. Check that it has power.")
            Words((if (d.isBox) "Streaming box" else if (d.meta.has("hdmi")) "HDMI switch" else if (d.isGarage) "Garage door" else KIND_NAMES[d.meta.text("icon")?.takeIf { it == "alarm" || it == "button" } ?: d.kind].orEmpty()) + if (d.model.isEmpty()) "" else ", ${d.model}", size = 15.sp, color = look.muted)
        }
    }
}
