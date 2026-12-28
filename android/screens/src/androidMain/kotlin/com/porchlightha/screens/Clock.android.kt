package com.porchlightha.screens

import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

actual fun clockNow(home: Home): Pair<String, String> {
    val now = ZonedDateTime.now(runCatching { ZoneId.of(home.tz) }.getOrDefault(ZoneId.systemDefault()))
    return now.format(DateTimeFormatter.ofPattern(if (home.clock24) "HH:mm" else "h:mm a", Locale.US)) to now.format(DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US))
}
