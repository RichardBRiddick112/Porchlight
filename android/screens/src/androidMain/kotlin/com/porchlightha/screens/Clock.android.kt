package com.porchlightha.screens

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun zone(home: Home) = runCatching { ZoneId.of(home.tz) }.getOrDefault(ZoneId.systemDefault())
private fun hours(home: Home) = DateTimeFormatter.ofPattern(if (home.clock24) "HH:mm" else "h:mm a", Locale.US)

actual fun clockNow(home: Home): Pair<String, String> {
    val now = ZonedDateTime.now(zone(home))
    return now.format(hours(home)) to now.format(DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US))
}
actual fun timeAt(moment: Long, home: Home): String = Instant.ofEpochMilli(moment).atZone(zone(home)).format(hours(home))
