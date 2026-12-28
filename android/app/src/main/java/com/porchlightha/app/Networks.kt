package com.porchlightha.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkCapabilities.TRANSPORT_ETHERNET
import android.net.NetworkCapabilities.TRANSPORT_WIFI
import android.net.NetworkRequest
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Socket
import java.net.URL

/** `network` is null for the way the phone would choose by itself, which also goes through a VPN. */
class PhoneWay(val network: Network?) : Way {
    override fun open(url: URL) = (network?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
    override fun socket(): Socket = network?.socketFactory?.createSocket() ?: Socket()
}

class Networks(context: Context) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)

    @Suppress("DEPRECATION") // the replacement only tells about changes, and this needs an answer now
    private fun local(): List<Network> = manager.allNetworks.filter { n ->
        manager.getNetworkCapabilities(n)?.let { it.hasTransport(TRANSPORT_WIFI) || it.hasTransport(TRANSPORT_ETHERNET) } == true && !(manager.getNetworkCapabilities(n)!!.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
    }
    private fun ways() = listOf(PhoneWay(null)) + local().map { PhoneWay(it) }

    /** Tries it over each network the phone has. What went wrong is that of the first one, unless a home was found that isn't what it says. */
    fun <T> anyWay(work: (PhoneWay) -> T): Pair<T, PhoneWay> {
        var problem: Exception? = null
        for (way in ways()) {
            try { return Pair(work(way), way) } catch (e: Exception) { if (problem == null || e is OtherHome) problem = e }
        }
        throw problem ?: IOException()
    }

    val hasLocal: Boolean get() = local().isNotEmpty()

    fun scan(stopped: () -> Boolean, found: (Home, PhoneWay) -> Unit) {
        for (network in local()) {
            val own = manager.getLinkProperties(network)?.linkAddresses?.map { it.address }?.filterIsInstance<Inet4Address>()?.firstOrNull { it.isSiteLocalAddress } ?: continue
            val way = PhoneWay(network)
            Finder.scan(way, own.hostAddress!!, stopped) { found(it, way) }
        }
    }

    /** From now on, the pages use this network too. */
    fun use(way: PhoneWay?) { manager.bindProcessToNetwork(way?.network) }

    fun watch(changed: (gone: Network?) -> Unit): () -> Unit {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = changed(null)
            override fun onLost(network: Network) = changed(network)
        }
        manager.registerNetworkCallback(NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), callback)
        return { manager.unregisterNetworkCallback(callback) }
    }
    val using: Network? get() = manager.boundNetworkForProcess
}
