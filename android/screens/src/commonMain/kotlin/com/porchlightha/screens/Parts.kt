package com.porchlightha.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import kotlin.time.TimeSource

/** Something to tap. It gives way a little under the finger, which is all the answer a tap needs. */
fun Modifier.tap(label: String? = null, enabled: Boolean = true, shape: Shape? = null, role: Role = Role.Button, sink: Float = .97f, onClick: () -> Unit): Modifier = composed {
    val touch = remember { MutableInteractionSource() }
    val down by touch.collectIsPressedAsState()
    val size by animateFloatAsState(if (down && LocalMotion.current) sink else 1f, spring(Spring.DampingRatioMediumBouncy, Spring.StiffnessMediumLow))
    val dim by animateFloatAsState(if (down) .82f else 1f)
    this.scale(size).alpha(dim).then(if (shape == null) Modifier else Modifier.clip(shape)).clickable(touch, null, enabled, label, role, onClick)
}

enum class Tone { Plain, Primary, Danger, Quiet }

@Composable fun Btn(text: String, modifier: Modifier = Modifier, icon: String? = null, tone: Tone = Tone.Plain, enabled: Boolean = true, onClick: () -> Unit) {
    val (back, front) = when (tone) { Tone.Plain -> look.sunk to look.ink; Tone.Primary -> look.accent to look.onAccent; Tone.Danger -> Color(0xFFB3261E) to Color.White; Tone.Quiet -> Color.Transparent to look.accent }
    Row(modifier.alpha(if (enabled) 1f else .5f).tap(enabled = enabled, shape = CircleShape, onClick = onClick).background(back).heightIn(min = 48.dp).padding(horizontal = if (tone == Tone.Quiet) 12.dp else 18.dp, vertical = 8.dp), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        icon?.let { Icon(it, size = 20.dp, color = front) }
        Words(text, weight = Medium, color = front, align = TextAlign.Center)
    }
}

@Composable fun Round(icon: String, says: String, modifier: Modifier = Modifier, size: Dp = 44.dp, filled: Boolean = false, main: Boolean = false, enabled: Boolean = true, strong: Boolean = false, lamp: Boolean = false, onClick: () -> Unit) =
    Box(modifier.size(size).alpha(if (enabled) 1f else .5f).tap(enabled = enabled, shape = CircleShape, sink = .9f, onClick = onClick).background(if (main) look.accent else if (filled) look.sunk else Color.Transparent), Alignment.Center) {
        Icon(icon, size = if (size > 60.dp || strong) 26.dp else 22.dp, color = if (main) look.onAccent else if (lamp) look.accent else if (filled || strong) look.ink else look.muted, says = says)
    }

@Composable fun Pill(text: String, modifier: Modifier = Modifier, says: String? = null, small: Boolean = false, onClick: () -> Unit) =
    Box(modifier.tap(says, shape = CircleShape, onClick = onClick).background(look.sunk).heightIn(min = if (small) 36.dp else 44.dp).padding(horizontal = if (small) 12.dp else 18.dp), Alignment.Center) { Words(text, weight = Medium, size = if (small) 16.sp else 17.sp, lines = 1) }

/** How long a switch or slider shows what someone asked for, while the device hasn't said yet that it did it. */
private const val PATIENCE = 2500L

@Composable fun Toggle(on: Boolean, says: String, modifier: Modifier = Modifier, onChange: (Boolean) -> Unit) {
    var asked by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(on) { asked = null }
    LaunchedEffect(asked) { if (asked != null) { delay(PATIENCE); asked = null } }
    val shown = asked ?: on
    val back by animateColorAsState(if (shown) look.accent else look.muted.mix(look.surface, .28f))
    val at by animateDpAsState(if (shown) 24.dp else 0.dp, spring(.7f, Spring.StiffnessMediumLow))
    Box(modifier.semantics(mergeDescendants = true) { contentDescription = says; toggleableState = ToggleableState(shown) }
        .clickable(remember { MutableInteractionSource() }, null, role = Role.Switch) { asked = !shown; onChange(!shown) }.padding(vertical = 5.dp).size(58.dp, 34.dp).background(back, CircleShape).padding(4.dp)) {
        Box(Modifier.offset(x = at).size(26.dp).shadow(2.dp, CircleShape).background(if (shown) look.knob else Color.White, CircleShape))
    }
}

/** Sends what a finger does at a pace that small devices can keep up with, and always the last one. */
class Pace(private val every: Long = 300) {
    private var last = TimeSource.Monotonic.markNow()
    private var any = false
    private var job: Job? = null
    fun send(scope: kotlinx.coroutines.CoroutineScope, go: () -> Unit, now: Boolean = false) {
        job?.cancel()
        if (now || !any || last.elapsedNow().inWholeMilliseconds > every) { any = true; last = TimeSource.Monotonic.markNow(); go() }
        else job = scope.launch { delay(every); last = TimeSource.Monotonic.markNow(); go() }
    }
}

/** A slider that follows the finger straight away. It only takes over when someone moves sideways, so a page still scrolls. */
@Composable fun Slide(label: String, value: Double, modifier: Modifier = Modifier, min: Double = 0.0, max: Double = 100.0, show: (Double) -> String = { "${it.roundToInt()}%" }, says: String = label, onLabel: (() -> Unit)? = null, onChange: (Int) -> Unit) {
    var held by remember { mutableStateOf<Double?>(null) }
    var letGo by remember { mutableLongStateOf(0L) }
    val scope = rememberCoroutineScope()
    val pace = remember { Pace() }
    val latest by rememberUpdatedState(onChange)
    LaunchedEffect(letGo) { if (letGo > 0) { delay(900); held = null } }
    val shown = (held ?: value).coerceIn(min, max)
    val part = ((shown - min) / (max - min)).toFloat()
    val smooth by animateFloatAsState(part, if (held != null || !LocalMotion.current) spring(stiffness = Spring.StiffnessHigh) else spring(stiffness = Spring.StiffnessLow))
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Words(label, Modifier.weight(1f).then(if (onLabel == null) Modifier else Modifier.tap(onClick = onLabel)), weight = Medium, lines = 1)
            Words(show(shown), color = look.muted)
        }
        BoxWithConstraints(Modifier.fillMaxWidth().height(44.dp).semantics {
            contentDescription = says; stateDescription = show(shown); progressBarRangeInfo = ProgressBarRangeInfo(shown.toFloat(), min.toFloat()..max.toFloat())
            setProgress { v -> latest(v.roundToInt()); true }
        }.pointerInput(min, max) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                fun at(x: Float) = (min + (x / size.width).coerceIn(0f, 1f) * (max - min)).roundToInt()
                fun move(x: Float, now: Boolean = false) { val v = at(x); held = v.toDouble(); pace.send(scope, { latest(v) }, now) }
                var x = down.position.x
                val moved = awaitHorizontalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
                if (moved != null) {
                    x = moved.position.x; move(x)
                    horizontalDrag(moved.id) { it.consume(); x = it.position.x; move(x) }
                    move(x, now = true); letGo++
                } else if (currentEvent.changes.none { it.isConsumed || it.pressed }) { move(x, now = true); letGo++ } // a tap on the line
            }
        }, Alignment.CenterStart) {
            val width = maxWidth
            Box(Modifier.fillMaxWidth().height(8.dp).background(look.rail, CircleShape))
            Box(Modifier.size(width * smooth, 8.dp).background(look.lamp, CircleShape))
            Box(Modifier.offset(x = (width - 20.dp) * smooth).size(20.dp).shadow(3.dp, CircleShape).background(look.lamp, CircleShape))
        }
    }
}

/** One of a few. The chosen one is raised. */
@Composable fun <T> Choose(options: List<Pair<T, String>>, value: T?, modifier: Modifier = Modifier, says: String = "", bright: Boolean = false, onChange: (T) -> Unit) {
    var asked by remember { mutableStateOf<T?>(null) }
    LaunchedEffect(value) { asked = null }
    LaunchedEffect(asked) { if (asked != null) { delay(PATIENCE); asked = null } }
    FlowRow(modifier.fillMaxWidth().background(look.sunk, RoundedCornerShape(16.dp)).padding(4.dp).semantics { contentDescription = says }, Arrangement.spacedBy(4.dp), Arrangement.spacedBy(4.dp)) {
        for ((v, name) in options) {
            val on = v == (asked ?: value)
            val back by animateColorAsState(if (!on) look.sunk else if (bright) look.accent else look.surface)
            Box(Modifier.weight(1f).widthIn(min = 44.dp).tap(shape = RoundedCornerShape(12.dp)) { asked = v; onChange(v) }.semantics { selected = on }.background(back).heightIn(min = 44.dp).padding(horizontal = 8.dp), Alignment.Center) {
                Words(name, weight = Medium, color = if (on && bright) look.onAccent else look.ink, lines = 1, align = TextAlign.Center)
            }
        }
    }
}

@Composable fun Disc(icon: String, on: Boolean = false, glow: Color = look.lamp, size: Dp = 46.dp, alarm: Boolean = false) {
    val back by animateColorAsState(if (alarm) look.bad else if (on) glow else look.sunk)
    val front by animateColorAsState(if (alarm) look.bg else if (on) Color(0xFF17110A) else look.muted)
    Box(Modifier.size(size).background(back, CircleShape), Alignment.Center) { Icon(icon, size = size * .48f, color = front) }
}

@Composable fun Notice(text: String, modifier: Modifier = Modifier, icon: String? = null) = Row(modifier.fillMaxWidth().background(look.badBg, RoundedCornerShape(14.dp)).padding(16.dp, 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    icon?.let { Icon(it, size = 18.dp, color = look.bad) }
    Words(text, weight = Medium, color = look.bad)
}

@Composable fun Empty(icon: String, title: String, text: String, extra: @Composable () -> Unit = {}) = Column(Modifier.fillMaxWidth().padding(20.dp, 48.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
    Icon(icon, size = 34.dp, color = look.lamp)
    Words(title, size = 21.sp, align = TextAlign.Center)
    Words(text, Modifier.widthIn(max = 380.dp), color = look.muted, align = TextAlign.Center)
    extra()
}

/** A button at the top of a page: with its words when there's room for them. */
@Composable fun HeadBtn(icon: String, text: String, tone: Tone = Tone.Plain, onClick: () -> Unit) = if (isWide) Btn(text, icon = icon, tone = tone, onClick = onClick) else Round(icon, text, size = 48.dp, filled = tone == Tone.Plain, main = tone == Tone.Primary, onClick = onClick)

/** The name of a page, what's going on there, and its buttons. @param onBack without it, the arrow goes to the front page @param voice whether the button to talk is here, on a page that hides the one at the bottom */
@Composable fun PageHead(title: String, text: String = "", onBack: (() -> Unit)? = null, voice: Boolean = false, actions: @Composable RowScope.() -> Unit = {}) = Row(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    val go = LocalGo.current
    Round("ChevronLeft", "Back", Modifier.offset(x = (-10).dp), strong = true) { if (onBack != null) onBack() else go("") }
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.weight(1f).offset(x = (-10).dp)) { Column {
        // A word is never cut in two, also with larger text next to a button.
        val fit = fitting(listOf(title.split(' ').maxBy { it.length }), 31.sp, Light, this@BoxWithConstraints.maxWidth - 2.dp)
        Words(title, size = 31.sp * fit, weight = Light, tall = 1.12f, lines = 2)
        if (text.isNotEmpty()) Words(text, Modifier.padding(top = 2.dp), color = look.muted)
    } }
    if (voice) LocalVoice.current?.let { Round("Mic", "Talk to your home", lamp = true, onClick = it) }
    actions()
}

@Composable fun Chip(text: String, on: Boolean = false, onClick: () -> Unit) = Box(Modifier.tap(shape = CircleShape, onClick = onClick).background(if (on) look.accent else Color.Transparent).border(1.5.dp, if (on) look.accent else look.line, CircleShape).heightIn(min = 48.dp).padding(horizontal = 18.dp), Alignment.Center) { Words(text, weight = Medium, color = if (on) look.onAccent else look.ink) }
