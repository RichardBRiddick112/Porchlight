package com.porchlightha.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.util.Base64

class PushKeysTest {
    private fun bytes(t: String) = Base64.getUrlDecoder().decode(t)

    /** The example of the standard itself: RFC 8291, section 5. test/notifications.test.js has the other side of it. */
    @Test fun opensWhatTheStandardGivesAsAnExample() {
        val curve = AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }
        val own = KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, bytes("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")), curve))
        val keys = PushKeys(own, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg")
        val message = bytes("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
        assertEquals("When I grow up, I want to be a watermelon", keys.open(message).decodeToString())
        assertEquals("kept and read again", "When I grow up, I want to be a watermelon", PushKeys.read(keys.text).open(message).decodeToString())
        assertThrows(Exception::class.java) { keys.open(message.also { it[100] = (it[100] + 1).toByte() }) }
        assertThrows(Exception::class.java) { PushKeys.make().open(message) }
    }

    @Test fun makesKeysThatAHomeAccepts() = repeat(50) {
        val keys = PushKeys.make()
        assertEquals(65, bytes(keys.publicKey).size)
        assertEquals(16, bytes(keys.auth).size)
    }
}
