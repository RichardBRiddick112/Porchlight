package com.porchlightha.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal class InMemory(vararg start: Pair<String, String>) : Kept { val all = mutableMapOf(*start); override fun get(key: String) = all[key]; override fun put(key: String, value: String?) { if (value == null) all.remove(key) else all[key] = value } }
private const val HOMES = """[{"id":"a","name":"Maple Street","url":"","online":true,"remote":true,"access":"open","local":["192.168.1.20"],"port":8343,"certificate":"x"},{"id":"b","name":"Lake House","online":false,"remote":true,"access":"ended","local":[],"port":0}]"""

class AccountTest {
    private var homes = "[]"
    private val asked = mutableListOf<String>()
    private val cloud: suspend (String, JsonObject, String?) -> JsonElement = { name, a, token ->
        asked += name
        when (name) {
            "code.send", "account.name", "sign-out" -> JsonNull
            "code.check" -> if (a.text("code") == "123456") Json.parseToJsonElement("""{"token":"t","name":"","email":"alex@example.com","homes":[]}""") else throw HomeError("That code isn’t right.")
            "hello" -> if (token == "t") Json.parseToJsonElement("""{"name":"Alex","email":"alex@example.com","homes":$homes}""") else JsonNull
            else -> throw HomeError("No $name")
        }
    }
    private fun Screen.type(text: String) { nodes().first { it.config.getOrNull(SemanticsActions.SetText) != null }.config[SemanticsActions.SetText].action!!(AnnotatedString(text)); wait() }
    private fun screen(width: Int, height: Int, text: Float = 1f, kept: InMemory = InMemory(), test: Screen.(Account, Going, MutableList<String>) -> Unit) {
        val account = Account(CoroutineScope(SupervisorJob() + Dispatchers.Unconfined), kept, cloud)
        val going = Going(); val to = mutableListOf<String>()
        Screen(width, height, text) { AccountApp(account, going) { to += it.id } }.use { it.wait(); it.test(account, going, to) }
    }

    @Test fun `someone signs in, finds the home in a list and connects`() {
        val kept = InMemory()
        screen(390, 844, kept = kept) { account, going, to ->
            save("login-1-email"); assertFalse(shows("address of"), "never asks where a home is")
            tap("Send me a code"); assertTrue(shows("Type your email address")); assertEquals(emptyList(), asked)
            type("alex@example.com"); tap("Send me a code"); save("login-2-code"); assertTrue(shows("Check your email"))
            type("111111"); assertTrue(shows("isn’t right")); type(""); type("123456")
            assertTrue(shows("What’s your name?")); type("Alex"); save("login-3-name"); tap("Continue")
            assertTrue(shows("isn’t in your account yet")); save("login-4-none")
            homes = HOMES; kotlinx.coroutines.runBlocking { account.refresh() }; wait(); save("login-5-homes")
            assertTrue(shows("Maple Street") && shows("Lake House")); tap("Connect"); assertEquals(1, to.size)
            going.to = account.homes[0]; wait(); assertTrue(shows("Connecting…"))
            going.problem = "Maple Street isn’t answering."; wait(); save("login-6-problem"); assertTrue(shows("isn’t answering"))
        }
        assertEquals("t", kept.all["token"])
        screen(390, 844, kept = kept) { account, _, _ -> assertTrue(shows("Maple Street"), "still signed in the next time"); tap("Sign out"); assertTrue(shows("Welcome home")); assertEquals(null, kept.all["token"]); assertEquals("alex@example.com", account.email) }
    }

    @Test fun `it fits on every screen`() {
        homes = HOMES
        for ((width, height) in listOf(344 to 700, 390 to 844, 762 to 820, 1280 to 800)) for (text in listOf(1f, 1.3f)) for (signedIn in listOf(false, true))
            screen(width, height, text, if (signedIn) InMemory("token" to "t", "name" to "Alex", "homes" to HOMES) else InMemory()) { _, _, _ ->
                save("account-$width-$text-$signedIn")
                for (n in nodes()) if (says(n).isNotEmpty()) { val b = n.boundsInRoot; assertTrue(b.left >= -1 && b.right <= width * 2 + 1, "\"${says(n)}\" sticks out at $width: $b") }
            }
    }

    @Test fun `without a subscription the app opens nothing, once that's checked`() {
        val (open, ended) = (Json.parseToJsonElement(HOMES) as kotlinx.serialization.json.JsonArray).map { CloudHome(it as JsonObject) }
        assertTrue(Subscription.allows(open, true)); assertFalse(Subscription.allows(ended, true)); assertEquals(!Subscription.CHECKED, Subscription.allows(ended))
    }
}
