package com.quiquecove.musicdownloader.download

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class Connection { NONE, METERED, UNMETERED }

/** Qué conexión hay ahora mismo. Una Wi‑Fi compartida desde otro móvil cuenta como datos. */
class NetworkMonitor(context: Context) {
    private val _connection = MutableStateFlow(Connection.NONE)
    val connection: StateFlow<Connection> = _connection

    init {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        manager.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                val unmetered = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
                _connection.value = if (unmetered) Connection.UNMETERED else Connection.METERED
            }

            override fun onLost(network: Network) {
                _connection.value = Connection.NONE
            }
        })
    }
}
