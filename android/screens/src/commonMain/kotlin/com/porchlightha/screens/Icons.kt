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

private val ROOMS = mapOf("sofa" to "Sofa", "utensils" to "Utensils", "bed" to "Bed", "door" to "DoorOpen", "bath" to "Bath", "baby" to "Baby", "briefcase" to "Briefcase", "car" to "Car", "trees" to "Trees", "washer" to "WashingMachine", "armchair" to "Armchair",
    "kitchen" to "ChefHat", "fridge" to "Refrigerator", "guest-bed" to "BedDouble", "single-bed" to "BedSingle", "shower" to "ShowerHead", "toilet" to "Toilet", "closet" to "Shirt", "storage" to "Boxes", "stairs" to "Stairs", "entrance" to "DoorClosed", "fireplace" to "Fireplace", "tv" to "Tv", "cinema" to "Projector", "games" to "Gamepad2", "music" to "Music", "piano" to "Piano", "gym" to "Dumbbell", "books" to "Library", "desk" to "LampDesk", "computer" to "Monitor", "study" to "GraduationCap", "toys" to "ToyBrick", "art" to "Palette", "coffee" to "Coffee", "bar" to "Wine", "lamp" to "Lamp", "guests" to "Luggage", "pets" to "PawPrint", "plant" to "Sprout", "garden" to "Flower2", "patio" to "Umbrella", "grill" to "Grill", "pool" to "WavesLadder", "palm-tree" to "TreePalm", "fence" to "Fence", "sun-room" to "Sun", "garage" to "Warehouse", "bike" to "Bike", "workshop" to "Hammer", "server" to "Server", "boiler" to "Heater", "office" to "Building2", "mailbox" to "Mailbox", "safe" to "Vault")
fun roomIcon(name: String) = ROOMS[name] ?: "House"
private val SCENES = mapOf("sun" to "Sun", "moon" to "Moon", "film" to "Film", "utensils" to "Utensils", "book" to "BookOpen", "party" to "PartyPopper", "coffee" to "Coffee", "music" to "Music", "sunset" to "Sunset", "door" to "DoorOpen", "sofa" to "Sofa")
fun sceneIcon(name: String) = SCENES[name] ?: "Sparkles"
private val OWN = mapOf(
    "apple" to "Apple", "tv" to "Tv", "stream" to "MonitorPlay", "game" to "Gamepad2", "disc" to "Disc3", "music" to "Music", "film" to "Clapperboard", "radio" to "Radio", "party" to "PartyPopper", "sofa" to "Sofa", "moon" to "Moon", "camera" to "Cctv", "entry" to "DoorOpen", "garage" to "Warehouse",
    "sparkles" to "Sparkles", "star" to "Star", "heart" to "Heart", "home" to "House", "light" to "Lightbulb", "lamp" to "Lamp", "power" to "Power", "plug" to "Plug", "fan" to "Fan", "sun" to "Sun", "weather" to "CloudSun", "temperature" to "Thermometer", "snow" to "Snowflake", "flame" to "Flame", "pool" to "Waves", "garden" to "Flower2",
    "leaf" to "Leaf", "tree" to "TreePine", "patio" to "Umbrella", "shield" to "Shield", "key" to "KeyRound", "bell" to "Bell", "clock" to "AlarmClock", "calendar" to "CalendarDays", "speaker" to "Speaker", "headphones" to "Headphones", "mic" to "Mic", "projector" to "Projector", "monitor" to "Monitor", "kitchen" to "Utensils", "wine" to "Wine",
    "gym" to "Dumbbell", "bike" to "Bike", "dog" to "Dog", "pets" to "PawPrint", "people" to "Users", "gift" to "Gift", "office" to "Building2", "church" to "Church", "tools" to "Wrench",
    "popcorn" to "Popcorn", "theater" to "Drama", "trophy" to "Trophy", "football" to "Football", "soccer" to "Goal", "volleyball" to "Volleyball", "podcast" to "Podcast", "news" to "Newspaper", "guitar" to "Guitar", "piano" to "Piano", "drum" to "Drum", "cast" to "Cast", "satellite" to "SatelliteDish", "antenna" to "Antenna", "laptop" to "Laptop", "joystick" to "Joystick", "dice" to "Dices", "puzzle" to "Puzzle", "book" to "BookOpen", "study" to "GraduationCap", "work" to "Briefcase", "coffee" to "Coffee", "cooking" to "ChefHat", "pizza" to "Pizza", "beer" to "Beer", "cocktail" to "Martini", "cake" to "Cake", "ghost" to "Ghost", "bed" to "Bed", "bath" to "Bath", "baby" to "Baby", "toys" to "ToyBrick", "sunrise" to "Sunrise", "sunset" to "Sunset", "night" to "CloudMoon", "fireplace" to "Fireplace", "campfire" to "FlameKindling", "grill" to "Grill", "palm-tree" to "TreePalm", "plant" to "Sprout", "spotlight" to "Spotlight", "blinds" to "Blinds", "lock" to "Lock", "laundry" to "WashingMachine", "vacuum" to "RobotVacuum", "cleaning" to "BrushCleaning", "car" to "Car", "travel" to "Luggage", "plane" to "Plane", "boat" to "Sailboat", "cat" to "Cat", "fish" to "Fish", "bird" to "Bird", "rocket" to "Rocket", "globe" to "Globe", "photo" to "Camera", "video" to "Video", "art" to "Palette", "health" to "HeartPulse", "siren" to "Siren",
)
fun ownIcon(name: String) = OWN[name] ?: "Zap"

private val REMINDERS = mapOf("air" to "Wind", "water" to "Droplet", "smoke" to "AlarmSmoke", "battery" to "BatteryLow", "tools" to "Wrench", "washer" to "WashingMachine", "leaf" to "Leaf")
fun reminderIcon(name: String) = REMINDERS[name] ?: "Bell"

private val KINDS = mapOf("receiver" to "RadioReceiver", "light" to "Lightbulb", "switch" to "Plug", "fan" to "Fan", "tv" to "Tv", "media" to "Speaker", "cover" to "Blinds", "lock" to "Lock", "climate" to "Thermometer", "camera" to "Cctv", "vacuum" to "RobotVacuum")
private val MARKS = mapOf("printer" to "Printer", "ink" to "Droplet", "meter" to "Gauge", "solar" to "SolarPanel", "tablet" to "Tablet", "sprinkler" to "Sprout", "siren" to "Siren", "button" to "CircleDot", "alarm" to "ShieldCheck")
fun kindIcon(d: Device): String = when {
    d.isBox -> "MonitorPlay"; d.meta.has("hdmi") -> "Cable"; d.isGarage -> "Warehouse"; d.isScenes -> "Sparkles"
    else -> MARKS[d.meta.text("icon")] ?: KINDS[d.kind] ?: listOf("motion" to "PersonStanding", "contact" to "DoorOpen", "leak" to "Droplets", "smoke" to "Flame", "outage" to "BatteryCharging").find { it.first in d.state }?.second ?: "Thermometer"
}
