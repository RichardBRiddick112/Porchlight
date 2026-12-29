package com.porchlightha.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.BroadcastOptions
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.porchlightha.screens.HomeError
import com.porchlightha.screens.Line
import com.porchlightha.screens.args
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Notifications of the homes that someone turned them on for, also while the app is closed. A home sends them itself, through Google's service
 * that every Android phone listens to, and encrypted for this one phone: Google passes on what it can't read. It takes no Google account of
 * Porchlight, because homes use the open standard for websites (Web Push, server/lib/webpush.js there).
 */
class Notices(private val context: Context) {
    private val saved = context.getSharedPreferences("notices", Context.MODE_PRIVATE)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val busy = Mutex()

    val allowed get() = manager.areNotificationsEnabled()
    /** Under which id this phone is on the list of a home, or "" when it isn't. */
    fun idFor(home: String): String = if (allowed) saved.getString("id $home", null).orEmpty() else ""

    /** Turns them on for a home, or makes sure that they still arrive: Google sometimes gives a phone another address. @param again when nobody asked for it now */
    suspend fun turnOn(home: String, line: Line, again: Boolean = false) = busy.withLock {
        val key = ((line.ask("push.key", args()) as? JsonObject)?.string("key")) ?: throw HomeError("Your home needs an update first. An owner can do that in Settings, Update.")
        val id = saved.getString("id $home", null) ?: UUID.randomUUID().toString().replace("-", "")
        // The keys come first, because a message may be faster than the rest of this.
        val keys = keysOf(id) ?: PushKeys.make().also { saved.edit().putString("keys $id", it.text).putString("home $id", home).commit() }
        val endpoint = register(id, key)
        val answer = line.ask("push.add", args("id" to id, "name" to name(), "kind" to "app", "endpoint" to endpoint, "p256dh" to keys.publicKey, "auth" to keys.auth, "again" to again)) as? JsonObject
        // Someone took this phone off the list, on another screen.
        if ((answer?.get("off") as? JsonPrimitive)?.booleanOrNull == true) { drop(home, id); return@withLock }
        saved.edit().putString("id $home", id).apply()
    }

    private suspend fun register(id: String, key: String): String {
        val answer = CompletableDeferred<String>()
        waiting[id] = answer
        try {
            tell("REGISTER", id, key)
            return withTimeoutOrNull(30_000) { answer.await() } ?: throw HomeError(NO_GOOGLE)
        } finally { waiting.remove(id) }
    }
    /** To the library that talks to Google on this phone. It only listens to this app itself. */
    private fun tell(what: String, id: String, key: String? = null) {
        val intent = Intent("org.unifiedpush.android.distributor.$what").setPackage(context.packageName).putExtra("token", id)
        if (key != null) intent.putExtra("vapid", key)
        if (Build.VERSION.SDK_INT >= 34) context.sendBroadcast(intent, null, BroadcastOptions.makeBasic().setShareIdentityEnabled(true).toBundle())
        else context.sendBroadcast(intent.putExtra("pi", PendingIntent.getBroadcast(context, 0, Intent().setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)))
    }

    fun turnOff(home: String) { saved.getString("id $home", null)?.let { drop(home, it) } }
    private fun drop(home: String, id: String) { tell("UNREGISTER", id); saved.edit().remove("id $home").remove("keys $id").remove("home $id").apply() }
    /** Signed out, or a home that isn't in the account any more. */
    fun keepOnly(homes: List<String>) { for (key in saved.all.keys.filter { it.startsWith("id ") }) key.drop(3).let { if (it !in homes) turnOff(it) } }

    private fun name() = (Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL).orEmpty()
    private fun keysOf(id: String) = saved.getString("keys $id", null)?.let(PushKeys::read)

    // ---- showing one ---------------------------------------------------------------

    /** @param id which registration it's for: that tells which home sent it, whatever the message says */
    @SuppressLint("NotificationPermission") // without it nothing is shown, and the settings say so
    fun show(id: String, bytes: ByteArray) {
        val home = saved.getString("home $id", null) ?: return
        val said = runCatching { Json.parseToJsonElement(keysOf(id)!!.open(bytes).decodeToString()) as JsonObject }.getOrNull() ?: return // not from this home, or damaged
        val name = said.string("name").orEmpty()
        val title = said.string("title")?.ifEmpty { null } ?: name
        val body = said.string("body").orEmpty()
        val kind = said.string("kind") ?: "normal"
        val tag = said.string("id") ?: UUID.randomUUID().toString()
        val open = Intent(context, MainActivity::class.java).setAction(OPEN).setData(Uri.fromParts("porchlight", tag, null)) // or Android would mix up two notifications
            .putExtra("home", home).putExtra("page", said.string("page").orEmpty()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        manager.notify(tag, 1, Notification.Builder(context, channel(kind)).setSmallIcon(R.drawable.icon_notice).setColor(context.getColor(R.color.accent))
            .setContentTitle(title).setContentText(body).setStyle(Notification.BigTextStyle().bigText(body)).setSubText(name.takeIf { it != title })
            .setWhen((said["at"] as? JsonPrimitive)?.longOrNull ?: System.currentTimeMillis()).setShowWhen(true)
            .setCategory(if (kind == "urgent") Notification.CATEGORY_ALARM else Notification.CATEGORY_STATUS).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE)).build())
    }

    /** People can give each of these its own sound, in the phone's settings. */
    private fun channel(kind: String): String {
        manager.createNotificationChannels(listOf(
            NotificationChannel("urgent", context.getString(R.string.notices_urgent), NotificationManager.IMPORTANCE_HIGH),
            NotificationChannel("normal", context.getString(R.string.notices_normal), NotificationManager.IMPORTANCE_DEFAULT),
            NotificationChannel("quiet", context.getString(R.string.notices_quiet), NotificationManager.IMPORTANCE_LOW),
        ))
        return if (kind in listOf("urgent", "quiet")) kind else "normal"
    }

    companion object {
        const val OPEN = "com.porchlightha.app.OPEN"
        const val NO_GOOGLE = "This phone couldn’t turn on notifications. They need Google Play services and internet. Check both, then try again."
        val waiting = ConcurrentHashMap<String, CompletableDeferred<String>>()
        val asksFirst get() = Build.VERSION.SDK_INT >= 33
        const val PERMISSION = Manifest.permission.POST_NOTIFICATIONS
    }
}

/** What the library says: where this phone can be reached, and every message. Android starts the app for it when it's closed. */
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("token") ?: return
        when (intent.action?.substringAfterLast('.')) {
            "NEW_ENDPOINT" -> intent.getStringExtra("endpoint")?.let { Notices.waiting[id]?.complete(it) }
            "REGISTRATION_FAILED" -> Notices.waiting[id]?.completeExceptionally(HomeError(Notices.NO_GOOGLE))
            "MESSAGE" -> intent.getByteArrayExtra("bytesMessage")?.let { Notices(context).show(id, it) }
        }
    }
}
