package com.porchlightha.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.porchlightha.screens.res.Res
import com.porchlightha.screens.res.house
import com.porchlightha.screens.res.living
import org.jetbrains.compose.resources.decodeToImageBitmap
import org.jetbrains.compose.resources.painterResource

/** Where someone is. Pages have the same addresses as on the web, without "#/". */
@Stable class Way(first: String = "") {
    var stack by mutableStateOf(if (first.isEmpty()) listOf("") else listOf("", first))
        private set
    val page get() = stack.last()
    /** What's behind the buttons at the bottom, such as music and the lights, has the whole screen, like an activity. */
    val isFull get() = page.startsWith("see/")
    /** Goes to a page; the main pages start over from the front page, so that going back never takes long. */
    fun go(to: String) {
        if (to.startsWith("back:")) { back(to.drop(5)); return }
        if (to == page) return
        stack = when { to.isEmpty() -> listOf(""); to in MENU -> listOf("", to); to.startsWith("see/") && to.count { it == '/' } == 1 -> listOf("", to); to in stack -> stack.take(stack.indexOf(to) + 1); else -> stack + to }
    }
    /** To the page before this one. @param otherwise where to go when this page was opened directly */
    fun back(otherwise: String = ""): Boolean { if (stack.size < 2) return false; stack = if (otherwise.isNotEmpty() && stack[stack.size - 2] != otherwise) listOf("", otherwise) else stack.dropLast(1); return true }
}
/** On a phone only Rooms stays at the top; the rest is in the side bar. The web has the same list (`side.jsx`). */
private class InSide(val key: String, val name: String, val text: String, val icon: String)
private val SIDE = listOf(InSide("scenes", "Scenes", "Many things in one tap", "Sparkles"), InSide("automations", "Automations", "What happens by itself", "Workflow"), InSide("settings", "Settings", "How your home works", "Settings"))
private val MENU = linkedMapOf("settings" to "Settings", "rooms" to "Rooms", "scenes" to "Scenes", "automations" to "Automations")

/** To talk with the home, when it can listen. */
val LocalVoice = androidx.compose.runtime.staticCompositionLocalOf<(() -> Unit)?> { null }

/**
 * A home. "homes" is the list of all of them. What isn't native yet is up to the phone's part of the app: it gets the address, and shows the home's own web page.
 * @param onWeb opens a page on the web; `edit` when someone chose to change it
 */
@Composable fun HomeApp(store: Store, way: Way, night: Boolean, sheets: Sheets = remember { Sheets() }, motion: Boolean = true, onVoice: () -> Unit = {}, onWeb: (page: String, edit: Boolean) -> Unit) {
    val go: (String) -> Unit = remember(store, way) { { to ->
        val h = store.home
        when {
            to.startsWith("edit:") -> onWeb(to.drop(5), true)
            to.startsWith("back:") || h == null || isNative(to, h) -> way.go(to)
            else -> onWeb(to, false)
        }
    } }
    // The front page lies over a photo, so it's always dark.
    Themed(night) { CompositionLocalProvider(LocalStore provides store, LocalGo provides go, LocalSheets provides sheets, LocalMotion provides motion, LocalVoice provides onVoice.takeIf { store.home?.hasVoice == true }) {
        val home = store.home
        BoxWithConstraints(Modifier.fillMaxSize().background(look.bg)) { CompositionLocalProvider(LocalWidth provides maxWidth) {
            if (home == null) { Opening(); return@CompositionLocalProvider }
            Themed(night || way.page.isEmpty()) {
                val ground by animateColorAsState(look.bg, tween(400))
                Box(Modifier.fillMaxSize().drawBehind { drawRect(ground) }) {
                    Pictures(home, way.page)
                    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
                        Box(Modifier.windowInsetsPadding(WindowInsets.statusBars))
                        AnimatedVisibility(!way.isFull) { Menu(way.page) }
                        Banner(if (!store.connected) store.why.ifEmpty { "Lost touch with Porchlight. Trying again…" } else home.problem, !store.connected)
                        // The front page has its own place for these.
                        if (way.page.isNotEmpty()) for (a in home.alerts.orEmpty()) key(a.key) { Notice("${a.title}\n${a.text}", Modifier.padding(16.dp, 8.dp).semantics { liveRegion = LiveRegionMode.Assertive }, "CircleAlert") }
                        Box(Modifier.weight(1f).fillMaxWidth()) { Pages(way) }
                        if (way.isFull) Box(Modifier.windowInsetsPadding(WindowInsets.navigationBars))
                        else Box {
                            Bar(way.page) { Box(Modifier.windowInsetsPadding(WindowInsets.navigationBars)) }
                            if (home.hasVoice) Box(Modifier.matchParentSize()) { Voice(onVoice) }
                        }
                    }
                }
            }
            SheetHost(sheets)
            Toasts(store)
        } }
    } }
}

@Composable private fun Pages(way: Way) {
    val motion = LocalMotion.current
    val kept = rememberSaveableStateHolder() // a page that someone comes back to is still where they left it
    AnimatedContent(way.stack, Modifier.fillMaxSize(), contentKey = { it.last() }, transitionSpec = {
        if (!motion) EnterTransition.None togetherWith ExitTransition.None
        else {
            // Deeper comes in from the right, back from the left, and pages side by side rise softly.
            val by = targetState.size.compareTo(initialState.size)
            val move = spring<androidx.compose.ui.unit.IntOffset>(.9f, Spring.StiffnessMediumLow)
            val enter = if (by == 0) slideInVertically(move) { it / 40 } else slideInHorizontally(move) { by * it / 9 }
            val exit = if (by == 0) ExitTransition.None else slideOutHorizontally(move) { -by * it / 14 }
            (fadeIn(tween(260, 40)) + enter) togetherWith (fadeOut(tween(130)) + exit) using SizeTransform(clip = false)
        }
    }) { stack -> val page = stack.last(); kept.SaveableStateProvider(page) { Themed(look.night || page.isEmpty()) { PageAt(page) } } }
}

@Composable private fun PageAt(page: String) {
    val p = page.split('/')
    when {
        p[0] == "rooms" && p.size > 1 -> RoomPage(p[1])
        p[0] == "rooms" -> RoomsPage()
        p[0] == "scenes" -> ScenesPage()
        p[0] == "see" && p.getOrNull(1) in SERVICES -> ServicePage(p[1], p.getOrNull(2))
        else -> HomePage()
    }
}

// ---- around the pages ------------------------------------------------------------

@Composable fun Mark(modifier: Modifier = Modifier) { val c = look; Canvas(modifier.size(32.dp)) {
    val u = size.width / 64
    drawCircle(c.lamp.copy(.28f), 18 * u, Offset(32 * u, 38 * u))
    drawPath(Path().apply { moveTo(10 * u, 32 * u); lineTo(32 * u, 12 * u); lineTo(54 * u, 32 * u) }, c.ink, style = Stroke(4.5f * u, cap = StrokeCap.Round, join = StrokeJoin.Round))
    drawCircle(c.lamp, 8 * u, Offset(32 * u, 38 * u))
} }

@Composable private fun Menu(page: String) = BoxWithConstraints(Modifier.fillMaxWidth(), Alignment.Center) {
    val slim = !isWide
    val phone = LocalWidth.current <= 600.dp
    val go = LocalGo.current
    val sheets = LocalSheets.current
    Row(Modifier.widthIn(max = 1280.dp).fillMaxWidth().padding(horizontal = if (slim) 10.dp else edge).padding(top = if (slim) 8.dp else 16.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        Row(Modifier.tap { go("") }.heightIn(min = 48.dp).padding(horizontal = 6.dp).semantics { contentDescription = "Home"; selected = page.isEmpty() }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Mark(); if (!slim) Words("Porchlight", size = 18.7.sp, weight = Medium) }
        if (!slim) Box(Modifier.weight(1f))
        // All four fit next to each other, whatever size someone set for text.
        val fit = if (slim && !phone) fitting(MENU.values.toList(), 16.sp, Medium, this@BoxWithConstraints.maxWidth - (20 + 44 + 4 * 10).dp) else 1f
        val items: @Composable () -> Unit = { for ((key, name) in MENU) if (!phone || key == "rooms") {
            val here = page.substringBefore('/') == key
            val color by animateColorAsState(if (here || page.isEmpty()) look.ink else look.muted)
            val line by animateFloatAsState(if (here) 1f else 0f, spring(.8f, Spring.StiffnessMediumLow))
            val lamp = look.lamp
            Box((if (slim && !phone) Modifier.widthIn(min = 44.dp) else Modifier.padding(horizontal = 10.dp)).tap { go(key) }.heightIn(min = 48.dp).semantics { selected = here }
                .drawBehind { if (line > 0) drawRect(lamp, Offset(size.width * (1 - line) / 2, size.height - 2.dp.toPx()), Size(size.width * line, 2.dp.toPx())) }.padding(horizontal = 2.dp), Alignment.Center) {
                Words(name, size = if (phone) 18.sp else if (slim) 16.sp * fit else 17.sp, weight = Medium, color = color, lines = 1)
            }
        } }
        // Every word gets the width it needs, and what's left goes between them.
        if (phone) { items(); Box(Modifier.weight(1f)); Round("Menu", "Menu", size = 48.dp, strong = true) { sheets.show { if (LocalWidth.current > 600.dp) null else SheetInfo("Menu", side = true) { close -> Side(page, close) } } } }
        else if (slim) Row(Modifier.weight(1f).padding(start = 8.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) { items() } else items()
    }
}

@Composable private fun Side(page: String, close: () -> Unit) {
    val go = LocalGo.current
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, bottom = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Mark(); Words("Porchlight", Modifier.weight(1f), size = 18.7.sp, weight = Medium); Round("X", "Close", onClick = close) }
    for (s in SIDE) {
        val here = page.substringBefore('/') == s.key
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp).tap(shape = RoundedCornerShape(18.dp)) { close(); go(s.key) }.semantics { selected = here }.background(if (here) look.surface.mix(look.accent, .16f) else Color.Transparent).heightIn(min = 68.dp).padding(14.dp, 10.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            Icon(s.icon, size = 24.dp, color = look.accent)
            Column(Modifier.weight(1f)) { Words(s.name, size = 18.7.sp, weight = Medium); Words(s.text, size = 15.6.sp, color = look.muted) }
        }
    }
}

@Composable private fun Banner(text: String, lost: Boolean) {
    var last by remember { mutableStateOf(text) }
    if (text.isNotEmpty()) last = text
    AnimatedVisibility(text.isNotEmpty()) { Notice(last, Modifier.padding(16.dp, 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, if (lost) "WifiOff" else "CircleAlert") }
}

@Composable private fun androidx.compose.foundation.layout.BoxScope.Voice(onClick: () -> Unit) {
    val bg = look.bg
    Box(Modifier.align(Alignment.CenterEnd).fillMaxHeight().widthIn(118.dp, 118.dp).background(Brush.horizontalGradient(0f to bg.copy(0f), .38f to bg, 1f to bg)))
    Box(Modifier.align(Alignment.TopEnd).padding(top = 13.dp, end = 14.dp).size(58.dp).shadow(10.dp, CircleShape).tap("Talk to your home", shape = CircleShape, sink = .9f, onClick = onClick).background(look.accent), Alignment.Center) { Icon("Mic", size = 26.dp, thin = 1.6f, color = look.onAccent, says = "Talk to your home") }
}

@Composable private fun androidx.compose.foundation.layout.BoxScope.Toasts(store: Store) = Column(Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = 104.dp, start = 16.dp, end = 16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
    for (t in store.toasts) key(t.id) { AnimatedVisibility(remember { MutableTransitionState(false).apply { targetState = true } }, enter = fadeIn() + slideInVertically { it / 2 }) {
        Row(Modifier.shadow(12.dp, RoundedCornerShape(16.dp)).background(if (t.bad) Color(0xFF8F1C16) else Color(0xFF2B2722), RoundedCornerShape(16.dp)).padding(20.dp, 13.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Icon(if (t.bad) "CircleAlert" else "CircleCheck", size = 20.dp, color = if (t.bad) Color.White else Color(0xFF7FE0AE))
            Words(t.text, Modifier.weight(1f, fill = false), weight = Medium, color = Color(0xFFF4EFE7))
        }
    } }
}

@Composable fun Opening(text: String = "") = Column(Modifier.fillMaxSize(), Arrangement.spacedBy(18.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { Mark(Modifier.size(64.dp)); if (text.isNotEmpty()) Words(text, color = look.muted) }

// ---- the picture behind the pages ----------------------------------------------------

/** The household's own photo or a house at dusk, and a living room for a page about one room. In the light look only the front page has one. */
@Composable private fun Pictures(home: Home, page: String) {
    val kind = if (page.isEmpty()) "front" else if (!look.night) "" else if (page.startsWith("rooms/")) "room" else "band"
    val store = LocalStore.current
    val own by produceState<ImageBitmap?>(null, home.photo) { value = if (home.photo > 0) store.picture("/photo.jpg?v=${home.photo}") { it.decodeToImageBitmap() } else null }
    Crossfade(kind, animationSpec = if (LocalMotion.current) tween(450) else tween(0)) { k -> BoxWithConstraints(Modifier.fillMaxSize()) {
        val tall = maxHeight
        val wide = maxWidth >= 840.dp
        val photo = if (k == "room") painterResource(Res.drawable.living) else own?.let { remember(it) { BitmapPainter(it) } } ?: painterResource(Res.drawable.house)
        val clear = Color.Transparent
        when (k) {
            "front" -> Picture(photo, .62f, if (wide) Modifier.align(Alignment.TopEnd).fillMaxWidth(.72f).fillMaxHeight(.92f) else Modifier.fillMaxWidth().fillMaxHeight(.64f), 1f,
                Brush.verticalGradient(0f to Color.Black.copy(if (wide) .15f else .45f), .3f to Color.Black, (if (wide) .5f else .55f) to Color.Black, 1f to clear), if (wide) Brush.horizontalGradient(0f to clear, .45f to Color.Black) else null)
            "room", "band" -> Picture(photo, if (k == "room") .45f else .66f, Modifier.align(Alignment.TopCenter).widthIn(max = 1100.dp).fillMaxWidth().heightIn(max = if (k == "room") minOf(tall * .46f, 400.dp) else 210.dp).fillMaxHeight(), if (k == "room") 1f else .5f,
                Brush.verticalGradient(.2f to Color.Black, 1f to clear), if (maxWidth > 700.dp) Brush.horizontalGradient(0f to clear, .25f to Color.Black, .75f to Color.Black, 1f to clear) else null)
        }
    } }
}
/** The house at dusk, for before anyone opened a home. */
@Composable internal fun HousePicture() = BoxWithConstraints(Modifier.fillMaxSize()) { Picture(painterResource(Res.drawable.house), .62f, Modifier.fillMaxWidth().fillMaxHeight(if (maxWidth >= 840.dp) 1f else .64f), if (maxWidth >= 840.dp) .55f else 1f, Brush.verticalGradient(0f to Color.Black.copy(.45f), .3f to Color.Black, .55f to Color.Black, 1f to Color.Transparent), null) }
@Composable private fun Picture(photo: androidx.compose.ui.graphics.painter.Painter, at: Float, modifier: Modifier, strength: Float, down: Brush, across: Brush?) =
    Image(photo, null, modifier.graphicsLayer { alpha = strength; compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent { drawContent(); drawRect(down, blendMode = BlendMode.DstIn); across?.let { drawRect(it, blendMode = BlendMode.DstIn) } }, BiasAlignment(0f, at * 2 - 1), ContentScale.Crop)
