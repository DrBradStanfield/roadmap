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

internal class Running(val host: EngineHost, val drawn: () -> Unit = {})

internal class EngineBoot(
    private val context: Context,
    private val launch: Event.Launch,
    private val store: EngineStore = EngineStore(context),
    private val bundled: Bundled = Json.decodeFromString(context.asset("health-engine.json")),
    pins: Map<String, String> = Json.decodeFromString(context.asset("engine-pins.json")),
    private val step: () -> Unit = {},
) {
    private val verifier = Verifier(bundled, pins)

    suspend fun <T> downloaded(ports: EnginePorts, open: suspend (EngineHost) -> T): Pair<Running, T>? {
        var event: Event = launch
        while (true) {
            val candidate = store.locked(bundled.version) { choose(event) } ?: return null
            try {
                return load(candidate, ports, open)
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (_: Throwable) {
                event = Event.Refused(candidate.version, launch)
            }
        }
    }

    private class Candidate(val version: Long, val source: String, val trial: Trial)

    private fun EngineStore.Session.choose(start: Event): Candidate? {
        var version = decide(start) ?: return null
        while (true) {
            step()
            try {
                val source = source(version, verifier)
                return Candidate(version, source, ledger.trial)
            } catch (failure: Exception) {
                val event = when (failure) {
                    is CharacterCodingException, is IllegalArgumentException -> Event.Refused(version, launch)
                    is IOException -> Event.Unreadable(version)
                    else -> throw failure
                }
                version = decide(event) ?: return null
            }
        }
    }

    private suspend fun <T> load(candidate: Candidate, ports: EnginePorts, open: suspend (EngineHost) -> T): Pair<Running, T> {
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
            val first = open(live)
            step()
            return running(live, candidate.version, candidate.trial) to first
        } catch (failed: Throwable) {
            live.discard()
            throw failed
        }
    }

    private fun running(host: EngineHost, version: Long, initial: Trial): Running {
        var trial = initial
        return Running(host) {
            if (trial == Trial.Trying(version)) {
                runCatching {
                    step()
                    trial = store.locked(bundled.version) {
                        decide(Event.Confirm(version))
                        ledger.trial
                    }
                    step()
                }
            }
        }
    }
}
