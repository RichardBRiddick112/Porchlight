package com.porchlightha.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

val Corner = RoundedCornerShape(20.dp)

/** Things next to each other, as many as fit, in rows of the same height. @param span how many columns something takes */
@Composable fun Grid(columns: Int, modifier: Modifier = Modifier, gap: Dp = 10.dp, span: (Int) -> Int = { 1 }, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { all, limits ->
    val g = gap.roundToPx()
    val one = (limits.maxWidth - g * (columns - 1)) / columns.toFloat()
    val rows = mutableListOf<MutableList<Triple<Int, Int, Int>>>() // which one, where it starts, how wide
    var at = columns
    all.indices.forEach { i ->
        val w = span(i).coerceIn(1, columns)
        if (at + w > columns) { rows.add(mutableListOf()); at = 0 }
        rows.last().add(Triple(i, (at * (one + g)).toInt(), (one * w + g * (w - 1)).toInt())); at += w
    }
    val high = rows.map { r -> r.maxOf { (i, _, w) -> all[i].minIntrinsicHeight(w) } }
    val placed = rows.mapIndexed { n, r -> r.map { (i, x, w) -> x to all[i].measure(androidx.compose.ui.unit.Constraints.fixed(w, high[n])) } }
    layout(limits.maxWidth, high.sum() + g * (rows.size - 1).coerceAtLeast(0)) { var y = 0; placed.forEachIndexed { n, r -> for ((x, p) in r) p.place(x, y); y += high[n] + g } }
}

/** A device: what it's doing, and the one thing people do with it most. @param slim as narrow as half a phone
 *  @param opens what a tap does instead of showing the controls */
@Composable fun Tile(d: Device, slim: Boolean, modifier: Modifier = Modifier, opens: (() -> Unit)? = null) {
    val sheets = LocalSheets.current
    val home = LocalStore.current.home!!
    val on = d.online && d.isOn
    val glow = glowOf(d)
    val back by animateColorAsState(if (d.alarms) look.badBg else if (!d.online) look.surface.mix(look.bg, .45f) else if (on) look.surface.mix(glow, look.tint) else look.surface)
    val level by animateFloatAsState(if (!on) 0f else ((if (d.can("brightness")) d.state.number("brightness") else if (d.can("speed")) d.state.number("speed") else null) ?: 0.0).toFloat() / 100)
    Box(modifier.tap("Open controls", shape = Corner) { opens?.invoke() ?: sheets.device(d.id) }.background(back).then(if (d.alarms) Modifier.border(2.dp, look.bad, Corner) else Modifier).heightIn(min = if (slim) 96.dp else 84.dp)) {
        val line = @Composable { Words(status(d, home), size = if (slim) 14.5.sp else 15.6.sp, color = if (!d.online) look.bad else if (on) look.ink.copy(.78f) else look.muted, lines = 1) }
        if (slim) Column(Modifier.fillMaxSize().padding(12.dp, 10.dp), Arrangement.SpaceBetween) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { Disc(kindIcon(d), on, glow, 36.dp, d.alarms); TileControl(d, small = true) }
            Column { Words(d.name, size = 16.sp, weight = Medium, lines = 1); line() }
        } else Row(Modifier.fillMaxSize().padding(16.dp, 12.dp), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
            Disc(kindIcon(d), on, glow, alarm = d.alarms)
            Column(Modifier.weight(1f)) { Words(d.name, weight = Medium, lines = 2, tall = 1.22f); line() }
            TileControl(d)
        }
        if (level > .01f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(5.dp).background(glow.copy(.25f))) { Box(Modifier.fillMaxWidth(level).height(5.dp).background(glow)) }
    }
}

/** A device in a list, with its most used control below its name. */
@Composable fun QuickRow(d: Device, plain: Boolean = false, opens: (() -> Unit)? = null) {
    val home = LocalStore.current.home!!
    val store = LocalStore.current
    val sheets = LocalSheets.current
    val on = d.online && d.isOn
    val glow = glowOf(d)
    Panel(on, glow) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Row(Modifier.weight(1f).tap(onClick = opens ?: { sheets.device(d.id) }), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Disc(kindIcon(d), on, glow)
                Column(Modifier.weight(1f)) { Words(d.name, weight = Medium, tall = 1.22f); Words(status(d, home), color = if (d.online) look.muted else look.bad, lines = 1) }
            }
            if (!plain && d.online && d.kind == "light") lightLook(d)?.let { c ->
                Box(Modifier.size(44.dp).tap("Color of ${d.name}", shape = CircleShape) { sheets.show { store.home?.device(d.id)?.let { now -> SheetInfo(now.name, "Color") { Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { LightColor(now) } } } } }, Alignment.Center) { Box(Modifier.size(28.dp).background(c, CircleShape).border(2.dp, look.line, CircleShape)) }
            }
            TileControl(d)
        }
        if (!plain && d.online && (on || !d.can("on"))) when {
            d.can("volume") -> Volume(d, if (d.state.has("muted")) "Volume, muted" else "Volume")
            d.isScenes && d.keys.size > 1 -> Chips(d.keys) { store.command(d, "key" to it.id) }
            d.kind == "light" && d.can("brightness") -> Slide("Brightness", d.state.number("brightness") ?: 100.0, min = 1.0, says = "Brightness, ${d.name}") { store.command(d, "brightness" to it) }
            d.kind == "fan" && d.can("speed") -> Choose(speedSteps(d.speeds).map { it.value to it.name }, d.state.number("speed")?.let { nearestStep(it, d.speeds).value }, says = "Speed, ${d.name}") { store.command(d, "speed" to it) }
        }
    }
}

@Composable fun Panel(on: Boolean = false, glow: Color = look.lamp, content: @Composable () -> Unit) {
    val back by animateColorAsState(if (on) look.surface.mix(glow, look.tint * .7f) else look.surface)
    Column(Modifier.fillMaxWidth().clip(Corner).background(back).padding(16.dp, 14.dp), Arrangement.spacedBy(8.dp)) { content() }
}

/** A name with a line below it, and somewhere to go. */
@Composable fun Entry(icon: String, title: String, text: String = "", on: Boolean = false, end: @Composable () -> Unit = {}, onClick: () -> Unit) = Panel {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Row(Modifier.weight(1f).tap(onClick = onClick), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Disc(icon, on)
            Column(Modifier.weight(1f)) { Words(title, weight = Medium); if (text.isNotEmpty()) Words(text, color = look.muted) }
            Icon("ChevronRight", size = 20.dp, color = look.muted)
        }
        end()
    }
}
