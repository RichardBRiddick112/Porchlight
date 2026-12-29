package com.porchlightha.screens

import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.porchlightha.screens.res.Res
import com.porchlightha.screens.res.figtree
import org.jetbrains.compose.resources.Font

/** The colors of web/src/styles.css: change them together. */
class Look(
    val night: Boolean, val bg: Color, val surface: Color, val sunk: Color, val ink: Color, val muted: Color, val line: Color, val rail: Color,
    val accent: Color, val onAccent: Color, val lamp: Color, val bad: Color, val badBg: Color, val good: Color, val tint: Float, val knob: Color,
)

val Night = Look(true, Color(0xFF0D0C0B), Color(0xFF1D1A17), Color(0xFF2B2722), Color(0xFFF4EFE7), Color(0xFFB8B0A4), Color(0xFF3A352F), Color(0xFF4A443D), Color(0xFFF2B765), Color(0xFF1D1306), Color(0xFFF2B765), Color(0xFFFF9D93), Color(0xFF43211F), Color(0xFF6FD3A0), .22f, Color(0xFF1D1306))
val Day = Look(false, Color(0xFFF4EFE7), Color(0xFFFFFDF9), Color(0xFFE9E1D5), Color(0xFF231D16), Color(0xFF685E51), Color(0xFFDDD3C4), Color(0xFFD5CABB), Color(0xFF855312), Color.White, Color(0xFFE9A23B), Color(0xFFB3261E), Color(0xFFFBE4E1), Color(0xFF1C7A4D), .20f, Color.White)

val LocalLook = compositionLocalOf { Night }
val look: Look @Composable get() = LocalLook.current
/** False when someone asked their phone for less movement. */
val LocalMotion = staticCompositionLocalOf { true }

/** How wide the app is right now, which changes when someone unfolds their phone. */
val LocalWidth = staticCompositionLocalOf { 390.dp }
/** Room next to the buttons for words, and for things next to each other. */
val isWide: Boolean @Composable get() = LocalWidth.current >= 700.dp
/** The space at both sides of a page. */
val edge: androidx.compose.ui.unit.Dp @Composable get() = (LocalWidth.current * .03f).coerceIn(16.dp, 40.dp)

private val LocalFamily = staticCompositionLocalOf<FontFamily> { FontFamily.Default }

@Composable fun Themed(night: Boolean, content: @Composable () -> Unit) {
    val family = FontFamily(listOf(FontWeight.Light, FontWeight.Normal, FontWeight.Medium).map { Font(Res.font.figtree, it, variationSettings = FontVariation.Settings(FontVariation.weight(it.weight))) })
    CompositionLocalProvider(LocalLook provides if (night) Night else Day, LocalFamily provides family, content = content)
}

val Light = FontWeight.Light
val Medium = FontWeight.Medium

/** Words. The sizes are those of the web screens, and follow the size that someone chose on their phone. */
@Composable fun Words(
    text: String, modifier: Modifier = Modifier, size: TextUnit = 17.sp, weight: FontWeight = FontWeight.Normal, color: Color = look.ink, lines: Int = Int.MAX_VALUE,
    align: TextAlign = TextAlign.Unspecified, tall: Float = 1.3f, shadow: Boolean = false, shrinkTo: TextUnit = TextUnit.Unspecified,
) = BasicText(
    text, modifier,
    TextStyle(color, size, weight, fontFamily = LocalFamily.current, textAlign = align, lineHeight = size * tall, letterSpacing = if (size.value >= 28) size * -.02f else TextUnit.Unspecified, fontFeatureSettings = "tnum", shadow = if (shadow) Shadow(Color.Black.copy(.6f), blurRadius = 14f) else null),
    maxLines = lines, overflow = TextOverflow.Ellipsis,
    autoSize = if (shrinkTo == TextUnit.Unspecified) null else TextAutoSize.StepBased(shrinkTo, size, .5.sp),
)

/** How much smaller words have to be to fit next to each other, all by the same. */
@Composable fun fitting(words: List<String>, size: TextUnit, weight: FontWeight, room: androidx.compose.ui.unit.Dp): Float {
    val ruler = androidx.compose.ui.text.rememberTextMeasurer()
    val density = androidx.compose.ui.platform.LocalDensity.current
    // Android makes small words larger by more than large ones, so it takes a few rounds.
    val style = TextStyle(fontSize = size, fontWeight = weight, fontFamily = LocalFamily.current)
    return remember(words, room, density, style) {
        val most = with(density) { room.toPx() }
        var fit = 1f
        repeat(4) { fit *= (most / words.sumOf { ruler.measure(it, style.copy(fontSize = size * fit), maxLines = 1).size.width }.coerceAtLeast(1)).coerceAtMost(1f) }
        fit
    }
}

@Composable fun wordStyle(size: TextUnit, color: Color, apart: TextUnit) = TextStyle(color, size, fontFamily = LocalFamily.current, letterSpacing = apart)

fun Color.mix(other: Color, part: Float) = lerp(this, other, part)

/** What makes the tile of a light that's on glow: its own color, or that of a lamp. */
@Composable fun glowOf(d: Device): Color {
    if (d.kind != "light") return Color(0xFFD8C6A9)
    val c = d.state.child("color")
    val s = c?.number("s") ?: 0.0
    return remember(d.state, look.night) {
        when { d.state.text("colorMode") == "color" && c != null && s > 12 -> Color.hsl((c.number("h") ?: 0.0).toFloat().mod(360f), ((40 + s * .55) / 100).toFloat().coerceIn(0f, 1f), .6f); (d.state.number("ct") ?: 0.0) > 4600 -> Color(0xFFA9CDF0); else -> null }
    } ?: look.lamp
}
