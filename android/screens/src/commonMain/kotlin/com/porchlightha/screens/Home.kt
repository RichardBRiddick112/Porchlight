package com.porchlightha.screens

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

// What the home sends, as it is: `snapshot` in server/core/api.js. Every brand can report things of its own, so states stay loose
// and nothing here fails on something new or missing.

internal fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
internal fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
internal fun JsonObject.flag(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
internal fun JsonObject.child(key: String): JsonObject? = this[key] as? JsonObject
internal fun JsonObject.list(key: String): List<JsonElement> = (this[key] as? JsonArray).orEmpty()
internal fun JsonObject.objects(key: String): List<JsonObject> = list(key).filterIsInstance<JsonObject>()
internal fun JsonObject.texts(key: String): List<String> = list(key).mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
/** Like JavaScript: something that's there, and isn't false, 0 or empty. */
internal fun JsonObject.has(key: String): Boolean = when (val v = this[key]) { null, JsonNull -> false; is JsonPrimitive -> if (v.isString) v.content.isNotEmpty() else v.booleanOrNull ?: (v.doubleOrNull != 0.0); else -> true }
/** Whether it says anything about this at all. */
internal fun JsonObject.knows(key: String): Boolean = this[key].let { it != null && it !is JsonNull }

data class Named(val id: String, val name: String, val group: String? = null)

class Device(val json: JsonObject) {
    val id = json.text("id").orEmpty()
    val name = json.text("name").orEmpty()
    val roomId = json.text("roomId")
    val kind = json.text("kind").orEmpty()
    val caps = json.texts("caps").toSet()
    val meta = json.child("meta") ?: JsonObject(emptyMap())
    val state = json.child("state") ?: JsonObject(emptyMap())
    val online = json.flag("online") ?: false
    val hidden = json.has("hidden")
    val offRoom = json.has("offRoom")
    val inBar = json.has("inBar")
    /** A camera that the owner left out of the Security page. */
    val offSecurity = json.has("offSecurity")
    val section = json.text("section")
    val order = json.number("order") ?: 0.0
    val sensor = json.text("sensor")
    val model = json.text("model").orEmpty()
    val keys: List<Named> = meta.objects("extraKeys").map { Named(it.text("id").orEmpty(), it.text("name").orEmpty(), it.text("group")) }
    val sources: List<Named> = meta.objects("sources").map { Named(it.text("id").orEmpty(), it.text("name").orEmpty()) }

    /** How a light follows the day, or null when it doesn't: server/core/natural-light.js. */
    val daylight = json.child("daylight")

    fun can(cap: String) = cap in caps
    fun with(state: JsonObject, online: Boolean) = Device(JsonObject(json + mapOf("state" to state, "online" to JsonPrimitive(online))))
}

class Room(json: JsonObject) {
    val id = json.text("id").orEmpty()
    val name = json.text("name").orEmpty()
    val icon = json.text("icon").orEmpty()
    val rows: List<String>? = if (json.knows("rows")) json.texts("rows") else null
    companion object { val LOOSE = Room(JsonObject(mapOf("id" to JsonPrimitive("none"), "name" to JsonPrimitive("Not in a room yet"), "icon" to JsonPrimitive("home")))) }
}

class ActivityInfo(json: JsonObject) {
    val id = json.text("id").orEmpty()
    val name = json.text("name").orEmpty()
    val icon = json.text("icon").orEmpty()
    val roomId = json.text("roomId").orEmpty()
    val deviceIds = json.texts("deviceIds")
    val volumeId = json.text("volumeId")
    val controlId = json.text("controlId")
    val subsystem = json.has("subsystem")
    val steps = json.objects("steps")
}

class Scene(json: JsonObject) {
    val id = json.text("id").orEmpty()
    val name = json.text("name").orEmpty()
    val icon = json.text("icon").orEmpty()
    val items = json.objects("items")
    val opensDoors = json.has("opensDoors")
}

/** Lights that follow the day together. [asleep] is until when they're dim and warm, or null. */
class LightGroup(json: JsonObject) { val id = json.text("id").orEmpty(); val name = json.text("name").orEmpty(); val asleep = json.number("asleep")?.toLong() }

/** What a sensor says right now, such as water under the sink: server/core/reminders.js. */
class Alert(json: JsonObject) { val key = json.text("key").orEmpty(); val title = json.text("title").orEmpty(); val text = json.text("text").orEmpty() }
/** Something to do in the home. Without an [id] it goes away by itself, such as a low battery. */
class Due(json: JsonObject) { val key = json.text("key").orEmpty(); val id = json.text("id"); val icon = json.text("icon").orEmpty(); val title = json.text("title").orEmpty(); val text = json.text("text").orEmpty(); val note = json.text("note").orEmpty() }

class CustomPage(json: JsonObject) { val id = json.text("id").orEmpty(); val name = json.text("name").orEmpty(); val icon = json.text("icon").orEmpty() }

class Home(val json: JsonObject) {
    private val about = json.child("home") ?: JsonObject(emptyMap())
    val name = about.text("name").orEmpty()
    val fahrenheit = about.text("units") == "F"
    val clock24 = about.text("clock") == "24"
    val tz = about.text("tz")?.ifEmpty { null } ?: "UTC"
    /** Goes up with every new photo of the house. 0 is the picture that comes with the app. */
    val photo = about.number("photo")?.toLong() ?: 0L
    val rowOrder = if (about.knows("rows")) about.texts("rows") else null
    val barOrder = about.child("bar")?.texts("order").orEmpty()
    val recentFirst = about.child("bar")?.has("recent") ?: false
    val isOwner = json.child("user")?.text("role") == "owner"
    val rooms = json.objects("rooms").map(::Room)
    val devices = json.objects("devices").map(::Device)
    val activities = json.objects("activities").map(::ActivityInfo)
    val scenes = json.objects("scenes").map(::Scene)
    val customPages = json.objects("customPages").map(::CustomPage)
    val lightGroups = json.child("naturalLight")?.objects("groups").orEmpty().map(::LightGroup)
    /** Null for a home that doesn't have reminders yet. */
    val alerts: List<Alert>? = json.child("reminders")?.objects("alerts")?.map(::Alert)
    val due = json.child("reminders")?.objects("due").orEmpty().map(::Due)
    val current: Map<String, String> = json.child("current")?.let { c -> c.keys.mapNotNull { k -> c.text(k)?.let { k to it } }.toMap() }.orEmpty()
    val favorites = json.objects("favorites")
    val mine = json.child("pages")?.objects("home").orEmpty()
    val otherHomes = json.objects("homes").map { Named(it.text("id").orEmpty(), it.text("name").orEmpty()) }
    val hasVoice = json.has("voice")
    val problem = json.text("problem").orEmpty()
    val weather = json.child("weather")
    val setupDone = json.has("setupDone")
    val isDark = json.has("dark")

    /** Everything that isn't hidden, in the order the household likes. */
    val visible: List<Device> = devices.filter { !it.hidden }.sortedWith(compareBy<Device> { KINDS.indexOf(it.listedAs) }.thenByDescending { KINDS.indexOf(it.kind) }.thenBy { it.order })

    fun device(id: String?) = devices.find { it.id == id }
    fun room(id: String?) = rooms.find { it.id == id }
    fun withState(id: String, state: JsonObject, online: Boolean): Home = Home(JsonObject(json + ("devices" to JsonArray(json.objects("devices").map { if (it.text("id") == id) JsonObject(it + mapOf("state" to state, "online" to JsonPrimitive(online))) else it }))))

    private companion object { val KINDS = listOf("light", "scenes", "fan", "switch", "tv", "receiver", "media", "climate", "cover", "garage", "lock", "vacuum", "camera", "sensor") }
}

// ---- what a device is -------------------------------------------------------

val Device.isGarage get() = meta.has("garage") || (kind == "cover" && section == "garage")
/** The light on a ceiling fan can sit with the fans instead of the lights. Scenes made for the lights are next to them, but aren't lights. */
val Device.listedAs get() = if (isGarage) "garage" else if (isScenes) "scenes" else if (kind == "light" && section == "fans") "fan" else kind
val Device.isOn get() = when { kind == "vacuum" -> state.text("cleaning") == "cleaning"; kind == "media" && !can("on") -> state.text("playback") == "playing"; else -> state.has("on") }
val Device.isScenes get() = meta.has("scenes")
val Device.isBox get() = meta.has("box")
val Device.isMusic get() = kind == "media" && !isBox
val Device.isScreen get() = kind == "tv" || kind == "receiver" || isBox
val Device.isCamera get() = kind == "camera"
val Device.isSafety get() = kind == "lock" || isGarage || (!isCamera && listOf("contact", "leak", "smoke", "motion", "alarm").any { it in state })
val Device.isOpenGarage get() = isGarage && (state.number("position") ?: 0.0) > 0
/** A garage door that nothing can tell about. */
val Device.isUnseen get() = isGarage && state.number("position") == null
val Device.alarms get() = state.has("leak") || state.has("smoke") || state.has("outage") || state.has("alarm")
fun Device.canPress(vararg keys: String) = can("keys") && (!meta.knows("keys") || keys.any { it in meta.texts("keys") })

/** A doorbell that someone pressed just now. */
val Home.someoneAtTheDoor get() = devices.any { it.isCamera && it.meta.has("doorbell") && it.state.has("visitor") }

/** Whether an activity is a page about something the house has, which doesn't change what's on in the room. */
fun Home.isSubsystem(a: ActivityInfo): Boolean {
    val ds = a.deviceIds.map { device(it) }
    return a.subsystem || (ds.any { it != null && (it.isCamera || it.isGarage) } && ds.all { it != null && (it.isCamera || it.kind == "sensor" || it.isGarage) })
}
