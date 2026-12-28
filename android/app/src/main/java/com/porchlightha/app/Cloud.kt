package com.porchlightha.app

import com.porchlightha.screens.HomeError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private val JSON = "application/json".toMediaType()

/** Waits for an answer without keeping a thread busy. Whoever stops waiting also ends the call. */
suspend fun Call.answer(): Response = suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { if (waiting.isActive) waiting.resumeWithException(e) }
        override fun onResponse(call: Call, response: Response) { waiting.resume(response) { _, r, _ -> r.close() } }
    })
}

/** A call the way Porchlight and Porchlight Cloud both take them: JSON there and back, and what goes wrong is a sentence for people.
 * The answer is read away from the screen's own thread: a large one is still arriving, and Android stops an app that waits for it there. */
suspend fun OkHttpClient.ask(url: String, args: JsonObject, headers: Map<String, String> = emptyMap(), onAnswer: (Response) -> Unit = {}): JsonElement = withContext(Dispatchers.IO) {
    val request = Request.Builder().url(url).post(args.toString().toRequestBody(JSON)).apply { for ((k, v) in headers) header(k, v) }.build()
    newCall(request).answer().use { r ->
        val body = try { r.body.string() } catch (e: IOException) { "" }
        val json = runCatching { Json.parseToJsonElement(body.ifEmpty { "null" }) }.getOrNull()
        if (!r.isSuccessful) {
            val said = json as? JsonObject
            fun text(key: String) = (said?.get(key) as? JsonPrimitive)?.contentOrNull
            throw HomeError(text("error") ?: "Something went wrong. Try again in a moment.", text("code") ?: if (r.code == 401) "sign-in" else "")
        }
        onAnswer(r)
        json ?: throw IOException("Not an answer")
    }
}

/** Porchlight Cloud: who someone is, and which homes are theirs. */
class Cloud(val base: String, val http: OkHttpClient) {
    suspend fun ask(name: String, args: JsonObject, token: String?): JsonElement = try { http.ask("$base/api/$name", args, if (token == null) emptyMap() else mapOf("Authorization" to "Bearer $token")) } catch (e: IOException) { throw HomeError("Porchlight Cloud can’t be reached. Check that your phone has internet, then try again.", "network") }
}
