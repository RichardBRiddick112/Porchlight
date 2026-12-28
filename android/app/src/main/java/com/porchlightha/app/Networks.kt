package com.porchlightha.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkCapabilities.TRANSPORT_ETHERNET
import android.net.NetworkCapabilities.TRANSPORT_WIFI
import android.net.NetworkRequest
import okhttp3.Dns
import java.net.InetAddress
import java.net.Socket
import javax.net.SocketFactory

/** `network` is null for the way the phone would choose by itself, which also goes through a VPN. */
class PhoneOut(val network: Network?, override val sockets: SocketFactory) : Out

class Networks(context: Context) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)

    @Suppress("DEPRECATION") // the replacement only tells about changes, and this needs an answer now
    private fun local(): List<Network> = manager.allNetworks.filter { n ->
        manager.getNetworkCapabilities(n)?.let { (it.hasTransport(TRANSPORT_WIFI) || it.hasTransport(TRANSPORT_ETHERNET)) && !it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) } == true
    }
    fun outs(): List<Out> = listOf(PhoneOut(null, own)) + local().map { PhoneOut(it, it.socketFactory) }

    /** What the phone would choose itself, also while the pages are told to use the Wi-Fi. Porchlight Cloud needs it: the Wi-Fi may have no internet. */
    val own = object : SocketFactory() {
        private fun now() = manager.activeNetwork?.socketFactory ?: getDefault()
        override fun createSocket(): Socket = now().createSocket()
        override fun createSocket(host: String?, port: Int): Socket = now().createSocket(host, port)
        override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket = now().createSocket(host, port, localHost, localPort)
        override fun createSocket(host: InetAddress?, port: Int): Socket = now().createSocket(host, port)
        override fun createSocket(host: InetAddress?, port: Int, localHost: InetAddress?, localPort: Int): Socket = now().createSocket(host, port, localHost, localPort)
    }
    val dns = object : Dns { override fun lookup(hostname: String): List<InetAddress> = manager.activeNetwork?.getAllByName(hostname)?.toList() ?: Dns.SYSTEM.lookup(hostname) }

    /** From now on, the pages use this network too. */
    fun use(out: PhoneOut?) { manager.bindProcessToNetwork(out?.network) }

    /** Tells when there's another network, or one less. Android also names the ones that are there already, right after asking: those aren't news. */
    fun watch(changed: () -> Unit): () -> Unit {
        @Suppress("DEPRECATION") val known = manager.allNetworks.toMutableSet()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { if (known.add(network)) changed() }
            override fun onLost(network: Network) { known.remove(network); if (manager.boundNetworkForProcess == network) use(null); changed() }
        }
        manager.registerNetworkCallback(NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), callback)
        return { manager.unregisterNetworkCallback(callback) }
    }
}
