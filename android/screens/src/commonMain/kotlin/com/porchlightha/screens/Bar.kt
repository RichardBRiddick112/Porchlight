package com.porchlightha.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

/** The things a home does. Each one is a button in the bar and a page of its own. */
class Service(val name: String, val icon: String, val has: (Device) -> Boolean, val active: (Device) -> Boolean)
val SERVICES: Map<String, Service> = linkedMapOf(
    "music" to Service("Music", "Music", { it.isMusic }, { it.isOn }),
    "lights" to Service("Lighting", "Lightbulb", { it.listedAs in listOf("light", "scenes") }, { it.isOn }),
    "shades" to Service("Shades", "Blinds", { it.listedAs == "cover" }, { (it.state.number("position") ?: 0.0) > 0 }),
    "security" to Service("Security", "ShieldCheck", { it.isSafety || (it.isCamera && !it.offSecurity) }, { it.isOpenGarage || it.state.flag("locked") == false || it.state.flag("contact") == false || it.state.has("leak") || it.state.has("smoke") || it.state.has("alarm") }),
    "climate" to Service("Climate", "Thermometer", { it.kind == "climate" || (it.kind == "sensor" && "temperature" in it.state) }, { it.kind == "climate" && it.state.text("mode") != "off" }),
    "fans" to Service("Fans", "Fan", { it.listedAs == "fan" }, { it.isOn }),
    "plugs" to Service("Plugs", "Plug", { it.listedAs == "switch" && !it.isSafety }, { it.isOn }),
)

class BarItem(val keys: List<String>, val name: String, val group: List<Pair<ActivityInfo, Room>> = emptyList(), val page: CustomPage? = null, val service: String? = null, val device: Device? = null, val on: Boolean = false)

/** The same activity in several rooms, such as "Apple TV" and "Bedroom Apple TV", counts as one. */
fun sameActivities(home: Home): List<List<Pair<ActivityInfo, Room>>> = home.rooms.flatMap { r -> home.activities.filter { it.roomId == r.id }.map { it to r } }.groupBy { (a, r) ->
    val short = shortActivity(a.name).lowercase()
    short.replaceFirst(r.name.lowercase(), "").replace(Regex("\\bin( the)?\\s*$"), "").trim().ifEmpty { short }
}.values.toList()

/** Every button, in the household's order: web/src/bar.jsx. */
fun barItems(home: Home, recent: List<String>): List<BarItem> {
    val taken = SERVICES.values.map { it.name.lowercase() } + "tv"
    val all = sameActivities(home).map { g ->
        val name = g.map { it.first.name }.minBy { it.length }
        val short = shortActivity(name)
        BarItem(g.map { "activity:${it.first.id}" }, if (short.lowercase() in taken) name else short.capital(), g, on = g.any { (a, r) -> home.current[r.id] == a.id })
    } + home.customPages.map { BarItem(listOf("page:${it.id}"), it.name, page = it) } +
        SERVICES.filter { (_, s) -> home.visible.any(s.has) }.map { (key, s) -> BarItem(listOf(key), s.name, service = key, on = key == "music" && home.visible.any { s.has(it) && it.online && s.active(it) }) } +
        home.visible.filter { it.inBar }.map { BarItem(listOf("device:${it.id}"), it.name, device = it, on = it.online && it.isOn) }
    fun place(list: List<String>, x: BarItem) = list.indexOfFirst { it in x.keys }.takeIf { it >= 0 }
    val arranged = all.sortedBy { place(home.barOrder, it) ?: if (it.group.isNotEmpty() || it.page != null) -1 else Int.MAX_VALUE }
    return if (home.recentFirst) arranged.sortedBy { place(recent, it) ?: Int.MAX_VALUE } else arranged
}

/** @param at the page that's open */
@Composable fun Bar(at: String, bottom: @Composable () -> Unit) {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    val sheets = LocalSheets.current
    val items = barItems(home, store.recent)
    if (items.isEmpty()) return
    val warm = home.visible.filter { it.kind == "climate" && it.online && it.state.knows("temperature") }
    Column(Modifier.fillMaxWidth().background(look.bg.copy(.86f))) {
        Box(Modifier.fillMaxWidth().heightIn(1.dp, 1.dp).background(look.ink.copy(.14f)))
        BoxWithConstraints {
            val roomy = maxWidth >= 700.dp
            val scroll = rememberScrollState()
            if (home.recentFirst) LaunchedEffect(items.first().keys.first()) { scroll.animateScrollTo(0) }
            Row(Modifier.horizontalScroll(scroll).widthIn(min = maxWidth).padding(10.dp, 8.dp), Arrangement.spacedBy(4.dp, if (roomy) Alignment.CenterHorizontally else Alignment.Start)) {
                for (x in items) {
                    val here = x.service != null && at.split('/').take(2).joinToString("/") == "see/${x.service}"
                    val back by animateColorAsState(if (here) look.ink.copy(.1f) else Color.Transparent)
                    Column(Modifier.tap(shape = RoundedCornerShape(14.dp), sink = .93f) {
                        when {
                            x.service != null -> { store.used(x.service); go("see/${x.service}") }
                            x.page != null -> { store.used(x.keys[0]); go("page/${x.page.id}") }
                            x.device != null -> { store.used(x.keys[0]); sheets.device(x.device.id) }
                            x.group.size == 1 -> go(store.open(x.group[0].first))
                            else -> sheets.show { SheetInfo("Which room?", x.name) { close -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { for ((a, r) in x.group) { val now = home.activities.find { it.id == home.current[r.id] }; Entry(roomIcon(r.icon), r.name, if (now == null) "" else if (now.id == a.id) "On now" else "${now.name} is on", now?.id == a.id) { close(); go(store.open(a)) } } } } }
                        }
                    }.background(back).widthIn(min = if (roomy) 94.dp else 82.dp).heightIn(min = 68.dp).padding(horizontal = 6.dp), Arrangement.spacedBy(6.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                        if (x.service == "climate" && warm.isNotEmpty()) Climate(warm, home, here)
                        else {
                            Face(x, home, if (here) look.accent else look.ink)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (x.on) Box(Modifier.size(7.dp).background(look.lamp, CircleShape).semantics { contentDescription = "On" })
                                Words(x.name, Modifier.widthIn(max = 130.dp), size = 15.sp, lines = 1)
                            }
                        }
                    }
                }
                // Room for the button to talk to the home, which floats over the end of the bar.
                if (home.hasVoice) Box(Modifier.size(64.dp, 1.dp))
            }
        }
        bottom()
    }
}

private val drawn = HashMap<String, androidx.compose.ui.graphics.vector.ImageVector>()
@Composable private fun Drawn(name: String, shapes: List<String>, size: androidx.compose.ui.unit.Dp, color: Color) = androidx.compose.foundation.Image(androidx.compose.ui.graphics.vector.rememberVectorPainter(drawn.getOrPut(name) { drawing(name, shapes, 1.35f) }), null, Modifier.size(size), colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(color))

/** An icon that shows what's going on: a bulb that lights, a fan that turns, a door that's open. */
@Composable private fun Face(x: BarItem, home: Home, color: Color) {
    val size = 30.dp
    val devices = x.service?.let { s -> home.visible.filter { it.online && SERVICES.getValue(s).has(it) } } ?: x.group.flatMap { it.first.deviceIds }.mapNotNull { home.device(it) }.filter { it.online }
    when {
        x.service == "lights" -> { val lights = devices.filter { it.listedAs == "light" }; val on = lights.count { it.isOn }; val lit by animateColorAsState(if (on > 0) look.lamp else color)
            // The more of them are on, the brighter the bulb.
            val strong by androidx.compose.animation.core.animateFloatAsState(if (on == 0) 0f else .35f + .65f * on / lights.size)
            Box(contentAlignment = Alignment.Center) {
                val lamp = look.lamp
                androidx.compose.foundation.Canvas(Modifier.size(size)) { if (strong > 0) { drawCircle(androidx.compose.ui.graphics.Brush.radialGradient(listOf(lamp.copy(.4f * strong), lamp.copy(0f)), center, this.size.width * .75f), this.size.width * .75f); drawCircle(lamp.copy(.75f * strong), this.size.width * .235f, androidx.compose.ui.geometry.Offset(center.x, this.size.height * 8 / 24)) } }
                Icon("Lightbulb", size = size, thin = 1.35f, color = lit)
            } }
        x.service == "shades" -> { val open = devices.mapNotNull { it.state.number("position") }.let { if (it.isEmpty()) 0.0 else it.average() }; val down = ((100 - open) / 20).roundToInt(); Drawn("shades$down", listOf("M3 3h18M5 3v18h14V3") + listOf(6, 9, 12, 15, 18).take(down).map { "M5 ${it}h14" }, size, color) }
        x.service == "fans" && devices.any { it.isOn } && LocalMotion.current -> {
            val speed = devices.filter { it.isOn }.map { it.state.number("speed")?.takeIf { v -> v > 0 } ?: 50.0 }.average()
            val turn by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(((4 - speed * .028) * 1000).toInt(), easing = LinearEasing), RepeatMode.Restart))
            Icon("Fan", Modifier.graphicsLayer { rotationZ = turn }, size = size, thin = 1.35f, color = color)
        }
        x.service == "security" -> { val bad = devices.any { it.state.has("leak") || it.state.has("smoke") || it.state.has("alarm") }; val open = devices.any(SERVICES.getValue("security").active); Icon(if (bad || open) "ShieldAlert" else "ShieldCheck", size = size, thin = 1.35f, color = if (bad) look.bad else if (open) look.lamp else color) }
        x.service != null -> Icon(SERVICES.getValue(x.service).icon, size = size, thin = 1.35f, color = color)
        x.device != null -> Icon(kindIcon(x.device), size = size, thin = 1.35f, color = color)
        x.page != null -> AnyIcon(x.page.icon, size, color, 1.35f)
        else -> {
            val icon = x.group[0].first.icon
            val open = devices.any { it.isOpenGarage || it.state.flag("contact") == false || it.state.flag("locked") == false }
            if (icon == "garage") Drawn("garage$open", listOf("M2.5 21V8.6a2 2 0 0 1 1.1-1.8l7.5-3.6a2 2 0 0 1 1.8 0l7.5 3.6a2 2 0 0 1 1.1 1.8V21", "M6 21V11h12v10") + (if (open) listOf("M6 13.5h12") else listOf("M6 13.5h12M6 16h12M6 18.5h12M6 21h12")), size, if (open) look.lamp else color)
            else if (icon == "entry") Icon(if (devices.any { it.state.has("visitor") }) "BellRing" else if (open) "DoorOpen" else "DoorClosed", size = size, thin = 1.35f, color = if (open || devices.any { it.state.has("visitor") }) look.lamp else color)
            else AnyIcon(icon, size, color, 1.35f)
        }
    }
}

/** Climate shows the temperature instead of an icon. Several thermostats take turns, and the room says whose it is. */
@Composable private fun Climate(list: List<Device>, home: Home, here: Boolean) {
    var turn by remember { mutableIntStateOf(0) }
    LaunchedEffect(list.size) { while (list.size > 1) { delay(4000); turn++ } }
    AnimatedContent(turn % list.size, transitionSpec = { fadeIn(tween(700)) togetherWith fadeOut(tween(500)) }, contentAlignment = Alignment.Center) { n ->
        val d = list.getOrNull(n) ?: list[0]
        val room = home.room(d.roomId)?.name?.takeIf { list.count { it.roomId == d.roomId } == 1 } ?: d.name
        Column(Modifier.widthIn(min = 82.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
            Words(temp(d.state.number("temperature") ?: 0.0, home.fahrenheit), size = 27.sp, tall = 1.1f, color = if (here) look.accent else look.ink)
            Words(if (list.size > 1) room else "Climate", Modifier.widthIn(max = 130.dp), size = 15.sp, lines = 1, align = TextAlign.Center)
        }
    }
}
