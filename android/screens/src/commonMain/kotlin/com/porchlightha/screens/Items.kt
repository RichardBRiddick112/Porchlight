package com.porchlightha.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import org.jetbrains.compose.resources.decodeToImageBitmap
import kotlin.math.roundToInt

// The favorites on the home page. Arranging them happens in web/src/page-items.jsx; here they're shown and used.

/** Any icon by its name: one that comes with the app, or a picture someone added. */
@Composable fun AnyIcon(name: String, size: Dp, color: Color, thin: Float = 1.5f) {
    val own = name.startsWith("own:") || name.startsWith("tint:")
    if (!own) { Icon(ownIcon(name), size = size, color = color, thin = thin); return }
    val store = LocalStore.current
    val picture by produceState<ImageBitmap?>(null, name) { value = store.icon(name.substringAfter(':'))?.let { runCatching { it.decodeToImageBitmap() }.getOrNull() } }
    Box(Modifier.size(size)) { picture?.let { Image(it, null, Modifier.fillMaxSize(), colorFilter = if (name.startsWith("tint:")) ColorFilter.tint(color) else null) } }
}

private class Sum(val icon: String, val title: String, val text: String, val alert: Boolean = false)
/** One thing about the whole home, readable from across the room: web/src/summary.js. */
private fun summary(home: Home, of: String): Sum? {
    val live = home.visible.filter { it.online }
    return when (of) {
        "lights" -> live.filter { it.listedAs == "light" }.takeIf { it.isNotEmpty() }?.let { lights ->
            val on = lights.filter { it.isOn }
            val rooms = on.mapNotNull { it.roomId }.toSet().size
            Sum(if (on.isEmpty()) "LightbulbOff" else "Lightbulb", if (on.isEmpty()) "Lights off" else "${count(on.size, "light")} on", if (on.isEmpty()) "In every room" else if (rooms > 0) "In ${count(rooms, "room")}" else "Tap to see them")
        }
        "security" -> live.filter { d -> d.isSafety && !d.isUnseen && live.none { it.sensor == d.id } }.takeIf { it.isNotEmpty() }?.let { guard ->
            val open = guard.filter { it.isOpenGarage || it.state.flag("contact") == false || it.state.flag("locked") == false }
            val doors = guard.any { it.kind == "lock" || it.isGarage || "contact" in it.state }
            Sum(if (open.isEmpty()) "ShieldCheck" else "ShieldAlert", if (open.isNotEmpty()) "Check doors" else if (doors) "Home secure" else "All clear", if (open.isNotEmpty()) open.joinToString(", ") { "${it.name} ${if (it.kind == "lock") "unlocked" else "open"}" } else if (doors) "Closed and locked" else "Nothing to report", open.isNotEmpty())
        }
        "climate" -> (live.find { it.kind == "climate" && it.state.knows("temperature") } ?: live.find { it.state.knows("temperature") })?.let { Sum("Thermometer", "${temp(it.state.number("temperature") ?: 0.0, home.fahrenheit)} inside", if (it.kind == "climate" && aim(it, home.fahrenheit).isNotEmpty()) "Set to ${aim(it, home.fahrenheit)}" else it.name) }
        "music" -> live.filter { it.isMusic }.takeIf { it.isNotEmpty() }?.let { all -> all.find { it.isOn }?.let { Sum("Music", it.state.text("title")?.ifEmpty { null } ?: "Music playing", it.name) } ?: Sum("Music", "No music", "Nothing is playing") }
        "weather" -> home.weather?.let { w ->
            val data = w.child("data") ?: return@let Sum("CloudSun", "Weather", if (w.text("status") == "connecting") "Getting the weather…" else "Not known right now")
            val now = data.child("now") ?: return@let null
            fun deg(v: Double?) = v?.let { "${toUnit(it, home.fahrenheit).roundToInt()}°" } ?: "–"
            val (icon, name) = sky(now)
            val warning = data.objects("warnings").firstOrNull()
            val today = data.objects("days").firstOrNull()
            if (warning != null) Sum("TriangleAlert", warning.text("title").orEmpty(), "${deg(now.number("temperature"))}, ${name.lowercase()}", true)
            else Sum(icon, "${deg(now.number("temperature"))} $name", today?.let { "High ${deg(it.number("high"))}, low ${deg(it.number("low"))}" } ?: "Outside")
        }
        "calendar" -> Sum("CalendarDays", "Calendar", "Tap to see what’s next")
        else -> null
    }
}
private val SKY = mapOf("clear" to ("Sun" to "Clear"), "partly" to ("CloudSun" to "Partly cloudy"), "cloudy" to ("Cloud" to "Cloudy"), "fog" to ("CloudFog" to "Fog"), "wind" to ("Wind" to "Windy"), "rain" to ("CloudRain" to "Rain"), "pouring" to ("CloudRainWind" to "Heavy rain"), "sleet" to ("CloudHail" to "Sleet"), "snow" to ("CloudSnow" to "Snow"), "thunder" to ("CloudLightning" to "Thunderstorms"))
private fun sky(now: JsonObject): Pair<String, String> { val c = now.text("condition"); val (icon, name) = SKY[c] ?: ("Cloud" to ""); return (if (now.has("night") && c == "clear") "Moon" else if (now.has("night") && c == "partly") "CloudMoon" else icon) to name }

/** What a device does that's worth a light: web/src/lit.js. */
private fun busy(d: Device): Boolean { val s = d.state; return when {
    d.isGarage || d.can("position") -> (s.number("position") ?: 0.0) > 0
    d.kind == "lock" -> s.flag("locked") == false
    d.kind == "vacuum" || d.can("on") || d.can("playback") -> d.isOn
    "contact" in s -> !s.has("contact")
    else -> listOf("leak", "smoke", "outage", "alarm", "visitor", "motion").firstOrNull { it in s }?.let { s.has(it) } ?: false
} }
private val SHOWN = listOf("on", "source", "muted", "mode", "locked", "speed", "position")
fun isLit(b: JsonObject, home: Home): Boolean {
    val lit = b.text("lit")
    if (lit == "never") return false
    if (!lit.isNullOrEmpty()) return home.device(lit)?.let { it.online && busy(it) } ?: false
    val want = LinkedHashMap<Pair<String, String>, kotlinx.serialization.json.JsonElement>()
    val modes = mutableListOf<Boolean>()
    for (s in b.objects("steps")) if (s.text("type") == "device") {
        val set = s.child("set") ?: continue
        val id = s.text("deviceId").orEmpty()
        for (k in SHOWN) set[k]?.let { want[id to k] = it }
        val d = home.device(id)
        val mode = set.text("key")?.let { key -> d?.keys?.find { it.id == key }?.name }?.takeIf { it.startsWith("Sound mode: ") }?.substringAfter(": ")
        if (mode != null && d!!.state.has("soundMode")) modes += d.online && d.state.flag("on") != false && d.state.text("soundMode").equals(mode, ignoreCase = true)
    }
    if (modes.isNotEmpty() && !modes.last()) return false
    fun truthy(v: kotlinx.serialization.json.JsonElement) = JsonObject(mapOf("v" to v)).has("v")
    return (modes.isNotEmpty() || want.values.any(::truthy)) && want.all { (at, v) -> val d = home.device(at.first); d != null && d.online && (plain(d.state[at.second]) == plain(v) || (at.second == "on" && !truthy(v) && !d.state.has("on"))) && (at.second != "source" || d.state.flag("on") != false) }
}

private val TONES = mapOf("amber" to (Color(0xFFE39A35) to Color(0xFFF2B765)), "green" to (Color(0xFF3FA873) to Color(0xFF7FD8AA)), "blue" to (Color(0xFF4D8FD6) to Color(0xFF93C4F7)), "red" to (Color(0xFFD2574C) to Color(0xFFFF9D93)))

@Composable fun Favorites(items: List<Pair<String, JsonObject>>, columns: Int) {
    val wide = { i: Int -> val x = items[i].second; if (x.text("type") == "heading") columns else if (x.has("wide")) (if (columns > 6) columns / 2 else columns) else if (x.has("small")) 2 else 3 }
    Grid(columns, gap = 12.dp, span = wide) { for ((page, item) in items) Item(item, page) }
}

@Composable private fun Card(modifier: Modifier = Modifier, color: Color = Color(0xD11D1A17), onClick: (() -> Unit)? = null, content: @Composable () -> Unit) =
    Column((if (onClick == null) modifier else modifier.tap(shape = Corner, onClick = onClick)).background(color, Corner).heightIn(min = 92.dp).fillMaxSize().padding(16.dp, 14.dp), Arrangement.Center) { content() }
@Composable private fun Value(text: String, wide: Boolean) = Words(text, size = if (wide) 28.sp else 21.7.sp, weight = Light, tall = 1.12f)
@Composable private fun Title(text: String) = Words(text, size = 20.4.sp, tall = 1.2f, lines = 2)
@Composable private fun Name(text: String) = Words(text, Modifier.padding(top = 5.dp), size = 16.sp, color = look.muted, lines = 2, tall = 1.22f)

@Composable private fun Item(item: JsonObject, page: String) {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    val sheets = LocalSheets.current
    val wide = item.has("wide")
    when (item.text("type")) {
        "summary" -> { val of = item.text("of").orEmpty(); val s = summary(home, of); Column(Modifier.tap(shape = Corner) { go("see/$of") }.background(if (s?.alert == true) Color(0xD97A3A0C) else Color(0xD11D1A17)).heightIn(min = 130.dp).fillMaxSize().padding(16.dp, 14.dp)) {
            s?.let { Icon(it.icon, size = 34.dp, thin = 1.3f) }
            Words(s?.title ?: SERVICES[of]?.name ?: of.capital(), Modifier.padding(top = 10.dp), size = 19.sp, weight = Medium, tall = 1.22f, lines = 2)
            Words(s?.text ?: "Nothing connected", size = 16.sp, color = if (s?.alert == true) Color(0xFFFFE3C4) else look.muted, lines = 2, tall = 1.22f)
        } }
        "button" -> OwnButton(item, page)
        "text" -> Card { Words(say(item, home).ifEmpty { "–" }, size = 19.5.sp) }
        "heading" -> Words(item.text("text").orEmpty(), Modifier.padding(2.dp, 8.dp, 2.dp, 2.dp), size = 21.sp, shadow = true)
        "clock" -> Card { var now by remember { mutableStateOf(clockNow(home)) }; LaunchedEffect(home.tz) { while (true) { now = clockNow(home); delay(5000) } }; Value(now.first, wide); Name(now.second) }
        "link" -> { val to = item.text("to").orEmpty(); val id = to.substringAfter('/'); Card(onClick = { go(to) }) { Title((if (to.startsWith("page/")) home.customPages.find { it.id == id }?.name else if (to.startsWith("see/")) SERVICES[id]?.name ?: id.capital() else home.room(id)?.name).orEmpty()); Name("Go to this page") } }
        "sleep" -> home.lightGroups.find { it.id == item.text("groupId") }?.let { g ->
            val on = g.asleep != null
            Column(Modifier.tap("Sleep, ${g.name}", shape = Corner) { store.sleep(g, !on) }.semantics { selected = on }.background(Color(0xD11D1A17)).heightIn(min = 130.dp).fillMaxSize().padding(16.dp, 14.dp)) {
                val front = if (on) look.lamp else look.ink
                Icon("Moon", size = 34.dp, thin = 1.3f, color = front)
                Words("Sleep", Modifier.padding(top = 10.dp), size = 19.sp, color = front, weight = Medium, tall = 1.22f)
                Words(if (g.asleep != null) "${g.name}, until ${timeAt(g.asleep, home)}" else g.name, size = 16.sp, color = look.muted, lines = 2, tall = 1.22f)
            }
        }
        "scene" -> home.scenes.find { it.id == item.text("sceneId") }.let { s -> Card(onClick = { s?.let(store::run) }) { Title(s?.name ?: "Removed scene"); Name("Scene") } }
        "activity" -> home.activities.find { it.id == item.text("activityId") }.let { a -> Card(onClick = { a?.let { go(store.open(it)) } }) { Title(a?.name ?: "Removed activity"); Name("Activity") } }
        else -> home.device(item.text("deviceId"))?.let { d -> DeviceItem(d, item.text("show").orEmpty(), home, wide) { sheets.device(d.id) } } ?: Card { Name("Removed device") }
    }
}

@Composable private fun OwnButton(item: JsonObject, page: String) {
    val store = LocalStore.current
    val home = store.home!!
    val lit = isLit(item, home)
    val line = say(item, home)
    val steps = item.objects("steps")
    val ids = steps.filter { it.text("type") == "device" }.map { it.text("deviceId") }
    val works = ids.size < steps.size || home.devices.any { it.id in ids && it.online }
    val (tone, bright) = TONES[item.text("tone")]?.let { look.surface.mix(it.first, .34f) to it.second } ?: (Color(0xE61D1A17) to look.lamp)
    val back by animateColorAsState(if (lit) bright else tone)
    val front by animateColorAsState(if (lit) Color(0xFF17110A) else look.ink)
    val small = item.has("small")
    val inside = @Composable {
        item.text("icon")?.ifEmpty { null }?.let { AnyIcon(it, if (small) 24.dp else 28.dp, front) }
        Column(horizontalAlignment = if (item.has("wide")) Alignment.Start else Alignment.CenterHorizontally) {
            if (line.isEmpty() || !item.has("only")) { val name = item.text("name").orEmpty(); Words(name, size = 18.7.sp, color = front, align = TextAlign.Center, tall = 1.2f, lines = name.trim().split(' ').size.coerceAtMost(2), shrinkTo = 11.sp) }
            if (line.isNotEmpty()) Words(line, size = if (item.has("only")) 18.7.sp else 16.sp, color = front.copy(if (item.has("only")) 1f else .78f), lines = 2, align = TextAlign.Center, tall = 1.2f)
        }
    }
    val m = Modifier.alpha(if (works) 1f else .45f).tap(enabled = works, shape = Corner) { store.press(page, item.text("id").orEmpty()) }.background(back).heightIn(min = 76.dp).fillMaxSize().padding(14.dp, 10.dp)
    if (item.has("wide")) Row(m, Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { inside() } else Column(m, Arrangement.spacedBy(7.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { inside() }
}

@Composable private fun DeviceItem(d: Device, show: String, home: Home, wide: Boolean, open: () -> Unit) {
    val store = LocalStore.current
    val s = d.state
    if (show.startsWith("read:")) { val r = reading(d, show.drop(5), home); Card(color = if (r.alarm) look.badBg else Color(0xD11D1A17), onClick = open) { Value(r.value, wide); Name(r.name) }; return }
    if (show.startsWith("key:")) { val k = d.keys.find { it.id == show.drop(4) }; Card(onClick = { if (k != null && d.online) store.command(d, "key" to k.id) }) { Value(k?.name ?: "Button removed", wide); Name(d.name) }; return }
    if (!d.online) { Card(onClick = open) { Value("Not responding", wide); Name(d.name) }; return }
    when (show) {
        "picture" -> { val go = LocalGo.current; Card(onClick = { go("see/security/${d.id}") }) { Icon("Cctv", size = 30.dp, thin = 1.4f); Name(d.name) } }
        "source" -> Card(onClick = open) { Value(d.sources.find { it.id == s.text("source") }?.name ?: "Choose", wide); Name(d.name) }
        "brightness" -> Card { Slide(d.name, if (d.isOn) s.number("brightness") ?: 100.0 else 0.0, show = { if (it < 1) "Off" else "${it.roundToInt()}%" }, says = "Brightness, ${d.name}", onLabel = open) { if (it < 1 && d.can("on")) store.command(d, "on" to false) else store.command(d, "brightness" to it.coerceAtLeast(1)) } }
        "volume" -> Card { Volume(d, d.name, onLabel = open) }
        "position" -> Card { Slide(d.name, s.number("position") ?: 0.0, says = "How far open, ${d.name}", onLabel = open) { store.command(d, "position" to it) } }
        "speed" -> Card { Words(d.name, Modifier.tap(onClick = open).padding(bottom = 8.dp)); Choose((if (d.can("on")) listOf(0 to "Off") else emptyList()) + speedSteps(d.speeds).map { it.value to it.name }, if (s.has("on") && s.has("speed")) nearestStep(s.number("speed")!!, d.speeds).value else 0, says = "Speed, ${d.name}", bright = true) { if (it > 0) store.command(d, "speed" to it) else store.command(d, "on" to false) } }
        "mode" -> Card { Words(d.name, Modifier.tap(onClick = open).padding(bottom = 8.dp)); Choose(d.meta.texts("modes").map { it to it.capital() }, s.text("mode"), says = "Mode, ${d.name}", bright = true) { store.command(d, "mode" to it) } }
        else -> Card { Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f).tap(onClick = open)) {
                if (show == "playback" || show == "music") { Title(s.text("title")?.ifEmpty { null } ?: status(d, home)); Name(s.text("artist")?.ifEmpty { null }?.let { "$it, ${d.name}" } ?: d.name) }
                else { Value(if (show == "power") (if (d.isOn) "On" else "Off") else status(d, home), wide); Name(d.name) }
            }
            if ((show == "playback" || show == "music") && d.can("skip")) Round("SkipBack", "Previous, ${d.name}", filled = true) { store.command(d, "playback" to "previous") }
            if (show == "playback" && d.can("playback")) { val playing = s.text("playback") == "playing"; Round(if (playing) "Pause" else "Play", if (playing) "Pause ${d.name}" else "Play ${d.name}", filled = true) { store.command(d, "playback" to if (playing) "pause" else "play") } } else TileControl(d)
            if ((show == "playback" || show == "music") && d.can("skip")) Round("SkipForward", "Next, ${d.name}", filled = true) { store.command(d, "playback" to "next") }
        } }
    }
}
/** The time and the date at home. Phones know those best, so it's up to each kind of phone. */
expect fun clockNow(home: Home): Pair<String, String>
/** A moment as the time at home, such as "7:01 PM". */
expect fun timeAt(moment: Long, home: Home): String
