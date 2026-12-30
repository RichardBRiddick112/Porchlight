package com.porchlightha.screens

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.abs
import kotlin.math.roundToInt

// Turns states into the plain sentences people read. The same words as web/src/words.js, page-choices.js and values.js: change them together.

fun count(n: Int, one: String) = "$n ${if (n == 1) one else "${one}s"}"
fun String.capital() = replaceFirstChar { it.uppercase() }
fun listed(items: List<String>) = if (items.size < 2) items.joinToString("") else "${items.dropLast(1).joinToString(", ")} and ${items.last()}"

fun toUnit(c: Double, f: Boolean) = if (f) c * 9 / 5 + 32 else c
fun fromUnit(v: Double, f: Boolean) = if (f) (v - 32) * 5 / 9 else v
/** "72°", and half degrees where people use Celsius. */
fun temp(c: Double, f: Boolean): String { val v = toUnit(c, f); return if (f) "${v.roundToInt()}°" else "${tidy((v * 2).roundToInt() / 2.0)}°" }
private fun tidy(v: Double) = if (v == v.toLong().toDouble()) v.toLong().toString() else v.toString()
fun withUnit(v: String, unit: String?) = "$v${if (!unit.isNullOrEmpty() && unit[0] !in "%°") " " else ""}${unit.orEmpty()}"
private fun percent(v: Double) = "${v.roundToInt()}%"
internal fun plain(v: Any?): String = when (v) { is JsonPrimitive -> if (v.isString) v.content else v.doubleOrNull?.let(::tidy) ?: v.contentOrNull.orEmpty(); else -> "" }

/** What a thermostat is set to: one temperature, or two when it both heats and cools. */
fun aim(d: Device, f: Boolean): String {
    val (heat, cool) = d.state.number("heatTo") to d.state.number("coolTo")
    if (d.can("range") && d.state.text("mode") == "auto" && heat != null && cool != null) return "${temp(heat, f).dropLast(1)}–${temp(cool, f)}"
    return d.state.number("target")?.let { temp(it, f) }.orEmpty()
}

/** "Watch Apple TV" becomes "Apple TV", and "Listen to music" becomes "music". */
fun shortActivity(name: String) = name.replace(Regex("^(watch|play|listen to|see)( an?| the)? (?=\\S)", RegexOption.IGNORE_CASE), "")

private val SEEN = listOf("tamper" to "Covered or moved", "visitor" to "Someone rang", "person" to "Sees a person", "vehicle" to "Sees a vehicle", "animal" to "Sees an animal", "area" to "Something in the area", "line" to "Line crossed", "motion" to "Movement now")
private val CLEANING = mapOf("cleaning" to "Cleaning", "paused" to "Paused", "returning" to "Going back to its dock", "docked" to "On its dock", "stopped" to "Stopped", "stuck" to "Needs help")

/** What happened to a wireless button just now. */
private val PRESSED = mapOf("single" to "Pressed", "double" to "Pressed twice", "long" to "Held")

/** One short line about how a device is doing. */
fun status(d: Device, home: Home): String {
    val s = d.state
    val f = home.fahrenheit
    if (!d.online) return "Not responding"
    if (d.kind == "sensor") {
        fun say(key: String, yes: String, no: String) = if (key in s) (if (s.has(key)) yes else no) else null
        return listOfNotNull(
            say("motion", "Movement now", "No movement"), say("contact", "Closed", "Open"), say("leak", "Water detected", "Dry"), say("smoke", "Smoke detected", "All clear"),
            say("outage", "Power is out", "Power is on"), if ("press" in s) PRESSED[s.text("press")] ?: "Ready" else null, s.number("temperature")?.let { temp(it, f) }, s.number("humidity")?.let { "${percent(it)} humidity" }, s.number("power")?.let { "${it.roundToInt()} W" },
            if (s.knows("value")) withUnit(plain(s["value"]), d.meta.text("unit")) else null, s.text("airQuality")?.ifEmpty { null }?.let { "Air: ${it.lowercase()}" }, s.text("text")?.ifEmpty { null },
        ).joinToString(", ").ifEmpty { "Waiting for a reading" }
    }
    val position = s.number("position")
    return when {
        d.isCamera -> SEEN.find { s.has(it.first) }?.second ?: "Live"
        d.kind == "lock" -> when (s.flag("locked")) { null -> "Waiting for a reading"; true -> "Locked"; false -> "Unlocked" }
        d.kind == "cover" || (d.isGarage && position != null) -> when (position) { null -> "Ready"; 0.0 -> "Closed"; 100.0 -> "Open"; else -> "${percent(position)} open" }
        d.kind == "vacuum" -> { val now = s.text("cleaning"); listOfNotNull(CLEANING[now] ?: "Ready", s.text("text")?.takeIf { it.isNotEmpty() && (now == "cleaning" || now == "stuck") }).joinToString(", ") }
        d.kind == "climate" -> s.number("temperature")?.let { "${temp(it, f)} now${s.text("note")?.ifEmpty { null }?.let { n -> ", $n" }.orEmpty()}" } ?: s.text("mode") ?: "Ready"
        d.kind in listOf("tv", "media", "receiver") -> when {
            d.can("on") && !s.has("on") -> "Off"
            s.has("title") -> listOfNotNull(s.text("title"), s.text("artist")?.ifEmpty { null }).joinToString(", ")
            else -> d.sources.find { it.id == s.text("source") }?.name ?: s.text("app")?.ifEmpty { null } ?: mapOf("playing" to "Playing", "paused" to "Paused")[s.text("playback")] ?: if (d.can("on")) "On" else if (d.meta.has("assumed")) "Ready" else "Not playing"
        }
        "alarm" in s -> if (s.has("alarm")) "Alarm is going off" else s.text("text")?.ifEmpty { null } ?: d.keys.find { it.id in s.texts("active") }?.name ?: "Ready"
        d.kind == "switch" && !d.can("on") && d.meta.knows("extraKeys") -> if (s.knows("value")) withUnit(plain(s["value"]), d.meta.text("unit")) else d.keys.find { it.id in s.texts("active") }?.name ?: "Ready"
        !s.has("on") -> "Off"
        d.kind == "light" && s.has("brightness") && d.can("brightness") -> "On, ${percent(s.number("brightness")!!)}"
        d.kind == "fan" && s.has("speed") && d.can("speed") -> nearestStep(s.number("speed")!!, d.speeds).name.let { if (it.toIntOrNull() == null) it else "Speed $it" }
        (s.number("power") ?: 0.0) > 1 -> "On, using ${s.number("power")!!.roundToInt()} W"
        else -> "On"
    }
}

class Step(val name: String, val value: Int)
val Device.speeds get() = meta.number("speeds")?.toInt()
fun speedSteps(speeds: Int?): List<Step> {
    val n = speeds?.takeIf { it in 2..6 } ?: 3
    val names = when (n) { 2 -> listOf("Low", "High"); 3 -> listOf("Low", "Medium", "High"); 4 -> listOf("Low", "Medium", "High", "Max"); else -> (1..n).map { "$it" } }
    return names.mapIndexed { i, name -> Step(name, ((i + 1) * 100.0 / n).roundToInt()) }
}
fun nearestStep(value: Double, speeds: Int?) = speedSteps(speeds).minBy { abs(it.value - value) }

fun colorName(h: Double, s: Double) = if (s < 12) "White" else listOf(15 to "Red", 40 to "Orange", 68 to "Yellow", 160 to "Green", 190 to "Teal", 220 to "Sky blue", 250 to "Blue", 290 to "Purple", 340 to "Pink", 361 to "Red").first { h < it.first }.second

/** A heading for devices that aren't in any room. */
fun looseName(home: Home, loose: List<Device>): String {
    val connections = home.json.objects("connections").associateBy { it.text("id") }
    fun shared(d: Device) = d.json.has("shared") || (d.roomId == null && connections[d.json.text("connId")]?.has("shared") == true)
    if (loose.isEmpty() || !loose.all(::shared)) return Room.LOOSE.name
    val zones = home.json.objects("equipmentZones").associate { it.text("id") to it.text("name") }
    val places = loose.map { d -> zones[if (d.json.has("shared")) d.json.text("zoneId") else connections[d.json.text("connId")]?.text("zoneId")] ?: if (d.json.knows("rooms")) "Shared by some rooms" else "Shared by all rooms" }.toSet()
    return places.singleOrNull() ?: "Shared equipment"
}

// ---- the home page -----------------------------------------------------------

class Headline(val text: String, val busy: Boolean, val urgent: List<String>)
/** What's playing in one plain sentence, and anything urgent on its own. */
private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
/** "2027-03-29" as March 29, 2027. */
fun dayWords(day: String): String { val (year, month, date) = day.split('-').mapNotNull { it.toIntOrNull() }.takeIf { it.size == 3 && it[1] in 1..12 } ?: return day; return "${MONTHS[month - 1]} $date, $year" }

fun headline(home: Home): Headline {
    val live = home.visible.filter { it.online }
    val urgent = home.alerts?.map { "${it.title}\n${it.text}" } ?: live.filter { it.state.has("leak") || it.state.has("smoke") }.map { "${if (it.state.has("smoke")) "Smoke" else "Water"} detected: ${it.name}" }.plus(
        live.filter { it.state.has("outage") }.map { "The power is out, and ${it.name} runs on its battery" })
    val activities = home.rooms.mapNotNull { r -> home.activities.find { it.id == home.current[r.id] } }
    val used = activities.flatMap { it.deviceIds + listOfNotNull(it.volumeId) }.toSet()
    val on = (activities.map { shortActivity(it.name) } + listOfNotNull("music".takeIf { live.any { it.isOn && it.isMusic && it.id !in used } }, "TV".takeIf { live.any { it.isOn && it.isScreen && it.id !in used } })).distinct()
    return Headline(if (on.isEmpty()) "Nothing is playing" else "${listed(on)} ${if (on.size > 1) "are" else "is"} on".capital(), on.isNotEmpty(), urgent)
}

fun lightLine(devices: List<Device>): String {
    val lights = devices.filter { it.listedAs == "light" }
    if (lights.isEmpty() && devices.any { it.online }) return "Scenes"
    val on = lights.count { it.online && it.isOn }
    return when { lights.none { it.online } -> "Not responding"; on == 0 -> "All off"; on < lights.size -> "$on of ${lights.size} on"; on == 1 -> "On"; on == 2 -> "Both on"; else -> "All $on on" }
}

fun roomLine(home: Home, devices: List<Device>): String {
    val lights = devices.filter { it.listedAs == "light" && it.online }
    val warm = devices.firstNotNullOfOrNull { it.state.number("temperature") }
    val others = devices.filter { it.listedAs in listOf("tv", "receiver", "media", "fan") && it.online && it.isOn }.map { it.name }
    val bits = listOfNotNull(if (lights.isEmpty()) null else lights.count { it.isOn }.let { if (it > 0) "${count(it, "light")} on" else "Lights off" }, warm?.let { temp(it, home.fahrenheit) }) + others.take(2)
    return bits.joinToString(", ").ifEmpty { if (devices.isEmpty()) "Nothing to show" else count(devices.size, "device") }
}

// ---- readings and lines of text on favorites -----------------------------------

private val PLAIN = setOf("temperature", "motion", "contact", "person", "leak", "smoke", "outage", "value", "text")
private val YES = mapOf(
    "motion" to Triple("Movement", "Movement", "No movement"), "person" to Triple("Whether it sees a person", "A person", "Nobody"), "vehicle" to Triple("Whether it sees a vehicle", "A vehicle", "No vehicle"),
    "animal" to Triple("Whether it sees an animal", "An animal", "No animal"), "visitor" to Triple("Whether someone rings", "Someone rang", "Nobody"), "line" to Triple("Whether something crosses the line", "Line crossed", "All quiet"),
    "area" to Triple("Whether something is in the area", "Something there", "All quiet"), "tamper" to Triple("Whether it’s covered or moved", "Covered or moved", "All good"), "contact" to Triple("Open or closed", "Closed", "Open"),
    "leak" to Triple("Water", "Water detected", "Dry"), "smoke" to Triple("Smoke", "Smoke detected", "All clear"), "outage" to Triple("Whether the power is out", "Power is out", "Power is on"), "alarm" to Triple("Whether the alarm is going off", "Alarm is going off", "All quiet"),
)
private fun readingOf(d: Device, key: String, home: Home): String = YES[key]?.let { if (d.state.has(key)) it.second else it.third } ?: when (key) {
    "temperature" -> temp(d.state.number(key) ?: 0.0, home.fahrenheit)
    "humidity", "battery" -> percent(d.state.number(key) ?: 0.0)
    "power" -> "${(d.state.number(key) ?: 0.0).roundToInt()} W"
    "value" -> withUnit(plain(d.state[key]), d.meta.text("unit"))
    else -> plain(d.state[key])
}
class Reading(val value: String, val name: String, val alarm: Boolean)
fun reading(d: Device, key: String, home: Home): Reading {
    val name = YES[key]?.first ?: mapOf("temperature" to "Temperature", "humidity" to "Humidity", "power" to "Power use", "battery" to "Battery", "text" to "What it says")[key] ?: "Reading"
    return Reading(if (!d.online) "Not responding" else if (!d.state.knows(key)) "No reading yet" else readingOf(d, key, home), if (key in PLAIN) d.name else "${d.name}, ${name.lowercase()}", d.online && key in listOf("leak", "smoke", "outage", "visitor", "alarm") && d.state.has(key))
}

private fun valueOf(d: Device?, key: String, home: Home): String {
    if (d == null) return ""
    if (!d.online) return if (key == "status") "Not responding" else ""
    val s = d.state
    val awake = s.flag("on") != false
    return when (key) {
        "status" -> status(d, home)
        "source" -> if (awake) d.sources.find { it.id == s.text("source") }?.name.orEmpty() else ""
        "soundMode" -> if (awake) s.text(key).orEmpty() else ""
        "volume" -> if (s.has("muted")) "Muted" else s.number(key)?.let { if (d.meta.has("maxVolume")) "${it.roundToInt()}" else percent(it) }.orEmpty()
        "playback" -> mapOf("playing" to "Playing", "paused" to "Paused", "idle" to "Stopped")[s.text(key)].orEmpty()
        "on" -> if (d.isOn) "On" else "Off"
        "brightness" -> if (d.isOn && s.knows(key)) percent(s.number(key) ?: 0.0) else "Off"
        "speed" -> if (d.isOn && s.has(key)) nearestStep(s.number(key)!!, d.speeds).name else "Off"
        "target" -> s.number(key)?.let { temp(it, home.fahrenheit) } ?: s.number("heatTo")?.let { h -> s.number("coolTo")?.let { "${temp(h, home.fahrenheit)} to ${temp(it, home.fahrenheit)}" } }.orEmpty()
        "mode" -> s.text(key).orEmpty().replace('_', ' ').capital()
        "active" -> s.texts(key).mapNotNull { id -> d.keys.find { it.id == id }?.name }.joinToString(", ")
        "cleaning" -> CLEANING[s.text(key)].orEmpty()
        "position" -> s.number(key)?.let(::percent).orEmpty()
        else -> if (s.knows(key)) readingOf(d, key, home) else ""
    }
}

/** A line that mixes someone's own words with values that keep themselves up to date. When no value has anything to say, neither has the line. */
fun say(item: JsonObject, home: Home): String {
    var live = 0
    var said = 0
    val text = item.list("text").joinToString("") { p ->
        if (p is JsonObject) { live++; valueOf(home.device(p.text("deviceId")), p.text("key").orEmpty(), home).also { if (it.isNotEmpty()) said++ } } else plain(p)
    }
    return if (live > 0 && said == 0) "" else text.trim()
}
