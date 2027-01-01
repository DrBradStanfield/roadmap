package com.drstanfield.healthroadmap.engineupdates

import android.content.Context
import com.drstanfield.healthroadmap.bridge.ScreenPlan
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import java.io.IOException
import java.nio.charset.CharacterCodingException
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json

internal fun ScreenPlan.planned() = if (error != null) planError == true else sections != null && tiles != null

internal class Running(
    val host: EngineHost,
    val version: Long = 0,
    val reopen: suspend () -> EngineHost,
    initial: Trial = Trial.None,
    private val finish: (Event) -> Trial = { Trial.None },
) {
    @Volatile private var trial = initial

    fun awaitingFrame() = trial is Trial.Trying

    fun drawn() = end { Event.Confirm(it) }

    fun defer() = end { Event.Defer(it) }

    private fun end(event: (Long) -> Event) {
        val current = trial as? Trial.Trying ?: return
        runCatching { trial = finish(event(current.version)) }
    }
}

internal class EngineBoot(
    private val context: Context,
    private val launch: Event.Launch,
    private val store: EngineStore = EngineStore(context),
    private val bundled: Bundled = Json.decodeFromString(context.asset("health-engine.json")),
    private val pins: Map<String, String> = Json.decodeFromString(context.asset("engine-pins.json")),
    private val step: () -> Unit = {},
) {
    private val verifier = Verifier(bundled, pins)

    fun duringFirstRun(): EngineBoot {
        if (launch == Event.Background) return this
        defer()
        return EngineBoot(context, Event.Background, store, bundled, pins)
    }

    fun defer() = store.locked(bundled.version) {
        (ledger.trial as? Trial.Trying)?.let { decide(Event.Defer(it.version)) }
    }

    fun foreground() = EngineBoot(context, Event.Foreground, store, bundled, pins)

    fun newer(version: Long): Long? = store.locked(bundled.version) {
        ledger.transition(Event.Foreground, bundled.version).chosen?.takeIf { it > version }
    }

    suspend fun <T> downloaded(
        ports: EnginePorts,
        bundledOpens: suspend () -> Boolean = { false },
        above: Long = 0,
        open: suspend (EngineHost) -> T,
    ): Pair<Running, T>? {
        var event: Event = launch
        while (true) {
            val candidate = store.locked(bundled.version) { choose(event) } ?: return null
            if (candidate.version <= above) {
                store.locked(bundled.version) { decide(Event.Defer(candidate.version)) }
                return null
            }
            val live = try {
                load(candidate, ports)
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (_: IOException) {
                event = Event.Defer(candidate.version)
                continue
            } catch (_: Throwable) {
                event = Event.Refused(candidate.version, launch)
                continue
            }
            try {
                val first = open(live)
                step()
                return running(live, candidate, ports) to first
            } catch (stopped: CancellationException) {
                live.discard()
                throw stopped
            } catch (failure: Throwable) {
                live.discard()
                event = if (failure is IOException || candidate.trial == Trial.None) Event.Defer(candidate.version)
                else Event.RecordFailed(candidate.version, comparison(bundledOpens))
            }
        }
    }

    suspend fun bundledOpens(screen: suspend (EngineHost) -> Unit): Boolean {
        val host = EngineHost.open(context.assets)
        try {
            screen(host)
            return true
        } finally {
            host.discard()
        }
    }

    private suspend fun comparison(check: suspend () -> Boolean) = try {
        if (check()) Comparison.Opened else Comparison.Failed
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Throwable) {
        Comparison.Failed
    }

    private class Candidate(val version: Long, val source: String, val trial: Trial)

    private fun EngineStore.Session.choose(start: Event): Candidate? {
        var version = decide(start) ?: return null
        while (true) {
            step()
            try {
                val source = source(version, verifier)
                val trial = if (launch == Event.Foreground) ledger.trial else Trial.None
                return Candidate(version, source, trial)
            } catch (failure: Exception) {
                val event = when (failure) {
                    is CharacterCodingException, is IllegalArgumentException -> Event.Refused(version, launch)
                    is IOException -> Event.Defer(version)
                    else -> throw failure
                }
                version = decide(event) ?: return null
            }
        }
    }

    private suspend fun load(candidate: Candidate, ports: EnginePorts): EngineHost {
        val prelude = context.asset("engine-host.js")
        step()
        val isolated = EngineHost.open(prelude, candidate.source, EnginePorts(phone = MemoryPhone()))
        try {
            isolated.verifyContract(candidate.version, bundled.schemaVersion)
            step()
            isolated.selfTest(context.asset("sample-record.json"))
        } finally {
            isolated.discard()
        }
        step()
        val live = EngineHost.open(prelude, candidate.source, ports)
        try {
            live.verifyContract(candidate.version, bundled.schemaVersion)
            step()
            return live
        } catch (failed: Throwable) {
            live.discard()
            throw failed
        }
    }

    private fun running(host: EngineHost, candidate: Candidate, ports: EnginePorts) = Running(
        host, candidate.version, { EngineHost.open(context.asset("engine-host.js"), candidate.source, ports) }, candidate.trial,
    ) { event ->
        step()
        val trial = store.locked(bundled.version) {
            decide(event)
            ledger.trial
        }
        step()
        if (trial == candidate.trial) trial else Trial.None
    }
}
