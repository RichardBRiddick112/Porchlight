package com.porchlightha.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The pages that are native. Every other address opens the home's own web page, which looks the same. */
fun isNative(page: String, home: Home): Boolean {
    val p = page.split('/')
    return when (p[0]) {
        "" -> true
        "rooms" -> true
        "scenes" -> true
        // Live cameras are still on the web page. An address with a camera in it opens that one.
        "see" -> p.getOrNull(1) in SERVICES && !(p[1] == "security" && (p.size > 2 || home.visible.any { it.isCamera && !it.offSecurity }))
        else -> false
    }
}

@Composable private fun Page(content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = edge).padding(top = 8.dp, bottom = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Column(Modifier.widthIn(max = 1200.dp).fillMaxWidth(), content = content)
}

// ---- home ----------------------------------------------------------------------

@Composable fun HomePage() {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    val sheets = LocalSheets.current
    val line = headline(home)
    val items = home.favorites.map { "home:all" to it } + home.mine.map { "home" to it }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 840.dp
        // Everything sits at the bottom, in reach of a thumb. With more favorites than fit, it all scrolls over the picture.
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = edge).padding(bottom = 14.dp)) {
            Spacer(Modifier.weight(1f).heightIn(min = if (items.isEmpty()) 0.dp else 90.dp))
            Row(Modifier.tap("Your homes") { go("homes") }, verticalAlignment = Alignment.CenterVertically) {
                Words(home.name, Modifier.weight(1f, fill = false), size = if (wide) 72.sp else 48.sp, weight = Light, tall = 1.1f, shadow = true, lines = 3)
                Icon("ChevronRight", size = 30.dp, thin = 1.6f, color = look.ink.copy(.75f))
            }
            Row(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Row(Modifier.weight(1f).then(if (line.busy) Modifier.tap("See what’s playing") { sheets.playing() } else Modifier).heightIn(min = 44.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    Words(if (home.visible.isEmpty()) "Nothing connected yet" else line.text, Modifier.weight(1f, fill = false), size = 19.sp, color = Color(0xFFDDD6CB), shadow = true)
                    if (line.busy) Icon("ChevronRight", size = 22.dp, color = Color(0xFFDDD6CB))
                }
                if (items.isNotEmpty()) Row(Modifier.tap("Edit favorites") { go("edit:") }.heightIn(min = 48.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon("SlidersHorizontal", size = 20.dp); Words("Edit", weight = Medium, shadow = true) }
            }
            for (u in line.urgent) Words(u, Modifier.padding(bottom = 14.dp).background(Color(0xFFB3261E), RoundedCornerShape(14.dp)).padding(18.dp, 12.dp), weight = Medium, color = Color.White)
            if (home.due.isNotEmpty()) Row(Modifier.padding(bottom = 14.dp).tap(shape = CircleShape) { sheets.reminders() }.background(Color(0xE6533F25)).heightIn(min = 48.dp).padding(start = 16.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Icon("Bell", size = 20.dp, color = look.lamp); Words(home.due.singleOrNull()?.title ?: "${home.due.size} reminders", Modifier.weight(1f, fill = false), weight = Medium); Icon("ChevronRight", size = 20.dp)
            }
            if (home.visible.isEmpty()) { if (home.isOwner) Btn("Add your first device", icon = "Plus", tone = Tone.Primary) { go("add") } else Words("Ask the owner of this home to add some devices.") }
            else if (items.isEmpty()) Row(Modifier.tap(shape = CircleShape) { go("edit:") }.background(Color(0xD11D1A17)).heightIn(min = 56.dp).padding(start = 18.dp, end = 24.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Icon("Plus"); Words("Add favorites") }
            else Favorites(items, if (wide) 12 else 6)
        }
    }
}

/** What there is to do in the home. The same as DueSheet in web/src/reminders.jsx. */
private fun Sheets.reminders() = show {
    val store = LocalStore.current
    val home = store.home ?: return@show null
    val go = LocalGo.current
    SheetInfo("Reminders") { close ->
        if (home.due.isEmpty()) Empty("Check", "All done", "There’s nothing left to do right now.")
        for ((i, r) in home.due.withIndex()) {
            if (i > 0) Box(Modifier.padding(vertical = 14.dp).fillMaxWidth().heightIn(1.dp, 1.dp).background(look.line))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(46.dp).background(look.sunk, CircleShape), Alignment.Center) { Icon(reminderIcon(r.icon), color = look.muted) }
                Column(Modifier.weight(1f)) {
                    Words(r.title, weight = Medium)
                    Words(r.text, color = look.muted)
                    if (r.note.isNotEmpty()) Words(r.note)
                    if (r.id == null) Words("This goes away by itself once the new battery is in.", size = 15.3.sp, color = look.muted)
                    Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp)) { if (r.id != null) Btn("Done", icon = "Check", tone = Tone.Primary) { store.done(r) }; Btn("In a week") { store.later(r) } }
                }
            }
        }
        if (home.isOwner) Btn("All reminders", Modifier.padding(top = 10.dp), icon = "Settings2", tone = Tone.Quiet) { close(); go("settings/reminders") }
    }
}

/** What's playing, with its volume. */
private fun Sheets.playing() = show {
    val store = LocalStore.current
    val home = store.home ?: return@show null
    val go = LocalGo.current
    SheetInfo("Playing now", "Tap a name to open its page.") { close ->
        val activities = home.rooms.mapNotNull { r -> home.activities.find { it.id == home.current[r.id] } }
        val used = activities.flatMap { it.deviceIds + listOfNotNull(it.volumeId) }.toSet()
        val rest = home.visible.filter { it.online && it.id !in used && it.isOn && (it.isMusic || it.isScreen) }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (a in activities) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) { Words(a.name, size = 18.sp, weight = Medium); home.room(a.roomId)?.let { Words(it.name, color = look.muted) } }
                    Btn("Remote") { close(); go("zone/${a.roomId}") }
                    Round("Power", "Turn off ${a.name}", filled = true, size = 48.dp) { store.stopRoom(a.roomId) }
                }
                home.device(a.volumeId)?.let { QuickRow(it) { close(); go("zone/${a.roomId}") } }
            }
            for (d in rest) QuickRow(d) { close(); go("play/${d.id}") }
            if (activities.isEmpty() && rest.isEmpty()) Words("Nothing is playing.", color = look.muted)
        }
    }
}

// ---- rooms ---------------------------------------------------------------------

private fun loose(home: Home) = home.visible.filter { d -> home.room(d.roomId) == null }

@Composable fun RoomsPage() = Page {
    val home = LocalStore.current.home!!
    val go = LocalGo.current
    PageHead("Rooms") { if (home.isOwner) Btn(if (LocalWidth.current / androidx.compose.ui.platform.LocalDensity.current.fontScale > 350.dp) "Add a device" else "Add", icon = "Plus", tone = Tone.Primary) { go("add") } }
    val rest = loose(home)
    val rooms = home.rooms.map { r -> r to home.visible.filter { it.roomId == r.id && !it.offRoom } } + if (rest.isEmpty()) emptyList() else listOf(Room.LOOSE to rest)
    if (rooms.isEmpty()) Empty("House", "No rooms yet", "Add rooms in Settings to keep your devices organized.")
    BoxWithConstraints {
        val columns = (maxWidth / 300.dp).toInt().coerceIn(1, 4)
        Grid(columns) { for ((r, ds) in rooms) {
            val lit = ds.any { it.kind == "light" && it.online && it.isOn }
            Row(Modifier.tap(shape = Corner) { go("rooms/${r.id}") }.background(look.surface).heightIn(min = if (columns > 1) 104.dp else 82.dp).padding(20.dp, 14.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Icon(roomIcon(r.icon), size = 32.dp, thin = 1.35f, color = if (lit) look.lamp else look.muted)
                Column(Modifier.weight(1f)) { Words(if (r === Room.LOOSE) looseName(home, rest) else r.name, size = 19.5.sp, weight = Medium); Words(roomLine(home, ds), size = 16.sp, color = look.muted, lines = 2) }
                Icon("ChevronRight", size = 20.dp, color = look.muted)
            }
        } }
    }
}

private class Kind(val name: String, val icon: String, vararg val kinds: String)
private val TYPES = linkedMapOf(
    "lights" to Kind("Lights", "Lightbulb", "light", "scenes"), "fans" to Kind("Fans", "Fan", "fan"), "media" to Kind("Media players", "Tv", "tv", "receiver", "media"), "climate" to Kind("Climate", "Thermometer", "climate"), "shades" to Kind("Shades", "Blinds", "cover"),
    "plugs" to Kind("Plugs", "Plug", "switch"), "locks" to Kind("Locks", "Lock", "lock"), "vacuums" to Kind("Robot vacuums", "RobotVacuum", "vacuum"), "garage" to Kind("Garage doors", "Warehouse", "garage"), "cameras" to Kind("Cameras", "Cctv", "camera"), "sensors" to Kind("Sensors", "Radar", "sensor"),
)

@Composable fun RoomPage(id: String) {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    val room = if (id == "none") Room.LOOSE else home.room(id)
    if (room == null) { RoomsPage(); return }
    val devices = if (id == "none") loose(home) else home.visible.filter { it.roomId == id && !it.offRoom }
    val lights = devices.filter { it.listedAs == "light" && it.online }
    val on = lights.any { it.isOn }
    Page {
        PageHead(if (id == "none") looseName(home, devices) else room.name, roomLine(home, devices), { go("back:rooms") }) {
            if (lights.size > 1 && id != "none") HeadBtn(if (on) "LightbulbOff" else "Lightbulb", if (on) "Lights off" else "Lights on") { store.group("target" to "lights", "roomId" to id, "on" to !on) }
            if (home.isOwner && id != "none") HeadBtn("Pencil", "Edit room") { go("edit:rooms/$id") }
        }
        if (devices.isEmpty()) Empty("Lightbulb", if (home.visible.any { it.roomId == id }) "Everything here is hidden" else "Nothing in this room yet", if (home.isOwner) "Choose the pencil at the top to change what’s here." else "The owner of this home can add devices here.")
        val order = ((room.rows ?: home.rowOrder.orEmpty()).filter { it in TYPES } + TYPES.keys).distinct()
        Groups(order.map { key -> val t = TYPES.getValue(key); val ds = devices.filter { it.listedAs in t.kinds }; val other = key == "plugs" && ds.any { it.kind == "switch" && it.meta.has("icon") }; Triple(if (other) "Switches" else t.name, if (other) "Power" else t.icon, ds) }.filter { it.third.isNotEmpty() })
    }
}

/** Tiles under a heading. On a phone, two groups of one tile each share a line, so that more fits on the screen. */
@Composable private fun Groups(groups: List<Triple<String, String, List<Device>>>, opens: ((Device) -> Unit)? = null) = BoxWithConstraints {
    val slim = maxWidth < 640.dp
    // Folded open, the headings go above the tiles, so that two still fit next to each other.
    if (!slim && maxWidth < 860.dp) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { for ((name, icon, ds) in groups) { Heading(name, icon); Grid(2) { for (d in ds) Tile(d, false, opens = opens?.let { { it(d) } }) } } }
    else if (!slim) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val columns = ((this@BoxWithConstraints.maxWidth - 182.dp) / 285.dp).toInt().coerceAtLeast(1)
        for ((name, icon, ds) in groups) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Heading(name, icon, Modifier.widthIn(170.dp, 170.dp).heightIn(min = 84.dp))
            Grid(columns, Modifier.weight(1f), 12.dp) { for (d in ds) Tile(d, false, opens = opens?.let { { it(d) } }) }
        }
    } else {
        // With large text half a phone is too narrow for a tile.
        val single = androidx.compose.ui.platform.LocalDensity.current.fontScale * 320 > maxWidth.value + 90
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            var i = 0
            while (i < groups.size) {
                val pair = !single && groups[i].third.size == 1 && groups.getOrNull(i + 1)?.third?.size == 1
                if (pair) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for (g in groups.subList(i, i + 2)) Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) { Heading(g.first, g.second); Tile(g.third[0], true, Modifier.fillMaxWidth(), opens?.let { { it(g.third[0]) } }) } }
                else { val (name, icon, ds) = groups[i]; Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { Heading(name, icon); Grid(if (single) 1 else 2, gap = 8.dp) { for (d in ds) Tile(d, !single, opens = opens?.let { { it(d) } }) } } }
                i += if (pair) 2 else 1
            }
        }
    }
}
@Composable private fun Heading(name: String, icon: String, modifier: Modifier = Modifier) = Row(modifier.heightIn(min = 28.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Icon(icon, size = 18.dp); Words(name) }

// ---- what a home does ------------------------------------------------------------

@Composable fun ServicePage(name: String, roomId: String?) {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    val s = SERVICES.getValue(name)
    val devices = home.visible.filter { s.has(it) && !it.isCamera }
    // Scenes are listed with the lights, but can't be on.
    val counted = devices.filter { it.listedAs != "scenes" }
    val live = counted.filter { it.online }
    val groups = home.rooms.map { r -> r to devices.filter { it.roomId == r.id } } + (Room.LOOSE to devices.filter { home.room(it.roomId) == null })
    if (name == "lights" && roomId != null) groups.find { it.first.id == roomId && it.second.isNotEmpty() }?.let { (r, ds) ->
        Page { PageHead(r.name, lightLine(ds), { go("back:see/lights") }, voice = true) { if (ds.count { it.listedAs == "light" } > 1) RoomSwitch(r, ds) }; Wide { for (d in ds) QuickRow(d) } }
        return
    }
    val on = live.count(s.active)
    val line = when (name) { "climate" -> ""; "shades" -> if (on > 0) "$on open" else "All closed"; "security" -> if (live.any { it.state.has("alarm") }) "The alarm is going off." else if (on > 0) "Something is open or unlocked." else if (devices.any { it.isUnseen }) "Everything the app can check is closed and locked." else "Everything is closed and locked."; else -> if (on > 0) "$on of ${counted.size} on" else if (counted.isEmpty()) "" else "All off" }
    Page {
        val actions: List<Triple<String, String, () -> Unit>> = when {
            name == "lights" && live.isNotEmpty() -> listOf(Triple("LightbulbOff", "All off", { store.group("target" to "lights", "on" to false) }), Triple("Lightbulb", "All on", { store.group("target" to "lights", "on" to true) }))
            name == "shades" -> listOf(Triple("ChevronUp", "Open all", { store.group("target" to "shades", "on" to true) }), Triple("ChevronDown", "Close all", { store.group("target" to "shades", "on" to false) }))
            name == "security" && live.any { it.state.flag("locked") == false } -> listOf(Triple("Lock", "Lock all doors", { store.group("target" to "locks", "on" to true) }))
            name == "music" && live.any { it.isOn } -> listOf(Triple("Pause", "Pause all", { store.group("target" to "music", "on" to false) }))
            else -> emptyList()
        }
        // Next to the name when they fit, or else on a line of their own.
        val fits = isWide || (actions.size < 2 || actions.sumOf { it.second.length } < 15) && LocalWidth.current / androidx.compose.ui.platform.LocalDensity.current.fontScale > (if (actions.sumOf { it.second.length } < 10) 370.dp else 430.dp) && s.name.length < 9
        val shown = if (devices.isEmpty()) emptyList() else actions
        PageHead(s.name, if (devices.isEmpty()) "" else line, voice = true) { if (fits) for ((icon, text, press) in shown) Btn(text, icon = icon, onClick = press) }
        if (shown.isNotEmpty() && !fits) Row(Modifier.widthIn(max = 460.dp).fillMaxWidth().padding(bottom = 16.dp), Arrangement.spacedBy(10.dp)) { for ((icon, text, press) in actions) Btn(text, Modifier.weight(1f), icon, onClick = press) }
        if (devices.isEmpty()) Empty(s.icon, "No ${s.name.lowercase()} yet", "Devices you add show up here.")
        else if (name == "lights") Wide { for ((r, ds) in groups) if (ds.isNotEmpty()) Entry(roomIcon(r.icon), r.name, lightLine(ds), ds.any { it.online && it.isOn }, { if (ds.any { it.online && it.listedAs == "light" }) RoomSwitch(r, ds) }) { go("see/lights/${r.id}") } }
        // A speaker has a page of its own, with the music on it.
        else Groups(groups.filter { it.second.isNotEmpty() }.map { (r, ds) -> Triple(if (r === Room.LOOSE) looseName(home, ds) else r.name, roomIcon(r.icon), ds) }, if (name == "music") { d -> go("play/${d.id}") } else null)
    }
}

/** Rows below each other, or in columns when there's room. */
@Composable private fun Wide(content: @Composable () -> Unit) = BoxWithConstraints { Columns((maxWidth / 340.dp).toInt().coerceIn(1, 3), content) }
/** Each row goes to the shortest column, so that one that opens up doesn't push the others apart. */
@Composable private fun Columns(columns: Int, content: @Composable () -> Unit) = androidx.compose.ui.layout.Layout(content, Modifier.fillMaxWidth()) { all, limits ->
    val gap = 10.dp.roundToPx()
    val each = (limits.maxWidth - gap * (columns - 1)) / columns
    val high = IntArray(columns)
    val placed = all.mapIndexed { i, m -> val c = i % columns; val p = m.measure(androidx.compose.ui.unit.Constraints(each, each)); Triple(p, c * (each + gap), high[c]).also { high[c] += p.height + gap } }
    layout(limits.maxWidth, ((high.maxOrNull() ?: 0) - gap).coerceAtLeast(0)) { for ((p, x, y) in placed) p.place(x, y) }
}

@Composable private fun RoomSwitch(r: Room, lights: List<Device>) {
    val store = LocalStore.current
    Toggle(lights.any { it.online && it.isOn }, "All lights, ${r.name}") { on -> if (r.id != "none") store.group("target" to "lights", "roomId" to r.id, "on" to on) else for (d in lights) if (d.online && d.listedAs == "light") store.command(d, "on" to on) }
}

// ---- scenes ----------------------------------------------------------------------

@Composable fun ScenesPage() = Page {
    val store = LocalStore.current
    val home = store.home!!
    val go = LocalGo.current
    PageHead("Scenes", "One tap that sets lots of things at once.") { if (home.isOwner) HeadBtn("Pencil", "Add or change") { go("edit:scenes") } }
    if (home.scenes.isEmpty()) Empty("Sparkles", "No scenes yet", "Get the lights just right for a film, then save it as a scene to bring it back any time.") { if (home.isOwner) Btn("New scene", icon = "Plus", tone = Tone.Primary) { go("edit:scenes") } }
    Wide { for (s in home.scenes) Panel {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box { Disc(sceneIcon(s.icon)) }
            Column(Modifier.weight(1f)) { Words(s.name, weight = Medium); Words(s.items.mapNotNull { home.device(it.text("deviceId"))?.name }.joinToString(", ").ifEmpty { "Nothing left in this scene" }, color = look.muted, lines = 1); if (s.opensDoors) Words("Opens a door", color = look.accent, size = 15.sp) }
            if (isWide) Btn("Start", icon = "Play", tone = Tone.Primary) { store.run(s) } else Round("Play", "Start ${s.name}", size = 46.dp, main = true) { store.run(s) }
        }
    } }
}
