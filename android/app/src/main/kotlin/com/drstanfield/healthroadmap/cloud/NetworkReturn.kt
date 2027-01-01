package com.drstanfield.healthroadmap.cloud

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

internal sealed interface Reachability {
    data object Stopped : Reachability
    data class Online(val windows: Int) : Reachability
    data class Offline(val windows: Int) : Reachability
}

internal enum class NetworkEvent { Start, StartOffline, Available, Lost, Stop }

internal fun transition(state: Reachability, event: NetworkEvent): Reachability = when (state) {
    Reachability.Stopped -> when (event) {
        NetworkEvent.Start -> Reachability.Online(1)
        NetworkEvent.StartOffline -> Reachability.Offline(1)
        else -> state
    }
    is Reachability.Online -> when (event) {
        NetworkEvent.Start, NetworkEvent.StartOffline -> Reachability.Online(state.windows + 1)
        NetworkEvent.Stop -> if (state.windows == 1) Reachability.Stopped else Reachability.Online(state.windows - 1)
        NetworkEvent.Lost -> Reachability.Offline(state.windows)
        NetworkEvent.Available -> state
    }
    is Reachability.Offline -> when (event) {
        NetworkEvent.Start, NetworkEvent.StartOffline -> Reachability.Offline(state.windows + 1)
        NetworkEvent.Stop -> if (state.windows == 1) Reachability.Stopped else Reachability.Offline(state.windows - 1)
        NetworkEvent.Available -> Reachability.Online(state.windows)
        NetworkEvent.Lost -> state
    }
}

internal open class NetworkReturn(private val online: () -> Unit) : ConnectivityManager.NetworkCallback(), DefaultLifecycleObserver {
    private var state: Reachability = Reachability.Stopped

    override fun onStart(owner: LifecycleOwner) {
        if (state != Reachability.Stopped) return send(NetworkEvent.Start)
        try {
            send(register(owner.manager ?: return))
        } catch (_: RuntimeException) {
            // A process can exhaust Android's callback quota. Sync now still works.
        }
    }

    override fun onStop(owner: LifecycleOwner) {
        if (state == Reachability.Stopped) return
        send(NetworkEvent.Stop)
        if (state == Reachability.Stopped) owner.manager?.let(::unregister)
    }

    protected open fun register(manager: ConnectivityManager): NetworkEvent {
        val current = manager.activeNetwork?.let { manager.getNetworkCapabilities(it) }
        manager.registerDefaultNetworkCallback(this, Handler(Looper.getMainLooper()))
        return if (current?.validated == true) NetworkEvent.Start else NetworkEvent.StartOffline
    }

    protected open fun unregister(manager: ConnectivityManager) {
        manager.unregisterNetworkCallback(this)
    }

    private val LifecycleOwner.manager get() = (this as? Context)?.applicationContext?.getSystemService(ConnectivityManager::class.java)
    private val NetworkCapabilities.validated get() = hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)

    override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
        send(if (capabilities.validated) NetworkEvent.Available else NetworkEvent.Lost)

    override fun onLost(network: Network) = send(NetworkEvent.Lost)

    private fun send(event: NetworkEvent) {
        val before = state
        state = transition(before, event)
        if (before is Reachability.Offline && state is Reachability.Online) online()
    }
}
