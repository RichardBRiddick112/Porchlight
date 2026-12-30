package com.porchlightha.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Density
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.coroutines.CoroutineContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

internal val HOME: String = object {}.javaClass.getResource("/home.json")!!.readText()

/** A home that answers from a file, and writes down what it's asked to do. */
internal class PretendLine(var snapshot: JsonObject = Json.parseToJsonElement(HOME) as JsonObject) : Line {
    val asked = mutableListOf<Pair<String, JsonObject>>()
    override suspend fun ask(name: String, args: JsonObject): JsonElement { if (name == "snapshot") return snapshot; synchronized(asked) { asked += name to args }; return JsonNull }
    override suspend fun listen(onOpen: suspend () -> Unit, onEvent: suspend (JsonObject) -> Unit) { onOpen(); awaitCancellation() }
    override suspend fun picture(path: String) = throw HomeError("No picture")
}

/** Keeps what the screen has to do later for the thread of the test. After a delay it would otherwise go on in a thread of its own, and a screen only takes one. */
private class OneThread : CoroutineDispatcher() {
    private val jobs = ConcurrentLinkedQueue<Runnable>()
    override fun dispatch(context: CoroutineContext, block: Runnable) { jobs += block }
    fun work() { while (true) (jobs.poll() ?: return).run() }
}

/** A screen of a phone that isn't there. */
internal class Screen(val width: Int, val height: Int, text: Float = 1f, density: Float = 2f, content: @Composable () -> Unit) : AutoCloseable {
    private val thread = OneThread()
    val scene = ImageComposeScene((width * density).toInt(), (height * density).toInt(), Density(density, text), thread, content)
    private var now = 0L
    fun wait(ms: Int = 1500) { repeat(ms / 50) { now += 50_000_000L; thread.work(); scene.render(now).close(); thread.work(); Thread.sleep(1) } }
    fun save(name: String) { System.getenv("SHOTS")?.ifEmpty { null }?.let { File(it).mkdirs(); File(it, "$name.png").writeBytes(scene.render(now).encodeToData()!!.bytes) } }
    fun nodes(): List<SemanticsNode> = scene.semanticsOwners.flatMap { it.getAllSemanticsNodes(mergingEnabled = true) }
    fun says(n: SemanticsNode) = (n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }).joinToString(" ")
    fun shows(text: String) = nodes().any { text in says(it) }
    fun tap(text: String) { val n = nodes().filter { text in says(it) && !says(it).endsWith("on or off") && it.config.getOrNull(SemanticsActions.OnClick) != null }; assertTrue(n.isNotEmpty(), "Nothing to tap that says \"$text\""); n.last().config[SemanticsActions.OnClick].action!!(); wait() }
    override fun close() = scene.close()
}

internal val ROOM = Home(Json.parseToJsonElement(HOME) as JsonObject).rooms.first().id

internal fun <T> at(page: String, width: Int = 390, height: Int = 844, text: Float = 1f, night: Boolean = true, line: PretendLine = PretendLine(), test: Screen.(Way, PretendLine, MutableList<String>) -> T): T {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    val store = Store(line, scope); store.start()
    val way = Way(page)
    val web = mutableListOf<String>()
    try { return Screen(width, height, text) { HomeApp(store, way, night) { to, edit -> web += if (edit) "$to (edit)" else to } }.use { it.wait(); it.test(way, line, web) } } finally { scope.cancel() }
}

/** Every page fits on every size of screen, also with large text. Set SHOTS to a folder to look at them. */
abstract class Fits(private val name: String, private val width: Int, private val height: Int) {
    private fun every(text: Float, night: Boolean = true) { for (page in listOf("", "rooms", "rooms/$ROOM", "see/lights", "see/lights/$ROOM", "see/climate", "see/music", "see/security", "scenes")) at(page, width, height, text, night) { _, _, _ ->
        save("$name${if (text > 1) "-large" else ""}${if (night) "" else "-day"}-${page.replace(ROOM, "x").replace('/', '-').ifEmpty { "home" }}")
        for (n in nodes()) { val b = n.boundsInRoot; if (says(n).isNotEmpty() && b.top < height * 2 - 200) assertTrue(b.left >= -1 && b.right <= width * 2 + 1, "\"${says(n)}\" sticks out on $name, page \"$page\": $b") }
    } }
    @Test fun `at night`() = every(1f)
    @Test fun `by day`() = every(1f, night = false)
    @Test fun `with large text`() = every(1.3f)
}
class FoldTest : Fits("fold", 344, 882)
class PhoneTest : Fits("phone", 390, 844)
class OpenFoldTest : Fits("open", 762, 820)
class TabletTest : Fits("tablet", 1280, 800)

class SheetTest {
    @Test fun `a device opens over the page, and does what it's told`() {
        for ((width, height) in listOf(390 to 844, 344 to 882, 1280 to 800)) for ((page, name) in listOf("rooms/$ROOM" to "Corner lamp", "see/climate" to "Thermostat", "rooms/$ROOM" to "Living room TV")) at(page, width, height) { _, _, _ -> tap(name); save("sheet-$width-${name.replace(' ', '-')}") }
        at("rooms/$ROOM") { _, line, _ ->
            tap("Corner lamp"); assertTrue(shows("Brightness")); tap("Close"); assertTrue(!shows("Brightness"))
            nodes().filter { says(it) == "Corner lamp on or off" }.first().config[SemanticsActions.OnClick].action!!(); wait()
            assertEquals("device.command", line.asked.last().first); assertEquals("""{"on":false}""", line.asked.last().second["set"].toString())
        }
    }
    /** The home from the file, with lights that follow the day. 1767229260000 is 1:01 AM in UTC. */
    private fun natural(held: String, asleep: String) = Json.parseToJsonElement(HOME).let { it as JsonObject }.let { h -> JsonObject(h + mapOf(
        "devices" to JsonArray(h.objects("devices").map { if (it.text("name") == "Corner lamp") JsonObject(it + mapOf("state" to args("on" to true, "brightness" to 40, "ct" to 2200), "daylight" to Json.parseToJsonElement("""{"groupId":"g1","held":$held,"untilOff":false,"asleep":${asleep != "null"}}"""))) else it }),
        "naturalLight" to Json.parseToJsonElement("""{"on":true,"groups":[{"id":"g1","name":"Living spaces","asleep":$asleep}]}"""),
        "favorites" to JsonArray(listOf(Json.parseToJsonElement("""{"id":"s1","type":"sleep","groupId":"g1"}""")) + h.objects("favorites")))) }
    @Test fun `a speaker on the Music page opens the page with its music`() = at("see/music") { _, _, web -> tap("Morning Coffee"); assertTrue(web.last().startsWith("play/")) }
    @Test fun `a light says whether it follows the day, and can go back to it`() {
        for (text in listOf(1f, 1.3f)) at("rooms/$ROOM", text = text, line = PretendLine(natural("1767229260000", "null"))) { _, line, _ ->
            tap("Corner lamp"); save("daylight-held-$text"); assertTrue(shows("Set by hand")); assertTrue(shows("Follows the day again at 1:01 AM."))
            tap("Follow again"); wait(); assertEquals("natural.follow", line.asked.last().first)
        }
        at("rooms/$ROOM", line = PretendLine(natural("null", "null"))) { _, _, _ -> tap("Corner lamp"); save("daylight"); assertTrue(shows("Follows the day")); assertTrue(!shows("Follow again")) }
    }
    @Test fun `a favorite puts a group to sleep and wakes it up`() {
        at("", line = PretendLine(natural("null", "null"))) { _, line, _ -> save("sleep-off"); tap("Sleep Living spaces"); wait(); assertEquals("natural.sleep" to args("id" to "g1", "on" to true), line.asked.last()) }
        at("", line = PretendLine(natural("null", "1767229260000"))) { _, line, _ -> save("sleep-on"); assertTrue(shows("until 1:01 AM")); tap("Sleep Living spaces"); wait(); assertEquals("natural.sleep" to args("id" to "g1", "on" to false), line.asked.last()) }
    }
    private fun reminders(alerts: String) = JsonObject((Json.parseToJsonElement(HOME) as JsonObject) + ("reminders" to Json.parseToJsonElement("""{"alerts":$alerts,"due":[
        {"key":"upkeep:air","id":"air","icon":"air","title":"Replace the air filter","text":"Due today","note":"Size 20 × 25 × 1. New ones are in the garage."},{"key":"battery:d","id":null,"icon":"battery","title":"Low battery: Front door","text":"9% left","note":""}]}""")))
    private val water = """[{"key":"leak:d","title":"Water detected: Under the sink","text":"Kitchen, since 3:01 AM"}]"""
    @Test fun `what there is to do is on the front page, and can be done or put off`() {
        for ((width, text) in listOf(390 to 1f, 344 to 1.3f)) at("", width, text = text, line = PretendLine(reminders("[]"))) { _, line, web ->
            save("reminders-home-$width"); tap("2 reminders"); save("reminders-sheet-$width"); assertTrue(shows("9% left") && shows("New ones are in the garage"))
            tap("Done"); assertEquals("reminder.done" to args("id" to "air"), line.asked.last())
            tap("In a week"); assertEquals("reminder.later" to args("key" to "battery:d"), line.asked.last())
            tap("All reminders"); assertEquals("settings/reminders", web.last())
        }
    }
    @Test fun `water is on every page`() {
        for (page in listOf("", "rooms", "see/lights")) at(page, line = PretendLine(reminders(water))) { _, _, _ -> save("water-${page.replace('/', '-')}"); assertTrue(shows("Water detected: Under the sink")) }
        assertEquals("March 9, 2027", dayWords("2027-03-09"))
    }
    @Test fun `scenes for the lights are listed with the lights, but aren't counted as one`() {
        val kitchen = Home(Json.parseToJsonElement(HOME) as JsonObject).rooms.first { it.name == "Kitchen" }.id
        at("see/lights/$kitchen") { _, line, _ ->
            assertTrue(shows("Kitchen scenes") && shows("Counter lights")); assertTrue(!shows("of 2 on")); save("scenes-kitchen")
            tap("Concentrate"); assertEquals("{\"key\":\"s1\"}", line.asked.last().second["set"].toString())
        }
        at("see/lights/none") { _, _, _ -> assertTrue(shows("Gazebo scenes")); assertTrue(!shows("Not responding")); save("scenes-loose") }
        at("see/plugs") { _, _, _ -> assertTrue(shows("Coffee maker")); assertTrue(!shows("Kitchen scenes")) }
    }
    @Test fun `the side bar has what doesn't fit at the top, and a phone that's open doesn't need it`() {
        for ((width, text) in listOf(384 to 1.3f, 344 to 1.3f)) at("rooms", width, text = text) { way, _, web ->
            assertTrue(!shows("Automations")); save("side-closed-$width"); tap("Menu"); save("side-$width"); assertTrue(shows("How your home works"))
            tap("Close"); assertTrue(!shows("How your home works")); tap("Menu"); tap("Scenes"); assertEquals("scenes", way.page)
            tap("Menu"); save("side-here-$width"); tap("Settings"); assertEquals("settings", web.last())
        }
        at("rooms", 762, text = 1.3f) { _, _, _ -> save("side-open-fold"); assertTrue(!shows("Menu") && shows("Automations") && shows("Settings")) }
    }
    @Test fun `music, the lights and the others have the whole screen`() {
        for ((width, text) in listOf(384 to 1f, 384 to 1.3f, 762 to 1f)) at("see/music", width, text = text) { way, _, _ ->
            save("full-music-$width-$text"); assertTrue(!shows("Menu") && !shows("Settings") && !shows("Apple TV")); tap("Back"); assertEquals("", way.page); assertTrue(shows("Apple TV"))
            way.go("see/lights"); wait(); save("full-lights-$width-$text"); assertTrue(!shows("Apple TV")); way.go("see/lights/$ROOM"); wait(); assertTrue(!shows("Apple TV")); tap("Back"); assertEquals("see/lights", way.page)
            way.go("see/security"); wait(); save("full-security-$width-$text")
        }
    }
    @Test fun `the button to talk moves to the top when the bar at the bottom is hidden`() {
        val home = JsonObject((Json.parseToJsonElement(HOME) as JsonObject) + ("voice" to Json.parseToJsonElement("{}")))
        for (text in listOf(1f, 1.3f)) for (page in listOf("music", "lights", "lights/$ROOM", "climate")) at("see/$page", 384, text = text, line = PretendLine(home)) { _, _, _ -> save("voice-${page.take(8).replace('/', '-')}-$text"); assertTrue(shows("Talk to your home")) }
    }
    @Test fun `security is a page of the app until it has a camera, and one camera always opens on the web`() {
        fun home(camera: String) = Home(Json.parseToJsonElement("""{"devices":[{"id":"l","kind":"lock"}$camera]}""") as JsonObject)
        val without = home(""); val shown = home(""",{"id":"c","kind":"camera"}"""); val left = home(""",{"id":"c","kind":"camera","offSecurity":true}""")
        assertEquals(listOf(true, false, true), listOf(without, shown, left).map { isNative("see/security", it) })
        assertEquals(false, isNative("see/security/c", left))
        val onlyCamera = Home(Json.parseToJsonElement("""{"devices":[{"id":"c","kind":"camera","offSecurity":true}]}""") as JsonObject)
        assertTrue(barItems(onlyCamera, emptyList()).none { it.service == "security" })
    }
    @Test fun `every address leads to a page here or on the web`() = at("") { way, _, web ->
        tap("Rooms"); assertEquals("rooms", way.page); tap("Kitchen"); assertTrue(way.page.startsWith("rooms/")); tap("Back"); assertEquals("rooms", way.page)
        tap("Menu"); save("side"); tap("Automations"); assertTrue(!shows("What happens by itself")); assertEquals("rooms", way.page); assertEquals(listOf("automations"), web.take(1))
        way.go(""); wait(); tap("Edit"); assertEquals(" (edit)", web.last())
        tap("Apple TV"); wait(); save("which-room"); assertTrue(shows("Which room?"))
    }
}
