package com.porchlightha.app

import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The keys of this phone for one home: only the phone can open what the home encrypts with them (RFC 8291, the other side of server/lib/webpush.js). */
class PushKeys(private val own: PrivateKey, val publicKey: String, val auth: String) {
    val text get() = "${out(own.encoded)}.$publicKey.$auth"

    fun open(message: ByteArray): ByteArray {
        require(message.size > 21 + 65 + 17 && message[20].toInt() == 65)
        val salt = message.copyOfRange(0, 16)
        val theirs = message.copyOfRange(21, 86)
        val mine = into(publicKey)
        val shared = KeyAgreement.getInstance("ECDH").run { init(own); doPhase(point(theirs), true); generateSecret() }
        val secret = derive(into(auth), shared, "WebPush: info\u0000".encodeToByteArray() + mine + theirs, 32)
        val key = derive(salt, secret, "Content-Encoding: aes128gcm\u0000".encodeToByteArray(), 16)
        val nonce = derive(salt, secret, "Content-Encoding: nonce\u0000".encodeToByteArray(), 12)
        val plain = Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce)); doFinal(message, 86, message.size - 86) }
        val end = plain.indexOfLast { it.toInt() != 0 } // after the text comes a 2, and zeros that only hide how long it is
        require(end >= 0 && plain[end].toInt() == 2)
        return plain.copyOf(end)
    }

    /** HKDF, for up to 32 bytes. */
    private fun derive(salt: ByteArray, secret: ByteArray, info: ByteArray, size: Int) = hmac(hmac(salt, secret), info + 1).copyOf(size)
    private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }
    /** The home uses a new key for every message, on the same curve. */
    private fun point(bytes: ByteArray) = curve.generatePublic(ECPublicKeySpec(ECPoint(BigInteger(1, bytes.copyOfRange(1, 33)), BigInteger(1, bytes.copyOfRange(33, 65))), (pair().public as ECPublicKey).params))

    companion object {
        private val curve get() = KeyFactory.getInstance("EC")
        private fun out(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
        private fun into(t: String) = Base64.getUrlDecoder().decode(t)
        private fun pair() = KeyPairGenerator.getInstance("EC").run { initialize(ECGenParameterSpec("secp256r1")); generateKeyPair() }
        private fun BigInteger.bytes32() = toByteArray().let { if (it.size > 32) it.copyOfRange(it.size - 32, it.size) else ByteArray(32 - it.size) + it }

        fun make(): PushKeys {
            val pair = pair()
            val w = (pair.public as ECPublicKey).w
            return PushKeys(pair.private, out(byteArrayOf(4) + w.affineX.bytes32() + w.affineY.bytes32()), out(ByteArray(16).also { SecureRandom().nextBytes(it) }))
        }
        fun read(text: String): PushKeys = text.split('.').let { (own, public, auth) -> PushKeys(curve.generatePrivate(PKCS8EncodedKeySpec(into(own))), public, auth) }
    }
}
