package com.porchlightha.app

import java.io.ByteArrayInputStream
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509TrustManager

/**
 * Every home makes its own certificate (server/secure.js), which no phone knows. The home gives it to Porchlight Cloud when
 * someone attaches it, the app gets it along with the list of homes, and only accepts exactly that one. So another computer that happens to have the same address, on someone else's Wi-Fi,
 * never gets to see that someone is signed in.
 */
class Trust(pem: String) {
    private val authority = CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(pem.toByteArray())) as X509Certificate

    /**
     * Only this home can make a certificate that passes. The names in it don't matter, because the home doesn't know all of its own addresses.
     * Neither do the dates: the clock of a phone or a home can be wrong, and that shouldn't lock anyone out.
     */
    fun accepts(certificate: X509Certificate?): Boolean = try { certificate!!.verify(authority.publicKey); true } catch (e: Exception) { false }

    val manager = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>?, type: String?) = throw CertificateException()
        override fun checkServerTrusted(chain: Array<X509Certificate>?, type: String?) { if (!accepts(chain?.firstOrNull())) throw CertificateException("Not the certificate of this home") }
        override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf(authority)
    }
    val sockets: SSLSocketFactory by lazy { SSLContext.getInstance("TLS").apply { init(null, arrayOf(manager), SecureRandom()) }.socketFactory }
}
