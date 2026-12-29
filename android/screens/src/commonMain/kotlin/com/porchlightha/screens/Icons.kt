package com.porchlightha.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val made = HashMap<Pair<String, Float>, ImageVector>()
/** @param thin the width of its lines, on a drawing of 24 by 24 */
fun icon(name: String, thin: Float = 2f): ImageVector = made.getOrPut(name to thin) { drawing(name, (SHAPES[name] ?: SHAPES.getValue("Zap")).split('|'), thin) }
internal fun drawing(name: String, shapes: List<String>, thin: Float): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
    for (d in shapes) addPath(addPathNodes(d), stroke = SolidColor(Color.Black), strokeLineWidth = thin, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
}.build()

@Composable fun Icon(name: String, modifier: Modifier = Modifier, size: Dp = 22.dp, color: Color = look.ink, thin: Float = 2f, says: String? = null) =
    Image(rememberVectorPainter(icon(name, thin)), says, modifier.size(size), colorFilter = ColorFilter.tint(color))

private val ROOMS = mapOf("sofa" to "Sofa", "utensils" to "Utensils", "bed" to "Bed", "door" to "DoorOpen", "bath" to "Bath", "baby" to "Baby", "briefcase" to "Briefcase", "car" to "Car", "trees" to "Trees", "washer" to "WashingMachine", "armchair" to "Armchair")
fun roomIcon(name: String) = ROOMS[name] ?: "House"
private val SCENES = mapOf("sun" to "Sun", "moon" to "Moon", "film" to "Film", "utensils" to "Utensils", "book" to "BookOpen", "party" to "PartyPopper", "coffee" to "Coffee", "music" to "Music", "sunset" to "Sunset", "door" to "DoorOpen", "sofa" to "Sofa")
fun sceneIcon(name: String) = SCENES[name] ?: "Sparkles"
private val OWN = mapOf(
    "apple" to "Apple", "tv" to "Tv", "stream" to "MonitorPlay", "game" to "Gamepad2", "disc" to "Disc3", "music" to "Music", "film" to "Clapperboard", "radio" to "Radio", "party" to "PartyPopper", "sofa" to "Sofa", "moon" to "Moon", "camera" to "Cctv", "entry" to "DoorOpen", "garage" to "Warehouse",
    "sparkles" to "Sparkles", "star" to "Star", "heart" to "Heart", "home" to "House", "light" to "Lightbulb", "lamp" to "Lamp", "power" to "Power", "plug" to "Plug", "fan" to "Fan", "sun" to "Sun", "weather" to "CloudSun", "temperature" to "Thermometer", "snow" to "Snowflake", "flame" to "Flame", "pool" to "Waves", "garden" to "Flower2",
    "leaf" to "Leaf", "tree" to "TreePine", "patio" to "Umbrella", "shield" to "Shield", "key" to "KeyRound", "bell" to "Bell", "clock" to "AlarmClock", "calendar" to "CalendarDays", "speaker" to "Speaker", "headphones" to "Headphones", "mic" to "Mic", "projector" to "Projector", "monitor" to "Monitor", "kitchen" to "Utensils", "wine" to "Wine",
    "gym" to "Dumbbell", "bike" to "Bike", "dog" to "Dog", "pets" to "PawPrint", "people" to "Users", "gift" to "Gift", "office" to "Building2", "church" to "Church", "tools" to "Wrench",
)
fun ownIcon(name: String) = OWN[name] ?: "Zap"

private val REMINDERS = mapOf("air" to "Wind", "water" to "Droplet", "smoke" to "AlarmSmoke", "battery" to "BatteryLow", "tools" to "Wrench", "washer" to "WashingMachine", "leaf" to "Leaf")
fun reminderIcon(name: String) = REMINDERS[name] ?: "Bell"

private val KINDS = mapOf("receiver" to "RadioReceiver", "light" to "Lightbulb", "switch" to "Plug", "fan" to "Fan", "tv" to "Tv", "media" to "Speaker", "cover" to "Blinds", "lock" to "Lock", "climate" to "Thermometer", "camera" to "Cctv", "vacuum" to "RobotVacuum")
private val MARKS = mapOf("printer" to "Printer", "ink" to "Droplet", "meter" to "Gauge", "solar" to "SolarPanel", "tablet" to "Tablet", "sprinkler" to "Sprout")
fun kindIcon(d: Device): String = when {
    d.isBox -> "MonitorPlay"; d.meta.has("hdmi") -> "Cable"; d.isGarage -> "Warehouse"; d.isScenes -> "Sparkles"
    else -> MARKS[d.meta.text("icon")] ?: KINDS[d.kind] ?: listOf("motion" to "PersonStanding", "contact" to "DoorOpen", "leak" to "Droplets", "smoke" to "Flame", "outage" to "BatteryCharging").find { it.first in d.state }?.second ?: "Thermometer"
}
