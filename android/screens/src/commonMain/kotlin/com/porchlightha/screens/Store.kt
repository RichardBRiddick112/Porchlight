package com.porchlightha.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** What a home answers when something can't be done, in a sentence for people. */
class HomeError(message: String, val code: String = "") : Exception(message)

/**
 * The way to a home. How it gets there, over the Wi-Fi or from far away, is up to the phone's part of the app; the screens don't notice.
 * Everything fails with a [HomeError].
 */
interface Line {
    /** One of the home's commands: server/core/api.js. */
    suspend fun ask(name: String, args: JsonObject = JsonObject(emptyMap())): JsonElement
    /** News from the home as it happens. Returns or fails when the connection is gone. */
    suspend fun listen(onOpen: suspend () -> Unit, onEvent: suspend (JsonObject) -> Unit)
    /** A picture, such as "/photo.jpg?v=1". */
    suspend fun picture(path: String): ByteArray
}

fun args(vararg pairs: Pair<String, Any?>): JsonObject = JsonObject(pairs.associate { (k, v) -> k to json(v) })
private fun json(v: Any?): JsonElement = when (v) { null -> kotlinx.serialization.json.JsonNull; is JsonElement -> v; is Boolean -> JsonPrimitive(v); is Number -> JsonPrimitive(v); is List<*> -> JsonArray(v.map(::json)); else -> JsonPrimitive(v.toString()) }

class Toast(val id: Int, val text: String, val bad: Boolean)

/** Everything the screens know about the home, and all they can do with it. The same as web/src/client.js. */
class Store(private val line: Line, private val scope: CoroutineScope, private val onSignedOut: () -> Unit = {}, saved: String? = null, private val keep: (String) -> Unit = {}, recent: List<String> = emptyList(), private val keepRecent: (List<String>) -> Unit = {}) {
    var home by mutableStateOf(saved?.let { runCatching { Home(Json.parseToJsonElement(it) as JsonObject) }.getOrNull() })
        private set
    var connected by mutableStateOf(true)
        private set
    /** Why it isn't connected, if there's something to say about it. */
    var why by mutableStateOf("")
        private set
    /** False while the screen only shows how things were the last time. */
    var isFresh by mutableStateOf(false)
        private set
    val toasts = mutableStateListOf<Toast>()
    /** What was used last on this phone, newest first. */
    var recent by mutableStateOf(recent)
        private set
    private var count = 0
    private var job: Job? = null

    fun start() {
        job?.cancel()
        job = scope.launch {
            launch { while (true) { delay(5 * 60_000L); refresh() } } // the sky and "dark outside" drift with time
            while (true) {
                val worked = runCatching { line.listen({ connected = true; why = ""; refresh() }) { onEvent(it) } }
                worked.exceptionOrNull()?.let { if (it is kotlinx.coroutines.CancellationException) throw it }
                why = (worked.exceptionOrNull() as? HomeError)?.message.orEmpty()
                connected = false
                delay(2500)
                // Being signed out looks the same as being out of reach, so ask.
                val hello = runCatching { line.ask("hello") as JsonObject }.getOrNull()
                if (hello != null && !hello.has("user")) onSignedOut()
            }
        }
    }
    fun stop() { job?.cancel(); job = null }

    private suspend fun onEvent(event: JsonObject) {
        when (event.text("type")) {
            "data" -> refresh()
            "state" -> home = home?.withState(event.text("id").orEmpty(), event.child("state") ?: return, event.flag("online") ?: true)
        }
    }

    suspend fun refresh() {
        try { val now = line.ask("snapshot") as JsonObject; val old = home; val new = Home(now); home = new; isFresh = true; news(old, new); keep(now.toString()) }
        catch (e: HomeError) { if (e.code == "sign-in") onSignedOut() else if (e.code != "network") tell(e.message!!, bad = true) }
    }

    /** Water or smoke that a sensor found just now also pops up over whatever is open. */
    private fun news(old: Home?, new: Home) { val known = old?.alerts?.map { it.key } ?: return; for (a in new.alerts.orEmpty()) if (a.key !in known) tell(a.title, bad = true) }

    fun tell(text: String, bad: Boolean = false) {
        val t = Toast(++count, text, bad)
        toasts.removeAll { it.text == text }
        toasts.add(t)
        while (toasts.size > 3) toasts.removeAt(0)
        scope.launch { delay(if (bad) 7000 else 3500); toasts.remove(t) }
    }

    /** Runs a command and tells the person if it didn't work. */
    suspend fun attempt(name: String, args: JsonObject, done: String = ""): JsonElement? = try {
        val result = line.ask(name, args)
        if (done.isNotEmpty()) { toasts.removeAll { it.bad }; tell(done) }
        result
    } catch (e: HomeError) { if (e.code == "sign-in") onSignedOut() else tell(e.message!!, bad = true); null }

    fun command(d: Device, vararg set: Pair<String, Any?>) { scope.launch { attempt("device.command", args("id" to d.id, "set" to args(*set))) } }
    fun group(vararg what: Pair<String, Any?>) { scope.launch { failed(attempt("group.command", args(*what)))?.let { tell("Couldn't reach $it.", bad = true) } } }
    fun run(scene: Scene) { scope.launch { val r = attempt("scene.run", args("id" to scene.id)) ?: return@launch; val lost = failed(r); if (lost != null) tell("${scene.name} is on, but $lost didn't respond.", bad = true) else tell("${scene.name} is on") } }
    fun press(page: String, id: String) { scope.launch { attempt("page.press", args("page" to page, "id" to id)) } }
    fun followAgain(d: Device) { scope.launch { attempt("natural.follow", args("id" to d.id)) } }
    fun sleep(group: LightGroup, on: Boolean) { scope.launch { attempt("natural.sleep", args("id" to group.id, "on" to on)) } }
    fun done(r: Due) { scope.launch { val next = (attempt("reminder.done", args("id" to r.id)) as? JsonObject)?.text("due") ?: return@launch; tell("Done. The next time is ${dayWords(next)}.") } }
    fun later(r: Due) { scope.launch { attempt("reminder.later", args("key" to r.key), "You’ll see it again in a week") } }
    fun stopRoom(roomId: String) { scope.launch { attempt("activity.stop", args("roomId" to roomId)) } }
    private fun failed(r: JsonElement?) = (r as? JsonObject)?.texts("failed")?.takeIf { it.isNotEmpty() }?.joinToString(", ")

    /** Switches an activity on, if it isn't. @returns the page that belongs to it */
    fun open(a: ActivityInfo): String {
        val h = home ?: return ""
        used("activity:${a.id}")
        val own = h.isSubsystem(a)
        if (if (own) a.steps.isNotEmpty() else h.current[a.roomId] != a.id) scope.launch { attempt("activity.start", args("id" to a.id)) }
        return if (own) "watch/${a.id}" else "zone/${a.roomId}"
    }

    fun used(key: String) { if (recent.firstOrNull() == key) return; recent = (listOf(key) + (recent - key)).take(40); keepRecent(recent) }

    private val pictures = HashMap<String, Any?>()
    /** Pictures never change under the same address, so each is fetched once. */
    suspend fun <T : Any> picture(path: String, read: (ByteArray) -> T): T? {
        @Suppress("UNCHECKED_CAST") (pictures[path] as T?)?.let { return it }
        return runCatching { read(line.picture(path)) }.getOrNull()?.also { pictures[path] = it }
    }
    suspend fun icon(id: String): ByteArray? = try { ((line.ask("icon.get", args("id" to id)) as? JsonObject)?.text("image"))?.substringAfter("base64,", "")?.takeIf { it.isNotEmpty() }?.let { kotlin.io.encoding.Base64.decode(it) } } catch (e: Exception) { null }
}
