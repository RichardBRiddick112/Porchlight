package com.porchlightha.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** @param side slides in from the right, as tall as the screen, and has no header of its own */
class SheetInfo(val title: String, val sub: String = "", val side: Boolean = false, val footer: (@Composable (close: () -> Unit) -> Unit)? = null, val body: @Composable ColumnScope.(close: () -> Unit) -> Unit)

/** What's open on top of the page. Each comes up from the bottom, and can be pulled down again. */
@Stable class Sheets {
    internal val open = mutableStateListOf<Pair<Int, @Composable () -> SheetInfo?>>()
    internal val leaving = mutableStateListOf<Int>()
    private var count = 0
    /** @param what is read again whenever something changes. When it gives null, there's nothing left to show and the sheet goes away. */
    fun show(what: @Composable () -> SheetInfo?) { open.add(++count to what) }
    val any get() = open.any { it.first !in leaving }
    fun closeTop() { open.lastOrNull { it.first !in leaving }?.let { leaving.add(it.first) } }
    fun closeAll() { for ((id) in open) if (id !in leaving) leaving.add(id) }
    internal fun gone(id: Int) { open.removeAll { it.first == id }; leaving.remove(id) }

    fun confirm(title: String, text: String, yes: String, danger: Boolean = false, onYes: () -> Unit) = show {
        SheetInfo(title, footer = { close -> Btn("Cancel", onClick = close); Btn(yes, tone = if (danger) Tone.Danger else Tone.Primary) { onYes(); close() } }) { Words(text) }
    }
}
val LocalSheets = staticCompositionLocalOf { Sheets() }

@Composable fun SheetHost(sheets: Sheets) { for ((id, what) in sheets.open.toList()) key(id) { what()?.let { (if (it.side) ::SideSheet else ::OneSheet)(it, id in sheets.leaving, { if (id !in sheets.leaving) sheets.leaving.add(id) }) { sheets.gone(id) } } ?: LaunchedEffect(Unit) { sheets.gone(id) } } }

@Composable private fun OneSheet(sheet: SheetInfo, leaving: Boolean, close: () -> Unit, gone: () -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val down = remember { Animatable(1f) } // 0 is all the way up
    var tall = remember { 1f }
    val wide = maxWidth > 700.dp
    LaunchedEffect(leaving) {
        if (!leaving) { if (motion) down.animateTo(0f, spring(.86f, Spring.StiffnessMediumLow)) else down.snapTo(0f) }
        else { if (motion) down.animateTo(1f, tween(220)); gone() }
    }
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = 1f - down.value.coerceIn(0f, 1f) }.background(Color(0xFF080706).copy(.6f)).pointerInput(Unit) { detectTapGestures { close() } })
    // On a phone it sits at the bottom, under the thumb. On something wide it's a card in the middle.
    Column(Modifier.align(if (wide) Alignment.Center else Alignment.BottomCenter).widthIn(max = if (wide) 480.dp else maxWidth).fillMaxWidth().heightIn(max = maxHeight * .92f).onSizeChanged { tall = it.height.toFloat() }
        .graphicsLayer { translationY = down.value.coerceAtLeast(-.02f) * (if (wide) tall * .25f else tall); alpha = if (wide) 1f - down.value.coerceIn(0f, 1f) else 1f }
        .clip(if (wide) RoundedCornerShape(24.dp) else RoundedCornerShape(24.dp, 24.dp)).background(look.surface).pointerInput(Unit) { detectTapGestures { } }.semantics { paneTitle = sheet.title }) {
        Column(Modifier.fillMaxWidth().pointerInput(Unit) {
            detectVerticalDragGestures(onDragEnd = { if (down.value > .22f) close() else scope.launch { down.animateTo(0f, spring(.86f)) } }, onDragCancel = { scope.launch { down.animateTo(0f) } }) { change, by -> change.consume(); scope.launch { down.snapTo((down.value + by / tall).coerceIn(0f, 1f)) } }
        }) {
            if (!wide) Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 10.dp).size(38.dp, 4.dp).background(look.rail, CircleShape))
            Row(Modifier.padding(start = 24.dp, end = 14.dp, top = if (wide) 20.dp else 10.dp, bottom = 10.dp), Arrangement.spacedBy(12.dp), Alignment.Top) {
                Column(Modifier.weight(1f).padding(top = 6.dp)) { Words(sheet.title, size = 23.sp); if (sheet.sub.isNotEmpty()) Words(sheet.sub, color = look.muted) }
                Round("X", "Close", onClick = close)
            }
        }
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(24.dp, 8.dp, 24.dp, 24.dp)) { sheet.body(this, close) }
        sheet.footer?.let { f ->
            Box(Modifier.fillMaxWidth().background(look.line).heightIn(1.dp, 1.dp))
            Shares(Modifier.padding(24.dp, 14.dp, 24.dp, 18.dp)) { f(close) }
        }
        if (!wide) Box(Modifier.windowInsetsPadding(WindowInsets.navigationBars))
    }
}

@Composable private fun SideSheet(sheet: SheetInfo, leaving: Boolean, close: () -> Unit, gone: () -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val out = remember { Animatable(1f) } // 0 is all the way in
    var wide = remember { 1f }
    val shape = RoundedCornerShape(topStart = 28.dp, bottomStart = 28.dp)
    LaunchedEffect(leaving) {
        if (!leaving) { if (motion) out.animateTo(0f, spring(.9f, Spring.StiffnessMediumLow)) else out.snapTo(0f) }
        else { if (motion) out.animateTo(1f, tween(220)); gone() }
    }
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = 1f - out.value.coerceIn(0f, 1f) }.background(Color(0xFF080706).copy(.6f)).pointerInput(Unit) { detectTapGestures { close() } })
    Column(Modifier.align(Alignment.CenterEnd).widthIn(max = 340.dp).fillMaxWidth(.8f).fillMaxHeight().onSizeChanged { wide = it.width.toFloat() }
        .graphicsLayer { translationX = out.value.coerceAtLeast(0f) * wide }.clip(shape).background(look.surface).pointerInput(Unit) { detectTapGestures { } }.semantics { paneTitle = sheet.title }
        .pointerInput(Unit) {
            detectHorizontalDragGestures(onDragEnd = { if (out.value > .22f) close() else scope.launch { out.animateTo(0f, spring(.9f)) } }, onDragCancel = { scope.launch { out.animateTo(0f) } }) { _, by -> scope.launch { out.snapTo((out.value + by / wide).coerceIn(0f, 1f)) } }
        }.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.End)).verticalScroll(rememberScrollState()).padding(12.dp)) { sheet.body(this, close) }
}

/** Buttons next to each other, each with the same share of the width. */
@Composable private fun Shares(modifier: Modifier, content: @Composable () -> Unit) = androidx.compose.ui.layout.Layout(content, modifier.fillMaxWidth()) { all, limits ->
    val gap = 10.dp.roundToPx()
    val each = (limits.maxWidth - gap * (all.size - 1)) / all.size.coerceAtLeast(1)
    val placed = all.map { it.measure(limits.copy(minWidth = each, maxWidth = each, minHeight = 0)) }
    layout(limits.maxWidth, placed.maxOfOrNull { it.height } ?: 0) { placed.forEachIndexed { i, p -> p.place(i * (each + gap), 0) } }
}
